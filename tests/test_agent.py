import shutil

import pytest
from fastapi.testclient import TestClient

from backend import agent
from backend.main import DATA_DIR, create_app


@pytest.fixture
def services(tmp_path, monkeypatch):
    monkeypatch.setenv("SERVICE_KEY", "test")
    weather = tmp_path / "hava.json"
    shutil.copy(DATA_DIR / "hava.json", weather)
    core = create_app(tmp_path / "test.db", hava_path=weather)
    monkeypatch.setattr(agent.httpx, "Client", lambda **kw: TestClient(core, **kw))
    return TestClient(core), TestClient(agent.app), weather


def test_auth(services):
    core, client, _ = services
    for app in (core, client):
        assert app.get("/health").status_code == 200
    for path in ("/internal/yerlesimler", "/internal/karar"):
        assert core.get(path).status_code == 401
        assert core.get(path, headers={"X-Service-Key": "wrong"}).status_code == 401


@pytest.mark.parametrize("vehicle", ["standart", "4x4"])
def test_decision(services, vehicle):
    core, client, weather = services
    prefix = "standart araç" if vehicle == "standart" else "ambulans"
    body = {"soru": f"Saat 10:00'da Taşlıyamaç'tan {prefix} hangi hastaneye gider?"}
    result = client.post("/sor", json=body).json()
    assert result["hava_verisi"] == "güncel"
    assert result["arac"] == vehicle
    params = dict(baslangic=result["baslangic"], saat=10, arac=vehicle)
    route = core.get("/rota", params=params).json()
    assert result["rota"] == route["yollar"]
    assert result["gerekce"]
    if route["hedef"]:
        assert str(route["maliyet"]) in result["cevap"]
    else:
        assert "bulunamadı" in result["cevap"]
    weather.unlink()
    stale = client.post("/sor", json=body).json()
    assert stale["rota"] == result["rota"]
    assert stale["hava_verisi"] == "son bilinen"
    assert "Son bilinen" in stale["cevap"]
    weather.write_text("[]")
    assert client.post("/sor", json=body).json() == stale


def test_invalid_question(services):
    _, client, _ = services
    for question in ["Saat 10:00", "K01 saat 25", "K01 10:30", "K01 K02 saat 10"]:
        assert client.post("/sor", json={"soru": question}).status_code == 400


def test_ambulance_and_manual_closure(services):
    core, client, weather = services
    body = {"soru": "Bozdağ’dan saat 06:00’da ambulans çıkarsa hangi hastaneye gider?"}
    first = client.post("/sor", json=body).json()
    assert first["arac"] == "4x4" and first["rota"] == ["Y29", "Y28"]
    core.patch("/api/yollar/Y29/durum", json=dict(yeni_durum="kapali", kim="Test", gerekce="Tipi"))
    weather.write_text("bozuk")
    second = client.post("/sor", json=body).json()
    assert "Y29" not in second["rota"]
    assert any("Y29" in line and "Tipi" in line for line in second["gerekce"])
    assert second["hava_verisi"] == "son bilinen"


def test_missing_weather_recovers(tmp_path):
    weather = tmp_path / "hava.json"
    core = TestClient(create_app(tmp_path / "test.db", hava_path=weather))
    assert core.get("/riskler?saat=6").status_code == 503
    shutil.copy(DATA_DIR / "hava.json", weather)
    assert core.get("/riskler?saat=6").json()["hava_verisi"] == "güncel"
    weather.unlink()
    assert core.get("/riskler?saat=6").json()["hava_verisi"] == "son bilinen"


@pytest.mark.parametrize("soru", [
    "Saat 10:00'da Taşlıyamaç'tan ambulans çıkarsa hangi hastaneye gider, hangi yoldan?",
    "Tasliyamac saat 10 dört çeker",
    "K06 10.00 4x4",
])
def test_question_variants(services, soru):
    core, client, _ = services
    result = client.post("/sor", json={"soru": soru}).json()
    route = core.get("/rota?baslangic=K06&saat=10&arac=4x4").json()
    assert result["arac"] == "4x4"
    assert result["rota"] == route["yollar"]
    assert str(route["maliyet"]) in result["cevap"]


@pytest.mark.parametrize("ifade", ["ne zaman", "hangi saatte", "en erken"])
def test_ajan_cikis_plani(services, ifade):
    core, client, weather = services
    url = "/internal/cikis-plani?baslangic=K08&arac=4x4"
    assert core.get(url).status_code == 401
    body = {"soru": f"K08'den 4x4 ambulans {ifade} çıkmalı?"}
    response = client.post("/sor", json=body)
    assert response.status_code == 200
    sonuc = response.json()
    assert "06:00" in sonuc["cevap"] and "Mutki" in sonuc["cevap"] and "07:00" in sonuc["cevap"]
    assert sonuc["plan"] == core.get("/api/cikis-plani?baslangic=K08").json()
    weather.unlink()
    assert "Son bilinen" in client.post("/sor", json=body).json()["cevap"]


def test_ajan_gun_boyu_kapali(services):
    core, client, _ = services
    core.post("/api/kapatma-uygula", json={"kapatilan_yollar": ["Y19", "Y20"]})
    sonuc = client.post("/sor", json={"soru": "K08 ambulans ne zaman gidebilir?"}).json()
    assert sonuc["cevap"] == "Gün boyunca ulaşılabilir hastane yok."
    assert sonuc["rota"] == []

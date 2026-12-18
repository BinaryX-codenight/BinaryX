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
    prefix = "" if vehicle == "standart" else vehicle
    body = {"soru": f"Saat 10:00'da Taşlıyamaç'tan {prefix} ambulans hangi hastaneye gider?"}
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

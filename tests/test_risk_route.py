import json
import sqlite3
from pathlib import Path

from fastapi.testclient import TestClient

from backend.db import DATA_DIR, import_json_data, init_db
from backend.main import create_app
from backend.risk import durum_for_score, score_road
from backend.rota import en_yakin_hastane

ORNEK_TESTLER = Path(__file__).resolve().parent / "ornek_testler.json"


def _client_kur(tmp_path: Path) -> TestClient:
    db_path = tmp_path / "risk_route_test.db"
    init_db(db_path)
    import_json_data(
        db_path=db_path,
        yerlesimler_path=DATA_DIR / "yerlesimler.json",
        yollar_path=DATA_DIR / "yollar.json",
    )
    return TestClient(create_app(db_path=db_path, auto_import=False))


def test_hava_endpoint_ilce_ve_saat_verisini_dondurur(tmp_path: Path):
    client = _client_kur(tmp_path)

    response = client.get("/hava", params={"ilce": "Hizan", "saat": "05"})

    assert response.status_code == 200
    assert response.json() == {
        "zaman": "2027-01-15T05:00",
        "sicaklik_c": -12,
        "kar_cm": 42,
        "ilce": "Hizan",
        "ruzgar_kmh": 50,
    }
    assert client.get("/api/hava", params={"ilce": "Bilinmeyen", "saat": 5}).status_code == 404


def test_ornek_yol_riskleri_beklenen_skor_ve_durumu_verir(tmp_path: Path):
    client = _client_kur(tmp_path)
    examples = json.loads(ORNEK_TESTLER.read_text(encoding="utf-8"))

    for example in examples[:5]:
        response = client.get("/api/riskler", params={"saat": int(example["saat"][:2])})
        assert response.status_code == 200
        roads = {road["id"]: road for road in response.json()["yollar"]}
        road = roads[example["yol"]]
        assert road["skor"] == example["beklenen_skor"]
        assert road["durum"] == example["beklenen_durum"]


def test_manuel_kapali_ve_riskli_durumlari_korur():
    hava = {"kar_cm": 0, "ruzgar_kmh": 0, "sicaklik_c": 0}
    temel_yol = {
        "id": "Y-test",
        "tip": "asfalt",
        "en_yuksek_rakim_m": 1000,
        "durum": "acik",
    }

    kapali = score_road({**temel_yol, "durum": "kapali"}, hava)
    riskli = score_road({**temel_yol, "durum": "riskli"}, hava)

    assert kapali["skor"] == 0
    assert kapali["durum"] == "kapali"
    assert riskli["skor"] == 0
    assert riskli["durum"] == "riskli"


def test_risk_skoru_durum_esikleri():
    assert [durum_for_score(skor) for skor in (0, 2, 3, 4, 5)] == [
        "acik",
        "acik",
        "riskli",
        "riskli",
        "kapali",
    ]


def test_ornek_rota_sorgulari_beklenen_hastane_maliyet_ve_yollari_verir(tmp_path: Path):
    client = _client_kur(tmp_path)
    examples = json.loads(ORNEK_TESTLER.read_text(encoding="utf-8"))

    for example in examples[5:]:
        source = example["sorgu"].split()[0]
        response = client.get(
            "/api/rota",
            params={"baslangic": source, "arac": example["arac"], "saat": int(example["saat"][:2])},
        )

        assert response.status_code == 200
        route = response.json()
        assert route["durum"] == "bulundu"
        assert route["hedef"] == example["beklenen_hedef"]
        assert route["maliyet"] == example["beklenen_maliyet"]
        assert route["yollar"] == example["beklenen_yollar"]


def test_rota_kapali_agda_ulasilamaz_doner(tmp_path: Path):
    client = _client_kur(tmp_path)
    db_path = tmp_path / "risk_route_test.db"

    with sqlite3.connect(db_path) as conn:
        conn.execute("UPDATE yollar SET durum = 'kapali'")

    response = client.get(
        "/api/rota",
        params={"baslangic": "K06", "arac": "4x4", "saat": 7},
    )

    assert response.status_code == 200
    assert response.json()["durum"] == "ULASILAMAZ"
    assert response.json()["yollar"] == []
    assert client.get(
        "/api/rota",
        params={"baslangic": "K06", "arac": "kar motoru", "saat": 7},
    ).status_code == 400


def test_standart_arac_riskli_yoldan_kacinir_4x4_riskli_yolu_degerlendirir():
    yerlesimler = [
        {"id": "K", "hastane": False},
        {"id": "X", "hastane": False},
        {"id": "H", "hastane": True},
    ]
    yollar = [
        {"id": "YR", "baslangic": "K", "bitis": "H", "uzunluk_km": 2, "durum": "riskli"},
        {"id": "Y1", "baslangic": "K", "bitis": "X", "uzunluk_km": 1, "durum": "acik"},
        {"id": "Y2", "baslangic": "X", "bitis": "H", "uzunluk_km": 3, "durum": "acik"},
    ]

    standard = en_yakin_hastane("K", yerlesimler, yollar, "standart")
    four_wheel_drive = en_yakin_hastane("K", yerlesimler, yollar, "4x4")

    assert standard["yollar"] == ["Y1", "Y2"]
    assert standard["maliyet"] == 4
    assert four_wheel_drive["yollar"] == ["YR"]
    assert four_wheel_drive["maliyet"] == 3

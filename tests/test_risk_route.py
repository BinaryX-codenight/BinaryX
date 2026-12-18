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
        response = client.get("/api/riskler", params={"kural": "m2", "saat": int(example["saat"][:2])})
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
            params={"kural": "m2", "baslangic": source, "arac": example["arac"], "saat": int(example["saat"][:2])},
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


def test_s4_sinirlar():
    def skor(hour, height=1800, temp=0, surface="asfalt"):
        road = dict(tip=surface, en_yuksek_rakim_m=height, durum="acik")
        weather = dict(zaman=f"2027-01-15T{hour:02d}:00", sicaklik_c=temp,
                       kar_cm=0, ruzgar_kmh=0)
        return score_road(road, weather)["skor"]

    assert [skor(h) for h in (21, 22, 0, 5, 6)] == [1, 2, 2, 2, 1]
    assert skor(22, 1799) == 0
    assert skor(12, 1799, 0, "toprak") == 2
    assert skor(12, 1799, 0.1, "toprak") == 3
    assert skor(22, 1800, 1, "toprak") == 5
    assert skor(12, 1799, 1) == 0


def test_s4_sorgular(tmp_path):
    client = _client_kur(tmp_path)
    for source, hour, target, cost, roads in [
        ("K15", 5, None, None, []),
        ("K15", 6, "GUR", 19.5, ["Y29", "Y28"]),
        ("K10", 1, "AHL", 30, ["Y24", "Y23"]),
        ("K12", 23, "ADC", 25, ["Y26", "Y25"]),
    ]:
        params = dict(baslangic=source, saat=hour, arac="4x4")
        route = client.get("/rota", params=params).json()
        assert (route["hedef"], route["maliyet"], route["yollar"]) == (target, cost, roads)
    roads = client.get("/riskler?saat=12").json()["yollar"]
    road = next(r for r in roads if r["id"] == "Y22")
    assert (road["skor"], road["durum"]) == (5, "kapali")


def test_no_route_through_closed_edge():
    places = [{"id": "A", "hastane": False}, {"id": "B", "hastane": True}]
    roads = [dict(id="Y", baslangic="B", bitis="A", durum="kapali", uzunluk_km=1)]
    result = en_yakin_hastane("A", places, roads, "4x4")
    assert result["durum"] == "ULASILAMAZ"
    assert result["maliyet"] is None and result["yollar"] == []


def test_shortest_cost_beats_direct_road():
    places = [dict(id=k, hastane=k == "H") for k in "ABH"]
    roads = [dict(id="Y1", baslangic="A", bitis="H", durum="riskli", uzunluk_km=5),
             dict(id="Y2", baslangic="B", bitis="A", durum="acik", uzunluk_km=3),
             dict(id="Y3", baslangic="B", bitis="H", durum="acik", uzunluk_km=3)]
    route = en_yakin_hastane("A", places, roads, "4x4")
    assert route["maliyet"] == 6 and route["yollar"] == ["Y2", "Y3"]


def test_weather_thresholds():
    road = dict(tip="asfalt", en_yuksek_rakim_m=1799, durum="acik")
    def score(snow=0, wind=0, temperature=0):
        return score_road(road, dict(kar_cm=snow, ruzgar_kmh=wind, sicaklik_c=temperature))["skor"]
    assert [score(n) for n in (9, 10, 29, 30, 49, 50)] == [0, 1, 1, 2, 2, 3]
    assert [score(wind=n) for n in (39, 40, 59, 60)] == [0, 1, 1, 2]
    assert [score(temperature=n) for n in (-9, -10)] == [0, 1]


def test_access_tracks_hour(tmp_path):
    client = _client_kur(tmp_path)
    for hour, blocked in [(5, True), (6, False)]:
        rows = client.get(f"/api/erisim-analizi?saat={hour}").json()["ulasilamayan_koyler"]
        assert ("K15" in {row["id"] for row in rows}) == blocked


def test_cikis_plani_k08():
    from backend.risk import load_weather_index
    from backend.rota import cikis_plani

    data = json.loads((DATA_DIR / "yerlesimler.json").read_text(encoding="utf-8"))
    yerler = data["merkezler"] + [dict(k, hastane=False) for k in data["koyler"]]
    yollar = json.loads((DATA_DIR / "yollar.json").read_text(encoding="utf-8"))
    hava = load_weather_index(DATA_DIR / "hava.json")
    plan = cikis_plani("K08", yerler, yollar, hava, "4x4")
    saatler = plan["saatler"]
    assert [r["saat"] for r in saatler] == list(range(24))
    assert saatler[5]["durum"] == "ULASILAMAZ"
    assert saatler[5]["kapali_yollar"] == ["Y19", "Y20"]
    assert saatler[5]["riskli_yollar"] == []
    for saat, maliyet, rota in [(6, 33, ["Y20"]), (7, 29, ["Y19", "Y18", "Y17"])]:
        row = saatler[saat]
        assert (row["hedef"], row["maliyet"], row["yollar"]) == ("MUT", maliyet, rota)
    assert saatler[7]["riskli_yollar"] == ["Y19", "Y20"]
    assert plan["en_erken_ulasilabilir_saat"] == 6
    assert plan["en_ucuz"] == dict(saat=7, maliyet=29, hedef="MUT", yollar=["Y19", "Y18", "Y17"])
    kapali = cikis_plani("K08", yerler, [dict(y, durum="kapali") for y in yollar], hava, "4x4")
    assert kapali["en_ucuz"] is None and kapali["en_erken_ulasilabilir_saat"] is None


def test_kureme_siralama_ve_veri_butunlugu():
    from backend.rota import kureme_onceligi

    yerler = [dict(id="H", tur="merkez", hastane=True)]
    yerler += [dict(id=k, tur="koy", hastane=False, nufus=n)
               for k, n in [("A", 70), ("B", 100), ("C", 70), ("D", 0)]]
    yollar = [dict(id="Y" + k, baslangic=k, bitis="H", uzunluk_km=3, durum="kapali")
              for k in "DCBA"]
    durum = kureme_onceligi(yerler, yollar, "4x4")
    assert durum["izole_nufus"] == 240
    assert [o["yol_id"] for o in durum["oneriler"]] == ["YB", "YA", "YC", "YD"]
    assert durum["oneriler"][0] == dict(yol_id="YB", kurtarilan_koyler=["B"], kurtarilan_nufus=100)
    assert all(y["durum"] == "kapali" for y in yollar)

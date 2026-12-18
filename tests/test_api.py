import json
from pathlib import Path

from fastapi.testclient import TestClient

from backend.db import import_json_data, init_db
from backend.main import create_app


def _ornek_veri_olustur(data_dir: Path) -> tuple[Path, Path]:
    yerlesimler = {
        "merkezler": [
            {
                "id": "M01",
                "ad": "Bitlis Merkez",
                "ilce": "Merkez",
                "rakim_m": 1545,
                "lat": 38.4006,
                "lon": 42.1095,
                "hastane": True,
                "nufus": 52000,
            },
            {
                "id": "M02",
                "ad": "Tatvan",
                "ilce": "Tatvan",
                "rakim_m": 1650,
                "lat": 38.4917,
                "lon": 42.2814,
                "hastane": True,
                "nufus": 78000,
            },
        ],
        "koyler": [
            {
                "id": "K01",
                "ad": "Yolalan",
                "ilce": "Merkez",
                "rakim_m": 1820,
                "lat": 38.35,
                "lon": 42.05,
                "nufus": 640,
            },
            {
                "id": "K02",
                "ad": "Kavakbasi",
                "ilce": "Tatvan",
                "rakim_m": 1710,
                "lat": 38.45,
                "lon": 42.20,
                "nufus": 920,
            },
        ],
    }
    yollar = [
        {
            "id": "Y01",
            "baslangic": "M01",
            "bitis": "K01",
            "uzunluk_km": 18.5,
            "tip": "asfalt",
            "en_yuksek_rakim_m": 1900,
            "hava_bolgesi": "Merkez",
            "durum": "acik",
        },
        {
            "id": "Y02",
            "baslangic": "K01",
            "bitis": "K02",
            "uzunluk_km": 12.0,
            "tip": "toprak",
            "en_yuksek_rakim_m": 2050,
            "hava_bolgesi": "Tatvan",
            "durum": "riskli",
        },
        {
            "id": "Y03",
            "baslangic": "K02",
            "bitis": "M02",
            "uzunluk_km": 9.4,
            "tip": "stabilize",
            "en_yuksek_rakim_m": 1750,
            "hava_bolgesi": "Tatvan",
            "durum": "kapali",
        },
    ]

    yer_path = data_dir / "yerlesimler.json"
    yol_path = data_dir / "yollar.json"
    yer_path.write_text(json.dumps(yerlesimler), encoding="utf-8")
    yol_path.write_text(json.dumps(yollar), encoding="utf-8")
    return yer_path, yol_path


def _client_kur(tmp_path: Path) -> TestClient:
    db_path = tmp_path / "test.db"
    yer_path, yol_path = _ornek_veri_olustur(tmp_path)
    init_db(db_path)
    import_json_data(db_path, yerlesimler_path=yer_path, yollar_path=yol_path)
    app = create_app(db_path=db_path, auto_import=False)
    return TestClient(app)


def test_yerlesim_filtre_ve_siralama(tmp_path: Path):
    client = _client_kur(tmp_path)

    res = client.get("/api/yerlesimler", params={"ilce": "Merkez", "sirala": "rakim_m", "yon": "desc"})
    assert res.status_code == 200
    data = res.json()
    assert [x["id"] for x in data] == ["K01", "M01"]

    res_nufus = client.get("/api/yerlesimler", params={"sirala": "nufus", "yon": "asc"})
    assert res_nufus.status_code == 200
    assert [x["id"] for x in res_nufus.json()] == ["K01", "K02", "M01", "M02"]


def test_yerlesim_detay_ve_komsular(tmp_path: Path):
    client = _client_kur(tmp_path)

    res = client.get("/api/yerlesimler/K01")
    assert res.status_code == 200
    body = res.json()
    assert len(body["bagli_yollar"]) == 2
    komsu_idler = {k["yerlesim"]["id"] for k in body["komsular"]}
    assert komsu_idler == {"M01", "K02"}

    assert client.get("/api/yerlesimler/YOK99").status_code == 404


def test_yol_filtreleme(tmp_path: Path):
    client = _client_kur(tmp_path)

    res = client.get("/api/yollar", params={"durum": "kapali", "tip": "stabilize", "hava_bolgesi": "Tatvan"})
    assert res.status_code == 200
    assert [y["id"] for y in res.json()] == ["Y03"]

    assert client.get("/api/yollar", params={"durum": "bozuk"}).status_code == 400


def test_yol_durumu_guncelleme_ve_gecmis(tmp_path: Path):
    client = _client_kur(tmp_path)

    # Olmayan yol -> 404
    res_404 = client.patch(
        "/api/yollar/Y999/durum",
        json={"yeni_durum": "kapali", "kim": "Ali", "gerekce": "Test"},
    )
    assert res_404.status_code == 404

    # Gecersiz durum -> 400
    res_400 = client.patch(
        "/api/yollar/Y01/durum",
        json={"yeni_durum": "buzlu", "kim": "Ali", "gerekce": "Test"},
    )
    assert res_400.status_code == 400

    # Gecerli guncelleme -> 200 ve gecmise yazilir
    res_ok = client.patch(
        "/api/yollar/Y01/durum",
        json={"yeni_durum": "riskli", "kim": "Operator Ayse", "gerekce": "Kar yagisi basladi"},
    )
    assert res_ok.status_code == 200
    payload = res_ok.json()
    assert payload["yol"]["durum"] == "riskli"
    assert payload["gecmis_kaydi"]["eski_durum"] == "acik"
    assert payload["gecmis_kaydi"]["yeni_durum"] == "riskli"
    assert payload["gecmis_kaydi"]["kim"] == "Operator Ayse"
    assert payload["gecmis_kaydi"]["gerekce"] == "Kar yagisi basladi"

    gecmis_res = client.get("/api/yollar/Y01/gecmis")
    assert gecmis_res.status_code == 200
    assert len(gecmis_res.json()) == 1


def test_kapatma_uygula_ve_erisim_analizi(tmp_path: Path):
    client = _client_kur(tmp_path)

    # Baslangicta Y03 (K02-M02) kapali ama M01-K01-K02 uzerinden K02 hastaneye ulasabilir
    analiz_ilk = client.get("/api/erisim-analizi").json()
    assert analiz_ilk["ulasilamayan_koy_sayisi"] == 0

    # Y01 (M01-K01) kapatilirsa K01 ve K02'nin hastaneye erisimi kesilir
    res = client.post(
        "/api/kapatma-uygula",
        json={
            "kapatilan_yollar": ["Y01"],
            "kaynak": "AKOM Test",
            "not": "Firtina nedeniyle kapali",
            "yayin_zamani": "2027-01-15T21:30",
        },
    )
    assert res.status_code == 200
    assert len(res.json()["guncellenenler"]) == 1

    analiz_son = client.get("/api/erisim-analizi").json()
    assert {k["id"] for k in analiz_son["ulasilamayan_koyler"]} == {"K01", "K02"}
    assert analiz_son["ulasilamayan_toplam_nufus"] == 640 + 920


def test_yol_durumlarini_sifirla(tmp_path: Path):
    client = _client_kur(tmp_path)

    # Y27'yi once kapali yap (yollar.json icinde riskli), sonra sifirla
    res_guncel = client.patch(
        "/api/yollar/Y01/durum",
        json={"yeni_durum": "kapali", "kim": "Operator", "gerekce": "Tipi"},
    )
    assert res_guncel.status_code == 200

    # Sifirlama fonksiyonu gercek data/yollar.json'a gore calistigi icin tekil Y01'i sifirlayalim
    res_sifirla = client.post("/api/yollar/sifirla", json={"yol_idleri": ["Y01"]})
    assert res_sifirla.status_code == 200
    assert res_sifirla.json()["sifirlanan_sayisi"] == 1
    assert client.get("/api/yollar/Y01").json()["durum"] == "acik"
    assert len(client.get("/api/yollar/Y01/gecmis").json()) == 2


def test_invalid_import_preserves_database(tmp_path):
    db = tmp_path / "import.db"
    init_db(db)
    places, roads = _ornek_veri_olustur(tmp_path)
    assert import_json_data(db, places, roads)["imported"]
    original = db.read_bytes()
    data = json.loads(places.read_text(encoding="utf-8"))
    del data["koyler"][0]["ilce"]
    places.write_text(json.dumps(data), encoding="utf-8")
    rows = json.loads(roads.read_text(encoding="utf-8"))
    rows[0]["bitis"] = "unknown"
    rows[1]["uzunluk_km"] = 0
    roads.write_text(json.dumps(rows), encoding="utf-8")
    result = import_json_data(db, places, roads, force=True)
    assert not result["imported"]
    assert {"K01", "Y01", "Y02"} <= {item["id"] for item in result["hatalar"]}
    roads.write_text("[", encoding="utf-8")
    assert not import_json_data(db, places, roads, force=True)["imported"]
    assert db.read_bytes() == original


def test_operator_history_survives_restart(tmp_path):
    db = tmp_path / "roads.db"
    first = TestClient(create_app(db))
    data = dict(kim="Yetkili", gerekce="Tipi", yeni_durum="kapali")
    assert first.patch("/api/yollar/Y01/durum", json=data).status_code == 200
    with TestClient(create_app(db)) as second:
        road = second.get("/api/yollar/Y01").json()
        assert road["durum"] == "kapali"
        assert road["gecmis"][0]["gerekce"] == "Tipi"
        assert road["gecmis"][0]["ne_zaman"]


def test_turkish_case_filters(tmp_path):
    client = TestClient(create_app(tmp_path / "test.db"))
    for path in ("/api/yerlesimler?ilce=", "/api/yollar?hava_bolgesi="):
        assert client.get(path + "GÜROYMAK").json() == client.get(path + "Güroymak").json() != []


def test_form_errors_do_not_echo_values(tmp_path):
    client = _client_kur(tmp_path)
    data = {"kim": ["private-example"], "gerekce": "Tipi", "yeni_durum": "kapali"}
    response = client.patch("/api/yollar/Y01/durum", json=data)
    assert response.status_code == 400
    assert "private-example" not in response.text
    assert response.json()["errors"][0]["loc"][-1] == "kim"
    assert client.get("/api/yollar/Y01/gecmis").json() == []


def test_frontend_security_and_assets(tmp_path):
    client = _client_kur(tmp_path)
    response = client.get("/")
    assert "object-src 'none'" in response.headers["content-security-policy"]
    assert response.headers["x-content-type-options"] == "nosniff"
    assert client.get("/static/operasyon.js").status_code == 200


def test_bonus_uclari(tmp_path):
    client = TestClient(create_app(tmp_path / "bonus.db"))
    plan = client.get("/api/cikis-plani?baslangic=K08&arac=4x4")
    assert plan.status_code == 200 and len(plan.json()["saatler"]) == 24
    assert client.get("/api/cikis-plani?baslangic=K99").status_code == 404
    assert client.get("/api/cikis-plani?baslangic=K08&arac=kar%20motoru").status_code == 400
    once = client.get("/api/yollar").json()
    cevap = client.get("/api/kureme-onceligi?saat=5")
    assert cevap.status_code == 200
    oneriler = cevap.json()["oneriler"]
    assert oneriler and oneriler == sorted(oneriler, key=lambda o: (-o["kurtarilan_nufus"], o["yol_id"]))
    assert client.get("/api/yollar").json() == once
    for yol in ("/api/kureme-onceligi", "/api/erisim-analizi"):
        for hata in ("saat=24", "saat=-1", "saat=5&arac=yanlis"):
            assert client.get(yol + "?" + hata).status_code == 400


def test_erisim_arac_ve_eski_sema(tmp_path):
    client = TestClient(create_app(tmp_path / "bonus.db"))
    eski = client.get("/api/erisim-analizi").json()
    assert set(eski) == {"ulasabilen_koy_sayisi", "ulasilamayan_koy_sayisi",
                         "ulasilamayan_koyler", "ulasilamayan_toplam_nufus"}
    assert client.get("/api/erisim-analizi?arac=standart").json() == eski
    for arac in ("4x4", "standart"):
        durum = client.get(f"/api/erisim-analizi?saat=6&arac={arac}").json()
        assert (durum["saat"], durum["arac"]) == (6, arac)
        assert ("K08" in {k["id"] for k in durum["ulasilamayan_koyler"]}) == (arac == "standart")


def test_operator_yazma_korumasi(tmp_path, monkeypatch):
    monkeypatch.setenv("OPERATOR_KEY", "k")
    client = _client_kur(tmp_path)
    yol = "/api/yollar/Y01/durum"
    veri = dict(kim="Operatör", gerekce="Yoğun kar", yeni_durum="kapali")
    for metot, adres in [("PATCH", yol), ("PUT", yol), ("POST", "/api/kapatma-uygula"),
                         ("POST", "/api/yollar/sifirla"), ("POST", "/api/ice-aktar")]:
        for headers in ({}, {"X-Operator-Key": "yanlis"}):
            cevap = client.request(metot, adres, headers=headers, json=veri)
            assert cevap.status_code == 401
            assert cevap.json() == {"detail": "Operatör anahtarı gerekli."}
    assert client.get("/api/yollar/Y01/gecmis").json() == []
    assert client.patch(yol, json=veri, headers={"X-Operator-Key": "k"}).status_code == 200
    assert len(client.get("/api/yollar/Y01/gecmis").json()) == 1
    monkeypatch.delenv("OPERATOR_KEY")
    assert client.patch(yol, json={**veri, "yeni_durum": "acik"}).status_code == 200


def test_eksik_veritabani_klasoru(tmp_path):
    db = tmp_path / "eksik" / "veritabani" / "kis_kalkani.db"
    init_db(db)
    assert db.is_file()


def test_yogunluk_onerisi_ve_kapanma(tmp_path):
    client = TestClient(create_app(tmp_path / "hastane.db"))
    url = "/api/hastane-onerisi?baslangic=K15&arac=4x4&saat="
    once = client.get("/rota?baslangic=K15&arac=4x4&saat=7").json()
    veri = client.get(url + "7").json()
    assert veri["normal"]["yollar"] == once["yollar"] == ["Y29", "Y28"]
    assert veri["normal"]["trafik"] == 84.6
    assert veri["normal"]["doluluk"] == 94
    assert veri["oneri"]["hedef"] == "M"
    assert veri["oneri"]["yollar"] == ["Y30", "Y13"]
    assert veri["oneri"]["puan"] < veri["normal"]["puan"]
    assert client.get(url + "12").json()["oneri"] is None
    assert client.get(url + "5").json()["normal"]["durum"] == "ULASILAMAZ"
    assert client.get(url + "24").status_code == 400
    assert client.get(url.replace("K15", "K99") + "7").status_code == 404
    assert client.get(url.replace("4x4", "yanlis") + "7").status_code == 400
    assert client.get(url.replace("4x4", "standart") + "7").json()["oneri"] is None
    assert client.patch("/api/yollar/Y30/durum", json=dict(
        kim="Test", gerekce="Tipi", yeni_durum="kapali")).status_code == 200
    son = client.get(url + "7").json()
    assert son["oneri"] is None
    assert all("Y30" not in r["yollar"] for r in son["secenekler"])


def test_eksik_yogunluk_normal_rotayi_korur(tmp_path, monkeypatch):
    client = TestClient(create_app(tmp_path / "eksik.db"))
    monkeypatch.setattr("backend.main.DATA_DIR", tmp_path)
    for icerik in ["{", "{}", '{"hastaneler":{"GUR":-20},"yollar":{"Y29":110}}']:
        (tmp_path / "yogunluk.json").write_text(icerik, encoding="utf-8")
        veri = client.get("/api/hastane-onerisi?baslangic=K15&saat=7").json()
        assert veri["normal"]["hedef"] == "GUR"
        assert veri["normal"]["puan"] is None and veri["oneri"] is None

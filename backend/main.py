from contextlib import asynccontextmanager
from datetime import datetime, timezone
import json
from pathlib import Path
from typing import Literal, Optional
from threading import Lock

from fastapi import Depends, Body, FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from backend.db import (
    DATA_DIR,
    DEFAULT_DB_PATH,
    apply_closure_list,
    get_connection,
    import_json_data,
    init_db,
    reset_road_statuses,
)
from backend.models import (
    GECERLI_DURUMLAR,
    GECERLI_SIRALAMA_ALANLARI,
    GECERLI_TIPLER,
    DurumGuncelleIstek,
)
from backend.risk import load_weather_index, score_roads, weather_for
from backend.service import authenticate, operator_dogrula
from backend.rota import ARAC_TIPLERI, hastane_onerisi, cikis_plani, en_yakin_hastane, izole_koyler, kureme_onceligi

FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"


def _row_to_yerlesim(row) -> dict:
    return {
        "id": row["id"],
        "ad": row["ad"],
        "ilce": row["ilce"],
        "tur": row["tur"],
        "rakim_m": row["rakim_m"],
        "lat": row["lat"],
        "lon": row["lon"],
        "hastane": bool(row["hastane"]),
        "nufus": row["nufus"],
    }


def create_app(
    db_path: Path = DEFAULT_DB_PATH,
    auto_import: bool = True,
    hava_path: Path = DATA_DIR / "hava.json",
) -> FastAPI:
    """FastAPI uygulamasini olusturur ve tum REST endpoint'lerini baglar."""

    try:
        hava_index = load_weather_index(hava_path)
    except (OSError, ValueError, OverflowError):
        hava_index = {}
    last_good = {}
    weather_lock = Lock()

    def weather_snapshot(roads, hour):
        """Tek okuma ile istenen saatleri alır, eksik saatlerde son sağlam veriyi kullanır."""
        saatler = range(24) if hour is None else [hour]
        bolgeler = {y["hava_bolgesi"] for y in roads}
        with weather_lock:
            try:
                index = load_weather_index(hava_path)
            except (OSError, ValueError, OverflowError):
                index = {}
            kaynak = "güncel"
            sonuc = {}
            for saat in saatler:
                veri = index
                if not veri or any(weather_for(veri, b, saat) is None for b in bolgeler):
                    veri = last_good.get(saat, hava_index)
                    kaynak = "son bilinen"
                if not veri or any(weather_for(veri, b, saat) is None for b in bolgeler):
                    raise HTTPException(503, f"{saat:02d}:00 için hava verisi yok.")
                last_good[saat] = {k: v for k, v in veri.items() if k[1] == saat}
                sonuc.update(last_good[saat])
        return sonuc, kaynak

    # Uygulama olusturulurken tablolar kurulur ve data/ altindaki JSON dosyalari ice aktarilir
    init_db(db_path)
    if auto_import:
        import_json_data(db_path)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        init_db(db_path)
        if auto_import:
            import_json_data(db_path)
        yield

    app = FastAPI(
        title="Kis Kalkani API",
        description="Bitlis koyleri ve yollari icin kis ulasim karar destek sistemi API'si",
        version="1.0.0",
        lifespan=lifespan,
    )

    # FastAPI normalde hatali isteklerde 422 doner; ister 1.7 icin bunu 400 Bad Request'e ceviriyoruz
    @app.exception_handler(RequestValidationError)
    async def validation_error_handler(_request: Request, exc: RequestValidationError):
        # Do not reflect raw form values or binary request bodies in error responses.
        errors = [{k: error[k] for k in ("loc", "msg", "type")} for error in exc.errors()]
        return JSONResponse(
            status_code=400,
            content={"detail": "Gecersiz istek verisi.", "errors": errors},
        )

    @app.middleware("http")
    async def no_cache_frontend(request: Request, call_next):
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        if request.url.path == "/":
            response.headers["Content-Security-Policy"] = (
                "script-src 'self' https://unpkg.com; worker-src 'self' blob:; "
                "object-src 'none'; base-uri 'none'; form-action 'self'"
            )
        if request.url.path == "/" or request.url.path.startswith("/static/"):
            response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate"
        return response

    @app.get("/health")
    @app.get("/api/saglik")
    def saglik_kontrolu():
        with get_connection(db_path) as conn:
            yerlesim_sayisi = conn.execute("SELECT COUNT(*) FROM yerlesimler").fetchone()[0]
            yol_sayisi = conn.execute("SELECT COUNT(*) FROM yollar").fetchone()[0]
            gecmis_sayisi = conn.execute("SELECT COUNT(*) FROM yol_durum_gecmisi").fetchone()[0]
        return {
            "durum": "ok",
            "yerlesim_sayisi": yerlesim_sayisi,
            "yol_sayisi": yol_sayisi,
            "gecmis_sayisi": gecmis_sayisi,
        }

    @app.post("/api/ice-aktar", dependencies=[Depends(operator_dogrula)])
    def json_ice_aktar(force: bool = False):
        init_db(db_path)
        return import_json_data(db_path, force=force)

    @app.post("/api/kapatma-uygula", dependencies=[Depends(operator_dogrula)])
    def kapatma_uygula(kapatma_data: Optional[dict] = Body(default=None)):
        """Toplu kapatma JSON verisini uygular; govde bos ise data/S1_kapatma_listesi.json kullanir."""
        if kapatma_data is None:
            dosya = DATA_DIR / "S1_kapatma_listesi.json"
            if not dosya.exists():
                raise HTTPException(status_code=404, detail="S1_kapatma_listesi.json bulunamadi.")
            kapatma_data = json.loads(dosya.read_text(encoding="utf-8"))

        if not isinstance(kapatma_data.get("kapatilan_yollar"), list) or not all(isinstance(i, str) for i in kapatma_data["kapatilan_yollar"]):
            raise HTTPException(status_code=400, detail="Gecersiz kapatma verisi: 'kapatilan_yollar' listesi gerekli.")

        sonuc = apply_closure_list(
            kapatma_data=kapatma_data,
            db_path=db_path,
            zaman_iso=datetime.now(timezone.utc).isoformat(),
        )
        return sonuc

    @app.post("/api/yollar/sifirla", dependencies=[Depends(operator_dogrula)])
    def yol_durumlarini_sifirla(istek: Optional[dict] = Body(default=None)):
        """Degistirilmis yol durumlarini yollar.json'daki baslangic durumlarina geri alir."""
        istek = istek or {}
        yol_idleri = istek.get("yol_idleri")
        if yol_idleri is not None and (not isinstance(yol_idleri, list) or not all(isinstance(i, str) for i in yol_idleri)):
            raise HTTPException(status_code=400, detail="'yol_idleri' liste olmalidir.")

        kim = str(istek.get("kim") or "Operatör").strip()
        gerekce = str(istek.get("gerekce") or "Başlangıç yol durumuna sıfırlandı").strip()
        if not kim or not gerekce:
            raise HTTPException(status_code=400, detail="'kim' ve 'gerekce' alanlari bos olamaz.")

        try:
            return reset_road_statuses(
                db_path=db_path,
                yol_idleri=yol_idleri,
                kim=kim,
                gerekce=gerekce,
                zaman_iso=datetime.now(timezone.utc).isoformat(),
            )
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc))

    def ulasim_verisi(arac):
        """Sorgu için yerleşim ve yolları tutarlı sırada okur."""
        if arac not in ARAC_TIPLERI:
            raise HTTPException(400, "Araç standart veya 4x4 olmalı.")
        with get_connection(db_path) as conn:
            conn.execute("BEGIN")
            yerler = [_row_to_yerlesim(r) for r in conn.execute("SELECT * FROM yerlesimler ORDER BY id")]
            yollar = [dict(r) for r in conn.execute("SELECT * FROM yollar ORDER BY id")]
        return yerler, yollar

    @app.get("/api/hastane-onerisi")
    def hastane_karsilastir(baslangic: str, saat: int = Query(ge=0, le=23), arac: str = "4x4"):
        """Seçilen saat için yol, trafik ve hastane yükünü birlikte gösterir."""
        yerler, yollar = ulasim_verisi(arac)
        if not any(y["id"] == baslangic for y in yerler):
            raise HTTPException(404, "Yerleşim bulunamadı.")
        index, kaynak = weather_snapshot(yollar, saat)
        skorlar = score_roads(yollar, index, saat)
        try:
            veri = json.loads((DATA_DIR / "yogunluk.json").read_text(encoding="utf-8-sig"))
            saatlik = veri.get("saatler", {}).get(str(saat), {})
            doluluk = {**veri["hastaneler"], **saatlik.get("hastaneler", {})}
            trafik = {**veri["yollar"], **saatlik.get("yollar", {})}
        except (OSError, ValueError, TypeError, AttributeError, KeyError):
            doluluk, trafik = {}, {}
        return {"saat": saat, "hava_verisi": kaynak, "veri_turu": "simülasyon",
                **hastane_onerisi(baslangic, yerler, skorlar, arac, doluluk, trafik)}

    @app.get("/api/cikis-plani")
    @app.get("/internal/cikis-plani", dependencies=[Depends(authenticate)])
    def gunluk_cikis_plani(baslangic: str = Query(min_length=1), arac: str = "4x4"):
        """Günün 24 tam saatini aynı hava dosyasından karşılaştırır."""
        yerler, yollar = ulasim_verisi(arac)
        if not any(y["id"] == baslangic for y in yerler):
            raise HTTPException(404, "Yerleşim bulunamadı.")
        gun, kaynak = weather_snapshot(yollar, None)
        return {**cikis_plani(baslangic, yerler, yollar, gun, arac), "hava_verisi": kaynak}

    @app.get("/api/kureme-onceligi")
    def kar_kureme_onceligi(saat: int = Query(ge=0, le=23), arac: str = "4x4"):
        """Küreme senaryolarını veritabanına yazmadan sıralar."""
        yerler, yollar = ulasim_verisi(arac)
        index, _ = weather_snapshot(yollar, saat)
        return {"saat": saat, **kureme_onceligi(yerler, score_roads(yollar, index, saat), arac)}

    @app.get("/api/erisim-analizi")
    def hastane_erisim_analizi(saat: Optional[int] = Query(None, ge=0, le=23), arac: str = "4x4"):
        """Saat yoksa eski manuel erişim hesabını korur."""
        yerler, yollar = ulasim_verisi(arac)
        if saat is not None:
            index, _ = weather_snapshot(yollar, saat)
            yollar = score_roads(yollar, index, saat)
        ulasilamayan = izole_koyler(yerler, yollar, arac if saat is not None else "4x4")
        return {
            **({"saat": saat, "arac": arac} if saat is not None else {}),
            "ulasabilen_koy_sayisi": sum(y["tur"] == "koy" for y in yerler) - len(ulasilamayan),
            "ulasilamayan_koy_sayisi": len(ulasilamayan),
            "ulasilamayan_koyler": ulasilamayan,
            "ulasilamayan_toplam_nufus": sum(k["nufus"] or 0 for k in ulasilamayan),
        }

    @app.get("/hava")
    @app.get("/api/hava")
    def hava_bilgisi(ilce: str = Query(min_length=1), saat: int = Query(ge=0, le=23)):
        with get_connection(db_path) as conn:
            roads = conn.execute("SELECT DISTINCT hava_bolgesi FROM yollar").fetchall()
        index, _ = weather_snapshot(roads, saat)
        kayit = weather_for(index, ilce, saat)
        if kayit is None:
            raise HTTPException(status_code=404, detail=f"{ilce} icin {saat:02d}:00 hava verisi bulunamadi.")
        return kayit

    @app.get("/riskler")
    @app.get("/api/riskler")
    def yol_riskleri(saat: int = Query(default=7, ge=0, le=23), kural: Literal["m2", "s4"] = "s4"):
        with get_connection(db_path) as conn:
            yollar = [dict(row) for row in conn.execute("SELECT * FROM yollar ORDER BY id ASC").fetchall()]
        index, source = weather_snapshot(yollar, saat)
        scored = score_roads(yollar, index, saat, s4=kural == "s4")
        return {"saat": f"{saat:02d}", "yollar": scored, "hava_verisi": source}

    @app.get("/rota")
    @app.get("/api/rota")
    def guvenli_rota(
        baslangic: str = Query(min_length=1),
        arac: str = Query(),
        saat: int = Query(ge=0, le=23),
        kural: Literal["m2", "s4"] = "s4",
    ):
        with get_connection(db_path) as conn:
            yerlesimler = [_row_to_yerlesim(row) for row in conn.execute("SELECT * FROM yerlesimler").fetchall()]
            yollar = [dict(row) for row in conn.execute("SELECT * FROM yollar ORDER BY id ASC").fetchall()]

        if not any(yerlesim["id"] == baslangic for yerlesim in yerlesimler):
            raise HTTPException(status_code=404, detail=f"Yerlesim bulunamadi: {baslangic}")

        index, source = weather_snapshot(yollar, saat)
        riskli_yollar = score_roads(yollar, index, saat, s4=kural == "s4")
        try:
            sonuc = en_yakin_hastane(baslangic, yerlesimler, riskli_yollar, arac)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return {**sonuc, "hava_verisi": source, "saat": f"{saat:02d}"}

    @app.get("/internal/yerlesimler", dependencies=[Depends(authenticate)])
    def ajan_yerlesimler():
        with get_connection(db_path) as conn:
            return [dict(r) for r in conn.execute("SELECT id, ad FROM yerlesimler")]

    @app.get("/internal/karar", dependencies=[Depends(authenticate)])
    def karar(baslangic: str, arac: str, saat: int = Query(ge=0, le=23)):
        with get_connection(db_path) as conn:
            places = [dict(r) for r in conn.execute("SELECT * FROM yerlesimler")]
            roads = [dict(r) for r in conn.execute("""
                SELECT y.*, (SELECT g.gerekce FROM yol_durum_gecmisi g
                    WHERE g.yol_id=y.id ORDER BY g.id DESC LIMIT 1) AS manuel_gerekce
                FROM yollar y ORDER BY y.id
            """)]
        names = {p["id"]: p["ad"] for p in places}
        if baslangic not in names:
            raise HTTPException(404, "Yerleşim bulunamadı.")

        index, source = weather_snapshot(roads, saat)
        scored = score_roads(roads, index, saat)
        try:
            route = en_yakin_hastane(baslangic, places, scored, arac)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc

        # Ulaşılamayan hedeflerde erişilebilir bölgenin sınırını göster.
        nodes = set(route["yerlesimler"])
        if route["hedef"] is None:
            while True:
                size = len(nodes)
                for road in scored:
                    ends = {road["baslangic"], road["bitis"]}
                    if ends & nodes and (road["durum"] == "acik" or
                                         (arac == "4x4" and road["durum"] == "riskli")):
                        nodes.update(ends)
                if len(nodes) == size:
                    break
        relevant = [
            r for r in scored if r["id"] in route["yollar"] or
            (r["durum"] != "acik" and {r["baslangic"], r["bitis"]} & nodes)
        ]
        return {**route, "hastane": names.get(route["hedef"]),
                "hava_verisi": source, "riskler": relevant}

    @app.get("/api/yerlesimler")
    def yerlesim_listesi(
        ilce: Optional[str] = Query(default=None),
        sirala: str = Query(default="ad"),
        yon: str = Query(default="asc"),
    ):
        if sirala not in GECERLI_SIRALAMA_ALANLARI:
            raise HTTPException(
                status_code=400,
                detail=f"Gecersiz siralama alani: {sirala}. Geceri degerler: {', '.join(GECERLI_SIRALAMA_ALANLARI)}",
            )
        yon_temiz = yon.lower()
        if yon_temiz not in ("asc", "desc"):
            raise HTTPException(status_code=400, detail="yon parametresi 'asc' veya 'desc' olmalidir.")

        sql = "SELECT * FROM yerlesimler"
        params = []
        if ilce:
            sql += " WHERE ilce_anahtari(ilce) = ilce_anahtari(?)"
            params.append(ilce.strip())

        # Ilce merkezlerinde nufus alani null oldugu icin siralamada koylerden sonra gelmesini sagliyoruz
        yon_sql = "ASC" if yon_temiz == "asc" else "DESC"
        if sirala == "nufus":
            sql += f" ORDER BY (nufus IS NULL) ASC, nufus {yon_sql}, ad ASC"
        else:
            sql += f" ORDER BY {sirala} {yon_sql}, ad ASC"

        with get_connection(db_path) as conn:
            rows = conn.execute(sql, params).fetchall()
        return [_row_to_yerlesim(r) for r in rows]

    @app.get("/api/yerlesimler/{yerlesim_id}")
    def yerlesim_detay(yerlesim_id: str):
        with get_connection(db_path) as conn:
            row = conn.execute("SELECT * FROM yerlesimler WHERE id = ?", (yerlesim_id,)).fetchone()
            if not row:
                raise HTTPException(status_code=404, detail=f"Yerlesim bulunamadi: {yerlesim_id}")

            # Yollar cift yonlu oldugu icin yerlesimin baslangic veya bitis oldugu tum baglantilar cekilir
            yollar = conn.execute(
                "SELECT * FROM yollar WHERE baslangic = ? OR bitis = ? ORDER BY id ASC",
                (yerlesim_id, yerlesim_id),
            ).fetchall()

            # Her bagli yolun diger ucundaki komsu yerlesim ID'si bulunur
            komsu_idleri = [y["bitis"] if y["baslangic"] == yerlesim_id else y["baslangic"] for y in yollar]
            komsu_haritasi = {}
            if komsu_idleri:
                placeholders = ",".join("?" for _ in komsu_idleri)
                komsu_rows = conn.execute(
                    f"SELECT * FROM yerlesimler WHERE id IN ({placeholders})",
                    komsu_idleri,
                ).fetchall()
                komsu_haritasi = {k["id"]: _row_to_yerlesim(k) for k in komsu_rows}

        bagli_yollar = [dict(y) for y in yollar]
        komsular = []
        for y in bagli_yollar:
            diger_id = y["bitis"] if y["baslangic"] == yerlesim_id else y["baslangic"]
            if diger_id in komsu_haritasi:
                komsular.append(
                    {
                        "yerlesim": komsu_haritasi[diger_id],
                        "yol_id": y["id"],
                        "uzunluk_km": y["uzunluk_km"],
                        "tip": y["tip"],
                        "durum": y["durum"],
                    }
                )

        return {
            **_row_to_yerlesim(row),
            "bagli_yollar": bagli_yollar,
            "komsular": komsular,
        }

    @app.get("/api/yollar")
    def yol_listesi(
        durum: Optional[str] = Query(default=None),
        tip: Optional[str] = Query(default=None),
        hava_bolgesi: Optional[str] = Query(default=None),
    ):
        if durum and durum not in GECERLI_DURUMLAR:
            raise HTTPException(
                status_code=400,
                detail=f"Gecersiz durum degeri: {durum}. Gecerli degerler: {', '.join(GECERLI_DURUMLAR)}",
            )
        if tip and tip not in GECERLI_TIPLER:
            raise HTTPException(
                status_code=400,
                detail=f"Gecersiz yol tipi: {tip}. Gecerli degerler: {', '.join(GECERLI_TIPLER)}",
            )

        kosullar = []
        params = []
        if durum:
            kosullar.append("durum = ?")
            params.append(durum)
        if tip:
            kosullar.append("tip = ?")
            params.append(tip)
        if hava_bolgesi:
            kosullar.append("ilce_anahtari(hava_bolgesi) = ilce_anahtari(?)")
            params.append(hava_bolgesi.strip())

        sql = "SELECT * FROM yollar"
        if kosullar:
            sql += " WHERE " + " AND ".join(kosullar)
        sql += " ORDER BY id ASC"

        with get_connection(db_path) as conn:
            rows = conn.execute(sql, params).fetchall()
        return [dict(r) for r in rows]

    @app.get("/api/yollar/{yol_id}")
    def yol_detay(yol_id: str):
        with get_connection(db_path) as conn:
            yol = conn.execute("SELECT * FROM yollar WHERE id = ?", (yol_id,)).fetchone()
            if not yol:
                raise HTTPException(status_code=404, detail=f"Yol bulunamadi: {yol_id}")
            gecmis = conn.execute(
                "SELECT * FROM yol_durum_gecmisi WHERE yol_id = ? ORDER BY id DESC",
                (yol_id,),
            ).fetchall()
        return {**dict(yol), "gecmis": [dict(g) for g in gecmis]}

    @app.patch("/api/yollar/{yol_id}/durum", dependencies=[Depends(operator_dogrula)])
    @app.put("/api/yollar/{yol_id}/durum", dependencies=[Depends(operator_dogrula)])
    def yol_durumu_guncelle(yol_id: str, istek: DurumGuncelleIstek):
        yeni_durum = istek.yeni_durum.strip()
        kim = istek.kim.strip()
        gerekce = istek.gerekce.strip()

        if yeni_durum not in GECERLI_DURUMLAR:
            raise HTTPException(
                status_code=400,
                detail=f"Gecersiz durum degeri: '{yeni_durum}'. Gecerli degerler: {', '.join(GECERLI_DURUMLAR)}",
            )
        if not kim:
            raise HTTPException(status_code=400, detail="Degisikligi yapan kisi ('kim') bos olamaz.")
        if not gerekce:
            raise HTTPException(status_code=400, detail="Degisiklik gerekcesi ('gerekce') bos olamaz.")

        with get_connection(db_path) as conn:
            # Serialize the read and the audit write for concurrent operators.
            conn.execute("BEGIN IMMEDIATE")
            mevcut = conn.execute("SELECT * FROM yollar WHERE id = ?", (yol_id,)).fetchone()
            if not mevcut:
                raise HTTPException(status_code=404, detail=f"Yol bulunamadi: {yol_id}")

            eski_durum = mevcut["durum"]
            ne_zaman = datetime.now(timezone.utc).isoformat()

            # Ayni veritabani islemi icinde hem yol durumu guncellenir hem gecmise satir eklenir
            conn.execute("UPDATE yollar SET durum = ? WHERE id = ?", (yeni_durum, yol_id))
            cur = conn.execute(
                """
                INSERT INTO yol_durum_gecmisi (yol_id, kim, ne_zaman, eski_durum, yeni_durum, gerekce)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (yol_id, kim, ne_zaman, eski_durum, yeni_durum, gerekce),
            )
            gecmis_kaydi = conn.execute(
                "SELECT * FROM yol_durum_gecmisi WHERE id = ?", (cur.lastrowid,)
            ).fetchone()
            guncel_yol = conn.execute("SELECT * FROM yollar WHERE id = ?", (yol_id,)).fetchone()

        return {"yol": dict(guncel_yol), "gecmis_kaydi": dict(gecmis_kaydi)}

    @app.get("/api/yollar/{yol_id}/gecmis")
    def yol_gecmisi(yol_id: str):
        with get_connection(db_path) as conn:
            mevcut = conn.execute("SELECT id FROM yollar WHERE id = ?", (yol_id,)).fetchone()
            if not mevcut:
                raise HTTPException(status_code=404, detail=f"Yol bulunamadi: {yol_id}")
            rows = conn.execute(
                "SELECT * FROM yol_durum_gecmisi WHERE yol_id = ? ORDER BY id DESC",
                (yol_id,),
            ).fetchall()
        return [dict(r) for r in rows]

    @app.get("/api/gecmis")
    def tum_gecmis(limit: int = Query(default=50, ge=1, le=500)):
        with get_connection(db_path) as conn:
            rows = conn.execute(
                "SELECT * FROM yol_durum_gecmisi ORDER BY id DESC LIMIT ?",
                (limit,),
            ).fetchall()
        return [dict(r) for r in rows]

    if FRONTEND_DIR.exists():
        app.mount("/static", StaticFiles(directory=FRONTEND_DIR), name="static")

        @app.get("/")
        def ana_sayfa():
            return FileResponse(FRONTEND_DIR / "index.html")

    return app


app = create_app()

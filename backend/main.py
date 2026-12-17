from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from backend.db import DEFAULT_DB_PATH, get_connection, import_json_data, init_db
from backend.models import (
    GECERLI_DURUMLAR,
    GECERLI_SIRALAMA_ALANLARI,
    GECERLI_TIPLER,
    DurumGuncelleIstek,
)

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


def create_app(db_path: Path = DEFAULT_DB_PATH, auto_import: bool = True) -> FastAPI:
    """FastAPI uygulamasini olusturur ve tum REST endpoint'lerini baglar."""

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
        return JSONResponse(
            status_code=400,
            content={"detail": "Gecersiz istek verisi.", "errors": exc.errors()},
        )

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

    @app.post("/api/ice-aktar")
    def json_ice_aktar(force: bool = False):
        init_db(db_path)
        return import_json_data(db_path, force=force)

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
            sql += " WHERE LOWER(ilce) = LOWER(?)"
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
            kosullar.append("LOWER(hava_bolgesi) = LOWER(?)")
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

    @app.patch("/api/yollar/{yol_id}/durum")
    @app.put("/api/yollar/{yol_id}/durum")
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

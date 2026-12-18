import json
import os
import sqlite3
from pathlib import Path

from backend.import_validation import validate_import

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
DEFAULT_DB_PATH = Path(os.getenv("DB_PATH", BASE_DIR / "kis_kalkani.db"))


def get_connection(db_path: Path = DEFAULT_DB_PATH) -> sqlite3.Connection:
    """SQLite veritabani baglantisi olusturur ve satir erisimini sozluk gibi ayarlar."""
    Path(db_path).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path)
    # Satirlara kolon adiyla (row["ad"]) erisebilmek icin Row fabrikasi kullanilir
    conn.row_factory = sqlite3.Row
    # SQLite LOWER yalnızca ASCII için büyük/küçük harf dönüşümü yapar.
    conn.create_function("ilce_anahtari", 1, lambda s: s.casefold().replace("i\u0307", "i").replace("ı", "i"))
    # Foreign key kisitlamalarinin SQLite tarafinda gercekten denetlenmesini saglar
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db(db_path: Path = DEFAULT_DB_PATH) -> None:
    """Kalici tablolari olusturur."""
    with get_connection(db_path) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS yerlesimler (
                id TEXT PRIMARY KEY,
                ad TEXT NOT NULL,
                ilce TEXT NOT NULL,
                tur TEXT NOT NULL CHECK (tur IN ('merkez', 'koy')),
                rakim_m INTEGER NOT NULL,
                lat REAL NOT NULL,
                lon REAL NOT NULL,
                hastane INTEGER NOT NULL DEFAULT 0,
                nufus INTEGER
            );

            CREATE TABLE IF NOT EXISTS yollar (
                id TEXT PRIMARY KEY,
                baslangic TEXT NOT NULL,
                bitis TEXT NOT NULL,
                uzunluk_km REAL NOT NULL,
                tip TEXT NOT NULL CHECK (tip IN ('asfalt', 'stabilize', 'toprak')),
                en_yuksek_rakim_m INTEGER NOT NULL,
                hava_bolgesi TEXT NOT NULL,
                durum TEXT NOT NULL CHECK (durum IN ('acik', 'riskli', 'kapali')),
                FOREIGN KEY (baslangic) REFERENCES yerlesimler(id),
                FOREIGN KEY (bitis) REFERENCES yerlesimler(id)
            );

            CREATE TABLE IF NOT EXISTS yol_durum_gecmisi (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                yol_id TEXT NOT NULL,
                kim TEXT NOT NULL,
                ne_zaman TEXT NOT NULL,
                eski_durum TEXT NOT NULL,
                yeni_durum TEXT NOT NULL,
                gerekce TEXT NOT NULL,
                FOREIGN KEY (yol_id) REFERENCES yollar(id)
            );
            """
        )


def import_json_data(
    db_path: Path = DEFAULT_DB_PATH,
    yerlesimler_path: Path = DATA_DIR / "yerlesimler.json",
    yollar_path: Path = DATA_DIR / "yollar.json",
    force: bool = False,
) -> dict:
    """yerlesimler.json ve yollar.json dosyalarini okuyup veritabanina yazar."""
    if not yerlesimler_path.exists() or not yollar_path.exists():
        return {"imported": False, "reason": "JSON dosyalari data/ klasorunde bulunamadi."}

    try:
        yerlesim_data = json.loads(yerlesimler_path.read_text(encoding="utf-8-sig"))
        yol_data = json.loads(yollar_path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError, RecursionError) as exc:
        return {"imported": False, "reason": f"JSON okunamadı: {exc}"}

    yol_listesi = yol_data.get("yollar") if isinstance(yol_data, dict) else yol_data
    errors, warnings = validate_import(yerlesim_data, yol_listesi)
    if errors:
        return {"imported": False, "reason": "Veri doğrulaması başarısız.",
                "hatalar": errors, "uyarilar": warnings}

    with get_connection(db_path) as conn:
        # Uygulama her acildiginda mevcut veriyi ezmemek icin tablo doluluk kontrolu yapilir
        mevcut_yerlesim = conn.execute("SELECT COUNT(*) FROM yerlesimler").fetchone()[0]
        mevcut_yol = conn.execute("SELECT COUNT(*) FROM yollar").fetchone()[0]
        if not force and mevcut_yerlesim > 0 and mevcut_yol > 0:
            return {
                "imported": False,
                "reason": "Veritabani zaten dolu.",
                "yerlesim_sayisi": mevcut_yerlesim,
                "yol_sayisi": mevcut_yol,
            }

        # Zorla yenileme istendiyse foreign key sirasina uygun sekilde once gecmis ve yollar silinir
        if force:
            conn.execute("DELETE FROM yol_durum_gecmisi")
            conn.execute("DELETE FROM yollar")
            conn.execute("DELETE FROM yerlesimler")

        merkezler = yerlesim_data.get("merkezler", [])
        koyler = yerlesim_data.get("koyler", [])

        for m in merkezler:
            conn.execute(
                """
                INSERT OR REPLACE INTO yerlesimler
                (id, ad, ilce, tur, rakim_m, lat, lon, hastane, nufus)
                VALUES (?, ?, ?, 'merkez', ?, ?, ?, ?, ?)
                """,
                (
                    m["id"],
                    m["ad"],
                    m["ilce"],
                    int(m["rakim_m"]),
                    float(m["lat"]),
                    float(m["lon"]),
                    1 if m.get("hastane", True) else 0,
                    m.get("nufus"),
                ),
            )

        for k in koyler:
            conn.execute(
                """
                INSERT OR REPLACE INTO yerlesimler
                (id, ad, ilce, tur, rakim_m, lat, lon, hastane, nufus)
                VALUES (?, ?, ?, 'koy', ?, ?, ?, ?, ?)
                """,
                (
                    k["id"],
                    k["ad"],
                    k["ilce"],
                    int(k["rakim_m"]),
                    float(k["lat"]),
                    float(k["lon"]),
                    1 if k.get("hastane", False) else 0,
                    k.get("nufus"),
                ),
            )


        for y in yol_listesi:
            conn.execute(
                """
                INSERT OR REPLACE INTO yollar
                (id, baslangic, bitis, uzunluk_km, tip, en_yuksek_rakim_m, hava_bolgesi, durum)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    y["id"],
                    y["baslangic"],
                    y["bitis"],
                    float(y["uzunluk_km"]),
                    y["tip"],
                    int(y["en_yuksek_rakim_m"]),
                    y["hava_bolgesi"],
                    y["durum"],
                ),
            )

        return {
            "imported": True,
            "uyarilar": warnings,
            "yerlesim_sayisi": len(merkezler) + len(koyler),
            "yol_sayisi": len(yol_listesi),
        }


def apply_closure_list(
    kapatma_data: dict,
    db_path: Path = DEFAULT_DB_PATH,
    zaman_iso: str = "",
) -> dict:
    """Toplu kapatma listesindeki yollari 'kapali' yapar ve gecmise kaydeder."""
    yol_idleri = kapatma_data.get("kapatilan_yollar", [])
    kaynak = str(kapatma_data.get("kaynak") or "AKOM").strip()
    gerekce = str(kapatma_data.get("not") or "Toplu kapatma listesi").strip()
    ne_zaman = str(kapatma_data.get("yayin_zamani") or zaman_iso).strip()

    guncellenenler = []
    bulunamayanlar = []

    with get_connection(db_path) as conn:
        for yol_id in yol_idleri:
            mevcut = conn.execute("SELECT durum FROM yollar WHERE id = ?", (yol_id,)).fetchone()
            if not mevcut:
                bulunamayanlar.append(yol_id)
                continue

            eski_durum = mevcut["durum"]
            conn.execute("UPDATE yollar SET durum = 'kapali' WHERE id = ?", (yol_id,))
            conn.execute(
                """
                INSERT INTO yol_durum_gecmisi (yol_id, kim, ne_zaman, eski_durum, yeni_durum, gerekce)
                VALUES (?, ?, ?, ?, 'kapali', ?)
                """,
                (yol_id, kaynak, ne_zaman, eski_durum, gerekce),
            )
            guncellenenler.append({"id": yol_id, "eski_durum": eski_durum, "yeni_durum": "kapali"})

    return {
        "guncellenenler": guncellenenler,
        "bulunamayanlar": bulunamayanlar,
        "kaynak": kaynak,
    }


def reset_road_statuses(
    db_path: Path = DEFAULT_DB_PATH,
    yollar_path: Path = DATA_DIR / "yollar.json",
    yol_idleri: list[str] | None = None,
    kim: str = "Sistem",
    gerekce: str = "Baslangic yol durumuna sifirlandi",
    zaman_iso: str = "",
) -> dict:
    """Yol durumlarini yollar.json icindeki baslangic degerlerine geri dondurur ve gecmise yazar."""
    if not yollar_path.exists():
        raise FileNotFoundError("yollar.json bulunamadi.")

    yol_data = json.loads(yollar_path.read_text(encoding="utf-8"))
    yol_listesi = yol_data if isinstance(yol_data, list) else yol_data.get("yollar", [])
    varsayilan_durumlar = {y["id"]: y["durum"] for y in yol_listesi}

    hedef_set = set(yol_idleri) if yol_idleri is not None else None
    sifirlananlar = []

    with get_connection(db_path) as conn:
        rows = conn.execute("SELECT id, durum FROM yollar ORDER BY id ASC").fetchall()
        for row in rows:
            yol_id = row["id"]
            if hedef_set is not None and yol_id not in hedef_set:
                continue
            varsayilan = varsayilan_durumlar.get(yol_id)
            if not varsayilan or row["durum"] == varsayilan:
                continue

            eski_durum = row["durum"]
            conn.execute("UPDATE yollar SET durum = ? WHERE id = ?", (varsayilan, yol_id))
            conn.execute(
                """
                INSERT INTO yol_durum_gecmisi (yol_id, kim, ne_zaman, eski_durum, yeni_durum, gerekce)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (yol_id, kim, zaman_iso, eski_durum, varsayilan, gerekce),
            )
            sifirlananlar.append({"id": yol_id, "eski_durum": eski_durum, "yeni_durum": varsayilan})

    return {"sifirlananlar": sifirlananlar, "sifirlanan_sayisi": len(sifirlananlar)}

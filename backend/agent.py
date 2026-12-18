import logging
import os
import re
import unicodedata

import httpx
from fastapi import Body, FastAPI, HTTPException

from backend.service import service_key

app = FastAPI(title="Kış Kalkanı Karar Ajanı")
log = logging.getLogger("uvicorn.error.agent")
CORE = os.getenv("CORE_URL", "http://localhost:8000")


def normalize(text):
    text = unicodedata.normalize("NFKD", text.casefold().replace("ı", "i"))
    return "".join(c for c in text if not unicodedata.combining(c))


def parse(question, places):
    text = normalize(question)
    times = re.findall(r"\b(?:saat\s*(\d{1,2})(?![\d:.])|(\d{1,2})[:.](\d{2})\b)", text)
    if len(times) != 1:
        raise HTTPException(400, "Tek bir saat belirtin (ör. 10:00).")
    short, hour, minutes = times[0]
    hour = int(short or hour)
    if hour > 23 or minutes not in ("", "00"):
        raise HTTPException(400, "Motor yalnızca tam saatleri destekliyor.")
    matches = [p for p in places if any(
        re.search(r"\b" + re.escape(normalize(value)) + r"(?:dan|den|tan|ten)?\b", text)
        for value in (p["ad"], p["id"])
    )]
    if len(matches) != 1:
        raise HTTPException(400, "Tek bir çıkış yerleşimi veya kodu belirtin.")
    vehicle = "4x4" if re.search(r"4\s*[x×]\s*4|dort ceker", text) else "standart"
    return dict(baslangic=matches[0]["id"], saat=hour, arac=vehicle)


def explain(road):
    status = {"acik": "açık", "kapali": "kapalı", "riskli": "riskli"}[road["durum"]]
    reason = f"risk skoru {road['skor']}"
    if road["manuel_durum"] == road["durum"] != "acik":
        reason += f", yol kaydı {status}"
    return f"{road['id']} {status} ({reason})."


@app.get("/health")
def health():
    return {"durum": "ok"}


@app.post("/sor")
def ask(soru: str = Body(embed=True, min_length=1, max_length=1000)):
    log.info("Soru alındı, yerleşimler isteniyor")
    try:
        with httpx.Client(base_url=CORE, headers={"X-Service-Key": service_key()}) as client:
            places = client.get("/internal/yerlesimler").raise_for_status().json()
            params = parse(soru, places)
            log.info("Soru çözümlendi, risk ve rota isteniyor %s", params)
            result = client.get("/internal/karar", params=params).raise_for_status().json()
    except HTTPException as exc:
        log.warning("Soru işlenemedi %s", exc.detail)
        raise
    except httpx.HTTPError as exc:
        log.warning("Çekirdek çağrısı başarısız %s", exc)
        if isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code == 503:
            raise HTTPException(503, "Çekirdek servis veya hava verisi kullanılamıyor.")
        raise HTTPException(502, "Çekirdek servise erişilemedi.") from exc

    log.info("Motor yanıtı alındı, hava verisi %s", result["hava_verisi"])
    if result["hedef"] is None:
        answer = "Ulaşılabilir hastane bulunamadı."
    else:
        answer = f"{result['hastane']} hastanesine {result['maliyet']} birim maliyetle ulaşılır."
    if result["hava_verisi"] != "güncel":
        answer += " Son bilinen hava verisi kullanıldı."
    reasons = [explain(r) for r in result["riskler"]]
    log.info("Gerekçeli cevap hazır")
    return {"soru": soru, "cevap": answer, "rota": result["yollar"],
            "gerekce": reasons, "hava_verisi": result["hava_verisi"], **params}

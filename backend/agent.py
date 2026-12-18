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
    times = re.findall(r"\b(?:saat\s*(\d{1,2})\b(?![:.]?\d)|(\d{1,2})[:.](\d{2})(?=\b|da\b|de\b|ta\b|te\b))", text)
    hour = None
    if len(times) == 1:
        short, hour, minutes = times[0]
        hour = int(short or hour)
        if hour > 23 or minutes not in ("", "00"):
            raise HTTPException(400, "Motor yalnızca tam saatleri destekliyor.")
    elif times or not any(t in text for t in ("ne zaman", "hangi saatte", "en erken")):
        raise HTTPException(400, "Tek bir saat belirtin (ör. 10:00).")
    matches = [p for p in places if any(
        re.search(r"\b" + re.escape(normalize(value)) + r"(?:dan|den|tan|ten)?\b", text)
        for value in (p["ad"], p["id"])
    )]
    if len(matches) != 1:
        raise HTTPException(400, "Tek bir çıkış yerleşimi veya kodu belirtin.")
    vehicle = "4x4" if re.search(r"4\s*[x×]\s*4|dort ceker|\bambulans", text) else "standart"
    if "standart" in text and vehicle == "4x4":
        raise HTTPException(400, "Ambulans 4x4 kabul edilir. Tek araç tipi belirtin.")
    params = dict(baslangic=matches[0]["id"], arac=vehicle)
    if hour is not None:
        params["saat"] = hour
    return params


def plan_cevabi(soru, plan):
    """Çekirdeğin seçtiği saatleri hesap yapmadan aktarır."""
    ilk = plan["en_erken_ulasilabilir_saat"]
    ucuz = plan["en_ucuz"]
    rota = []
    cevap = "Gün boyunca ulaşılabilir hastane yok."
    if ilk is not None:
        satir = plan["saatler"][ilk]
        rota = satir["yollar"]
        arac = "4x4 ambulans" if plan["arac"] == "4x4" else "standart araç"
        cevap = (f"{plan['baslangic']} için {arac} en erken saat {ilk:02d}:00 çıkışıyla "
                 f"{satir['hastane']} hastanesine {satir['maliyet']:g} birim maliyetle ulaşır. "
                 f"En ucuz çıkış {ucuz['saat']:02d}:00 ({ucuz['maliyet']:g} birim).")
    if plan["hava_verisi"] != "güncel":
        cevap += " Son bilinen hava verisi kullanıldı."
    log.info("Çıkış planı hazır, ilk saat=%s", ilk)
    return {"soru": soru, "cevap": cevap, "plan": plan, "rota": rota,
            "baslangic": plan["baslangic"], "arac": plan["arac"], "hava_verisi": plan["hava_verisi"]}


def explain(road):
    status = {"acik": "açık", "kapali": "kapalı", "riskli": "riskli"}[road["durum"]]
    reason = f"risk skoru {road['skor']}"
    if road["manuel_durum"] == road["durum"] != "acik":
        reason += f", yol kaydı {status}"
        if road.get("manuel_gerekce"):
            reason += f" — {road['manuel_gerekce']}"
    if road["durum"] == "kapali" and road["skor"] >= 5:
        reason += ", kapanma eşiği 5"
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
            log.info("Yerleşimler alındı, soru çözümleniyor")
            params = parse(soru, places)
            if "saat" not in params:
                log.info("Çıkış planı isteniyor %s", params)
                plan = client.get("/internal/cikis-plani", params=params).raise_for_status().json()
                return plan_cevabi(soru, plan)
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
    by_id = {r["id"]: r for r in result["riskler"]}
    reasons = [explain(by_id.pop(key)) for key in result["yollar"]]
    reasons.extend(explain(r) for r in by_id.values())
    if params["arac"] == "standart" and any(r["durum"] == "riskli" for r in by_id.values()):
        reasons.append("Standart araç riskli yollara giremez.")
    log.info("Gerekçeli cevap hazır, hedef=%s, yollar=%s", result["hedef"], result["yollar"])
    return {"soru": soru, "cevap": answer, "rota": result["yollar"],
            "gerekce": reasons, "hava_verisi": result["hava_verisi"], **params}

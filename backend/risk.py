import json
from datetime import datetime
from pathlib import Path
from typing import Any


YOL_TIPI_PUANI = {"asfalt": 0, "stabilize": 1, "toprak": 2}


def _normalize_ilce(ilce: str) -> str:
    return ilce.strip().casefold()


def load_weather_index(path: Path) -> dict[tuple[str, int], dict[str, Any]]:
    try:
        rows = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise FileNotFoundError(f"Hava verisi bulunamadi: {path}") from exc
    except json.JSONDecodeError as exc:
        raise ValueError(f"Hava verisi JSON bicimi gecersiz: {path}") from exc

    if not isinstance(rows, list):
        raise ValueError("Hava verisi bir kayit listesi olmalidir.")

    index = {}
    required = {"ilce", "zaman", "kar_cm", "ruzgar_kmh", "sicaklik_c"}
    for row in rows:
        if not isinstance(row, dict) or not required.issubset(row):
            raise ValueError("Hava verisinde zorunlu alanlar eksik.")
        try:
            saat = datetime.fromisoformat(row["zaman"]).hour
        except (TypeError, ValueError) as exc:
            raise ValueError(f"Gecersiz hava zamani: {row.get('zaman')}") from exc

        key = (_normalize_ilce(str(row["ilce"])), saat)
        if key in index:
            raise ValueError(f"Ayni ilce ve saat icin birden fazla hava kaydi var: {key}")
        index[key] = row

    return index


def weather_for(index: dict[tuple[str, int], dict[str, Any]], ilce: str, saat: int):
    return index.get((_normalize_ilce(ilce), saat))


def risk_score(yol: dict[str, Any], hava: dict[str, Any]) -> int:
    try:
        score = YOL_TIPI_PUANI[yol["tip"]]
    except KeyError as exc:
        raise ValueError(f"Gecersiz yol tipi: {yol.get('tip')}") from exc

    kar = float(hava["kar_cm"])
    ruzgar = float(hava["ruzgar_kmh"])
    sicaklik = float(hava["sicaklik_c"])

    if 10 <= kar < 30:
        score += 1
    elif 30 <= kar < 50:
        score += 2
    elif kar >= 50:
        score += 3

    if 40 <= ruzgar < 60:
        score += 1
    elif ruzgar >= 60:
        score += 2

    if int(yol["en_yuksek_rakim_m"]) >= 1800:
        score += 1
        # S4: gece puanı mevcut rakım puanına eklenir.
        if "zaman" in hava:
            saat = datetime.fromisoformat(hava["zaman"]).hour
            if saat >= 22 or saat < 6:
                score += 1
    if yol["tip"] == "toprak" and sicaklik > 0:
        score += 1
    if sicaklik <= -10:
        score += 1
    return score


def durum_for_score(score: int) -> str:
    if score <= 2:
        return "acik"
    if score <= 4:
        return "riskli"
    return "kapali"


def score_road(yol: dict[str, Any], hava: dict[str, Any]) -> dict[str, Any]:
    score = risk_score(yol, hava)
    durum = durum_for_score(score)
    manuel_durum = yol["durum"]

    if manuel_durum == "kapali":
        durum = "kapali"
    elif manuel_durum == "riskli" and durum == "acik":
        durum = "riskli"
    elif manuel_durum not in ("acik", "riskli", "kapali"):
        raise ValueError(f"Gecersiz yol durumu: {manuel_durum}")

    return {**yol, "skor": score, "durum": durum, "manuel_durum": manuel_durum}


def score_roads(
    yollar: list[dict[str, Any]],
    hava_index: dict[tuple[str, int], dict[str, Any]],
    saat: int,
) -> list[dict[str, Any]]:
    scored = []
    for yol in yollar:
        hava = weather_for(hava_index, yol["hava_bolgesi"], saat)
        if hava is None:
            raise ValueError(f"{yol['hava_bolgesi']} icin {saat:02d}:00 hava verisi bulunamadi.")
        scored.append(score_road(yol, hava))
    return scored

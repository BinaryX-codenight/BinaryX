"""Validate both datasets before any SQLite writes."""
from math import isfinite

from backend.models import GECERLI_DURUMLAR, GECERLI_TIPLER


def integer(value):
    return type(value) is int and 0 <= value < 2**63


def number(value):
    return type(value) in (int, float) and abs(value) < 2**63 and isfinite(value)


def text(value):
    return isinstance(value, str) and bool(value.strip())


def validate_import(places, roads):
    errors, warnings = [], []
    elevations = {}

    def error(key, message):
        errors.append({"id": key, "sorun": message})

    def records(rows, group, seen):
        if not isinstance(rows, list):
            error(group, "Kayıt listesi eksik veya geçersiz.")
            return
        for index, row in enumerate(rows, 1):
            if not isinstance(row, dict) or not text(row.get("id")):
                error(f"{group}[{index}]", "Kayıt veya id geçersiz.")
                continue
            key = row["id"]
            if key in seen:
                error(key, "Tekrarlanan id.")
            seen.add(key)
            yield key, row

    if not isinstance(places, dict):
        places = {}
    seen = set()
    for group in ("merkezler", "koyler"):
        for key, row in records(places.get(group), group, seen):
            for field in ("ad", "ilce"):
                if not text(row.get(field)):
                    error(key, f"{field} eksik veya boş.")
            height = row.get("rakim_m")
            elevations[key] = height if integer(height) else None
            if not integer(height):
                error(key, f"rakim_m geçersiz: {height!r}. Negatif olmayan tam sayı gerekli.")
            if group == "koyler" or row.get("nufus") is not None:
                if not integer(row.get("nufus")):
                    error(key, "nufus eksik, boş veya geçersiz.")
            for field, limit in (("lat", 90), ("lon", 180)):
                if not number(row.get(field)) or abs(row[field]) > limit:
                    error(key, f"{field} eksik veya geçersiz.")

    if not elevations:
        error("yerlesimler", "Yerleşim bulunamadı.")
    if roads == []:
        error("yollar", "Yol bulunamadı.")
    for key, row in records(roads, "yollar", set()):
        start, end = row.get("baslangic"), row.get("bitis")
        if text(start) and start == end:
            error(key, f"Başlangıç ve bitiş aynı: {start}.")
        heights = []
        for field in ("baslangic", "bitis"):
            ref = row.get(field)
            if not text(ref) or ref not in elevations:
                error(key, f"{field} yerleşimi bulunamadı: {ref!r}.")
            elif elevations[ref] is not None:
                heights.append(elevations[ref])
        peak = row.get("en_yuksek_rakim_m")
        if not integer(peak):
            error(key, "en_yuksek_rakim_m eksik veya geçersiz.")
        elif heights and peak < max(heights):
            # The baseline dataset also contains an elevation inconsistency.
            warnings.append({"id": key, "sorun": f"Yol rakımı {peak} m, uç nokta rakımından ({max(heights)} m) düşük."})
        if not number(row.get("uzunluk_km")) or row["uzunluk_km"] <= 0:
            error(key, "uzunluk_km pozitif sayı olmalı.")
        if not text(row.get("hava_bolgesi")):
            error(key, "hava_bolgesi eksik veya boş.")
        for field, allowed in (("tip", GECERLI_TIPLER), ("durum", GECERLI_DURUMLAR)):
            if row.get(field) not in allowed:
                error(key, f"Geçersiz {field}: {row.get(field)!r}.")
    return errors, warnings
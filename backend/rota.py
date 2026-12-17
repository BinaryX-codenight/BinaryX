from collections import defaultdict
from heapq import heappop, heappush
from math import inf
from typing import Any


ARAC_TIPLERI = ("standart", "4x4")


def en_yakin_hastane(
    kaynak_id: str,
    yerlesimler: list[dict[str, Any]],
    yollar: list[dict[str, Any]],
    arac: str,
) -> dict[str, Any]:
    if arac not in ARAC_TIPLERI:
        raise ValueError(f"Gecersiz arac tipi: {arac}. Gecerli degerler: {', '.join(ARAC_TIPLERI)}")

    yerlesim_idleri = {yerlesim["id"] for yerlesim in yerlesimler}
    if kaynak_id not in yerlesim_idleri:
        raise KeyError(kaynak_id)

    hastane_idleri = {yerlesim["id"] for yerlesim in yerlesimler if yerlesim["hastane"]}
    komsuluk = defaultdict(list)

    for yol in yollar:
        if yol["durum"] == "kapali":
            continue
        if arac == "standart" and yol["durum"] != "acik":
            continue

        uzunluk = float(yol["uzunluk_km"])
        if yol["durum"] == "riskli":
            uzunluk *= 1.5
        komsuluk[yol["baslangic"]].append((yol["bitis"], yol["id"], uzunluk))
        komsuluk[yol["bitis"]].append((yol["baslangic"], yol["id"], uzunluk))

    for edges in komsuluk.values():
        edges.sort(key=lambda edge: edge[1])

    maliyetler = {kaynak_id: 0.0}
    onceki = {}
    kuyruk = [(0.0, kaynak_id)]
    hedef_id = None

    while kuyruk:
        maliyet, yerlesim_id = heappop(kuyruk)
        if maliyet != maliyetler.get(yerlesim_id):
            continue
        if yerlesim_id in hastane_idleri:
            hedef_id = yerlesim_id
            break

        for komsu_id, yol_id, yol_maliyeti in komsuluk[yerlesim_id]:
            yeni_maliyet = maliyet + yol_maliyeti
            if yeni_maliyet < maliyetler.get(komsu_id, inf):
                maliyetler[komsu_id] = yeni_maliyet
                onceki[komsu_id] = (yerlesim_id, yol_id)
                heappush(kuyruk, (yeni_maliyet, komsu_id))

    if hedef_id is None:
        return {
            "durum": "ULASILAMAZ",
            "kaynak": kaynak_id,
            "hedef": None,
            "maliyet": None,
            "yollar": [],
            "yerlesimler": [kaynak_id],
            "arac": arac,
        }

    yol_ids = []
    yerlesim_ids = [hedef_id]
    su_an = hedef_id
    while su_an != kaynak_id:
        onceki_id, yol_id = onceki[su_an]
        yol_ids.append(yol_id)
        yerlesim_ids.append(onceki_id)
        su_an = onceki_id

    return {
        "durum": "bulundu",
        "kaynak": kaynak_id,
        "hedef": hedef_id,
        "maliyet": round(maliyetler[hedef_id], 2),
        "yollar": list(reversed(yol_ids)),
        "yerlesimler": list(reversed(yerlesim_ids)),
        "arac": arac,
    }

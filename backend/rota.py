from collections import defaultdict
from heapq import heappop, heappush
from math import inf
from typing import Any

from backend.risk import score_roads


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


def cikis_plani(kaynak_id, yerlesimler, yollar, hava_index, arac):
    """Her tam saat için rota, çıkış koşulları ve günlük seçenekleri hesaplar."""
    adlar = {y["id"]: y["ad"] for y in yerlesimler}
    saatler = []
    ilk = en_ucuz = None
    for saat in range(24):
        skorlar = score_roads(yollar, hava_index, saat)
        rota = en_yakin_hastane(kaynak_id, yerlesimler, skorlar, arac)
        ilgili = [y for y in skorlar if y["id"] in rota["yollar"]
                  or kaynak_id in (y["baslangic"], y["bitis"])]
        satir = {
            "saat": saat, "durum": rota["durum"], "hedef": rota["hedef"],
            "hastane": adlar.get(rota["hedef"]), "maliyet": rota["maliyet"],
            "yollar": rota["yollar"],
            "kapali_yollar": sorted(y["id"] for y in ilgili if y["durum"] == "kapali"),
            "riskli_yollar": sorted(y["id"] for y in ilgili if y["durum"] == "riskli"),
        }
        saatler.append(satir)
        if rota["durum"] == "bulundu":
            if ilk is None:
                ilk = saat
            if en_ucuz is None or satir["maliyet"] < en_ucuz["maliyet"]:
                en_ucuz = {k: satir[k] for k in ("saat", "maliyet", "hedef", "yollar")}
    return {"baslangic": kaynak_id, "arac": arac, "saatler": saatler,
            "en_erken_ulasilabilir_saat": ilk, "en_ucuz": en_ucuz}


def izole_koyler(yerlesimler, yollar, arac):
    """Mevcut rota motoruyla hastaneye erişemeyen köyleri bulur."""
    return [k for k in yerlesimler if k.get("tur") == "koy"
            and en_yakin_hastane(k["id"], yerlesimler, yollar, arac)["durum"] == "ULASILAMAZ"]


def kureme_onceligi(yerlesimler, yollar_skorlu, arac):
    """Kapalı yolları tek tek açarak erişim kazanan nüfusu karşılaştırır."""
    izole = izole_koyler(yerlesimler, yollar_skorlu, arac)
    oneriler = []
    for i, yol in enumerate(yollar_skorlu):
        if yol["durum"] != "kapali":
            continue
        senaryo = list(yollar_skorlu)
        senaryo[i] = {**yol, "durum": "acik"}
        kurtarilan = [k for k in izole if en_yakin_hastane(
            k["id"], yerlesimler, senaryo, arac)["durum"] == "bulundu"]
        oneriler.append({"yol_id": yol["id"],
                         "kurtarilan_koyler": sorted(k["id"] for k in kurtarilan),
                         "kurtarilan_nufus": sum(k["nufus"] or 0 for k in kurtarilan)})
    oneriler.sort(key=lambda o: (-o["kurtarilan_nufus"], o["yol_id"]))
    return {"arac": arac, "izole_koyler": sorted(k["id"] for k in izole),
            "izole_nufus": sum(k["nufus"] or 0 for k in izole), "oneriler": oneriler}


def hastane_onerisi(kaynak, yerler, yollar, arac, doluluk, trafik):
    """Normal rotayı koruyarak hastanelerin senaryo puanlarını karşılaştırır."""
    normal = en_yakin_hastane(kaynak, yerler, yollar, arac)
    hastaneler = {y["id"]: y["ad"] for y in yerler if y["hastane"]}
    yol_map = {y["id"]: y for y in yollar}
    sonuc = {"normal": normal, "secenekler": [], "oneri": None}
    if not normal["hedef"]:
        sonuc["gerekce"] = "Bu saatte araç için geçilebilir hastane rotası yok."
        return sonuc

    def oran(tablo, kod):
        n = tablo.get(kod)
        return n if type(n) in (int, float) and 0 <= n <= 100 else None

    # Eksik ölçümleri sıfır trafik veya boş hastane olarak yorumlama.
    def degerlendir(rota):
        hedef = rota["hedef"]
        hat = [yol_map[k] for k in rota["yollar"]]
        oranlar = [oran(trafik, y["id"]) for y in hat]
        yuk = oran(doluluk, hedef)
        ortalama = puan = None
        if None not in oranlar:
            km = sum(y["uzunluk_km"] for y in hat)
            ortalama = sum(y["uzunluk_km"] * n for y, n in zip(hat, oranlar)) / km if km else 0
            if yuk is not None:
                puan = round(rota["maliyet"] * (1 + ortalama / 100) + yuk / 5, 2)
            ortalama = round(ortalama, 1)
        return {**rota, "hastane": hastaneler[hedef], "doluluk": yuk,
                "trafik": ortalama, "puan": puan,
                "riskli_yollar": [y["id"] for y in hat if y["durum"] == "riskli"]}

    temel = degerlendir(normal)
    sonuc["normal"] = temel
    for kod in hastaneler:
        if kod == normal["hedef"]:
            continue
        hedefler = [{**y, "hastane": y["id"] == kod} for y in yerler]
        rota = en_yakin_hastane(kaynak, hedefler, yollar, arac)
        if rota["hedef"]:
            sonuc["secenekler"].append(degerlendir(rota))

    sonuc["secenekler"].sort(key=lambda r: (r["puan"] if r["puan"] is not None else inf, r["hedef"]))
    for aday in sonuc["secenekler"]:
        if temel["puan"] is None or aday["puan"] is None or aday["puan"] >= temel["puan"]:
            continue
        if len(aday["riskli_yollar"]) > len(temel["riskli_yollar"]):
            continue
        nedenler = []
        if len(aday["riskli_yollar"]) < len(temel["riskli_yollar"]):
            nedenler.append("daha az riskli yol")
        if aday["trafik"] < temel["trafik"]:
            nedenler.append("daha düşük trafik")
        if aday["doluluk"] < temel["doluluk"]:
            nedenler.append("daha düşük hastane doluluğu")
        sonuc["oneri"] = aday
        sonuc["gerekce"] = f"{aday['hastane']} için " + " ve ".join(nedenler) + "."
        break
    if not sonuc["oneri"]:
        if temel["puan"] is None:
            sonuc["gerekce"] = "Yoğunluk verisi eksik. Normal rota korunuyor."
        elif not sonuc["secenekler"]:
            sonuc["gerekce"] = "Başka bir hastaneye erişim yok."
        else:
            sonuc["gerekce"] = "Daha avantajlı bir hastane bulunamadı."
    return sonuc

from typing import Optional
from pydantic import BaseModel

GECERLI_DURUMLAR = ("acik", "riskli", "kapali")
GECERLI_TIPLER = ("asfalt", "stabilize", "toprak")
GECERLI_SIRALAMA_ALANLARI = ("rakim_m", "nufus", "ad")


class DurumGuncelleIstek(BaseModel):
    """Yol durumunu elle degistirmek icin kullanilan istek govdesi."""

    yeni_durum: str
    kim: str
    gerekce: str


class YerlesimOut(BaseModel):
    id: str
    ad: str
    ilce: str
    tur: str
    rakim_m: int
    lat: float
    lon: float
    hastane: bool
    nufus: Optional[int] = None


class YolOut(BaseModel):
    id: str
    baslangic: str
    bitis: str
    uzunluk_km: float
    tip: str
    en_yuksek_rakim_m: int
    hava_bolgesi: str
    durum: str


class GecmisOut(BaseModel):
    id: int
    yol_id: str
    kim: str
    ne_zaman: str
    eski_durum: str
    yeni_durum: str
    gerekce: str

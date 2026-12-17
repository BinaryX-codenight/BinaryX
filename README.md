# Kış Kalkanı · CodeNight 2026 (BinaryX)

Bitlis ilindeki ilçe merkezleri (hastaneler) ile köyler arasındaki yolların durumunu takip eden, harita üzerinden görselleştiren ve yol durum değişikliklerini gerekçeli geçmişe kaydeden karar destek sistemi.

## Klasör Yapısı

```text
├── backend/
│   ├── db.py          # SQLite tablo kurulumu ve JSON içe aktarım (seed)
│   ├── models.py      # Pydantic veri modelleri ve geçerli enum sabitleri
│   └── main.py        # FastAPI uygulaması ve REST API endpoint'leri
├── frontend/
│   ├── index.html     # Ana arayüz iskeleti
│   ├── style.css      # Koyu kış teması stilleri
│   └── app.js         # Leaflet harita çizimi, filtreler ve durum güncelleme
├── data/
│   ├── yerlesimler.json
│   └── yollar.json
├── tests/
│   └── test_api.py    # Otomatik API testleri
└── requirements.txt
```

## Kurulum

1. Python 3.10+ ortamında bağımlılıkları yükleyin:
   ```bash
   pip install -r requirements.txt
   ```
2. `yerlesimler.json` ve `yollar.json` dosyalarını `data/` klasörüne yerleştirin.

## Çalıştırma

Proje kök dizininden aşağıdaki komutu çalıştırın:

```bash
uvicorn backend.main:app --reload --port 8000
```

- **Web Arayüzü ve Harita:** http://127.0.0.1:8000
- **Otomatik API Dokümantasyonu (Swagger):** http://127.0.0.1:8000/docs

Uygulama açılışta `kis_kalkani.db` SQLite veritabanını oluşturur ve veritabanı boşsa `data/` altındaki JSON dosyalarını otomatik olarak içe aktarır.

## REST API Özeti

| Yöntem | Endpoint | Açıklama |
|---|---|---|
| `GET` | `/api/yerlesimler` | Yerleşim listesi (`?ilce=...&sirala=rakim_m\|nufus\|ad&yon=asc\|desc`) |
| `GET` | `/api/yerlesimler/{id}` | Yerleşim detayı, bağlı yollar ve komşu yerleşimler (`404` yoksa) |
| `GET` | `/api/yollar` | Yol listesi (`?durum=acik\|riskli\|kapali&tip=asfalt\|stabilize\|toprak&hava_bolgesi=...`) |
| `GET` | `/api/yollar/{id}` | Yol detayı ve durum değişiklik geçmişi (`404` yoksa) |
| `PATCH` | `/api/yollar/{id}/durum` | Yol durumunu elle günceller ve geçmişe yazar (`404` yol yoksa, `400` geçersiz durum/eksik alan) |
| `GET` | `/api/yollar/{id}/gecmis` | Belirli bir yolun durum değişiklik geçmişi |
| `GET` | `/api/gecmis` | Tüm yollar için son durum değişiklikleri |

## Testleri Çalıştırma

```bash
pytest -v
```

# Kış Kalkanı · CodeNight 2026 (BinaryX)

Bitlis ilindeki ilçe merkezleri (hastaneler) ile köyler arasındaki yolların durumunu takip eden, harita üzerinden görselleştiren ve yol durum değişikliklerini gerekçeli geçmişe kaydeden karar destek sistemi.

## Klasör Yapısı

```text
├── backend/
│   ├── db.py          # SQLite tablo kurulumu ve JSON içe aktarım (seed)
│   ├── models.py      # Pydantic veri modelleri ve geçerli enum sabitleri
│   ├── risk.py        # Saatlik hava verisinden yol risk skoru
│   ├── rota.py        # Araç türüne göre en yakın hastane rotası
│   └── main.py        # FastAPI uygulaması ve REST API endpoint'leri
├── frontend/
│   ├── index.html     # Ana arayüz iskeleti
│   ├── style.css      # Koyu kış teması stilleri
│   └── app.js         # Leaflet harita çizimi, filtreler ve durum güncelleme
├── data/
│   ├── yerlesimler.json
│   ├── yollar.json
│   └── hava.json
├── tests/
│   ├── test_api.py    # Temel API testleri
│   ├── test_risk_route.py
│   └── ornek_testler.json
└── requirements.txt
```

## Kurulum

1. Python 3.10+ ortamında bağımlılıkları yükleyin:
   ```bash
   pip install -r requirements.txt
   ```
2. Yerleşim, yol ve saatlik hava verilerinin (`yerlesimler.json`, `yollar.json`, `hava.json`) `data/` klasöründe olduğundan emin olun.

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
| `GET` | `/hava` veya `/api/hava` | İlçe ve saat için hava kaydı (`?ilce=Hizan&saat=05`) |
| `GET` | `/api/riskler` | Seçilen saatte tüm yolların risk skoru ve etkin durumu (`?saat=07`) |
| `GET` | `/api/rota` | Hastaneye en düşük maliyetli rota (`?baslangic=K06&arac=4x4&saat=07`) |
| `GET` | `/api/yollar/{id}` | Yol detayı ve durum değişiklik geçmişi (`404` yoksa) |
| `PATCH` | `/api/yollar/{id}/durum` | Yol durumunu elle günceller ve geçmişe yazar (`404` yol yoksa, `400` geçersiz durum/eksik alan) |
| `GET` | `/api/yollar/{id}/gecmis` | Belirli bir yolun durum değişiklik geçmişi |
| `GET` | `/api/gecmis` | Tüm yollar için son durum değişiklikleri |

### Risk ve rota kuralları

- Yol tipi puanı asfalt/stabilize/toprak için `0/1/2`'dir. Kar, rüzgâr, rakım ve sıcaklık puanları görev tablosundaki eşiklerle toplanır.
- Toplam `0–2` açık, `3–4` riskli, `5+` kapalıdır.
- Elle kapalı yol hava durumundan bağımsız kapalı kalır; elle riskli yolun etkin durumu en az risklidir.
- Standart araç yalnızca açık, 4x4 araç açık ve riskli yolları kullanır. Riskli yol maliyeti uzunluğun `1.5` katıdır.
- Hava verisi 15 Ocak 2027 senaryosuna aittir; saat `00`–`23` arasında verilir.

Haritadaki saat seçicisi yolları seçilen saatin riskine göre renklendirir. Köy ve araç seçerek hastaneye rota sorgulayabilirsiniz. Örnek çıktılar `tests/ornek_testler.json` ile doğrulanır.

## Testleri Çalıştırma

```bash
pytest -v
```

GitHub Actions, her push ve pull request'te bu testleri otomatik çalıştırır.

## Git iş akışı

`main` teslim edilen sürüm, `dev` entegrasyon dalı, her iş için `feature/*` dalı olarak kullanılır. Özelliği `feature/*` dalında geliştirin, testleri çalıştırın ve `dev` hedefine pull request açın. CI başarılı olduktan sonra birleştirin; etkinlik sürümünü `dev` → `main` pull request'iyle teslim edin.

## Modül 3 — Karar ajanı

Depo kökünde `docker compose up --build` çalıştırın. Sonraki başlatmalarda
`docker compose up` yeterlidir. Çekirdek http://localhost:8000 adresindedir.
Ajanı http://localhost:8001/docs üzerinden POST /sor ile deneyebilirsiniz.
Her iki serviste de GET /health bulunur. Adımları `docker compose logs -f agent` ile izleyin.

```json
{"soru":"Saat 10:00'da Taşlıyamaç'tan ambulans çıkarsa hangi hastaneye gider, hangi yoldan?"}
```

Kural tabanlı Türkçe çözümleyici tek yerleşim adı veya kodu ve tam saat
(ör. saat 10 veya 10:00) bekler. Varsayılan araç standarttır.
4x4 için soruya “4x4” veya “dört çeker” ekleyin. Harici dil modeli gerekmez.
Ajan /internal/yerlesimler ve /internal/karar çağrılarında X-Service-Key
başlığı kullanır. Yerel demo anahtarını değiştirmek için kökteki .env dosyasına
`SERVICE_KEY=...` yazın. Mevcut herkese açık API uçları korunmuştur.

Çekirdek her ajan sorgusunda data/hava.json dosyasını okur. Okuma hatasında
aynı saat için bellekteki son geçerli veriyi kullanır ve cevapta bunu belirtir.
Yeniden başlatma belleği temizler. Geçerli veri hiç yoksa HTTP 503 döner.
Yol durumları çekirdek konteynerinin SQLite dosyasındadır ve konteyner
yeniden oluşturulduğunda sıfırlanır. Test komutu `python -m pytest -q`.

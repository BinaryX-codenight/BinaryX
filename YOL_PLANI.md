# Kış Kalkanı · CodeNight 2026 — BinaryX Detaylı Yol Planı

> **Son Teslim:** 07:30 · **Hedef:** Modüllerden tam puan (35/35), sürpriz görevlere anında odaklanarak maksimum puan (45), kâğıt kontrollerinde tüm ekibin kodu hakimiyetle anlatması (20).

> **Not:** Bu dosya gece başlamadan önce yazılmış ilk plandır ve güncel değildir (ör. harita Leaflet değil MapLibre GL JS ile çizilir, Modül 2–3 tahmin değil uygulanmıştır). Güncel mimari, uç noktalar ve dosya/fonksiyon adları için `README.md` dosyasına bakın.

---

## 1. Puan Stratejisi ve Altın Kurallar

| Alan | Puan | Strateji |
|---|---:|---|
| **Ana Proje (Modül 1 + 2 + 3)** | **35** | Temiz, modüler, hatasız çalışan ve kolay kurulan bir uygulama. Modül 1 bitince panoya ilk repo linkini hemen girin; gece boyu güncelleyin. |
| **Sürpriz Görevler** | **45** | Süre kısadır ve süre dolunca kapanır. Ekranda sürpriz görev çıktığı an herkes mevcut işini `git commit` ile kaydedip tamamen sürpriz göreve geçmelidir. |
| **Kâğıt Kontrolleri** | **20** | Cihazsız, kurayla seçilen 2 kişiyle yapılır. Soru bankasında dosya adları, fonksiyon adları ve mimari sorulur. Her modül sonrası 5 dakikalık ekip içi kod turu yapın. |

### Sürpriz Görev Protokolü (Geldiği An Uygulanacak)
1. Çalışan herkes o anki değişikliğini `git add . && git commit -m "wip: surpriz gorev oncesi"` ile dondurur.
2. Tüm ekip sürpriz görevin metnini ve form alanlarını okur (özellikle zorunlu alanlar ve sayı/kod formatları).
3. En az 1 kişi erken teslimi hazırlar; **süre bitmeden 2 dakika önce** mutlaka "Teslim et" butonuna basılır (sonra kalan sürede güncellenebilir).

---

## 2. Gece Zaman Çizelgesi (20:00 – 07:30)

### 20:00 – 20:30 | Veri İndirme, İlk Çalıştırma ve GitHub Kurulumu
- [ ] Panodan `yerlesimler.json` ve `yollar.json` dosyalarını indirip `data/` klasörüne koyun.
- [ ] Uygulamayı çalıştırıp veritabanına otomatik aktarımı doğrulayın:
  ```bash
  uvicorn backend.main:app --reload --port 8000
  ```
- [ ] `http://127.0.0.1:8000` üzerinden 7 merkez + 16 köy + 30 yolun haritada doğru göründüğünü kontrol edin.
- [ ] GitHub reposunu oluşturup ilk çalışan sürümü `main` dalına push'layın.

### 20:30 – 21:30 | Modül 1 İsterlerinin Tek Tek Doğrulanması (15 Puan)
- [ ] **1.1 (2p):** Uygulama kapanıp açıldığında verilerin `kis_kalkani.db` içinde kalıcı olduğunu doğrulayın.
- [ ] **1.2 (2p):** İlçe filtresi + rakım ve nüfusa göre artan/azalan sıralamanın gerçek verilerle sorunsuz çalıştığını kontrol edin.
- [ ] **1.3 (2p):** Yol listesinde durum (`acik`/`riskli`/`kapali`), tip (`asfalt`/`stabilize`/`toprak`) ve `hava_bolgesi` filtrelerini tek tek ve birlikte deneyin.
- [ ] **1.4 (3p):** Haritada yol renklerinin yeşil (`acik`), turuncu (`riskli`), kırmızı (`kapali`) olduğunu doğrulayın.
- [ ] **1.5 (2p):** Bir yolun durumunu arayüzden değiştirip `kim`, `ne_zaman`, `eski_durum → yeni_durum`, `gerekce` kaydının hem yol detayında hem "Geçmiş" sekmesinde göründüğünü test edin.
- [ ] **1.6 (1p):** Bir köy veya ilçe merkezine tıklayıp bağlı yollar ve komşu yerleşimlerin doğru listelendiğini kontrol edin.
- [ ] **1.7 (2p):** `http://127.0.0.1:8000/docs` üzerinden:
  - Olmayan yol id'si ile `PATCH /api/yollar/Y999/durum` → **404** döndüğünü doğrulayın.
  - Geçersiz durum değeriyle (`"buzlu"`) `PATCH /api/yollar/Y01/durum` → **400** döndüğünü doğrulayın.
- [ ] **1.8 (1p):** `README.md` içindeki kurulum/çalıştırma adımlarını gözden geçirin.
- [ ] **Panodan İlk Teslim:** GitHub repo linkini ve tamamlanan `1.1–1.8` kutucuklarını işaretleyip gönderin.
- [ ] **5 Dakikalık Kâğıt Provası #1:** Ekipçe aşağıdaki "Kod Haritası" bölümünü sesli tekrar edin.

### 21:30 – 02:30 | Modül 2 Hazırlığı ve Geliştirmesi (Tahmini: Hava & Risk Motoru)
> Modül 2 yayınlandığında yeni gelen gereksinimleri mevcut mimariyi bozmadan ayrı bir modüle ekleyin.

- **Öngörülen Mimari Eklentisi:**
  1. `backend/risk.py` dosyası açın (risk hesaplama kuralları burada toplansın).
  2. `yerlesimler` ve `yollar` içindeki `hava_bolgesi`, `en_yuksek_rakim_m`, `tip` (`asfalt`/`stabilize`/`toprak`) alanlarını kullanacak şekilde saf, test edilebilir fonksiyonlar yazın (ör. `yol_riski_hesapla(yol, hava)`).
  3. Yeni endpoint'leri `backend/main.py` içine ekleyin (ör. `POST /api/hava-guncelle`, `GET /api/riskler`).
  4. `frontend/app.js` içinde harita/yol detayına risk skorunu veya otomatik uyarı rozetini ekleyin.
  5. `tests/test_api.py` içine Modül 2 için yeni birim/API testleri yazın.
- [ ] Modül 2 bitince `git push`, pano teslimini güncelleyin ve **Kâğıt Provası #2** yapın.

### 02:30 – 06:30 | Modül 3 Hazırlığı ve Geliştirmesi (Tahmini: Güvenli Rota / En Yakın Hastane)
> Başlangıçtaki problem tanımı: *"bir köyden en yakın hastaneye güvenli rotayı bulan karar destek sistemi"*.

- **Öngörülen Mimari Eklentisi:**
  1. `backend/rota.py` dosyası açın.
  2. `yollar` tablosundaki çift yönlü bağlantılardan komşuluk grafı kurun (`graf_olustur(yollar)`).
  3. `kapali` yolları elerken `riskli` yollara ceza katsayısı/maliyet ekleyen **Dijkstra** (veya en kısa/en güvenli yol) fonksiyonunu yazın (`en_guvenli_rota(baslangic_id, yerlesimler, yollar)`).
  4. Hedef olarak `hastane == True` olan tüm ilçe merkezlerini değerlendirip en düşük maliyetli/en güvenli hastaneye giden rotayı, toplam mesafeyi ve geçilen yolları döndürün.
  5. `frontend/app.js` içinde "Rota Bul" seçimi ekleyin ve dönen rota üzerindeki yolları haritada kalın/parlak vurgulu (ör. mavi/camgöbeği kesikli veya parlak çizgi) çizin.
  6. `tests/test_api.py` içine kapalı yol olduğunda alternatif rotaya dönme ve hiç rota yoksa anlamlı durum/hata dönme testlerini ekleyin.
- [ ] Modül 3 bitince `git push`, pano teslimini güncelleyin ve **Kâğıt Provası #3** yapın.

### 06:30 – 07:15 | Temiz Kurulum Testi ve Hata Avı
- [ ] `kis_kalkani.db` dosyasını geçici olarak silip (veya başka bir klasöre klonlayıp) `README.md` komutlarıyla sıfırdan ayağa kaldırın:
  1. `pip install -r requirements.txt`
  2. `uvicorn backend.main:app --port 8000`
  3. `pytest -v` (tüm testler yeşil olmalı)
- [ ] `README.md` dosyasını Modül 2 ve Modül 3'te eklenen yeni özellikler, yeni endpoint'ler ve varsa yeni ortam/dosya gereksinimleriyle güncelleyin.
- [ ] Demo sırasında oluşabilecek tüm edge case'leri deneyin (boş form, olmayan ID, tüm yolların kapalı olması vb.).

### 07:15 – 07:30 | Final Teslim (Kesin Bitiş: 07:30)
- [ ] Son değişiklikleri GitHub'a push'layın.
- [ ] Canlı demo açtıysanız linkini test edin.
- [ ] Yarışma panosunda tüm tamamlanan isterlerin işaretli olduğunu doğrulayıp **son kez "Teslimi güncelle"** butonuna basın.

---

## 3. Ekip İş Bölümü Önerisi

### 2 Kişilik Ekip
- **Kişi 1 (Backend & Algoritma):** `backend/db.py`, `backend/main.py`, Modül 2 (`risk.py`), Modül 3 (`rota.py`), `tests/test_api.py`.
- **Kişi 2 (Frontend & Doğrulama):** `frontend/index.html`, `frontend/style.css`, `frontend/app.js`, API entegrasyonu, `README.md`, pano teslim takibi ve manuel testler.

### 3+ Kişilik Ekip
- **Kişi 1 (Backend & DB):** API endpoint'leri, veritabanı şemaları, hata kodları (`400`/`404`).
- **Kişi 2 (Algoritma & Test):** Modül 2 risk motoru, Modül 3 Dijkstra/rota, `pytest` test senaryoları.
- **Kişi 3 (Frontend & Harita):** Leaflet haritası, filtreler, detay panelleri, rota görselleştirme ve `README.md`.

> **Kural:** Kişiler farklı dosyalarda çalışsın; `backend/main.py` ve `frontend/app.js` üzerinde aynı anda düzenleme yapılacaksa kısa haberleşip sık commit atın.

---

## 4. Kâğıt Kontrolü (20 Puan) İçin "Kod Haritası" Özeti

Kura kime çıkarsa çıksın, aşağıdaki dosya ve fonksiyon adlarını bilmelidir:

### Ekstra işlevler
- `backend/service.py → operator_dogrula` ayarlandığında yazma uçlarında operatör anahtarını denetler.
- `backend/rota.py → cikis_plani` günlük rotaları, ilk erişimi ve en düşük maliyeti bulur.
- `backend/rota.py → kureme_onceligi` kapalı yolları ayrı ayrı açarak erişim kazanacak nüfusu sıralar.
- `backend/rota.py → izole_koyler` seçilen araçla hastaneye ulaşamayan köyleri bulur.

### Dosya Yapısı
- `backend/db.py` → SQLite bağlantısı ve JSON veri aktarımı
- `backend/models.py` → İstek/yanıt modelleri ve geçerli durum/tip sabitleri
- `backend/main.py` → FastAPI uygulaması ve tüm REST endpoint'leri
- `frontend/index.html` → Sayfa düzeni ve sekmeler
- `frontend/style.css` → Koyu tema ve harita/panel stilleri
- `frontend/app.js` → Harita çizimi, API çağrıları ve form işlemleri
- `tests/test_api.py` → Otomatik API testleri

### Veritabanı Tabloları (`backend/db.py`)
1. `yerlesimler` (`id`, `ad`, `ilce`, `tur`, `rakim_m`, `lat`, `lon`, `hastane`, `nufus`)
2. `yollar` (`id`, `baslangic`, `bitis`, `uzunluk_km`, `tip`, `en_yuksek_rakim_m`, `hava_bolgesi`, `durum`)
3. `yol_durum_gecmisi` (`id`, `yol_id`, `kim`, `ne_zaman`, `eski_durum`, `yeni_durum`, `gerekce`)

### Önemli Fonksiyonlar
- **Backend (`backend/db.py`):**
  - `get_connection()`: SQLite bağlantısı açar (`Row` + `PRAGMA foreign_keys = ON`).
  - `init_db()`: Tabloları oluşturur.
  - `import_json_data()`: `yerlesimler.json` (`merkezler` + `koyler`) ve `yollar.json` dosyalarını veritabanına aktarır.
- **API (`backend/main.py`):**
  - `create_app()`: FastAPI uygulamasını kurar, açılışta `init_db` ve `import_json_data` çalıştırır.
  - `yerlesim_listesi()`: İlçe filtresi + rakım/nüfus/ad sıralaması (`GET /api/yerlesimler`).
  - `yerlesim_detay()`: Yerleşim detayı + bağlı yollar + komşular (`GET /api/yerlesimler/{yerlesim_id}`, yoksa `404`).
  - `yol_listesi()`: Durum, tip ve hava bölgesi filtresi (`GET /api/yollar`).
  - `yol_durumu_guncelle()`: Durumu günceller ve `yol_durum_gecmisi` tablosuna kayıt ekler (`PATCH /api/yollar/{yol_id}/durum`, yoksa `404`, geçersiz durum/boş alan varsa `400`).
  - `yol_gecmisi()`: Bir yolun geçmişini döner (`GET /api/yollar/{yol_id}/gecmis`).
- **Frontend (`frontend/app.js`):**
  - `tumVeriyiTazele()`: Tüm yerleşim ve yolları çekip özet, filtre ve listeleri yeniler.
  - `haritayiCiz()`: Yerleşimleri daire işaretçi, yolları durum rengine göre (`acik`: yeşil, `riskli`: turuncu, `kapali`: kırmızı) `L.polyline` olarak çizer.
  - `yerlesimSec(id)` / `yolSec(id)`: Seçilen yerleşim veya yolun detayını alttaki panelde açar.
  - `durumKaydet(event, yolId)`: Formdan aldığı değerleri `PATCH /api/yollar/{yolId}/durum` ile kaydeder.

---

## 5. Git ve Teslim Hızlı Komutları

```bash
# Durumu gör
git status

# Değişiklikleri kaydet (sürpriz görev öncesi veya modül bitince)
git add .
git commit -m "modul-1: temel sistem tamamlandi"
git push

# Testleri çalıştır
pytest -v

# Sunucuyu başlat
uvicorn backend.main:app --reload --port 8000
```

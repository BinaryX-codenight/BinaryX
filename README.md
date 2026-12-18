# Kış Kalkanı · CodeNight 2026 (BinaryX)

Bitlis ilindeki ilçe merkezleri (hastaneler) ile köyler arasındaki yolların durumunu takip eden, harita üzerinden görselleştiren ve yol durum değişikliklerini gerekçeli geçmişe kaydeden karar destek sistemi.

## Klasör Yapısı

```text
├── compose.yaml            # Çekirdek (core, 8000) ve ajan (agent, 8001) servisleri
├── cekirdek/Dockerfile     # Çekirdek servis imajı
├── ajan/Dockerfile         # Ajan servis imajı
├── .github/workflows/tests.yml  # CI: pytest + Docker Compose sağlık ve ambulans sorgusu
├── backend/
│   ├── main.py             # FastAPI uygulaması, REST ve /internal uçları
│   ├── agent.py            # Karar ajanı: Türkçe soru çözümleme (POST /sor) ve çekirdek çağrıları
│   ├── service.py          # X-Service-Key ve isteğe bağlı X-Operator-Key doğrulaması
│   ├── import_validation.py  # İçe aktarılan kayıt ve bağlantı doğrulaması (kirli veri)
│   ├── db.py               # SQLite tablo kurulumu ve JSON içe aktarım (seed)
│   ├── models.py           # Pydantic veri modelleri ve geçerli enum sabitleri
│   ├── risk.py             # Saatlik hava verisinden yol risk skoru (S4 kuralları dahil)
│   └── rota.py             # En yakın hastane rotası, çıkış planı, küreme önceliği, izole köyler
├── frontend/
│   ├── index.html          # Ana arayüz iskeleti
│   ├── style.css           # Koyu kış teması stilleri
│   ├── app.js              # MapLibre GL JS ile 2D harita ve 3D uydu görünümü, filtreler, durum güncelleme, rota
│   └── operasyon.js        # Arama, ağ hataları, çıkış planı, küreme önceliği ve JSON raporları
├── data/
│   ├── yerlesimler.json
│   ├── yollar.json
│   ├── hava.json
│   └── S1_kapatma_listesi.json  # S1 fırtına uyarısı kapatma listesi
├── tests/
│   ├── test_agent.py       # Ajan ve hava verisi kesintisi testleri
│   ├── test_api.py         # API testleri
│   ├── test_risk_route.py  # Risk ve rota birim testleri
│   └── ornek_testler.json
├── YOL_PLANI.md            # Gece öncesi ilk plan (güncel değil)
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
| `GET` | `/api/hastane-onerisi?baslangic=K15&arac=4x4&saat=7` | Normal rota, ulaşılabilir diğer hastaneler ve yoğunluk önerisi |
| `GET` | `/api/cikis-plani?baslangic=K08&arac=4x4` | 24 saatlik plan, ilk erişim ve en düşük maliyet |
| `GET` | `/internal/cikis-plani?baslangic=K08&arac=4x4` | Ajan için aynı plan, `X-Service-Key` zorunlu |
| `GET` | `/api/kureme-onceligi?saat=5&arac=4x4` | Kapalı yolların tek tek açılmasıyla erişim kazanacak nüfus |
| `GET` | `/api/erisim-analizi?saat=6&arac=standart` | Saat ve araç bazında hastaneye erişim |

## Ekstra geliştirmeler (modüller dışı)

- **Kalıcı veritabanı.** `backend/db.py` içindeki `get_connection`, `DB_PATH` klasörünü gerektiğinde oluşturur ve Compose yol durumlarını `core-db` biriminde saklar.
- **Operatör koruması.** `backend/service.py` içindeki `operator_dogrula`, `OPERATOR_KEY` boş olmayan bir değere ayarlandığında yalnızca yazma isteklerinde `X-Operator-Key` başlığını doğrular.
- **Saatlik çıkış planı.** `backend/rota.py` içindeki `cikis_plani`, `GET /api/cikis-plani?baslangic=K08&arac=4x4` üzerinden 24 saati karşılaştırır ve en erken erişim ile en düşük maliyetli çıkışı gösterir.

### Hastane ve trafik yoğunluğuna göre alternatif

**Simülasyon.** Doluluk ve trafik oranları örnek verilerdir. Gerçek hasta kabul durumunu, seyahat süresini veya canlı trafik akışını göstermez. Karar destek ekranı sevk işlemi yapmaz.

**Denemek için** Saat ve rota panelinden Bozdağ (K15), 07.00 ve 4x4 seçip **Rota bul** düğmesine basın. **Hastaneleri karşılaştır** ile seçenekleri inceleyin. **Haritada göster** yalnızca seçilen güzergâhı vurgular. Saat, araç veya yol durumu değiştiğinde seçenekler yeniden hesaplanır.

| Başlangıç verileriyle 07.00 | Yol | Yol maliyeti | Doluluk | Trafik | Karşılaştırma puanı |
|---|---|---:|---:|---:|---:|
| Güroymak (normal) | Y29 → Y28 | 19,5 | %94 | %84,6 | 54,80 |
| Bitlis Merkez (öneri) | Y30 → Y13 | 29 | %32 | %15,6 | 39,93 |

`backend/rota.py` içindeki `hastane_onerisi` her hastane için mevcut motorun en düşük maliyetli geçerli rotasını kullanır. Kapalı yollar ve standart araç için riskli yollar elenir. Trafik oranı yol uzunluğuna göre ağırlıklı ortalamadır. Örnek karşılaştırma puanı `yol maliyeti × (1 + trafik / 100) + doluluk / 5` olarak hesaplanır. Bu ağırlıklar demo tercihleridir. Bir başka hastane ancak puanı daha düşükse ve rotasında daha fazla riskli yol yoksa önerilir. `/api/rota`, günlük plan ve ajan aynı temel maliyeti kullanmaya devam eder.

`data/yogunluk.json` içinde `hastaneler` ve `yollar` anahtarları kimlik bazında 0–100 arasında varsayılan yüzdeler içerir. `saatler` altındaki 0–23 saat kayıtları yalnızca belirtilen değerleri değiştirir. Dosya her sorguda okunur. Eksik veya geçersiz yüzdeler sıfır kabul edilmez. Normal rotanın puanı hesaplanamazsa otomatik öneri yapılmaz.

### Plan ve küreme örnekleri

**Saatlik çıkış planı.** `GET /api/cikis-plani?baslangic=K08&arac=4x4`, `backend/rota.py` içindeki `cikis_plani` ile 24 saati karşılaştırır. Başlangıç verilerinde K08 için 05.00’te erişim yoktur. İlk çıkış 06.00’da Mutki’ye Y20 üzerinden 33 birim, en düşük maliyetli ilk çıkış 07.00’de Y19 → Y18 → Y17 üzerinden 29 birimdir. `backend/agent.py` içindeki `ask`, “K08’den 4x4 ambulans ne zaman çıkmalı?” sorusunu korumalı `/internal/cikis-plani` üzerinden yanıtlar.

**Kar küreme önceliği.** `GET /api/kureme-onceligi?saat=5&arac=4x4`, `backend/rota.py` içindeki `kureme_onceligi` ile kapalı yolları tek tek açılmış varsayar. Örneğin Y20 açılırsa K08 doğrudan Mutki’ye erişir. Öneriler erişim kazanan nüfusa göre sıralanır. Her senaryo bağımsızdır, etkiler toplanmaz ve yol kayıtları değişmez.

**Hava ve araç bazında erişim.** `GET /api/erisim-analizi?saat=6&arac=standart`, `backend/main.py` içindeki `hastane_erisim_analizi` ve `backend/rota.py` içindeki `izole_koyler` ile etkin yol durumlarını kullanır. K08’e 06.00’da 4x4 erişebilir, standart araç riskli Y20’yi kullanamaz. Saat verilmezse eski manuel sonuç ve alanlar korunur.

### Risk ve rota kuralları

- Yol tipi puanı asfalt/stabilize/toprak için `0/1/2`'dir. Kar, rüzgâr, rakım ve sıcaklık puanları görev tablosundaki eşiklerle toplanır.
- Toplam `0–2` açık, `3–4` riskli, `5+` kapalıdır.
- Elle kapalı yol hava durumundan bağımsız kapalı kalır; elle riskli yolun etkin durumu en az risklidir.
- Standart araç yalnızca açık, 4x4 araç açık ve riskli yolları kullanır. Riskli yol maliyeti uzunluğun `1.5` katıdır.
- Hava verisi 15 Ocak 2027 senaryosuna aittir; saat `00`–`23` arasında verilir.

Varsayılan `kural=s4` seçeneği 22.00 dahil, 06.00 hariç olmak üzere 1800 m ve üzeri yollara ek bir gece puanı verir. Sıcaklık 0 °C üzerindeyken toprak yollara bir çamur puanı eklenir. İlk Modül 2 sonuçlarını yeniden üretmek için `/riskler` ve `/rota` isteklerine `kural=m2` ekleyin. Örneğin `/riskler?saat=01&kural=m2` ile Y26 skoru 4, S4 ile 5 olur.

Haritadaki saat seçicisi yolları seçilen saatin riskine göre renklendirir. Köy ve araç seçerek hastaneye rota sorgulayabilirsiniz. Örnek çıktılar `tests/ornek_testler.json` ile doğrulanır.

Harita için WebGL ve çevrimiçi harita katmanlarına erişim gerekir. Çizgiler yerleşim bağlantılarını şematik gösterir. `/api/erisim-analizi?saat=05` 4x4 erişimini saatlik risklere göre hesaplar. Saat verilmezse yalnız kayıtlı yol durumları kullanılır.

## Testleri Çalıştırma

```bash
pytest -v
```

GitHub Actions, her push ve pull request'te bu testleri otomatik çalıştırır.

### Doğrulanmış test sonuçları

Bonus özellikleri içeren sürümde `python -m pytest -v` ile **45/45 test** yerel ortamda geçti. [Güncel pytest ve Docker Compose sonuçlarını GitHub Actions üzerinde inceleyin](https://github.com/BinaryX-codenight/BinaryX/actions/workflows/tests.yml?query=branch%3Amain).

Ekran Görüntüsü Örneği:
<img width="1681" height="642" alt="image" src="https://github.com/user-attachments/assets/3424ee80-9f0c-4c00-b2bc-ced422e0466d" />

#### Önceki sürümün doğrulama kaydı

[`db3e684` sürümünün GitHub Actions sonuçlarını görüntüle](https://github.com/BinaryX-codenight/BinaryX/actions/runs/50216803553)

| Test | Sonuç |
|---|---|
| Otomatik testler (pytest) | ✅ 31/31 geçti |
| Docker Compose | ✅ İki servis de başlatıldı |
| Çekirdek servis | ✅ `GET /health` başarılı (8000) |
| Ajan servisi | ✅ `GET /health` başarılı (8001) |
| Servisler arası iletişim | ✅ Bozdağ 06.00 ambulans sorgusu 4x4 için güncel hava verisiyle Y29 → Y28 rotasını döndürdü |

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
“Ambulans”, “4x4” ve “dört çeker” ifadeleri 4x4 aracı seçer. Harici dil modeli gerekmez.
Ajan /internal/yerlesimler ve /internal/karar çağrılarında X-Service-Key
başlığı kullanır. Yerel demo anahtarını değiştirmek için kökteki .env dosyasına
`SERVICE_KEY=...` yazın. Mevcut herkese açık API uçları korunmuştur.

Çekirdek her ajan sorgusunda data/hava.json dosyasını okur. Okuma hatasında
aynı saat için bellekteki son geçerli veriyi kullanır ve cevapta bunu belirtir.
Yeniden başlatma belleği temizler. Geçerli veri hiç yoksa HTTP 503 döner.
Yol durumları `core-db` volume’unda kalıcıdır. Sıfırlamak için `docker compose down -v` çalıştırılır. **Bu komut kayıtlı veritabanını ve geçmişi siler.** Önceki `database` birimindeki veriler otomatik taşınmaz.

İsteğe bağlı yazma koruması için `OPERATOR_KEY` değerini çalıştırma ortamında veya Compose için kökteki `.env` dosyasında tanımlayın. Değişken tanımsız veya boşsa yazma işlemleri anahtar gerektirmez. Tarayıcı yalnızca doğrulanan anahtarı `localStorage` içinde saklar. Paylaşılan cihazlarda işlem sonunda `localStorage.removeItem("operatorKey")` ile temizleyin.

Yerel Python kurulumu ayrı bir SQLite dosyası kullanır. Test komutu `python -m pytest -q`.

Docker olmadan iki ayrı PowerShell penceresinde proje kökünden servisleri başlatabilirsiniz. Her iki pencerede de aynı `SERVICE_KEY` değerini kullanın. Demo anahtarını paylaşılan ortamlarda değiştirin.

```powershell
# Pencere 1
$env:SERVICE_KEY = "local-demo-only"
python -m uvicorn backend.main:app --port 8000
```

```powershell
# Pencere 2
$env:SERVICE_KEY = "local-demo-only"
python -m uvicorn backend.agent:app --port 8001
```
## Geliştirilebilecek kısımlar

Gece içinde süre yetmediği için aşağıdakiler sonraki adım olarak bırakıldı:

- **Modül 3 için PR akışı.** Modül 3 doğrudan birleştirildi. Sonraki değişiklikler `feature/*` → `dev` → `main` PR'larıyla, CI geçtikten sonra birleştirilmeli.
- **Çevrimdışı harita.** MapLibre GL JS ve harita katmanları çevrimiçi kaynaklardan yükleniyor. İnternet yokken haritanın açılması için kütüphane `frontend/` altından sunulabilir ve yerel bir şematik katman eklenebilir.
- **Bağımlılık sürümlerinin sabitlenmesi.** `requirements.txt` içindeki `>=` sürümleri sabit sürümlerle değiştirilmeli. Böylece kurulum her makinede aynı sonucu verir ve Starlette'in `httpx` test istemcisi uyarısı giderilir.
- **Yetkilendirme.** Operatör koruması tek bir paylaşılan anahtarla (`OPERATOR_KEY`) çalışıyor. Kullanıcı bazlı giriş eklenirse durum geçmişindeki `kim` alanı da otomatik ve güvenilir dolar.
- **Ajanın dil anlama kapsamı.** Kural tabanlı çözümleyici tek yerleşim ve tam saat bekliyor. Birden fazla yerleşim, "yarım saat sonra" gibi göreli zamanlar ve yazım hataları için kapsam genişletilebilir.
- **Uçtan uca testler.** Arayüz (harita, filtreler, operasyon paneli) için tarayıcı tabanlı testler eklenebilir.


## İsterlerin kod ve API karşılıkları

Üç modül aynı projede çalışır. Çekirdek ve ajan, `compose.yaml` içinde ayrı servisler olarak tanımlıdır. İki servisin giriş dosyası da mevcut `backend/` dizinindedir. Servislerin imaj tanımları `cekirdek/` ve `ajan/` klasörlerindedir.

| İster | Dosya veya uç nokta | Uygulama ve eksikler |
|---|---|---|
| 1.1 Kalıcı veri | `backend/db.py` → `import_json_data`, `POST /api/ice-aktar` | Yerleşim ve yol JSON dosyalarını SQLite veritabanına aktarır. |
| 1.2 Yerleşim listesi | `GET /api/yerlesimler` | `ilce` ile filtreler. `sirala` ve `yon` ile rakım veya nüfusa göre sıralar. |
| 1.3 Yol listesi | `GET /api/yollar` | `durum`, `tip` ve `hava_bolgesi` filtrelerini birlikte destekler. |
| 1.4 Harita | `frontend/app.js` → `haritayiCiz`, `katmanlariGuncelle` | Yerleşimleri ve yolları gösterir. Açık yollar yeşil, riskli yollar turuncu, kapalı yollar kırmızıdır. |
| 1.5 Durum ve geçmiş | `PATCH /api/yollar/{yol_id}/durum`, `GET /api/yollar/{yol_id}/gecmis` | Değişikliği yapan kişiyi, zamanı, eski ve yeni durumu, gerekçeyi kaydeder. |
| 1.6 Yerleşim detayı | `GET /api/yerlesimler/{yerlesim_id}` | Bağlı yolları ve komşu yerleşimleri döndürür. |
| 1.7 REST ve hata kodları | `backend/main.py`, `backend/models.py`, `tests/test_api.py` | Bulunamayan yol için 404, geçersiz durum için 400 döndürür. |
| 1.8 Proje açıklaması ve kurulum | `README.md` | Giriş, Kurulum ve Çalıştırma bölümlerinde açıklama ve komutlar bulunur. |
| 2.1 Saatlik hava | `GET /hava?ilce=Hizan&saat=05`, `data/hava.json` | İlçe ve saate ait hava kaydını döndürür. |
| 2.2 Yol riski | `backend/risk.py` → `score_roads`, `GET /riskler?saat=05` | Skoru ve manuel durumu birlikte değerlendirir. S4 gece ve çamur kuralları eklendi. Özgün beş örnek `kural=m2` ile sınanır. S4 varsayılan kuralları ayrıca test edilir. |
| 2.3 Hastane rotası | `backend/rota.py` → `en_yakin_hastane`, `GET /rota?baslangic=K15&arac=4x4&saat=06` | En düşük maliyetli hastaneyi, maliyeti ve sıralı yolları veya `ULASILAMAZ` sonucunu döndürür. |
| 2.4 Haritada saat seçimi | `frontend/index.html` → `risk-saat`, `frontend/app.js` → `riskSaatiniDegistir` | Seçilen saatin risklerini alır ve yol renklerini yeniler. |
| 2.5 Birim testleri | `tests/test_risk_route.py` | Dört risk ve üç rota birim testi eşikleri, manuel durumu, araç seçimini, kapalı ağı ve en düşük maliyeti sınar. |
| 2.6 Git iş akışı | Git geçmişi ve `README.md` içindeki Git iş akışı | `main`, `dev` ve `feature/*` dalları ile açıklayıcı commit mesajları var. Modül 2 için [PR #1](https://github.com/BinaryX-codenight/BinaryX/pull/1) ve [PR #2](https://github.com/BinaryX-codenight/BinaryX/pull/2) birleştirildi. Modül 3 doğrudan birleştirildi, bu modül için PR **yapılmadı**. |
| 2.7 Sürekli entegrasyon | `.github/workflows/tests.yml` | GitHub Actions her push ve Pull Request için pytest çalıştıracak şekilde yapılandırıldı. |
| 3.1 İki servis ve kimlik doğrulama | `backend/main.py`, `backend/agent.py`, `backend/service.py`, `compose.yaml` | Ajan, çekirdeğin `/internal/yerlesimler` ve `/internal/karar` uçlarına `X-Service-Key` başlığıyla erişir. |
| 3.2 Doğal dil ve gerekçeli yanıt | `POST /sor` → `backend/agent.py` içindeki `parse`, `ask`, `explain` | Kural tabanlı çözümleyici yerleşim, saat ve aracı belirler. JSON yanıtı rota, yol durumları ve risk skorlarıyla gerekçe sunar. |
| 3.3 Hesapların kaynağı | `GET /internal/karar`, `backend/risk.py`, `backend/rota.py` | Çekirdek skor, durum ve maliyeti hesaplar. Ajan bu değerleri yanıta aktarır. Harici dil modeli kullanılmaz. |
| 3.4 Başlatma, sağlık ve loglar | `cekirdek/Dockerfile`, `ajan/Dockerfile`, `compose.yaml`, `GET /health` (8000 ve 8001), `backend/agent.py` | GitHub Actions iki servisi Docker Compose ile başlattı ve her iki servisin sağlık kontrolünü ve örnek ambulans sorgusunu doğruladı. Ajan işlem adımlarını loglar. |
| 3.5 Hava verisi kesintisi | `backend/main.py` → `karar`, `backend/agent.py` → `ask`, `tests/test_agent.py` | Aynı saatin bellekteki son geçerli verisini kullanır ve yanıtta belirtir. Geçerli veri yoksa 503 döndürür. |

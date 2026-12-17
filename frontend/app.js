// Yol durumuna gore haritada kullanilacak cizgi renkleri (Ister 1.4)
const DURUM_RENK = {
  acik: "#3ccf8e",
  riskli: "#f2b84b",
  kapali: "#ff6b6b",
};

const DURUM_SINIF = {
  acik: "ok",
  riskli: "uyari",
  kapali: "kotu",
};

const DURUM_ETIKET = {
  acik: "Açık",
  riskli: "Riskli",
  kapali: "Kapalı",
};

const state = {
  yerlesimler: [],
  yollar: [],
  haritaYerlesimSozluk: {},
  seciliTip: null, // 'yerlesim' | 'yol'
  seciliId: null,
  haritaOdaklandi: false,
};

// Leaflet harita kurulumu
const harita = L.map("harita").setView([38.4, 42.1], 10);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  attribution: "&copy; OpenStreetMap",
  maxZoom: 18,
}).addTo(harita);

const yolKatmani = L.layerGroup().addTo(harita);
const yerlesimKatmani = L.layerGroup().addTo(harita);

function toastGoster(mesaj, hata = false) {
  const kutu = document.getElementById("toast");
  const el = document.createElement("div");
  el.className = "toast-oge" + (hata ? " hata" : "");
  el.textContent = mesaj;
  kutu.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

async function apiGet(url) {
  const res = await fetch(url);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "API hatasi");
  }
  return res.json();
}

function ozetGuncelle(tumYerlesimler, tumYollar) {
  document.getElementById("ozet-yerlesim").textContent = `${tumYerlesimler.length} Yerleşim`;
  document.getElementById("ozet-acik").textContent = `${tumYollar.filter((y) => y.durum === "acik").length} Açık`;
  document.getElementById("ozet-riskli").textContent = `${tumYollar.filter((y) => y.durum === "riskli").length} Riskli`;
  document.getElementById("ozet-kapali").textContent = `${tumYollar.filter((y) => y.durum === "kapali").length} Kapalı`;

  const uyari = document.getElementById("bos-uyari");
  uyari.classList.toggle("gizli", tumYerlesimler.length > 0 && tumYollar.length > 0);
}

function filtreSecenekleriniDoldur(tumYerlesimler, tumYollar) {
  const ilceSel = document.getElementById("filtre-ilce");
  const mevcutIlce = ilceSel.value;
  const ilceler = [...new Set(tumYerlesimler.map((y) => y.ilce))].sort((a, b) => a.localeCompare(b, "tr"));
  ilceSel.innerHTML = '<option value="">Tüm İlçeler</option>' +
    ilceler.map((i) => `<option value="${i}">${i}</option>`).join("");
  ilceSel.value = mevcutIlce;

  const havaSel = document.getElementById("filtre-hava");
  const mevcutHava = havaSel.value;
  const bolgeler = [...new Set(tumYollar.map((y) => y.hava_bolgesi))].sort((a, b) => a.localeCompare(b, "tr"));
  havaSel.innerHTML = '<option value="">Tümü</option>' +
    bolgeler.map((b) => `<option value="${b}">${b}</option>`).join("");
  havaSel.value = mevcutHava;
}

// Harita katmanlarini temizleyip guncel yol ve yerlesim verilerine gore yeniden cizer
function haritayiCiz() {
  yolKatmani.clearLayers();
  yerlesimKatmani.clearLayers();

  const noktalar = [];

  // 1) Yollar: baslangic ve bitis koordinatlari arasina durum rengine gore cizgi cizilir
  for (const yol of state.yollar) {
    const b = state.haritaYerlesimSozluk[yol.baslangic];
    const s = state.haritaYerlesimSozluk[yol.bitis];
    if (!b || !s) continue;

    const secili = state.seciliTip === "yol" && state.seciliId === yol.id;
    const cizgi = L.polyline(
      [
        [b.lat, b.lon],
        [s.lat, s.lon],
      ],
      {
        color: DURUM_RENK[yol.durum] || "#94a3b8",
        weight: secili ? 7 : 4,
        opacity: secili ? 1 : 0.85,
      }
    );

    cizgi.bindTooltip(`${yol.id}: ${b.ad} ↔ ${s.ad} (${DURUM_ETIKET[yol.durum] || yol.durum}, ${yol.uzunluk_km} km)`);
    cizgi.on("click", () => yolSec(yol.id));
    cizgi.addTo(yolKatmani);
  }

  // 2) Yerlesimler: hastaneli ilce merkezleri mavi ve buyuk, koyler acik renkli daire olarak cizilir
  for (const y of state.yerlesimler) {
    noktalar.push([y.lat, y.lon]);
    const merkezMi = y.tur === "merkez";
    const secili = state.seciliTip === "yerlesim" && state.seciliId === y.id;

    const isaret = L.circleMarker([y.lat, y.lon], {
      radius: merkezMi ? (secili ? 11 : 8) : (secili ? 8 : 5),
      color: secili ? "#ffffff" : merkezMi ? "#ffffff" : "#94a3b8",
      weight: secili ? 3 : merkezMi ? 2 : 1,
      fillColor: merkezMi ? "#3d8bd9" : "#e2e8f0",
      fillOpacity: 0.95,
    });

    const etiket = merkezMi ? `${y.ad} (Hastane)` : `${y.ad} (${y.ilce})`;
    isaret.bindTooltip(etiket);
    isaret.on("click", () => yerlesimSec(y.id));
    isaret.addTo(yerlesimKatmani);
  }

  if (!state.haritaOdaklandi && noktalar.length > 0) {
    harita.fitBounds(noktalar, { padding: [30, 30] });
    state.haritaOdaklandi = true;
  }
}

async function yerlesimleriYukle() {
  const ilce = document.getElementById("filtre-ilce").value;
  const sirala = document.getElementById("sirala-alan").value;
  const yon = document.getElementById("sirala-yon").value;

  const qs = new URLSearchParams({ sirala, yon });
  if (ilce) qs.set("ilce", ilce);

  state.yerlesimler = await apiGet(`/api/yerlesimler?${qs.toString()}`);
  yerlesimListesiCiz();
  haritayiCiz();
}

async function yollariYukle() {
  const durum = document.getElementById("filtre-durum").value;
  const tip = document.getElementById("filtre-tip").value;
  const hava = document.getElementById("filtre-hava").value;

  const qs = new URLSearchParams();
  if (durum) qs.set("durum", durum);
  if (tip) qs.set("tip", tip);
  if (hava) qs.set("hava_bolgesi", hava);

  state.yollar = await apiGet(`/api/yollar?${qs.toString()}`);
  yolListesiCiz();
  haritayiCiz();
}

async function gecmisiYukle() {
  const kayitlar = await apiGet("/api/gecmis?limit=50");
  const kutu = document.getElementById("genel-gecmis-listesi");
  if (!kayitlar.length) {
    kutu.innerHTML = '<div class="bos-metin">Henüz yol durumu değişikliği kaydı yok.</div>';
    return;
  }
  kutu.innerHTML = kayitlar
    .map(
      (g) => `
      <div class="oge-kart" onclick="yolSec('${g.yol_id}')">
        <div class="oge-baslik">
          <span>${g.yol_id} · ${g.kim}</span>
          <span class="rozet ${DURUM_SINIF[g.yeni_durum] || ""}">${g.eski_durum} → ${g.yeni_durum}</span>
        </div>
        <div class="oge-alt">${g.gerekce}</div>
        <div class="oge-alt">${new Date(g.ne_zaman).toLocaleString("tr-TR")}</div>
      </div>`
    )
    .join("");
}

function yerlesimListesiCiz() {
  const kutu = document.getElementById("yerlesim-listesi");
  if (!state.yerlesimler.length) {
    kutu.innerHTML = '<div class="bos-metin">Eşleşen yerleşim bulunamadı.</div>';
    return;
  }
  kutu.innerHTML = state.yerlesimler
    .map(
      (y) => `
      <div class="oge-kart ${state.seciliTip === "yerlesim" && state.seciliId === y.id ? "secili" : ""}"
           onclick="yerlesimSec('${y.id}')">
        <div class="oge-baslik">
          <span>${y.ad}</span>
          <span class="rozet ${y.hastane ? "buz" : ""}">${y.hastane ? "Hastane" : "Köy"}</span>
        </div>
        <div class="oge-alt">
          İlçe: ${y.ilce} · Rakım: ${y.rakim_m} m${y.nufus != null ? ` · Nüfus: ${y.nufus}` : ""}
        </div>
      </div>`
    )
    .join("");
}

function yolListesiCiz() {
  const kutu = document.getElementById("yol-listesi");
  if (!state.yollar.length) {
    kutu.innerHTML = '<div class="bos-metin">Eşleşen yol bulunamadı.</div>';
    return;
  }
  kutu.innerHTML = state.yollar
    .map((y) => {
      const b = state.haritaYerlesimSozluk[y.baslangic]?.ad || y.baslangic;
      const s = state.haritaYerlesimSozluk[y.bitis]?.ad || y.bitis;
      return `
      <div class="oge-kart ${state.seciliTip === "yol" && state.seciliId === y.id ? "secili" : ""}"
           onclick="yolSec('${y.id}')">
        <div class="oge-baslik">
          <span>${y.id}: ${b} ↔ ${s}</span>
          <span class="rozet ${DURUM_SINIF[y.durum] || ""}">${DURUM_ETIKET[y.durum] || y.durum}</span>
        </div>
        <div class="oge-alt">
          ${y.uzunluk_km} km · ${y.tip} · Hava: ${y.hava_bolgesi} · Max Rakım: ${y.en_yuksek_rakim_m} m
        </div>
      </div>`;
    })
    .join("");
}

// Yerlesim secildiginde detay bilgilerini, komsulari ve bagli yollari alt panelde gosterir (Ister 1.6)
async function yerlesimSec(id) {
  state.seciliTip = "yerlesim";
  state.seciliId = id;
  yerlesimListesiCiz();
  haritayiCiz();

  const detay = await apiGet(`/api/yerlesimler/${id}`);
  harita.panTo([detay.lat, detay.lon]);

  const panel = document.getElementById("detay-panel");
  const komsularHtml = detay.komsular.length
    ? detay.komsular
        .map(
          (k) => `
          <div class="mini-satir" onclick="yerlesimSec('${k.yerlesim.id}')">
            <span><strong>${k.yerlesim.ad}</strong> (${k.yerlesim.ilce}) · ${k.uzunluk_km} km (${k.tip})</span>
            <span class="rozet ${DURUM_SINIF[k.durum] || ""}">${DURUM_ETIKET[k.durum] || k.durum}</span>
          </div>`
        )
        .join("")
    : '<div class="bos-metin">Komşu yerleşim yok.</div>';

  const yollarHtml = detay.bagli_yollar.length
    ? detay.bagli_yollar
        .map(
          (y) => `
          <div class="mini-satir" onclick="yolSec('${y.id}')">
            <span><strong>${y.id}</strong> · ${y.uzunluk_km} km · ${y.tip} · Max ${y.en_yuksek_rakim_m} m</span>
            <span class="rozet ${DURUM_SINIF[y.durum] || ""}">${DURUM_ETIKET[y.durum] || y.durum}</span>
          </div>`
        )
        .join("")
    : '<div class="bos-metin">Bağlı yol yok.</div>';

  panel.innerHTML = `
    <div class="detay-baslik">
      <h2>${detay.ad} (${detay.id})</h2>
      <div>
        <span class="rozet ${detay.hastane ? "buz" : ""}">${detay.hastane ? "İlçe Merkezi · Hastane Var" : "Köy"}</span>
        <span class="rozet">İlçe: ${detay.ilce}</span>
        <span class="rozet">Rakım: ${detay.rakim_m} m</span>
        ${detay.nufus != null ? `<span class="rozet">Nüfus: ${detay.nufus}</span>` : ""}
      </div>
    </div>
    <div class="detay-izgara">
      <div>
        <div class="alt-baslik">Komşu Yerleşimler (${detay.komsular.length})</div>
        ${komsularHtml}
      </div>
      <div>
        <div class="alt-baslik">Bağlı Yollar (${detay.bagli_yollar.length})</div>
        ${yollarHtml}
      </div>
    </div>
  `;
}

// Yol secildiginde durum degistirme formunu ve gecmis kayitlarini alt panelde acar (Ister 1.5)
async function yolSec(id) {
  state.seciliTip = "yol";
  state.seciliId = id;
  yolListesiCiz();
  haritayiCiz();

  const yol = await apiGet(`/api/yollar/${id}`);
  const b = state.haritaYerlesimSozluk[yol.baslangic];
  const s = state.haritaYerlesimSozluk[yol.bitis];
  if (b && s) {
    harita.fitBounds([[b.lat, b.lon], [s.lat, s.lon]], { padding: [50, 50], maxZoom: 12 });
  }

  const gecmisHtml = yol.gecmis.length
    ? yol.gecmis
        .map(
          (g) => `
          <div class="mini-satir" style="cursor:default">
            <div>
              <div><strong>${g.kim}</strong> · ${g.eski_durum} → ${g.yeni_durum}</div>
              <div class="oge-alt">${g.gerekce}</div>
            </div>
            <span class="oge-alt">${new Date(g.ne_zaman).toLocaleString("tr-TR")}</span>
          </div>`
        )
        .join("")
    : '<div class="bos-metin">Bu yol için henüz değişiklik kaydı yok.</div>';

  const panel = document.getElementById("detay-panel");
  panel.innerHTML = `
    <div class="detay-baslik">
      <h2>Yol ${yol.id}: ${b ? b.ad : yol.baslangic} ↔ ${s ? s.ad : yol.bitis}</h2>
      <div>
        <span class="rozet ${DURUM_SINIF[yol.durum] || ""}">${DURUM_ETIKET[yol.durum] || yol.durum}</span>
        <span class="rozet">${yol.uzunluk_km} km</span>
        <span class="rozet">${yol.tip}</span>
        <span class="rozet">Hava: ${yol.hava_bolgesi}</span>
        <span class="rozet">Max Rakım: ${yol.en_yuksek_rakim_m} m</span>
      </div>
    </div>
    <div class="detay-izgara">
      <form id="form-durum" onsubmit="durumKaydet(event, '${yol.id}')">
        <div class="alt-baslik">Yol Durumunu Değiştir</div>
        <div class="form-izgara">
          <div>
            <label>Yeni Durum</label>
            <select id="inp-yeni-durum">
              <option value="acik" ${yol.durum === "acik" ? "selected" : ""}>Açık</option>
              <option value="riskli" ${yol.durum === "riskli" ? "selected" : ""}>Riskli</option>
              <option value="kapali" ${yol.durum === "kapali" ? "selected" : ""}>Kapalı</option>
            </select>
          </div>
          <div>
            <label>Değiştiren (Kim)</label>
            <input id="inp-kim" type="text" placeholder="Örn: Operatör Ayşe" required />
          </div>
        </div>
        <div class="filtre-grup">
          <label>Gerekçe</label>
          <input id="inp-gerekce" type="text" placeholder="Örn: Yoğun tipi ve buzlanma" required />
        </div>
        <button type="submit" class="ana">Durumu Kaydet</button>
      </form>
      <div>
        <div class="alt-baslik">Değişiklik Geçmişi (${yol.gecmis.length})</div>
        ${gecmisHtml}
      </div>
    </div>
  `;
}

// Yol durum formunu PATCH /api/yollar/{id}/durum endpoint'ine gonderir ve ekrani tazeler
async function durumKaydet(event, yolId) {
  event.preventDefault();
  const yeni_durum = document.getElementById("inp-yeni-durum").value;
  const kim = document.getElementById("inp-kim").value.trim();
  const gerekce = document.getElementById("inp-gerekce").value.trim();

  try {
    const res = await fetch(`/api/yollar/${yolId}/durum`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ yeni_durum, kim, gerekce }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.detail || "Güncelleme başarısız");
    }
    toastGoster(`${yolId} durumu '${yeni_durum}' olarak güncellendi.`);
    await tumVeriyiTazele();
    await yolSec(yolId);
  } catch (err) {
    toastGoster(err.message, true);
  }
}

async function tumVeriyiTazele() {
  const [tumYerlesimler, tumYollar] = await Promise.all([
    apiGet("/api/yerlesimler"),
    apiGet("/api/yollar"),
  ]);
  state.haritaYerlesimSozluk = Object.fromEntries(tumYerlesimler.map((y) => [y.id, y]));
  ozetGuncelle(tumYerlesimler, tumYollar);
  filtreSecenekleriniDoldur(tumYerlesimler, tumYollar);
  await Promise.all([yerlesimleriYukle(), yollariYukle(), gecmisiYukle()]);
}

// Sekme gecisleri
document.querySelectorAll(".sekme").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".sekme").forEach((b) => b.classList.remove("aktif"));
    btn.classList.add("aktif");
    const hedef = btn.dataset.sekme;
    document.querySelectorAll(".sekme-icerik").forEach((s) => s.classList.add("gizli"));
    document.getElementById(`sekme-${hedef}`).classList.remove("gizli");
  });
});

// Filtre dinleyicileri
["filtre-ilce", "sirala-alan", "sirala-yon"].forEach((id) => {
  document.getElementById(id).addEventListener("change", yerlesimleriYukle);
});
["filtre-durum", "filtre-tip", "filtre-hava"].forEach((id) => {
  document.getElementById(id).addEventListener("change", yollariYukle);
});

document.getElementById("btn-ice-aktar").addEventListener("click", async () => {
  try {
    const res = await fetch("/api/ice-aktar", { method: "POST" });
    const data = await res.json();
    if (data.imported) {
      toastGoster(`İçe aktarıldı: ${data.yerlesim_sayisi} yerleşim, ${data.yol_sayisi} yol.`);
    } else {
      toastGoster(data.reason || "Veriler yenilendi.");
    }
    state.haritaOdaklandi = false;
    await tumVeriyiTazele();
  } catch (err) {
    toastGoster(err.message, true);
  }
});

window.yerlesimSec = yerlesimSec;
window.yolSec = yolSec;
window.durumKaydet = durumKaydet;

tumVeriyiTazele().catch((err) => toastGoster(err.message, true));

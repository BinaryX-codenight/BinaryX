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
  gorunum: "2d", // '2d' | '3d'
};

// 3D gorunum kamera ve etkilesim durumu
const cam3d = {
  yaw: -0.45,
  pitch: 0.58,
  zoom: 1.0,
  drag: false,
  moved: false,
  lastX: 0,
  lastY: 0,
  hover: null, // { tip: 'yerlesim' | 'yol', id, text, x, y }
  ekranYerlesimler: [],
  ekranYollar: [],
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

  // 3D gorunum aktifse 3D sahneyi de guncel verilerle yeniden cizer
  if (state.gorunum === "3d") {
    sahne3DCiz();
  }
}

// --- 3D Yükselti ve Yol Görünümü Motoru (Canvas 3D Projeksiyon) ---
function sinirlariHesapla3D() {
  const tumu = Object.values(state.haritaYerlesimSozluk);
  if (!tumu.length) {
    return { minLat: 38.2, maxLat: 38.9, minLon: 41.8, maxLon: 42.8, minRak: 1100, maxRak: 2200 };
  }
  const lats = tumu.map((y) => y.lat);
  const lons = tumu.map((y) => y.lon);
  const raks = tumu.map((y) => y.rakim_m).concat(state.yollar.map((y) => y.en_yuksek_rakim_m));
  return {
    minLat: Math.min(...lats),
    maxLat: Math.max(...lats),
    minLon: Math.min(...lons),
    maxLon: Math.max(...lons),
    minRak: Math.min(...raks) - 100,
    maxRak: Math.max(...raks) + 50,
  };
}

function nokta3DProjeksiyon(lat, lon, rakimM, sinir, w, h) {
  const spanLon = Math.max(0.01, sinir.maxLon - sinir.minLon);
  const spanLat = Math.max(0.01, sinir.maxLat - sinir.minLat);
  const spanRak = Math.max(100, sinir.maxRak - sinir.minRak);

  // Koordinatlari -1..1 arasina normalize et (enlem yukari dogru ters cevrilir)
  const nx = ((lon - sinir.minLon) / spanLon - 0.5) * 2.2;
  const nz = -((lat - sinir.minLat) / spanLat - 0.5) * 2.2;
  const ny = ((rakimM - sinir.minRak) / spanRak) * 0.95;

  // Y ekseninde (yaw) ve X ekseninde (pitch) 3D dondurme
  const cy = Math.cos(cam3d.yaw);
  const sy = Math.sin(cam3d.yaw);
  const x1 = nx * cy - nz * sy;
  const z1 = nx * sy + nz * cy;

  const cp = Math.cos(cam3d.pitch);
  const sp = Math.sin(cam3d.pitch);
  const y2 = ny * cp - z1 * sp;
  const z2 = ny * sp + z1 * cp;

  const kameraUzaklik = 4.2 / cam3d.zoom;
  const derinlik = kameraUzaklik - z2;
  const olcek = (Math.min(w, h) * 0.72) / Math.max(0.6, derinlik);

  return {
    x: w / 2 + x1 * olcek,
    y: h * 0.56 - y2 * olcek,
    z: z2,
    olcek,
  };
}

function sahne3DCiz() {
  const canvas = document.getElementById("harita-3d");
  if (!canvas) return;
  const rect = canvas.parentElement.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(300, Math.floor(rect.width));
  const h = Math.max(360, Math.floor(rect.height));
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = w * dpr;
    canvas.height = h * dpr;
  }

  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const sinir = sinirlariHesapla3D();
  cam3d.ekranYerlesimler = [];
  cam3d.ekranYollar = [];

  // 1) Taban yukselti izgarasi (deniz seviyesi yerine bolge taban rakimi)
  ctx.strokeStyle = "rgba(61, 139, 217, 0.16)";
  ctx.lineWidth = 1;
  const adim = 8;
  for (let i = 0; i <= adim; i++) {
    const t = i / adim;
    const lat = sinir.minLat + t * (sinir.maxLat - sinir.minLat);
    const lon = sinir.minLon + t * (sinir.maxLon - sinir.minLon);

    const p1 = nokta3DProjeksiyon(lat, sinir.minLon, sinir.minRak, sinir, w, h);
    const p2 = nokta3DProjeksiyon(lat, sinir.maxLon, sinir.minRak, sinir, w, h);
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();

    const p3 = nokta3DProjeksiyon(sinir.minLat, lon, sinir.minRak, sinir, w, h);
    const p4 = nokta3DProjeksiyon(sinir.maxLat, lon, sinir.minRak, sinir, w, h);
    ctx.beginPath();
    ctx.moveTo(p3.x, p3.y);
    ctx.lineTo(p4.x, p4.y);
    ctx.stroke();
  }

  // 2) Yollar: baslangic rakimindan en_yuksek_rakim_m gecidine egri 3D yay olarak cizilir
  const siraliYollar = [...state.yollar].map((yol) => {
    const b = state.haritaYerlesimSozluk[yol.baslangic];
    const s = state.haritaYerlesimSozluk[yol.bitis];
    if (!b || !s) return null;
    const pB = nokta3DProjeksiyon(b.lat, b.lon, b.rakim_m, sinir, w, h);
    const pS = nokta3DProjeksiyon(s.lat, s.lon, s.rakim_m, sinir, w, h);
    const midLat = (b.lat + s.lat) / 2;
    const midLon = (b.lon + s.lon) / 2;
    const pTepe = nokta3DProjeksiyon(midLat, midLon, yol.en_yuksek_rakim_m, sinir, w, h);
    const pTaban = nokta3DProjeksiyon(midLat, midLon, sinir.minRak, sinir, w, h);
    // Bezier kontrol noktasi egriyi en_yuksek_rakim_m yuksekliginden gecirir
    const cx = 2 * pTepe.x - 0.5 * (pB.x + pS.x);
    const cy = 2 * pTepe.y - 0.5 * (pB.y + pS.y);
    return { yol, b, s, pB, pS, pTepe, pTaban, cx, cy, z: (pB.z + pS.z + pTepe.z) / 3 };
  }).filter(Boolean).sort((a, b) => a.z - b.z);

  for (const item of siraliYollar) {
    const { yol, b, s, pB, pS, pTepe, pTaban, cx, cy } = item;
    const secili = state.seciliTip === "yol" && state.seciliId === yol.id;
    const hovered = cam3d.hover && cam3d.hover.tip === "yol" && cam3d.hover.id === yol.id;
    const renk = DURUM_RENK[yol.durum] || "#94a3b8";

    // Gecit tepesinden tabana hafif yukselti cizgisi
    ctx.strokeStyle = "rgba(143, 161, 191, 0.16)";
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(pTepe.x, pTepe.y);
    ctx.lineTo(pTaban.x, pTaban.y);
    ctx.stroke();
    ctx.setLineDash([]);

    // 3D yol yayi
    ctx.strokeStyle = secili || hovered ? "#ffffff" : renk;
    ctx.lineWidth = secili ? 7 : hovered ? 6 : 3.5;
    ctx.beginPath();
    ctx.moveTo(pB.x, pB.y);
    ctx.quadraticCurveTo(cx, cy, pS.x, pS.y);
    ctx.stroke();

    if (secili || hovered) {
      ctx.strokeStyle = renk;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(pB.x, pB.y);
      ctx.quadraticCurveTo(cx, cy, pS.x, pS.y);
      ctx.stroke();

      ctx.fillStyle = "#e6edf7";
      ctx.font = "600 11px system-ui, sans-serif";
      ctx.fillText(`${yol.id} (${yol.en_yuksek_rakim_m}m)`, pTepe.x + 6, pTepe.y - 6);
    }

    cam3d.ekranYollar.push({
      id: yol.id,
      text: `${yol.id}: ${b.ad} ↔ ${s.ad} (${DURUM_ETIKET[yol.durum] || yol.durum}, ${yol.en_yuksek_rakim_m} m)`,
      pB,
      pS,
      pTepe,
      cx,
      cy,
    });
  }

  // 3) Yerlesimler: tabandan rakim_m yuksekligine cikan 3D sutun ve nokta
  const siraliYer = state.yerlesimler.map((y) => {
    const pUst = nokta3DProjeksiyon(y.lat, y.lon, y.rakim_m, sinir, w, h);
    const pAlt = nokta3DProjeksiyon(y.lat, y.lon, sinir.minRak, sinir, w, h);
    return { y, pUst, pAlt };
  }).sort((a, b) => a.pUst.z - b.pUst.z);

  for (const { y, pUst, pAlt } of siraliYer) {
    const merkezMi = y.tur === "merkez";
    const secili = state.seciliTip === "yerlesim" && state.seciliId === y.id;
    const hovered = cam3d.hover && cam3d.hover.tip === "yerlesim" && cam3d.hover.id === y.id;

    // Yukselti diregi
    ctx.strokeStyle = merkezMi ? "rgba(124, 196, 255, 0.55)" : "rgba(203, 213, 225, 0.3)";
    ctx.lineWidth = merkezMi ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(pAlt.x, pAlt.y);
    ctx.lineTo(pUst.x, pUst.y);
    ctx.stroke();

    // Taban golgesi
    ctx.fillStyle = "rgba(124, 196, 255, 0.25)";
    ctx.beginPath();
    ctx.arc(pAlt.x, pAlt.y, 2.5, 0, Math.PI * 2);
    ctx.fill();

    // Yerlesim noktasi
    const r = merkezMi ? (secili || hovered ? 9 : 7) : (secili || hovered ? 7 : 4.5);
    ctx.fillStyle = merkezMi ? "#3d8bd9" : "#e2e8f0";
    ctx.strokeStyle = secili || hovered ? "#f2b84b" : "#ffffff";
    ctx.lineWidth = secili || hovered ? 2.5 : 1.5;
    ctx.beginPath();
    ctx.arc(pUst.x, pUst.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    if (merkezMi || secili || hovered) {
      ctx.fillStyle = merkezMi ? "#7cc4ff" : "#e6edf7";
      ctx.font = `${merkezMi ? "700" : "500"} 11px system-ui, sans-serif`;
      ctx.fillText(`${y.ad} (${y.rakim_m}m)`, pUst.x + r + 4, pUst.y + 4);
    }

    cam3d.ekranYerlesimler.push({
      id: y.id,
      text: `${y.ad} (${y.ilce}, ${y.rakim_m} m)`,
      x: pUst.x,
      y: pUst.y,
      r: r + 5,
    });
  }

  // Hover etiketi cizimi
  if (cam3d.hover) {
    const pad = 6;
    ctx.font = "12px system-ui, sans-serif";
    const tw = ctx.measureText(cam3d.hover.text).width;
    const bx = Math.min(w - tw - pad * 2 - 10, cam3d.hover.x + 12);
    const by = Math.max(10, cam3d.hover.y - 26);
    ctx.fillStyle = "rgba(11, 18, 32, 0.94)";
    ctx.strokeStyle = "#3d8bd9";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(bx, by, tw + pad * 2, 22, 6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#e6edf7";
    ctx.fillText(cam3d.hover.text, bx + pad, by + 15);
  }
}

function noktaDogruMesafe(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function hedefBul3D(mx, my) {
  for (let i = cam3d.ekranYerlesimler.length - 1; i >= 0; i--) {
    const y = cam3d.ekranYerlesimler[i];
    if (Math.hypot(mx - y.x, my - y.y) <= y.r) {
      return { tip: "yerlesim", id: y.id, text: y.text, x: mx, y: my };
    }
  }
  let enYakin = null;
  let minDist = 10;
  for (const yol of cam3d.ekranYollar) {
    // Egriyi iki parca (baslangic->tepe ve tepe->bitis) olarak yaklasik test et
    const d1 = noktaDogruMesafe(mx, my, yol.pB.x, yol.pB.y, yol.pTepe.x, yol.pTepe.y);
    const d2 = noktaDogruMesafe(mx, my, yol.pTepe.x, yol.pTepe.y, yol.pS.x, yol.pS.y);
    const d = Math.min(d1, d2);
    if (d < minDist) {
      minDist = d;
      enYakin = { tip: "yol", id: yol.id, text: yol.text, x: mx, y: my };
    }
  }
  return enYakin;
}

function gorunumDegistir(mod) {
  state.gorunum = mod;
  const harita2d = document.getElementById("harita");
  const canvas3d = document.getElementById("harita-3d");
  const ipucu3d = document.getElementById("ipucu-3d");
  const btnSifirla = document.getElementById("btn-3d-sifirla");

  document.getElementById("btn-2d").classList.toggle("aktif", mod === "2d");
  document.getElementById("btn-3d").classList.toggle("aktif", mod === "3d");

  harita2d.classList.toggle("gizli", mod !== "2d");
  canvas3d.classList.toggle("gizli", mod !== "3d");
  ipucu3d.classList.toggle("gizli", mod !== "3d");
  btnSifirla.classList.toggle("gizli", mod !== "3d");

  if (mod === "2d") {
    setTimeout(() => harita.invalidateSize(), 50);
  } else {
    sahne3DCiz();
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

// 2D / 3D gorunum dugmeleri ve fare/tekerlek etkilesimleri
document.getElementById("btn-2d").addEventListener("click", () => gorunumDegistir("2d"));
document.getElementById("btn-3d").addEventListener("click", () => gorunumDegistir("3d"));
document.getElementById("btn-3d-sifirla").addEventListener("click", () => {
  cam3d.yaw = -0.45;
  cam3d.pitch = 0.58;
  cam3d.zoom = 1.0;
  sahne3DCiz();
});

const canvas3dEl = document.getElementById("harita-3d");
canvas3dEl.addEventListener("mousedown", (e) => {
  cam3d.drag = true;
  cam3d.moved = false;
  cam3d.lastX = e.clientX;
  cam3d.lastY = e.clientY;
});
window.addEventListener("mousemove", (e) => {
  if (state.gorunum !== "3d") return;
  if (cam3d.drag) {
    const dx = e.clientX - cam3d.lastX;
    const dy = e.clientY - cam3d.lastY;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) cam3d.moved = true;
    cam3d.yaw += dx * 0.008;
    cam3d.pitch = Math.max(0.15, Math.min(1.45, cam3d.pitch + dy * 0.008));
    cam3d.lastX = e.clientX;
    cam3d.lastY = e.clientY;
    sahne3DCiz();
    return;
  }
  const rect = canvas3dEl.getBoundingClientRect();
  const mx = e.clientX - rect.left;
  const my = e.clientY - rect.top;
  if (mx >= 0 && my >= 0 && mx <= rect.width && my <= rect.height) {
    cam3d.hover = hedefBul3D(mx, my);
    canvas3dEl.style.cursor = cam3d.hover ? "pointer" : "grab";
    sahne3DCiz();
  }
});
window.addEventListener("mouseup", (e) => {
  if (!cam3d.drag) return;
  cam3d.drag = false;
  if (!cam3d.moved && state.gorunum === "3d") {
    const rect = canvas3dEl.getBoundingClientRect();
    const hedef = hedefBul3D(e.clientX - rect.left, e.clientY - rect.top);
    if (hedef) {
      if (hedef.tip === "yerlesim") yerlesimSec(hedef.id);
      else yolSec(hedef.id);
    }
  }
});
canvas3dEl.addEventListener(
  "wheel",
  (e) => {
    if (state.gorunum !== "3d") return;
    e.preventDefault();
    cam3d.zoom = Math.max(0.6, Math.min(2.6, cam3d.zoom * (e.deltaY < 0 ? 1.1 : 0.9)));
    sahne3DCiz();
  },
  { passive: false }
);
window.addEventListener("resize", () => {
  if (state.gorunum === "3d") sahne3DCiz();
});

tumVeriyiTazele().catch((err) => toastGoster(err.message, true));

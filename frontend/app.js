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
  tumYerlesimler: [],
  yollar: [],
  riskler: [],
  riskById: {},
  haritaYerlesimSozluk: {},
  ulasilamayanIdler: new Set(),
  rotaYolIdleri: new Set(),
  saat: "07",
  seciliTip: null, // 'yerlesim' | 'yol'
  seciliId: null,
  haritaOdaklandi: false,
  gorunum: "3d", // '2d' | '3d'
};

// MapLibre harita durumu
let harita = null;
let haritaHazir = false;
let popup3d = null;
let merkezEtiketleri3d = [];

function riskliYol(yol) {
  const risk = state.riskById[yol.id];
  return risk ? { ...yol, durum: risk.durum, skor: risk.skor } : yol;
}

function toastGoster(mesaj, hata = false) {
  const kutu = document.getElementById("toast");
  const el = document.createElement("div");
  el.className = "toast-oge" + (hata ? " hata" : "");
  el.textContent = mesaj;
  kutu.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

async function riskSaatiniDegistir() {
  const secim = document.getElementById("risk-saat").value;
  const [saat, dakika] = secim.split(":");
  if (dakika !== "00") {
    toastGoster("Saatlik senaryo için dakika 00 olmalıdır.", true);
    document.getElementById("risk-saat").value = `${state.saat}:00`;
    return;
  }

  try {
    await tumVeriyiTazele(saat);
  } catch (err) {
    toastGoster(err.message, true);
    document.getElementById("risk-saat").value = `${state.saat}:00`;
  }
}

let rotaNo = 0;
function rotaTemizle() {
  rotaNo++;
  state.rotaYolIdleri.clear();
  document.getElementById("rota-sonuc").textContent = "Saat seçip köyden hastaneye rota hesaplayın.";
  haritayiCiz();
}
for (const id of ["rota-kaynagi", "rota-arac"]) {
  document.getElementById(id).addEventListener("change", rotaTemizle);
}

async function rotaBul() {
  const istek = ++rotaNo;
  const kaynak = document.getElementById("rota-kaynagi").value;
  const sonucKutusu = document.getElementById("rota-sonuc");
  if (!kaynak) {
    toastGoster("Önce bir köy seçin.", true);
    return;
  }

  const qs = new URLSearchParams({
    baslangic: kaynak,
    arac: document.getElementById("rota-arac").value,
    saat: state.saat,
  });
  try {
    const sonuc = await apiGet(`/api/rota?${qs.toString()}`);
    if (istek !== rotaNo) return;
    state.rotaYolIdleri = new Set(sonuc.yollar);
    if (sonuc.durum === "ULASILAMAZ") {
      sonucKutusu.textContent = `${kaynak} için ${state.saat}:00 saatinde hastaneye ulaşılabilir rota yok.`;
    } else {
      const hedef = state.haritaYerlesimSozluk[sonuc.hedef]?.ad || sonuc.hedef;
      sonucKutusu.textContent = `${kaynak} → ${hedef} · maliyet ${sonuc.maliyet} · ${sonuc.yollar.join(" → ")}`;
    }
    haritayiCiz();
    if (sonuc.yollar.length) {
      sinirlaraGit(sonuc.yerlesimler.map(id => state.haritaYerlesimSozluk[id])
        .filter(Boolean).map(y => [y.lon, y.lat]));
    }
  } catch (err) {
    toastGoster(err.message, true);
  }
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

function haritayiCiz() {
  if (!haritaHazir) return;
  katmanlariGuncelle();
  if (!state.haritaOdaklandi && state.yerlesimler.length) {
    haritaOdakla(yolFiltresiAktifMi());
    state.haritaOdaklandi = true;
  }
}

// Gorunur yerlesim veya filtrelenmis yollara gore haritanin sinirlarini otomatik odaklar
function haritaOdakla(yolOdakli = false) {
  let noktalar = [];

  if (yolOdakli && state.yollar.length > 0) {
    for (const yol of state.yollar) {
      const b = state.haritaYerlesimSozluk[yol.baslangic];
      const s = state.haritaYerlesimSozluk[yol.bitis];
      if (b) noktalar.push([b.lat, b.lon]);
      if (s) noktalar.push([s.lat, s.lon]);
    }
  } else {
    noktalar = state.yerlesimler.map((y) => [y.lat, y.lon]);
  }

  if (!noktalar.length) {
    noktalar = Object.values(state.haritaYerlesimSozluk).map((y) => [y.lat, y.lon]);
  }
  if (!noktalar.length) return;

  sinirlaraGit(noktalar.map(([lat, lon]) => [lon, lat]));
}

function sinirlaraGit(coords) {
  if (!haritaHazir || !coords.length) return;
  const bounds = new maplibregl.LngLatBounds();
  coords.forEach(point => bounds.extend(point));
  const panel = document.querySelector(".harita-senaryo-kontrol");
  const right = panel.open && harita.getContainer().clientWidth > 760 ? 370 : 48;
  harita.fitBounds(bounds, {
    padding: { top: 70, bottom: 80, left: 48, right },
    maxZoom: 12, bearing: harita.getBearing(), pitch: harita.getPitch(), duration: 750,
  });
}

// --- 3D Uydu Haritasi (MapLibre GL JS + Esri Uydu + AWS Terrarium 3D Arazi) ---
function yolGeoJsonOlustur() {
  const features = [];
  for (const yol of state.yollar) {
    const b = state.haritaYerlesimSozluk[yol.baslangic];
    const s = state.haritaYerlesimSozluk[yol.bitis];
    if (!b || !s) continue;
    const guncelYol = riskliYol(yol);
    const rotaUzerinde = state.rotaYolIdleri.has(yol.id);
    features.push({
      type: "Feature",
      geometry: {
        type: "LineString",
        coordinates: [
          [b.lon, b.lat],
          [s.lon, s.lat],
        ],
      },
      properties: {
        id: yol.id,
        durum: guncelYol.durum,
        skor: guncelYol.skor,
        renk: rotaUzerinde ? "#7cc4ff" : DURUM_RENK[guncelYol.durum] || "#94a3b8",
        secili: state.seciliTip === "yol" && state.seciliId === yol.id,
        etiket: `${yol.id}: ${b.ad} ↔ ${s.ad} (${DURUM_ETIKET[guncelYol.durum] || guncelYol.durum}, risk ${guncelYol.skor}, ${yol.uzunluk_km} km, Max ${yol.en_yuksek_rakim_m} m)`,
      },
    });
  }
  return { type: "FeatureCollection", features };
}

function yerlesimGeoJsonOlustur() {
  return {
    type: "FeatureCollection",
    features: state.yerlesimler.map((y) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [y.lon, y.lat] },
      properties: {
        id: y.id,
        ad: y.ad,
        ilce: y.ilce,
        tur: y.tur,
        erisilemez: state.ulasilamayanIdler.has(y.id),
        rakim_m: y.rakim_m,
        secili: state.seciliTip === "yerlesim" && state.seciliId === y.id,
        etiket: y.tur === "merkez" ? `${y.ad} (Hastane · ${y.rakim_m} m)` : `${y.ad} (${y.ilce} · ${y.rakim_m} m)`,
      },
    })),
  };
}

function haritaKur() {

  if (typeof maplibregl === "undefined") {
    toastGoster("Harita kütüphanesi yüklenemedi. İnternet bağlantınızı kontrol edin.", true);
    return;
  }

  // Uydu goruntusu (Esri World Imagery) + Gercek 3D arazi yukseltisi (Terrarium DEM)
  if (document.querySelector(".harita-kapsayici").clientWidth < 760) {
    document.querySelector(".harita-senaryo-kontrol").open = false;
  }
  harita = new maplibregl.Map({
    container: "harita",
    center: [42.26, 38.49],
    zoom: 9,
    pitch: 54,
    bearing: -16,
    maxPitch: 75,

    antialias: true,
    style: {
      version: 8,
      sources: {
        osm: {
          type: "raster", tileSize: 256, maxzoom: 19,
          tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
          attribution: '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>',
        },
        uydu: {
          type: "raster",
          tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
          tileSize: 256,
          maxzoom: 18,
          attribution: "Esri World Imagery",
        },
        "arazi-dem": {
          type: "raster-dem",
          tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"],
          encoding: "terrarium",
          tileSize: 256,
          maxzoom: 15,
        },
      },
      layers: [
        { id: "zemin", type: "background", paint: { "background-color": "#182d40" } },
        { id: "sokak", type: "raster", source: "osm", layout: { visibility: "none" },
          paint: { "raster-saturation": -0.48, "raster-brightness-max": 0.88 } },
        { id: "uydu-katman", type: "raster", source: "uydu",
          paint: { "raster-contrast": 0.1, "raster-brightness-max": 0.88 } },
      ],

    },
  });

  // Sag alt koseye yakinlastirma, pusula ve 3D egim kontrolu ekle
  harita.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right");
  popup3d = new maplibregl.Popup({ closeButton: false, closeOnClick: false });

  harita.on("load", () => {
    haritaHazir = true;

    harita.addSource("yollar-geo", { type: "geojson", data: yolGeoJsonOlustur() });
    harita.addSource("yerlesimler-geo", { type: "geojson", data: yerlesimGeoJsonOlustur() });

    // Uydu uzerinde yollarin net okunmasi icin koyu golge alt cizgi + durum renkli ust cizgi
    harita.addLayer({
      id: "yollar-golge",
      type: "line",
      source: "yollar-geo",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#070d19",
        "line-width": ["case", ["==", ["get", "secili"], true], 10, 7],
        "line-opacity": 0.75,
      },
    });

    harita.addLayer({
      id: "yollar-cizgi",
      type: "line",
      source: "yollar-geo",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": ["get", "renk"],
        "line-width": ["case", ["==", ["get", "secili"], true], 7, ["==", ["get", "renk"], "#7cc4ff"], 7, 4.5],
        "line-opacity": 0.95,
      },
    });

    harita.addLayer({
      id: "yerlesimler-nokta",
      type: "circle",
      source: "yerlesimler-geo",
      paint: {
        "circle-radius": [
          "case",
          ["==", ["get", "secili"], true],
          11,
          ["==", ["get", "tur"], "merkez"],
          8,
          5.5,
        ],
        "circle-color": ["case", ["==", ["get", "tur"], "merkez"], "#3d8bd9", ["get", "erisilemez"], "#ff6b6b", "#e2e8f0"],
        "circle-stroke-color": ["case", ["==", ["get", "secili"], true], "#f2b84b", "#ffffff"],
        "circle-stroke-width": ["case", ["==", ["get", "secili"], true], 3, 2],
      },
    });

    // Tiklama ve hover etkilesimleri
    harita.on("click", "yerlesimler-nokta", (e) => {
      if (e.features && e.features.length) {
        yerlesimSec(e.features[0].properties.id);
      }
    });

    harita.on("click", "yollar-cizgi", (e) => {
      const tiklananYer = harita.queryRenderedFeatures(e.point, { layers: ["yerlesimler-nokta"] });
      if (tiklananYer.length) return;
      if (e.features && e.features.length) {
        yolSec(e.features[0].properties.id);
      }
    });

    ["yerlesimler-nokta", "yollar-cizgi"].forEach((katman) => {
      harita.on("mouseenter", katman, () => {
        harita.getCanvas().style.cursor = "pointer";
      });
      harita.on("mousemove", katman, (e) => {
        if (!e.features || !e.features.length) return;
        popup3d.setLngLat(e.lngLat).setText(e.features[0].properties.etiket).addTo(harita);
      });
      harita.on("mouseleave", katman, () => {
        harita.getCanvas().style.cursor = "";
        popup3d.remove();
      });
    });

    gorunumDegistir(state.gorunum);
    haritayiCiz();

  });
}

function yolFiltresiAktifMi() {
  return Boolean(
    document.getElementById("filtre-durum").value ||
      document.getElementById("filtre-tip").value ||
      document.getElementById("filtre-hava").value
  );
}

function katmanlariGuncelle() {
  if (!harita || !haritaHazir) return;
  const yolSrc = harita.getSource("yollar-geo");
  const yerSrc = harita.getSource("yerlesimler-geo");
  if (yolSrc) yolSrc.setData(yolGeoJsonOlustur());
  if (yerSrc) yerSrc.setData(yerlesimGeoJsonOlustur());

  // Hastaneli ilce merkezlerinin adlarini 3D uydu haritasinda sabit etiket olarak goster
  merkezEtiketleri3d.forEach((m) => m.remove());
  merkezEtiketleri3d = [];
  for (const y of state.yerlesimler) {
    if (y.tur !== "merkez") continue;
    const el = document.createElement("div");
    el.className = "etiket-3d";
    el.textContent = y.ad;
    const marker = new maplibregl.Marker({ element: el, anchor: "bottom", offset: [0, -12] })
      .setLngLat([y.lon, y.lat])
      .addTo(harita);
    merkezEtiketleri3d.push(marker);
  }
}

function gorunumDegistir(mod) {
  if (!haritaHazir) return;
  state.gorunum = mod;
  const uydu = mod === "3d";
  for (const id of ["2d", "3d"]) {
    const button = document.getElementById("btn-" + id);
    button.classList.toggle("aktif", mod === id);
    button.setAttribute("aria-pressed", String(mod === id));
  }
  document.getElementById("ipucu-3d").classList.toggle("gizli", !uydu);
  harita.setLayoutProperty("uydu-katman", "visibility", uydu ? "visible" : "none");
  harita.setLayoutProperty("sokak", "visibility", uydu ? "none" : "visible");
  harita.setTerrain(uydu ? { source: "arazi-dem", exaggeration: 1.35 } : null);
  harita.setMaxPitch(uydu ? 75 : 0);
  harita.easeTo({ pitch: uydu ? 54 : 0, bearing: uydu ? -16 : 0, duration: 850 });
}

async function yerlesimleriYukle(odakla = false) {
  const ilce = document.getElementById("filtre-ilce").value;
  const sirala = document.getElementById("sirala-alan").value;
  const yon = document.getElementById("sirala-yon").value;

  const qs = new URLSearchParams({ sirala, yon });
  if (ilce) qs.set("ilce", ilce);

  state.yerlesimler = await apiGet(`/api/yerlesimler?${qs.toString()}`);
  yerlesimListesiCiz();
  haritayiCiz();
  if (odakla) haritaOdakla(false);
}

async function yollariYukle(odakla = false) {
  const durum = document.getElementById("filtre-durum").value;
  const tip = document.getElementById("filtre-tip").value;
  const hava = document.getElementById("filtre-hava").value;

  const qs = new URLSearchParams();
  if (tip) qs.set("tip", tip);
  if (hava) qs.set("hava_bolgesi", hava);

  const bulunanYollar = await apiGet(`/api/yollar?${qs.toString()}`);
  state.yollar = durum
    ? bulunanYollar.filter((yol) => riskliYol(yol).durum === durum)
    : bulunanYollar;
  yolListesiCiz();
  haritayiCiz();
  if (odakla) haritaOdakla(true);
}

function metin(value) {
  const span = document.createElement("span");
  span.textContent = value;
  return span.innerHTML;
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
          <span>${g.yol_id} · ${metin(g.kim)}</span>
          <span class="rozet ${DURUM_SINIF[g.yeni_durum] || ""}">${g.eski_durum} → ${g.yeni_durum}</span>
        </div>
        <div class="oge-alt">${metin(g.gerekce)}</div>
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
    .map((yol) => {
      const y = riskliYol(yol);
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
          ${y.uzunluk_km} km · ${y.tip} · Hava: ${y.hava_bolgesi} · Max Rakım: ${y.en_yuksek_rakim_m} m${y.skor == null ? "" : ` · Risk ${y.skor} (saat ${state.saat}:00)`}
        </div>
      </div>`;
    })
    .join("");
}

// Yerlesim secildiginde detay bilgilerini, komsulari ve bagli yollari alt panelde gosterir (Ister 1.6)
async function yerlesimSec(id, kameraOdakla = true) {
  state.seciliTip = "yerlesim";
  state.seciliId = id;
  yerlesimListesiCiz();
  haritayiCiz();

  const detay = await apiGet(`/api/yerlesimler/${id}`);
  if (kameraOdakla) {
    if (harita && haritaHazir) {

      harita.easeTo({ center: [detay.lon, detay.lat], zoom: Math.max(harita.getZoom(), 11), duration: 700 });
    }
  }

  const panel = document.getElementById("detay-panel");
  detay.bagli_yollar = detay.bagli_yollar.map(riskliYol);
  for (const k of detay.komsular) k.durum = state.riskById[k.yol_id]?.durum ?? k.durum;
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
async function yolSec(id, kameraOdakla = true) {
  state.seciliTip = "yol";
  state.seciliId = id;
  yolListesiCiz();
  haritayiCiz();

  const yol = await apiGet(`/api/yollar/${id}`);
  const guncelYol = riskliYol(yol);
  const b = state.haritaYerlesimSozluk[yol.baslangic];
  const s = state.haritaYerlesimSozluk[yol.bitis];
  if (b && s && kameraOdakla) {
    if (harita && haritaHazir) {
      sinirlaraGit([[b.lon, b.lat], [s.lon, s.lat]]);

    }
  }

  const gecmisHtml = yol.gecmis.length
    ? yol.gecmis
        .map(
          (g) => `
          <div class="mini-satir" style="cursor:default">
            <div>
              <div><strong>${metin(g.kim)}</strong> · ${g.eski_durum} → ${g.yeni_durum}</div>
              <div class="oge-alt">${metin(g.gerekce)}</div>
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
        <span class="rozet ${DURUM_SINIF[guncelYol.durum] || ""}">${DURUM_ETIKET[guncelYol.durum] || guncelYol.durum}</span>
        ${guncelYol.skor == null ? "" : `<span class="rozet">Saat ${state.saat}:00 · Risk ${guncelYol.skor}</span>`}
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
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="submit" class="ana">Durumu Kaydet</button>
          <button type="button" onclick="tekYolSifirla('${yol.id}')">Varsayılana Sıfırla</button>
        </div>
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

// Tek bir yolun durumunu yollar.json icindeki baslangic durumuna dondurur
async function tekYolSifirla(yolId) {
  try {
    const res = await fetch("/api/yollar/sifirla", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ yol_idleri: [yolId], kim: "Operatör", gerekce: "Tekil yol varsayılan duruma sıfırlandı" }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Sıfırlama başarısız");
    toastGoster(
      data.sifirlanan_sayisi
        ? `${yolId} başlangıç durumuna sıfırlandı.`
        : `${yolId} zaten başlangıç durumunda.`
    );
    await tumVeriyiTazele();
    await yolSec(yolId);
  } catch (err) {
    toastGoster(err.message, true);
  }
}

let yenilemeNo = 0;
async function tumVeriyiTazele(saat = state.saat) {
  const istek = ++yenilemeNo;
  const [tumYerlesimler, erisim, riskSonucu] = await Promise.all([
    apiGet("/api/yerlesimler"),
    apiGet(`/api/erisim-analizi?saat=${saat}`),
    apiGet(`/api/riskler?saat=${saat}`),
  ]);
  if (istek !== yenilemeNo) return;
  state.saat = saat;
  if (riskSonucu.hava_verisi === "son bilinen") toastGoster("Son bilinen hava verisi kullanılıyor.", true);
  rotaTemizle();
  state.tumYerlesimler = tumYerlesimler;
  state.riskler = riskSonucu.yollar;
  state.riskById = Object.fromEntries(state.riskler.map((yol) => [yol.id, yol]));
  state.haritaYerlesimSozluk = Object.fromEntries(tumYerlesimler.map((y) => [y.id, y]));
  const rotaSecimi = document.getElementById("rota-kaynagi");
  const oncekiRotaKaynak = rotaSecimi.value;
  rotaSecimi.replaceChildren(new Option("Köy seçin", ""));
  tumYerlesimler
    .filter((yerlesim) => yerlesim.tur === "koy")
    .forEach((yerlesim) => rotaSecimi.add(new Option(`${yerlesim.ad} (${yerlesim.id})`, yerlesim.id)));
  if ([...rotaSecimi.options].some((option) => option.value === oncekiRotaKaynak)) {
    rotaSecimi.value = oncekiRotaKaynak;
  }
  state.ulasilamayanIdler = new Set(erisim.ulasilamayan_koyler.map((k) => k.id));
  document.getElementById("ozet-erisim").textContent =
    `Ulaşılamayan: ${erisim.ulasilamayan_koy_sayisi} Köy (${erisim.ulasilamayan_toplam_nufus} Nüfus)`;
  ozetGuncelle(tumYerlesimler, state.riskler);
  filtreSecenekleriniDoldur(tumYerlesimler, state.riskler);
  await Promise.all([yerlesimleriYukle(), yollariYukle(), gecmisiYukle()]);

  if (istek !== yenilemeNo) return;
  if (rotaSecimi.value) await rotaBul();
  // Eger altta secili bir yol veya yerlesim aciksa, guncel durumu hemen orada da yenile
  if (state.seciliTip === "yol" && state.seciliId) {
    await yolSec(state.seciliId, false);
  } else if (state.seciliTip === "yerlesim" && state.seciliId) {
    await yerlesimSec(state.seciliId, false);
  }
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

// Filtre dinleyicileri (filtre degisince harita otomatik yeni sonuclara odaklanir)
document.getElementById("filtre-ilce").addEventListener("change", () => yerlesimleriYukle(true));
["sirala-alan", "sirala-yon"].forEach((id) => {
  document.getElementById(id).addEventListener("change", () => yerlesimleriYukle(false));
});
["filtre-durum", "filtre-tip", "filtre-hava"].forEach((id) => {
  document.getElementById(id).addEventListener("change", () => yollariYukle(true));
});
document.getElementById("risk-saat").addEventListener("change", riskSaatiniDegistir);
document.getElementById("btn-rota-bul").addEventListener("click", rotaBul);

document.getElementById("btn-kapatma-uygula").addEventListener("click", async () => {
  try {
    const res = await fetch("/api/kapatma-uygula", { method: "POST" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Kapatma uygulanamadı");
    toastGoster(`${data.guncellenenler.length} yol kapatıldı (${data.kaynak}).`);
    await tumVeriyiTazele();
  } catch (err) {
    toastGoster(err.message, true);
  }
});

document.getElementById("btn-durum-sifirla").addEventListener("click", async () => {
  try {
    const res = await fetch("/api/yollar/sifirla", { method: "POST" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Sıfırlama başarısız");
    toastGoster(
      data.sifirlanan_sayisi
        ? `${data.sifirlanan_sayisi} yol başlangıç durumuna sıfırlandı.`
        : "Tüm yollar zaten başlangıç durumunda."
    );
    await tumVeriyiTazele();
  } catch (err) {
    toastGoster(err.message, true);
  }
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
window.tekYolSifirla = tekYolSifirla;

// 2D / 3D uydu gorunum ve otomatik odaklama dugmeleri
document.getElementById("btn-2d").addEventListener("click", () => gorunumDegistir("2d"));
document.getElementById("btn-3d").addEventListener("click", () => gorunumDegistir("3d"));
document.getElementById("btn-odakla").addEventListener("click", () => haritaOdakla(yolFiltresiAktifMi()));
try {
  haritaKur();
} catch (err) {
  console.error(err);
  document.getElementById("harita").textContent = "Harita açılamadı. WebGL ve internet bağlantısını kontrol edin.";
}

tumVeriyiTazele().catch((err) => toastGoster(err.message, true));

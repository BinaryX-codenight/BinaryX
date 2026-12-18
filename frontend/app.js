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
  alan("hastane-ozet").hidden = true;
  alan("hastaneler").close();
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

  alan("hastane-ozet").hidden = true;
  sonucKutusu.textContent = "Rota hesaplanıyor…";
  const qs = new URLSearchParams({
    baslangic: kaynak,
    arac: document.getElementById("rota-arac").value,
    saat: state.saat,
  });
  try {
    const veri = await apiGet(`/api/hastane-onerisi?${qs}`);
    if (istek !== rotaNo) return;
    if (!veri.normal.hedef) {
      rotaTemizle();
      sonucKutusu.textContent = `${kaynak} için ${state.saat}:00 saatinde hastaneye ulaşılabilir rota yok.`;
      return;
    }
    hastaneleriGoster(veri);
  } catch (err) {
    if (istek !== rotaNo) return;
    rotaTemizle();
    sonucKutusu.textContent = "Rota alınamadı. Bağlantıyı kontrol edin.";
    hataBildir(err);
  }
}

function hastaneleriGoster(veri) {
  const yuzde = n => n == null ? "bilinmiyor" : "%" + n;
  const yuk = r => `Doluluk ${yuzde(r.doluluk)} · Trafik ${yuzde(r.trafik)}`;
  const ozet = alan("hastane-ozet");
  const dialog = alan("hastaneler");
  const liste = alan("hastane-liste");
  liste.replaceChildren();
  function rotayiSec(r) {
    state.rotaYolIdleri = new Set(r.yollar);
    alan("rota-sonuc").textContent = `${r.kaynak} → ${r.hastane} · maliyet ${r.maliyet} · ${r.yollar.join(" → ")}`;
    alan("yuk-ozet").textContent = yuk(r);
    alan("oneri-ozet").textContent = (veri.oneri ? `Öneri: ${veri.oneri.hastane}. ` : "") +
      veri.gerekce + (veri.hava_verisi === "güncel" ? "" : " Son bilinen hava verisi kullanıldı.");
    const secildi = dialog.open;
    dialog.close();
    if (secildi && window.innerWidth < 760) document.querySelector(".harita-senaryo-kontrol").open = false;
    haritayiCiz();
    sinirlaraGit(r.yerlesimler.map(id => state.haritaYerlesimSozluk[id]).filter(Boolean).map(y => [y.lon, y.lat]));
  }
  for (const r of [veri.normal, ...veri.secenekler]) {
    const kart = document.createElement("article");
    const etiket = r === veri.normal ? "En düşük yol maliyeti" : r.hedef === veri.oneri?.hedef ? "Önerilen alternatif" : "Alternatif";
    kart.classList.toggle("onerilen", r.hedef === veri.oneri?.hedef);
    const ad = document.createElement("strong");
    ad.textContent = `${r.hastane} · ${etiket}`;
    const durum = document.createElement("div");
    durum.textContent = `${yuk(r)} · Puan ${r.puan ?? "—"}`;
    const yol = document.createElement("div");
    yol.textContent = `${r.yollar.join(" → ")} · ${r.maliyet} birim · Riskli: ${r.riskli_yollar.join(", ") || "yok"}`;
    const sec = document.createElement("button");
    sec.textContent = "Haritada göster";
    sec.onclick = () => rotayiSec(r);
    kart.append(ad, durum, yol, sec);
    liste.append(kart);
  }
  alan("secenekler").onclick = () => dialog.showModal();
  ozet.hidden = false;
  rotayiSec(veri.normal);
  const panel = ozet.closest("details");
  if (panel.open && ozet.getBoundingClientRect().bottom > panel.getBoundingClientRect().bottom) {
    panel.scrollTop += ozet.getBoundingClientRect().bottom - panel.getBoundingClientRect().bottom + 12;
  }
}

const apiGet = istekJSON;

// Yalnızca sunucunun reddettiği 401 yanıtında bir kez yeniden gönder.
async function operatorIstegi(url, options) {
  const hedef = new URL(url, location.href);
  if (hedef.origin !== location.origin || !hedef.pathname.startsWith("/api/")) {
    throw new Error("Geçersiz işlem adresi.");
  }
  const headers = new Headers(options.headers);
  try {
    const kayitli = localStorage.getItem("operatorKey");
    if (kayitli) headers.set("X-Operator-Key", kayitli);
  } catch {
    // Depolama kapalıysa operatör yine de bu işlem için anahtar girebilir.
  }
  const gonder = () => istekJSON(url, { ...options, headers, redirect: "error" });
  try {
    return await gonder();
  } catch (hata) {
    if (hata.status !== 401) throw hata;
    const anahtar = prompt("Operatör anahtarı");
    if (!anahtar?.trim()) throw hata;
    headers.set("X-Operator-Key", anahtar.trim());
    const yanit = await gonder();
    try {
      localStorage.setItem("operatorKey", anahtar.trim());
    } catch {
      toastGoster("İşlem tamamlandı ancak anahtar bu tarayıcıya kaydedilemedi.", true);
    }
    return yanit;
  }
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
  ilceSel.replaceChildren(new Option("Tüm İlçeler", ""), ...ilceler.map(i => new Option(i, i)));
  ilceSel.value = mevcutIlce;

  const havaSel = document.getElementById("filtre-hava");
  const mevcutHava = havaSel.value;
  const bolgeler = [...new Set(tumYollar.map((y) => y.hava_bolgesi))].sort((a, b) => a.localeCompare(b, "tr"));
  havaSel.replaceChildren(new Option("Tümü", ""), ...bolgeler.map(b => new Option(b, b)));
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
  const gorunen = new Set(state.yollar.map(y => y.id));
  for (const yol of state.riskler) {
    if (!gorunen.has(yol.id) && !state.rotaYolIdleri.has(yol.id)) continue;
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
        yerlesimSec(e.features[0].properties.id).catch(hataBildir);
      }
    });

    harita.on("click", "yollar-cizgi", (e) => {
      const tiklananYer = harita.queryRenderedFeatures(e.point, { layers: ["yerlesimler-nokta"] });
      if (tiklananYer.length) return;
      if (e.features && e.features.length) {
        yolSec(e.features[0].properties.id).catch(hataBildir);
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

function yerlesimleriYukle(odakla = false, ciz = true) {
  const ilce = document.getElementById("filtre-ilce").value;
  const sirala = document.getElementById("sirala-alan").value;
  const yon = document.getElementById("sirala-yon").value;

  // Filtreler, aynı saat için bellekteki kayıtları kullanır.
  state.yerlesimler = state.tumYerlesimler.filter(y => !ilce || y.ilce === ilce);
  state.yerlesimler.sort((a, b) => {
    if (a[sirala] == null || b[sirala] == null) return Number(a[sirala] == null) - Number(b[sirala] == null);
    const fark = sirala === "ad" ? a.ad.localeCompare(b.ad, "tr") : a[sirala] - b[sirala];
    return (yon === "desc" ? -fark : fark) || a.ad.localeCompare(b.ad, "tr");
  });
  yerlesimListesiCiz();
  if (ciz) haritayiCiz();
  if (odakla) haritaOdakla(false);
}

function yollariYukle(odakla = false, ciz = true) {
  const durum = document.getElementById("filtre-durum").value;
  const tip = document.getElementById("filtre-tip").value;
  const hava = document.getElementById("filtre-hava").value;

  state.yollar = state.riskler.filter(y =>
    (!durum || y.durum === durum) && (!tip || y.tip === tip) && (!hava || y.hava_bolgesi === hava));
  yolListesiCiz();
  if (ciz) haritayiCiz();
  if (odakla) haritaOdakla(true);
}

function metin(value) {
  const span = document.createElement("span");
  span.textContent = value;
  return span.innerHTML.replaceAll('"', "&quot;").replaceAll("'", "&#39;");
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
      <div class="oge-kart" role="button" tabindex="0" data-tur="yol" data-kod="${metin(g.yol_id)}">
        <div class="oge-baslik">
          <span>${metin(g.yol_id)} · ${metin(g.kim)}</span>
          <span class="rozet ${DURUM_SINIF[g.yeni_durum] || ""}">${metin(g.eski_durum)} → ${metin(g.yeni_durum)}</span>
        </div>
        <div class="oge-alt">${metin(g.gerekce)}</div>
        <div class="oge-alt">${new Date(g.ne_zaman).toLocaleString("tr-TR")}</div>
      </div>`
    )
    .join("");
  listeAra();
}

function kartSeciminiGuncelle() {
  for (const card of document.querySelectorAll(".oge-kart[data-kod]")) {
    card.classList.toggle("secili", card.dataset.tur === state.seciliTip && card.dataset.kod === state.seciliId);
  }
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
           role="button" tabindex="0" data-tur="yerlesim" data-kod="${metin(y.id)}">
        <div class="oge-baslik">
          <span>${metin(y.ad)}</span>
          <span class="rozet ${y.hastane ? "buz" : ""}">${y.hastane ? "Hastane" : "Köy"}</span>
        </div>
        <div class="oge-alt">
          İlçe: ${metin(y.ilce)} · Rakım: ${metin(y.rakim_m)} m${y.nufus != null ? ` · Nüfus: ${metin(y.nufus)}` : ""}
        </div>
      </div>`
    )
    .join("");
  listeAra();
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
           role="button" tabindex="0" data-tur="yol" data-kod="${metin(y.id)}">
        <div class="oge-baslik">
          <span>${metin(y.id)}: ${metin(b)} ↔ ${metin(s)}</span>
          <span class="rozet ${DURUM_SINIF[y.durum] || ""}">${DURUM_ETIKET[y.durum] || y.durum}</span>
        </div>
        <div class="oge-alt">
          ${metin(y.uzunluk_km)} km · ${metin(y.tip)} · Hava: ${metin(y.hava_bolgesi)} · Max Rakım: ${metin(y.en_yuksek_rakim_m)} m${y.skor == null ? "" : ` · Risk ${metin(y.skor)} (saat ${state.saat}:00)`}
        </div>
      </div>`;
    })
    .join("");
  listeAra();
}

// Yerlesim secildiginde detay bilgilerini, komsulari ve bagli yollari alt panelde gosterir (Ister 1.6)
async function yerlesimSec(id, kameraOdakla = true) {
  state.seciliTip = "yerlesim";
  state.seciliId = id;
  kartSeciminiGuncelle();
  haritayiCiz();

  const detay = await apiGet(`/api/yerlesimler/${encodeURIComponent(id)}`);
  if (state.seciliId !== id || state.seciliTip !== "yerlesim") return;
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
          <div class="mini-satir" role="button" tabindex="0" data-tur="yerlesim" data-kod="${metin(k.yerlesim.id)}">
            <span><strong>${metin(k.yerlesim.ad)}</strong> (${metin(k.yerlesim.ilce)}) · ${metin(k.uzunluk_km)} km (${metin(k.tip)})</span>
            <span class="rozet ${DURUM_SINIF[k.durum] || ""}">${DURUM_ETIKET[k.durum] || k.durum}</span>
          </div>`
        )
        .join("")
    : '<div class="bos-metin">Komşu yerleşim yok.</div>';

  const yollarHtml = detay.bagli_yollar.length
    ? detay.bagli_yollar
        .map(
          (y) => `
          <div class="mini-satir" role="button" tabindex="0" data-tur="yol" data-kod="${metin(y.id)}">
            <span><strong>${metin(y.id)}</strong> · ${metin(y.uzunluk_km)} km · ${metin(y.tip)} · Max ${metin(y.en_yuksek_rakim_m)} m</span>
            <span class="rozet ${DURUM_SINIF[y.durum] || ""}">${DURUM_ETIKET[y.durum] || y.durum}</span>
          </div>`
        )
        .join("")
    : '<div class="bos-metin">Bağlı yol yok.</div>';

  panel.innerHTML = `
    <div class="detay-baslik">
      <h2>${metin(detay.ad)} (${metin(detay.id)})</h2>
      <div>
        <span class="rozet ${detay.hastane ? "buz" : ""}">${detay.hastane ? "İlçe Merkezi · Hastane Var" : "Köy"}</span>
        <span class="rozet">İlçe: ${metin(detay.ilce)}</span>
        <span class="rozet">Rakım: ${metin(detay.rakim_m)} m</span>
        ${detay.nufus != null ? `<span class="rozet">Nüfus: ${metin(detay.nufus)}</span>` : ""}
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
  kartSeciminiGuncelle();
  haritayiCiz();

  const yol = await apiGet(`/api/yollar/${encodeURIComponent(id)}`);
  if (state.seciliId !== id || state.seciliTip !== "yol") return;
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
              <div><strong>${metin(g.kim)}</strong> · ${metin(g.eski_durum)} → ${metin(g.yeni_durum)}</div>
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
      <h2>Yol ${metin(yol.id)}: ${metin(b ? b.ad : yol.baslangic)} ↔ ${metin(s ? s.ad : yol.bitis)}</h2>
      <div>
        <span class="rozet ${DURUM_SINIF[guncelYol.durum] || ""}">${DURUM_ETIKET[guncelYol.durum] || guncelYol.durum}</span>
        ${guncelYol.skor == null ? "" : `<span class="rozet">Saat ${state.saat}:00 · Risk ${metin(guncelYol.skor)}</span>`}
        <span class="rozet">${metin(yol.uzunluk_km)} km</span>
        <span class="rozet">${metin(yol.tip)}</span>
        <span class="rozet">Hava: ${metin(yol.hava_bolgesi)}</span>
        <span class="rozet">Max Rakım: ${metin(yol.en_yuksek_rakim_m)} m</span>
      </div>
    </div>
    <div class="detay-izgara">
      <form id="form-durum">
        <div class="alt-baslik">Yol Durumunu Değiştir</div>
        <div class="form-izgara">
          <div>
            <label for="inp-yeni-durum">Yeni Durum</label>
            <select id="inp-yeni-durum">
              <option value="acik" ${yol.durum === "acik" ? "selected" : ""}>Açık</option>
              <option value="riskli" ${yol.durum === "riskli" ? "selected" : ""}>Riskli</option>
              <option value="kapali" ${yol.durum === "kapali" ? "selected" : ""}>Kapalı</option>
            </select>
          </div>
          <div>
            <label for="inp-kim">Değiştiren (Kim)</label>
            <input id="inp-kim" type="text" placeholder="Örn: Operatör Ayşe" required />
          </div>
        </div>
        <div class="filtre-grup">
          <label for="inp-gerekce">Gerekçe</label>
          <input id="inp-gerekce" type="text" placeholder="Örn: Yoğun tipi ve buzlanma" required />
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="submit" class="ana">Durumu Kaydet</button>
          <button type="button" id="tek-sifirla">Varsayılana Sıfırla</button>
        </div>
      </form>
      <div>
        <div class="alt-baslik">Değişiklik Geçmişi (${yol.gecmis.length})</div>
        ${gecmisHtml}
      </div>
    </div>
  `;
  alan("form-durum").onsubmit = e => durumKaydet(e, yol.id);
  alan("tek-sifirla").onclick = () => tekYolSifirla(yol.id);
}

// Yol durum formunu PATCH /api/yollar/{id}/durum endpoint'ine gonderir ve ekrani tazeler
async function durumKaydet(event, yolId) {
  event.preventDefault();
  const submit = event.currentTarget.querySelector("[type=submit]");
  if (submit.disabled) return;
  const yeni_durum = document.getElementById("inp-yeni-durum").value;
  const kim = document.getElementById("inp-kim").value.trim();
  const gerekce = document.getElementById("inp-gerekce").value.trim();

  if (!Object.hasOwn(DURUM_ETIKET, yeni_durum)) return toastGoster("Geçerli bir durum seçin.", true);
  if (!kim || !gerekce) {
    alan(!kim ? "inp-kim" : "inp-gerekce").focus();
    return toastGoster("İsim ve gerekçe boş bırakılamaz.", true);
  }
  submit.disabled = true;
  try {
    await operatorIstegi(`/api/yollar/${encodeURIComponent(yolId)}/durum`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ yeni_durum, kim, gerekce }),
    });
    toastGoster(`${yolId} durumu '${yeni_durum}' olarak güncellendi.`);
    await tumVeriyiTazele();
  } catch (err) {
    toastGoster(err.message, true);
  } finally {
    submit.disabled = false;
  }
}

// Tek bir yolun durumunu yollar.json icindeki baslangic durumuna dondurur
async function tekYolSifirla(yolId) {
  try {
    const data = await operatorIstegi("/api/yollar/sifirla", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ yol_idleri: [yolId], kim: "Operatör", gerekce: "Tekil yol varsayılan duruma sıfırlandı" }),
    });
    toastGoster(
      data.sifirlanan_sayisi
        ? `${yolId} başlangıç durumuna sıfırlandı.`
        : `${yolId} zaten başlangıç durumunda.`
    );
    await tumVeriyiTazele();
  } catch (err) {
    toastGoster(err.message, true);
  }
}

let yenilemeNo = 0;
async function tumVeriyiTazele(saat = state.saat) {
  const istek = ++yenilemeNo;
  hataVar = false;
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
  yerlesimleriYukle(false, false);
  yollariYukle(false, false);
  haritayiCiz();
  await gecmisiYukle();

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

// Toplu işlemlerin sonucunu üst menüde görünür tut.
function ustIslem(id, url, mesaj) {
  alan(id).onclick = async () => {
    const sonuc = alan("islem-sonucu");
    const tuslar = document.querySelectorAll(".ust-aksiyon button");
    tuslar.forEach(t => t.disabled = true);
    sonuc.hidden = false;
    sonuc.textContent = "İşlem sürüyor…";
    let tamamlandi = false;
    try {
      const veri = await operatorIstegi(url, {method:"POST"});
      if (veri.hatalar?.length) throw new Error(veri.reason);
      tamamlandi = true;
      await tumVeriyiTazele();
      sonuc.textContent = mesaj(veri);
      toastGoster(sonuc.textContent);
    } catch (err) {
      sonuc.textContent = (tamamlandi ? "İşlem yapıldı, görünüm yenilenemedi. " : "") + err.message;
      hataBildir(err);
    } finally {
      tuslar.forEach(t => t.disabled = false);
    }
  };
}
ustIslem("btn-kapatma-uygula", "/api/kapatma-uygula", v => `S1 uygulandı · ${v.guncellenenler.map(y => y.id).join(", ")} kapalı.`);
ustIslem("btn-durum-sifirla", "/api/yollar/sifirla", v =>
  `${v.sifirlanan_sayisi} yolun manuel durumu sıfırlandı. Hava kaynaklı kısıtlamalar geçerli.`);
ustIslem("btn-ice-aktar", "/api/ice-aktar", v =>
  `Veriler yenilendi · ${v.yerlesim_sayisi} yerleşim, ${v.yol_sayisi} yol. Manuel kayıtlar korundu.`);

window.yerlesimSec = yerlesimSec;
window.yolSec = yolSec;
window.durumKaydet = durumKaydet;
window.tekYolSifirla = tekYolSifirla;

// 2D / 3D uydu gorunum ve otomatik odaklama dugmeleri
document.getElementById("btn-2d").addEventListener("click", () => gorunumDegistir("2d"));
document.getElementById("btn-3d").addEventListener("click", () => gorunumDegistir("3d"));
document.getElementById("btn-odakla").addEventListener("click", () => haritaOdakla(yolFiltresiAktifMi()));
// Harita CDN'i yavaş olsa da işlem düğmeleri kullanılabilir kalsın.
const haritaKitapligi = document.createElement("script");
haritaKitapligi.src = "https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js";
haritaKitapligi.onerror = () => {
  alan("harita").textContent = "Harita açılamadı. WebGL ve internet bağlantısını kontrol edin.";
};
haritaKitapligi.onload = () => {
  try { haritaKur(); } catch { haritaKitapligi.onerror(); }
};
document.head.append(haritaKitapligi);
tumVeriyiTazele().catch(hataBildir);

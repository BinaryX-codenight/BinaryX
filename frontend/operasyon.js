"use strict";
const alan = id => document.getElementById(id);
let bekleyen = 0;
let hataVar = false;

function agDurumu() {
  const durum = alan("ag-durum");
  durum.textContent = !navigator.onLine ? "Çevrimdışı · Son görüntü güncel olmayabilir"
    : bekleyen ? "Veriler yükleniyor…"
    : hataVar ? "Veriler eksik olabilir · Yeniden deneyin" : "Bağlı";
  durum.dataset.uyari = String(hataVar || !navigator.onLine);
  alan("tekrar").hidden = !hataVar && navigator.onLine;
  document.querySelector("main").setAttribute("aria-busy", String(bekleyen > 0));
}
window.addEventListener("offline", () => { hataVar = true; agDurumu(); });
window.addEventListener("online", agDurumu);
alan("tekrar").onclick = () => tumVeriyiTazele().catch(hataBildir);
function hataBildir(err) {
  toastGoster(err.message || "İşlem tamamlanamadı.", true);
}

// Validate the fields used for rendering before replacing the last usable view.
function yanitGecerli(url, data) {
  const path = url.split("?")[0];
  const kayit = x => x && typeof x === "object" && !Array.isArray(x);
  const yer = x => kayit(x) && ["id","ad","ilce"].every(k => typeof x[k] === "string")
    && Number.isFinite(x.lat) && Number.isFinite(x.lon);
  const yol = x => kayit(x) && typeof x.id === "string" && Object.hasOwn(DURUM_ETIKET, x.durum);
  const liste = (rows, check) => Array.isArray(rows) && rows.every(check);
  if (path === "/api/yerlesimler") return liste(data, yer);
  if (path === "/api/gecmis") return liste(data, kayit);
  if (!kayit(data)) return false;
  if (path === "/api/riskler") return liste(data.yollar, yol);
  if (path === "/api/erisim-analizi") return liste(data.ulasilamayan_koyler, yer);
  if (path === "/api/rota") return liste(data.yollar, id => typeof id === "string")
    && Array.isArray(data.yerlesimler) && (data.durum === "ULASILAMAZ" ||
      (data.durum === "bulundu" && typeof data.hedef === "string" && Number.isFinite(data.maliyet)));
  if (path.startsWith("/api/yerlesimler/")) return yer(data) && liste(data.bagli_yollar, yol)
    && liste(data.komsular, k => kayit(k) && yer(k.yerlesim));
  if (path === "/api/yollar/sifirla") return Number.isInteger(data.sifirlanan_sayisi);
  if (path === "/api/kapatma-uygula") return Array.isArray(data.guncellenenler);
  if (path.endsWith("/durum")) return yol(data.yol);
  if (path.startsWith("/api/yollar/")) return yol(data) && liste(data.gecmis, kayit);
  return true;
}

// Yazmayı tekrarlamak aynı işlemi iki kez geçmişe kaydedebilir.
async function istekJSON(url, options = {}) {
  const okuma = !options.method || options.method === "GET";
  bekleyen++;
  agDurumu();
  try {
    for (let tur = 0; ; tur++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      let tekrar = true;
      try {
        const res = await fetch(url, { ...options, signal: controller.signal });
        tekrar = [502, 503, 504].includes(res.status);
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          const hata = new Error(typeof body?.detail === "string" ? body.detail : `İstek tamamlanamadı (${res.status}).`);
          hata.status = res.status;
          throw hata;
        }
        const data = await res.json();
        if (!yanitGecerli(url, data)) throw new Error("Sunucudan beklenmeyen veri alındı.");
        return data;
      } catch (err) {
        if (okuma && !tur && tekrar && navigator.onLine) {
          await new Promise(resolve => setTimeout(resolve, 350));
          continue;
        }
        if (err.status !== 401) hataVar = true;
        if (err instanceof TypeError || err.name === "AbortError" || err instanceof SyntaxError) {
          throw new Error(okuma ? "Sunucuya ulaşılamadı veya yanıt okunamadı. Tekrar deneyin."
            : "Kayıt doğrulanamadı. Yeniden göndermeden önce geçmişi kontrol edin.");
        }
        throw err;
      } finally {
        clearTimeout(timer);
      }
    }
  } finally {
    bekleyen--;
    agDurumu();
  }
}

function aramaAnahtari(text) {
  return text.toLocaleLowerCase("tr").normalize("NFD").replace(/\p{M}/gu, "").replaceAll("ı", "i");
}
function listeAra() {
  const q = aramaAnahtari(alan("arama").value.trim());
  for (const list of document.querySelectorAll(".liste")) {
    const cards = list.querySelectorAll(".oge-kart");
    let count = 0;
    for (const card of cards) {
      card.hidden = !aramaAnahtari(card.textContent + " " + card.dataset.kod).includes(q);
      if (!card.hidden) count++;
    }
    let empty = list.querySelector(".arama-bos");
    if (!empty && cards.length && !count) {
      empty = document.createElement("p");
      empty.className = "bos-metin arama-bos";
      empty.textContent = "Sonuç yok. Aramayı temizlemek için Esc tuşuna basın.";
      list.append(empty);
    }
    if (empty) empty.hidden = !!count;
  }
}
alan("arama").oninput = listeAra;
document.addEventListener("keydown", e => {
  if (e.ctrlKey || e.altKey || e.metaKey || alan("rapor").open) return;
  if (e.key === "/" && !e.target.matches("input,select,textarea,[contenteditable]")) {
    e.preventDefault();
    alan("arama").focus();
  }
  if (e.key === "Escape" && e.target === alan("arama")) {
    alan("arama").value = "";
    listeAra();
  }
  if (["Enter", " "].includes(e.key) && e.target.matches("[data-kod]")) {
    e.preventDefault();
    e.target.click();
  }
});
document.addEventListener("click", e => {
  const card = e.target.closest("[data-kod]");
  if (!card) return;
  const sec = card.dataset.tur === "yol" ? yolSec : yerlesimSec;
  sec(card.dataset.kod).catch(hataBildir);
});

// Sonuçlar yalnızca motorun döndürdüğü maliyet ve yol kimliklerini içerir.
let raporNo = 0;
alan("rapor").onclose = () => { raporNo++; alan("indir").onclick = null; };
alan("karsilastir").onclick = async () => {
  const baslangic = alan("rota-kaynagi").value;
  const arac = alan("rota-arac").value;
  if (!baslangic) {
    alan("rota-kaynagi").focus();
    return toastGoster("Önce bir köy seçin.", true);
  }
  if (alan("risk-saat").value !== state.saat + ":00") return toastGoster("Geçerli bir tam saat seçin.", true);
  const no = ++raporNo;
  const saatler = [0, 1, 2].map(i => Number(state.saat) + i).filter(h => h < 24);
  const panel = alan("rapor-icerik");
  alan("rapor-baslik").textContent = state.haritaYerlesimSozluk[baslangic].ad + " · " + arac;
  alan("rapor-alt").textContent = "15 Ocak 2027 · Çıkış saatine göre hastane erişimi" +
    (saatler.length < 3 ? " · Senaryo 23.00’te bitiyor" : "");
  panel.textContent = "Rotalar hesaplanıyor…";
  alan("indir").disabled = true;
  alan("rapor").showModal();
  const rows = await Promise.all(saatler.map(async saat => {
    try {
      const r = await istekJSON("/api/rota?" + new URLSearchParams({baslangic, arac, saat}));
      if (r.durum !== "ULASILAMAZ" && (!state.haritaYerlesimSozluk[r.hedef] || !Number.isFinite(r.maliyet)))
        throw new Error("Geçersiz rota yanıtı.");
      return { saat, hastane: state.haritaYerlesimSozluk[r.hedef]?.ad ?? null,
        maliyet: r.maliyet, yollar: r.yollar, hava: r.hava_verisi, durum: r.durum };
    } catch (err) { return { saat, hata: err.message }; }
  }));
  if (no !== raporNo) return;
  panel.replaceChildren();
  for (const row of rows) {
    const line = document.createElement("div");
    const time = document.createElement("strong");
    time.textContent = String(row.saat).padStart(2, "0") + ":00";
    const value = document.createElement("span");
    value.textContent = row.hata || (row.hastane ? `${row.hastane} · ${row.maliyet} birim · ${row.yollar.join(" → ")}` : "Ulaşılamaz");
    if (row.hava === "son bilinen") value.textContent += " · Son bilinen hava verisi";
    line.className = row.hata || !row.hastane ? "uyari" : "";
    line.append(time, value);
    panel.append(line);
  }
  alan("indir").disabled = rows.every(r => r.hata);
  raporIndirme({tarih:"2027-01-15", baslangic, arac, sonuclar:rows}, "rotalar");
};

function raporIndirme(veri, ad) {
  alan("indir").onclick = () => {
    const json = JSON.stringify(veri, null, 2);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([json], {type:"application/json"}));
    a.download = `kis-kalkani-${ad}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
}

function raporSatiri(kod, bilgi, ayrinti = "", uyari = false) {
  const satir = document.createElement("div");
  const baslik = document.createElement("strong");
  const metin = document.createElement("span");
  const not = document.createElement("small");
  baslik.textContent = kod;
  metin.textContent = bilgi;
  not.textContent = ayrinti;
  metin.append(not);
  satir.append(baslik, metin);
  satir.classList.toggle("uyari", uyari);
  alan("rapor-icerik").append(satir);
}

function saatYaz(saat) {
  return String(saat).padStart(2, "0") + ":00";
}

function gunuGoster(plan) {
  const ilk = plan.en_erken_ulasilabilir_saat;
  const ucuz = plan.en_ucuz;
  alan("rapor-alt").textContent = (ilk == null ? "Gün boyunca ulaşılabilir hastane yok."
    : `İlk çıkış ${saatYaz(ilk)} · En düşük maliyet ${saatYaz(ucuz.saat)} (${ucuz.maliyet} birim)`)
    + ` · Hava verisi ${plan.hava_verisi}`;
  for (const r of plan.saatler) {
    const yolBilgisi = [r.kapali_yollar.length && "Kapalı " + r.kapali_yollar.join(", "),
      r.riskli_yollar.length && "Riskli " + r.riskli_yollar.join(", ")].filter(Boolean).join(" · ");
    raporSatiri(saatYaz(r.saat), r.hastane
      ? `${r.hastane} · ${r.maliyet} birim · ${r.yollar.join(" → ")}`
      : "Ulaşılamaz", yolBilgisi, !r.hastane);
  }
}

async function analizAc(tur, baslik, yol) {
  const arac = alan("rota-arac").value;
  const baslangic = alan("rota-kaynagi").value;
  if (tur === "gunluk" && !baslangic) {
    alan("rota-kaynagi").focus();
    return toastGoster("Önce bir köy seçin.", true);
  }
  if (tur !== "gunluk" && alan("risk-saat").value !== saatYaz(state.saat)) {
    return toastGoster("Önce geçerli bir tam saat seçin.", true);
  }
  const no = ++raporNo;
  const gunluk = tur === "gunluk";
  const secim = gunluk ? baslangic : saatYaz(state.saat);
  const qs = new URLSearchParams(gunluk ? {baslangic, arac} : {saat:state.saat, arac});
  alan("rapor-baslik").textContent = baslik;
  alan("rapor-alt").textContent = "";
  alan("rapor-icerik").textContent = "Hesaplanıyor…";
  alan("indir").disabled = true;
  alan("rapor").showModal();
  try {
    const veri = await istekJSON(`/api/${yol}?${qs}`);
    if (no !== raporNo) return;
    alan("rapor-baslik").textContent = `${baslik} · ${secim} · ${arac}`;
    alan("rapor-icerik").replaceChildren();
    if (gunluk) {
      gunuGoster(veri);
    } else if (tur === "kureme") {
      alan("rapor-alt").textContent = `İzole ${veri.izole_koyler.length} köy · ${veri.izole_nufus} kişi. Her yol tek başına açılmış varsayılır.`;
      for (const r of veri.oneriler) {
        raporSatiri(r.yol_id, `${r.kurtarilan_nufus} kişi erişim kazanır`,
          r.kurtarilan_koyler.join(", ") || "Yeni erişim yok");
      }
      if (!veri.oneriler.length) alan("rapor-icerik").textContent = "Kapalı yol yok.";
    } else {
      alan("rapor-alt").textContent = `${veri.ulasabilen_koy_sayisi} köy hastaneye erişebilir. İzole ${veri.ulasilamayan_koy_sayisi} köy · ${veri.ulasilamayan_toplam_nufus} kişi.`;
      for (const k of veri.ulasilamayan_koyler) raporSatiri(k.id, k.ad, `${k.ilce} · ${k.nufus} kişi`);
      if (!veri.ulasilamayan_koyler.length) alan("rapor-icerik").textContent = "Tüm köyler hastaneye erişebilir.";
    }
    raporIndirme(veri, yol);
    alan("indir").disabled = false;
  } catch (err) {
    if (no === raporNo) alan("rapor-icerik").textContent = "Rapor alınamadı. Lütfen tekrar deneyin.";
  }
}

for (const [id, yol] of [["gunluk","cikis-plani"], ["kureme","kureme-onceligi"], ["erisim","erisim-analizi"]]) {
  alan(id).onclick = () => analizAc(id, alan(id).textContent, yol);
}

// Kar penceresi: ECMWF IFS, AIFS ve GFS saatlik tahminlerinden 10 günlük kar / karla karışık yağmur şeridi.
// Faz kararı sitedeki ortak ıslak termometre kuralıdır (2 m sıcaklığı 3,2° ve üstü yağmur; altında ıslak termometre ≤ 0,9° kar, üstü karla karışık).
(function (root) {
  "use strict";

  // Varsayılan nokta İstanbul'dur; bölüm data-latitude / data-longitude / data-place / data-path
  // taşıyorsa (ör. Köy sayfası) o konum kullanılır ve önbellek konuma göre ayrılır.
  const DEFAULT_LAT = 41.09068801924453, DEFAULT_LON = 28.94343618192323;
  function location() {
    const section = typeof document !== "undefined" && document.getElementById ? document.getElementById("kar-penceresi") : null;
    const data = section && section.dataset ? section.dataset : {};
    const lat = Number(data.latitude), lon = Number(data.longitude);
    const custom = Number.isFinite(lat) && Number.isFinite(lon) && data.latitude !== "" && data.longitude !== "";
    // data-latitude özniteliği var ama geçerli değilse (Köy koordinatı sunucudan gelmedi) İstanbul
    // verisi Köy diye gösterilmesin: konum kullanılamaz sayılır.
    const unavailable = !custom && Object.prototype.hasOwnProperty.call(data, "latitude");
    return {
      lat: custom ? lat : DEFAULT_LAT, lon: custom ? lon : DEFAULT_LON, unavailable,
      place: data.place || "İstanbul", path: data.path || "",
    };
  }
  const API = "https://api.open-meteo.com/v1/forecast";
  const MODELS = [
    { id: "ecmwf_ifs025", name: "ECMWF" },
    { id: "ecmwf_aifs025_single", name: "AIFS" },
    { id: "gfs_seamless", name: "GFS" },
  ];
  const DAYS = 10, HOURS = DAYS * 24, HOUR_MS = 3600000;
  // Sitenin tek saat düzeni model tablolarınınkidir: tahminin UTC saati "TSİ" diye
  // yazılır ve "şimdi" duvar saatidir (UTC + 3 saat). Bu yüzden analiz ve çizim
  // "tablo saati" ile yapılır: nowMs = Date.now() + 3 saat, günler UTC gece yarısında başlar.
  const TABLE_CLOCK_OFFSET_MS = 3 * HOUR_MS;
  const WET_MM = 0.05, MERGE_GAP_HOURS = 2, CACHE_KEY = "snow-window-v1", CACHE_MS = 30 * 60000;

  function num(value) {
    return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null;
  }

  // Islak termometre (Stull) — istasyon kartı ve Basit Hava ile aynı formül.
  function wetBulb(t, rh) {
    if (t === null || rh === null || t < -20 || t > 50 || rh < 5 || rh > 100) return null;
    if (rh === 100) return t;
    const r = Math.min(rh, 99);
    const v = t * Math.atan(0.151977 * Math.sqrt(r + 8.313659)) + Math.atan(t + r) - Math.atan(r - 1.676331) +
      0.00391838 * Math.pow(r, 1.5) * Math.atan(0.023101 * r) - 4.686035;
    return Number.isFinite(v) ? Math.min(t, v) : null;
  }

  function phaseOf(mm, t, rh) {
    if (mm === null || t === null) return null;
    if (mm < WET_MM) return "dry";
    const wb = wetBulb(t, rh);
    const w = wb === null ? t : wb;
    const rules = root.IstanbulHavasiPrecipitationRules;
    if (rules) {
      const c = rules.classify(mm, t, w).category;
      return c === "snow" || c === "mixed" ? c : "rain";
    }
    if (t !== null && Math.round(t * 10) / 10 >= 3.2) return "rain";
    return Math.round(w * 10) / 10 <= 0.9 ? "snow" : t !== null || w <= 3.5 ? "mixed" : "rain";
  }

  // nowMs tablo saatidir; tablo günü UTC gece yarısında başlar.
  function startOfToday(nowMs) {
    return Math.floor(nowMs / 86400000) * 86400000;
  }

  // doc: Open-Meteo çok modelli yanıt. Döner: { startMs, models:[{id,name,hours:[{ms,mm,t,wb,phase}]}], windows:[...] }
  function analyze(doc, nowMs) {
    const startMs = startOfToday(nowMs);
    const hourly = doc && doc.hourly;
    const times = hourly && Array.isArray(hourly.time) ? hourly.time : [];
    const models = [];
    MODELS.forEach(model => {
      const precip = hourly && hourly["precipitation_" + model.id];
      const temp = hourly && hourly["temperature_2m_" + model.id];
      const rh = hourly && hourly["relative_humidity_2m_" + model.id];
      if (!Array.isArray(precip) || !Array.isArray(temp)) return;
      const hours = Array.from({ length: HOURS }, (_, i) => ({ ms: startMs + i * HOUR_MS, mm: null, t: null, wb: null, phase: null }));
      times.forEach((time, k) => {
        const index = Math.round((Number(time) * 1000 - startMs) / HOUR_MS);
        if (index < 0 || index >= HOURS) return;
        const mm = num(precip[k]), t = num(temp[k]), h = Array.isArray(rh) ? num(rh[k]) : null;
        const cell = hours[index];
        cell.mm = mm; cell.t = t; cell.wb = wetBulb(t, h); cell.phase = phaseOf(mm, t, h);
      });
      if (hours.some(h => h.phase !== null)) models.push({ id: model.id, name: model.name, hours });
    });

    // Her saat için kaç model kar/karla karışık diyor.
    const wintry = Array.from({ length: HOURS }, (_, i) => {
      let count = 0, snow = 0, possible = 0;
      models.forEach(m => {
        const phase = m.hours[i].phase;
        if (phase === null) return;
        possible += 1;
        if (phase === "snow" || phase === "mixed") count += 1;
        if (phase === "snow") snow += 1;
      });
      return { count, snow, possible };
    });

    const windows = [];
    let current = null;
    const nowHour = Math.floor((nowMs - startMs) / HOUR_MS);
    for (let i = Math.max(0, nowHour); i < HOURS; i += 1) {
      if (wintry[i].count > 0) {
        if (current && i - current.last <= MERGE_GAP_HOURS + 1) current.last = i;
        else { current = { first: i, last: i }; windows.push(current); }
      }
    }
    const result = windows.map(w => {
      let agree = 0, possible = 0, snowHours = 0, wintryHours = 0;
      const perModel = [];
      models.forEach(m => {
        let total = 0, any = false;
        for (let i = w.first; i <= w.last; i += 1) {
          const cell = m.hours[i];
          if (cell.phase === "snow" || cell.phase === "mixed") { total += cell.mm || 0; any = true; if (cell.phase === "snow") snowHours += 1; wintryHours += 1; }
        }
        if (any) perModel.push(total);
      });
      for (let i = w.first; i <= w.last; i += 1) {
        agree = Math.max(agree, wintry[i].count);
        possible = Math.max(possible, wintry[i].possible);
      }
      const mm = perModel.length ? perModel.reduce((a, b) => a + b, 0) / perModel.length : 0;
      const confidence = possible >= 2 && agree === possible ? "high" : agree >= 2 ? "mid" : "low";
      return {
        startMs: startMs + w.first * HOUR_MS, endMs: startMs + (w.last + 1) * HOUR_MS,
        type: snowHours * 2 >= wintryHours ? "snow" : "mixed", agree, possible, mm, confidence,
      };
    });
    return { startMs, models, wintry, windows: result };
  }

  // Model-table clock: the UTC clock of the valid time, labelled TSİ by product convention.
  const dayFmt = new Intl.DateTimeFormat("tr-TR", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
  const clockFmt = new Intl.DateTimeFormat("tr-TR", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const dayName = ms => dayFmt.format(new Date(ms));
  const clock = ms => clockFmt.format(new Date(ms));
  const dec = (v, d) => v.toFixed(d).replace(".", ",");
  const TYPE_NAME = { snow: "Kar", mixed: "Karla karışık yağmur" };
  const PHASE_NAME = { dry: "Yağış yok", rain: "Yağmur", mixed: "Karla karışık yağmur", snow: "Kar" };
  const CONF_NAME = { high: "Yüksek güven", mid: "Orta güven", low: "Düşük güven" };

  function windowLabel(w) {
    const sameDay = dayName(w.startMs) === dayName(w.endMs - 1);
    return sameDay
      ? dayName(w.startMs) + " " + clock(w.startMs) + "–" + clock(w.endMs)
      : dayName(w.startMs) + " " + clock(w.startMs) + " → " + dayName(w.endMs - 1) + " " + clock(w.endMs);
  }

  function summarize(analysis) {
    const n = analysis.models.length;
    if (!n) return "Tahmin verisi alınamadı.";
    const first = analysis.windows[0];
    if (!first) return DAYS + " günlük tahminlerde kar veya karla karışık yağmur görünmüyor (" + n + " model).";
    return "Sıradaki pencere: " + windowLabel(first) + " · " + TYPE_NAME[first.type] + " · " + first.agree + "/" + first.possible + " model uyumlu.";
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function render(host, analysis, nowMs) {
    host.textContent = "";
    host.appendChild(el("p", "sw-summary", summarize(analysis)));
    if (!analysis.models.length) return;

    if (analysis.windows.length) {
      const list = el("ul", "sw-windows");
      analysis.windows.slice(0, 4).forEach(w => {
        const item = el("li", "sw-window sw-window-" + w.type);
        item.appendChild(el("strong", "", windowLabel(w)));
        item.appendChild(el("span", "sw-tag sw-tag-" + w.type, TYPE_NAME[w.type]));
        item.appendChild(el("span", "sw-tag sw-conf-" + w.confidence, CONF_NAME[w.confidence] + " · " + w.agree + "/" + w.possible));
        if (w.mm > 0) item.appendChild(el("span", "sw-amount", "≈ " + dec(w.mm, 1) + " mm"));
        list.appendChild(item);
      });
      host.appendChild(list);
    }

    const strip = el("div", "sw-strip");
    const days = el("div", "sw-days");
    for (let d = 0; d < DAYS; d += 1) days.appendChild(el("span", "", d === 0 ? "Bugün" : dayName(analysis.startMs + d * 86400000)));
    strip.appendChild(days);

    const addRow = (label, cells) => {
      const row = el("div", "sw-row");
      row.appendChild(el("span", "sw-name", label));
      const grid = el("div", "sw-cells");
      cells.forEach(c => grid.appendChild(c));
      row.appendChild(grid);
      strip.appendChild(row);
    };
    const consensus = analysis.wintry.map((w, i) => {
      const cell = el("i", "sw-cell");
      const ms = analysis.startMs + i * HOUR_MS;
      if (ms + HOUR_MS <= nowMs) cell.classList.add("sw-past");
      if (w.count > 0) {
        cell.classList.add(w.snow > 0 ? "sw-snow" : "sw-mixed", "sw-level-" + Math.min(3, w.count));
        cell.title = dayName(ms) + " " + clock(ms) + " · " + w.count + "/" + w.possible + " model kar veya karla karışık yağmur diyor";
      }
      return cell;
    });
    addRow("Uyum", consensus);
    analysis.models.forEach(m => addRow(m.name, m.hours.map(h => {
      const cell = el("i", "sw-cell sw-" + (h.phase || "none"));
      if (h.ms + HOUR_MS <= nowMs) cell.classList.add("sw-past");
      if (h.phase && h.phase !== "dry") {
        cell.title = dayName(h.ms) + " " + clock(h.ms) + " · " + m.name + " · " + PHASE_NAME[h.phase] + " · " + dec(h.mm, 1) + " mm" +
          (h.wb !== null ? " · ıslak termometre " + dec(h.wb, 1) + "°" : "");
      }
      return cell;
    })));
    host.appendChild(strip);

    const legend = el("div", "sw-legend");
    [["snow", "Kar"], ["mixed", "Karla karışık"], ["rain", "Yağmur"], ["dry", "Yağışsız"]].forEach(([k, t]) => {
      const item = el("span", "sw-legend-item");
      item.appendChild(el("i", "sw-cell sw-" + k));
      item.appendChild(document.createTextNode(t));
      legend.appendChild(item);
    });
    host.appendChild(legend);
  }

  async function download() {
    const spot = location();
    if (spot.unavailable) throw new Error("Konum kullanılamıyor");
    const cacheKey = CACHE_KEY + ":" + spot.lat.toFixed(3) + "," + spot.lon.toFixed(3);
    try {
      const cached = JSON.parse(sessionStorage.getItem(cacheKey) || "null");
      if (cached && Date.now() - cached.at < CACHE_MS) return cached.doc;
    } catch (_) { /* depolama kapalı olabilir */ }
    const params = new URLSearchParams({
      latitude: spot.lat, longitude: spot.lon, models: MODELS.map(m => m.id).join(","),
      hourly: "temperature_2m,relative_humidity_2m,precipitation", timezone: "Europe/Istanbul", timeformat: "unixtime",
      past_days: 1, forecast_days: DAYS,
    });
    const response = await fetch(API + "?" + params);
    if (!response.ok) throw new Error("Open-Meteo HTTP " + response.status);
    const doc = await response.json();
    try { sessionStorage.setItem(cacheKey, JSON.stringify({ at: Date.now(), doc })); } catch (_) { /* kota */ }
    return doc;
  }

  async function start() {
    const host = document.getElementById("snow-window-body");
    if (!host) return;
    try {
      const doc = await download();
      const tableNow = Date.now() + TABLE_CLOCK_OFFSET_MS;
      render(host, analyze(doc, tableNow), tableNow);
    } catch (error) {
      host.textContent = "";
      host.appendChild(el("p", "sw-summary", "Kar penceresi şu an hesaplanamıyor. Birazdan yeniden denenecek."));
      setTimeout(start, 5 * 60000);
    }
  }


  // Paylaş: diğer kartlarla (klimatoloji, özet) aynı kural — kartın görseli + "başlık\nbağlantı" metni;
  // paylaşım desteklenmezse metin panoya kopyalanır (✓), o da olmazsa prompt.
  let captureLibrary = null;
  function ensureCapture() {
    if (typeof root.html2canvas === "function") return Promise.resolve();
    if (captureLibrary) return captureLibrary;
    captureLibrary = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "./html2canvas.min.js?v=1.4.1";
      script.onload = () => (typeof root.html2canvas === "function" ? resolve() : reject(new Error("html2canvas başlatılamadı")));
      script.onerror = () => reject(new Error("html2canvas yüklenemedi"));
      document.head.appendChild(script);
    }).catch(error => { captureLibrary = null; throw error; });
    return captureLibrary;
  }
  async function buildShareImage(section, button) {
    const previous = button.style.display;
    button.style.display = "none";
    try {
      await ensureCapture();
      const canvas = await root.html2canvas(section, {
        backgroundColor: "#081827", scale: Math.min(2, Math.max(1, root.devicePixelRatio || 1)), useCORS: true, logging: false,
        scrollX: 0, scrollY: -root.scrollY, width: section.offsetWidth, height: section.offsetHeight,
        onclone: doc => { const b = doc.getElementById("snow-window-share-button"); if (b) b.style.display = "none"; },
      });
      const png = await new Promise(resolve => canvas.toBlob(resolve, "image/png", 0.95));
      return png ? new File([png], "istanbul-havasi-kar-penceresi.png", { type: "image/png" }) : null;
    } catch (error) {
      console.warn("[SNOW WINDOW SHARE IMAGE]", error);
      return null;
    } finally { button.style.display = previous; }
  }
  async function share() {
    const section = document.getElementById("kar-penceresi"), button = document.getElementById("snow-window-share-button");
    if (!section || !button || button.disabled) return;
    button.disabled = true;
    try {
      const imageFile = await buildShareImage(section, button);
      const spot = location();
      const url = new URL(spot.path + "#kar-penceresi", root.location.origin).href;
      const text = spot.place + " · Kar penceresi\n" + url;
      try {
        if (navigator.share) {
          const data = { title: "İstanbul Havası · " + (spot.place === "İstanbul" ? "" : spot.place + " · ") + "Kar penceresi", text };
          if (imageFile && navigator.canShare && navigator.canShare({ files: [imageFile] })) data.files = [imageFile];
          await navigator.share(data);
          return;
        }
      } catch (error) { if (error && error.name === "AbortError") return; }
      try {
        await navigator.clipboard.writeText(text);
        const old = button.textContent;
        button.textContent = "✓";
        setTimeout(() => { button.textContent = old; }, 1800);
      } catch (_) { root.prompt("Paylaşım linki", text); }
    } finally { button.disabled = false; }
  }

  root.IstanbulHavasiSnowWindow = { analyze, wetBulb, phaseOf, summarize, windowLabel };

  if (typeof document !== "undefined" && document.getElementById) {
    // Kartı yalnızca görünür olmaya yaklaşınca yükle: ilk sayfa yüklemesine ek ağ isteği eklemez.
    const section = document.getElementById("kar-penceresi");
    const shareButton = document.getElementById("snow-window-share-button");
    if (shareButton) shareButton.addEventListener("click", () => { void share(); });
    if (section && "IntersectionObserver" in root) {
      const observer = new IntersectionObserver(entries => {
        if (entries.some(e => e.isIntersecting)) { observer.disconnect(); start(); }
      }, { rootMargin: "400px 0px" });
      observer.observe(section);
    } else if (section) start();
  }
})(typeof window !== "undefined" ? window : globalThis);

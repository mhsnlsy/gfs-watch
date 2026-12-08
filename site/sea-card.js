// Boğaz ve deniz kartı: dalga (Open-Meteo Marine), rüzgâr hamlesi ve görüş (Open-Meteo Forecast), deniz suyu sıcaklığı (site verisi).
// Risk göstergesi model eşiklerine dayanır; vapur seferlerinin resmî iptal bilgisi değildir.
(function (root) {
  "use strict";
  const BOSPHORUS = { lat: 41.1, lon: 29.06 };      // Boğaz kuzey girişine yakın rüzgâr ve görüş noktası
  const OPEN_SEA = { lat: 41.31, lon: 29.03 };      // Kilyos açıkları: dalga noktası (SST dosyasındaki noktayla aynı)
  const FORECAST_API = "https://api.open-meteo.com/v1/forecast";
  const MARINE_API = "https://marine-api.open-meteo.com/v1/marine";
  const SST_URL = "/data/istanbul-north-sst.json";
  const HOUR_MS = 3600000, CACHE_KEY = "sea-card-v1", CACHE_MS = 30 * 60000;

  function num(value) { return typeof value === "number" && Number.isFinite(value) ? value : null; }

  // Seviye: 0 normal, 1 dikkat, 2 yüksek, 3 çok yüksek.
  const LEVELS = [
    { key: "calm", name: "Sakin" },
    { key: "watch", name: "Dikkat" },
    { key: "high", name: "Sefer aksama riski" },
    { key: "severe", name: "Ciddi aksama riski" },
  ];
  function levelOfGust(kmh) { return kmh === null ? 0 : kmh >= 90 ? 3 : kmh >= 70 ? 2 : kmh >= 50 ? 1 : 0; }
  function levelOfWave(m) { return m === null ? 0 : m >= 3.5 ? 3 : m >= 2.5 ? 2 : m >= 1.5 ? 1 : 0; }
  function levelOfVisibility(m) { return m === null ? 0 : m < 500 ? 3 : m < 1000 ? 2 : m < 2000 ? 1 : 0; }

  // Saat başına risk; nedenler seviyesi en yüksek olandan seçilir.
  function hourRisk(h) {
    const parts = [
      { level: levelOfGust(h.gust), why: "rüzgâr hamlesi", text: h.gust === null ? "" : Math.round(h.gust) + " km/sa" },
      { level: levelOfWave(h.wave), why: "dalga", text: h.wave === null ? "" : h.wave.toFixed(1).replace(".", ",") + " m" },
      { level: levelOfVisibility(h.vis), why: "sis / düşük görüş", text: h.vis === null ? "" : Math.round(h.vis) + " m" },
    ];
    const top = parts.reduce((best, p) => (p.level > best.level ? p : best), parts[0]);
    return { level: top.level, why: top.level ? top.why : "", text: top.level ? top.text : "" };
  }

  function indexByTime(doc) {
    const out = new Map();
    const h = doc && doc.hourly;
    if (!h || !Array.isArray(h.time)) return out;
    h.time.forEach((t, i) => out.set(t * 1000, i));
    return out;
  }

  // forecastDoc zorunlu değil, marineDoc zorunlu değil; ikisi de yoksa null.
  function analyze(forecastDoc, marineDoc, nowMs) {
    const f = forecastDoc && forecastDoc.hourly, m = marineDoc && marineDoc.hourly;
    const fIdx = indexByTime(forecastDoc), mIdx = indexByTime(marineDoc);
    const times = [...new Set([...fIdx.keys(), ...mIdx.keys()])].sort((a, b) => a - b);
    const rows = times.map(ms => {
      const i = fIdx.get(ms), j = mIdx.get(ms);
      return {
        ms,
        gust: i === undefined ? null : num(f.wind_gusts_10m && f.wind_gusts_10m[i]),
        wind: i === undefined ? null : num(f.wind_speed_10m && f.wind_speed_10m[i]),
        dir: i === undefined ? null : num(f.wind_direction_10m && f.wind_direction_10m[i]),
        vis: i === undefined ? null : num(f.visibility && f.visibility[i]),
        wave: j === undefined ? null : num(m.wave_height && m.wave_height[j]),
        period: j === undefined ? null : num(m.wave_period && m.wave_period[j]),
        sst: j === undefined ? null : num(m.sea_surface_temperature && m.sea_surface_temperature[j]),
      };
    });
    const nowIndex = rows.findIndex(r => nowMs >= r.ms && nowMs < r.ms + HOUR_MS);
    if (nowIndex < 0) return null;
    const ahead = rows.slice(nowIndex, nowIndex + 48).map(r => ({ ...r, risk: hourRisk(r) }));
    // En yüksek riskli ardışık dönem (seviye ≥ 2 ise "aksama olası" penceresi; 1 ise dikkat).
    const peakLevel = ahead.reduce((max, r) => Math.max(max, r.risk.level), 0);
    let window = null;
    if (peakLevel >= 1) {
      const threshold = Math.max(1, peakLevel);
      const first = ahead.findIndex(r => r.risk.level >= threshold);
      let last = first;
      while (last + 1 < ahead.length && ahead[last + 1].risk.level >= threshold) last += 1;
      const inside = ahead.slice(first, last + 1);
      const worst = inside.reduce((best, r) => (r.risk.level > best.risk.level ? r : best), inside[0]);
      window = { startMs: ahead[first].ms, endMs: ahead[last].ms + HOUR_MS, level: threshold, why: worst.risk.why, text: worst.risk.text };
    }
    return { now: ahead[0], ahead, peakLevel, window, hasWaves: ahead.some(r => r.wave !== null), hasWind: ahead.some(r => r.gust !== null) };
  }

  const WINDS = ["Yıldız (K)", "Poyraz (KD)", "Gündoğusu (D)", "Keşişleme (GD)", "Kıble (G)", "Lodos (GB)", "Günbatısı (B)", "Karayel (KB)"];
  const windName = dir => (dir === null ? "" : WINDS[Math.round(dir / 45) % 8]);
  // Saatler model tablolarıyla aynı düzende: tahminin UTC saati TSİ diye yazılır,
  // "şimdi" tablo saatidir (Date.now() + 3 saat).
  const dayFmt = new Intl.DateTimeFormat("tr-TR", { timeZone: "UTC", weekday: "long" });
  const clockFmt = new Intl.DateTimeFormat("tr-TR", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const keyFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit" });
  const TABLE_CLOCK_OFFSET_MS = 3 * 3600000;
  const clock = ms => clockFmt.format(new Date(ms));
  const dec = (v, d) => v.toFixed(d).replace(".", ",");
  function whenLabel(ms, nowMs) {
    const same = keyFmt.format(new Date(ms)) === keyFmt.format(new Date(nowMs));
    const tomorrow = keyFmt.format(new Date(ms)) === keyFmt.format(new Date(nowMs + 86400000));
    return same ? "bugün" : tomorrow ? "yarın" : dayFmt.format(new Date(ms));
  }

  function headline(analysis, nowMs) {
    if (!analysis.hasWind && !analysis.hasWaves) return "Deniz verisi alınamadı.";
    if (!analysis.window) return "Önümüzdeki 48 saatte rüzgâr, dalga ve görüş açısından belirgin bir risk görünmüyor.";
    const w = analysis.window, level = LEVELS[w.level];
    const start = whenLabel(w.startMs, nowMs) + " " + clock(w.startMs), end = clock(w.endMs);
    return level.name + ": " + start + "–" + end + " arası " + w.why + (w.text ? " (" + w.text + ")" : "") + ".";
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function stat(label, value, sub) {
    const box = el("div", "sea-stat");
    box.appendChild(el("span", "sea-label", label));
    box.appendChild(el("strong", "sea-value", value));
    if (sub) box.appendChild(el("small", "sea-sub", sub));
    return box;
  }

  function render(host, analysis, sst, nowMs) {
    host.textContent = "";
    if (!analysis) { host.appendChild(el("p", "sea-head", "Deniz verisi alınamadı.")); return; }
    const { now } = analysis;
    host.appendChild(el("p", "sea-head sea-level-" + LEVELS[analysis.peakLevel].key, headline(analysis, nowMs)));
    const grid = el("div", "sea-grid");
    const sstValue = sst && num(sst.average_c) !== null ? dec(sst.average_c, 1) + "°" : "–";
    grid.appendChild(stat("Deniz suyu", sstValue, "Karadeniz kıyısı açıkları"));
    grid.appendChild(stat("Dalga", now.wave === null ? "–" : dec(now.wave, 1) + " m", now.period === null ? "Kilyos açıkları" : "Periyot " + dec(now.period, 0) + " sn"));
    grid.appendChild(stat("Rüzgâr hamlesi", now.gust === null ? "–" : Math.round(now.gust) + " km/sa", now.dir === null ? "" : windName(now.dir)));
    grid.appendChild(stat("Görüş", now.vis === null ? "–" : now.vis >= 10000 ? "10+ km" : dec(now.vis / 1000, 1) + " km", "Boğaz kuzeyi"));
    host.appendChild(grid);
    const strip = el("div", "sea-strip");
    analysis.ahead.forEach(r => {
      const cell = el("i", "sea-cell sea-c-" + LEVELS[r.risk.level].key);
      cell.title = clock(r.ms) + " · " + LEVELS[r.risk.level].name + (r.risk.why ? " · " + r.risk.why + " " + r.risk.text : "");
      strip.appendChild(cell);
    });
    host.appendChild(el("div", "sea-strip-label", "Önümüzdeki 48 saat · deniz ve rüzgâr riski"));
    host.appendChild(strip);
  }

  async function getJson(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error("HTTP " + response.status);
    return response.json();
  }

  async function download() {
    try {
      const cached = JSON.parse(sessionStorage.getItem(CACHE_KEY) || "null");
      if (cached && Date.now() - cached.at < CACHE_MS) return cached;
    } catch (_) { /* depolama kapalı olabilir */ }
    const common = { timezone: "Europe/Istanbul", timeformat: "unixtime", past_days: 1, forecast_days: 3 };
    const forecast = getJson(FORECAST_API + "?" + new URLSearchParams({ ...common, latitude: BOSPHORUS.lat, longitude: BOSPHORUS.lon,
      hourly: "wind_speed_10m,wind_gusts_10m,wind_direction_10m,visibility" }));
    const marine = getJson(MARINE_API + "?" + new URLSearchParams({ ...common, latitude: OPEN_SEA.lat, longitude: OPEN_SEA.lon,
      hourly: "wave_height,wave_period,wave_direction" }));
    const sstRequest = getJson(SST_URL + "?v=" + Math.floor(Date.now() / 3600000));
    const [f, m, s] = await Promise.allSettled([forecast, marine, sstRequest]);
    // Marine yoksa rüzgâr/görüşle, rüzgâr yoksa dalgayla devam; ikisi de yoksa hata.
    if (f.status !== "fulfilled" && m.status !== "fulfilled") throw new Error("Deniz verisi alınamadı");
    const result = { at: Date.now(), forecast: f.status === "fulfilled" ? f.value : null, marine: m.status === "fulfilled" ? m.value : null, sst: s.status === "fulfilled" ? s.value : null };
    try { sessionStorage.setItem(CACHE_KEY, JSON.stringify(result)); } catch (_) { /* kota */ }
    return result;
  }

  async function start() {
    const host = document.getElementById("sea-card-body");
    if (!host) return;
    try {
      const data = await download();
      const tableNow = Date.now() + TABLE_CLOCK_OFFSET_MS;
      render(host, analyze(data.forecast, data.marine, tableNow), data.sst, tableNow);
    } catch (error) {
      host.textContent = "";
      host.appendChild(el("p", "sea-head", "Deniz verisi şu an alınamıyor. Birazdan yeniden denenecek."));
      setTimeout(start, 5 * 60000);
    }
  }

  root.IstanbulHavasiSeaCard = { analyze, hourRisk, levelOfGust, levelOfWave, levelOfVisibility, headline };

  if (typeof document !== "undefined" && document.getElementById) {
    const section = document.getElementById("deniz");
    if (section && "IntersectionObserver" in root) {
      const observer = new IntersectionObserver(entries => {
        if (entries.some(e => e.isIntersecting)) { observer.disconnect(); start(); }
      }, { rootMargin: "400px 0px" });
      observer.observe(section);
    } else if (section) start();
  }
})(typeof window !== "undefined" ? window : globalThis);

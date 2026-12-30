// Hava kalitesi ve UV kartı: Open-Meteo Air Quality API (CAMS), İstanbul noktası.
(function (root) {
  "use strict";
  // Varsayılan nokta İstanbul'dur; #hava-kalitesi data-latitude / data-longitude taşıyorsa (ör. Köy) o nokta kullanılır.
  const DEFAULT_LAT = 41.09068801924453, DEFAULT_LON = 28.94343618192323;
  function spot() {
    const section = typeof document !== "undefined" && document.getElementById ? document.getElementById("hava-kalitesi") : null;
    const data = section && section.dataset ? section.dataset : {};
    const lat = Number(data.latitude), lon = Number(data.longitude);
    const custom = Number.isFinite(lat) && Number.isFinite(lon) && data.latitude !== "" && data.longitude !== "";
    // data-latitude özniteliği var ama geçerli değilse (Köy koordinatı sunucudan gelmedi) İstanbul
    // verisi Köy diye gösterilmesin: konum kullanılamaz sayılır.
    const unavailable = !custom && Object.prototype.hasOwnProperty.call(data, "latitude");
    return { lat: custom ? lat : DEFAULT_LAT, lon: custom ? lon : DEFAULT_LON, unavailable };
  }
  // İki ayrı kaynak: alttaki kart Open-Meteo CAMS saatlik verisini, istasyon kartındaki
  // PM2.5 ise kendi sunucumuzdaki FMI SILAM ucunu kullanır. Yanıt biçimleri farklıdır.
  const API = "https://air-quality-api.open-meteo.com/v1/air-quality";
  const STATION_PM25_API = "/api/air-quality";
  const HOUR_MS = 3600000, TSI_OFFSET_MS = 3 * HOUR_MS, CACHE_KEY = "air-quality-v2", CACHE_MS = 30 * 60000;

  function num(value) { return typeof value === "number" && Number.isFinite(value) ? value : null; }
  // A zero in an urban CAMS cell is treated as unavailable, not as a real reading.
  function validPM25(value) {
    const n = num(value);
    return n !== null && n > 0 ? n : null;
  }

  // Avrupa hava kalitesi endeksi (2024 bantları).
  const AQI_BANDS = [
    { max: 20, key: "good", name: "İyi" },
    { max: 40, key: "fair", name: "Makul" },
    { max: 60, key: "moderate", name: "Orta" },
    { max: 80, key: "poor", name: "Kötü" },
    { max: 100, key: "vpoor", name: "Çok kötü" },
    { max: Infinity, key: "xpoor", name: "Aşırı kötü" },
  ];
  function aqiBand(value) {
    if (num(value) === null) return null;
    return AQI_BANDS.find(band => value <= band.max);
  }
  const UV_BANDS = [
    { max: 2.95, key: "low", name: "Düşük" },
    { max: 5.95, key: "moderate", name: "Orta" },
    { max: 7.95, key: "high", name: "Yüksek" },
    { max: 10.95, key: "vhigh", name: "Çok yüksek" },
    { max: Infinity, key: "extreme", name: "Aşırı" },
  ];
  function uvBand(value) {
    if (num(value) === null) return null;
    return UV_BANDS.find(band => value <= band.max);
  }

  // İstasyon kartında seçili konumun saatlik PM2.5 konsantrasyonu gösterilir.
  // CAMS Europe yaklaşık 0,1° çözünürlüklüdür; ilçe merkezleri aynı model hücresine denk gelebilir.
  const STATION_PM25_POINTS = [
    { key: "besiktas", lat: 41.0428465, lon: 29.0075283, place: "Beşiktaş" },
    // Ventusky point supplied for Eyüpsultan: 41.070, 28.945; data source is FMI SILAM.
    { key: "eyupsultan", lat: 41.070, lon: 28.945, place: "Eyüpsultan" },
    { key: "sisli", lat: 41.0604600, lon: 28.9871700, place: "Şişli" },
  ];
  const STATION_PM25_BUTTONS = [
    { elementId: "station-enka-aqi", point: "besiktas" },
    { elementId: "station-eyupsultan-aqi", point: "eyupsultan" },
    { elementId: "station-sisli-aqi", point: "sisli" },
    { elementId: "station-balkon-aqi", point: "eyupsultan" },
  ];
  const STATION_PM25_CACHE_KEY = "fmi-silam-pm25-stations-v1";
  const STATION_PM25_CACHE_MS = 30 * 60000;
  let stationPM25Loading = false;
  let stationPM25LoadedAt = 0;
  let stationPM25CachedRecords = null;

  function usAqiBand(value) {
    if (num(value) === null) return null;
    if (value <= 50) return { key: "good", name: "İyi" };
    if (value <= 100) return { key: "moderate", name: "Orta" };
    if (value <= 150) return { key: "unhealthy-sensitive", name: "Hassas gruplar için sağlıksız" };
    if (value <= 200) return { key: "unhealthy", name: "Sağlıksız" };
    if (value <= 300) return { key: "very-unhealthy", name: "Çok sağlıksız" };
    return { key: "hazardous", name: "Tehlikeli" };
  }

  // CAMS Europe PM2.5 saatlik tahmin adımları kullanılır.
  // Open-Meteo current alanı 15 dakikalık güncel koşul olduğundan karşılaştırmada kullanılmaz.
  function stationPM25ForHour(record, nowMs) {
    const hourly = record && record.hourly;
    if (!hourly || !Array.isArray(hourly.time) || !Array.isArray(hourly.pm2_5)) return null;
    const targetMs = Math.floor(nowMs / HOUR_MS) * HOUR_MS;
    let selected = -1;
    for (let i = 0; i < hourly.time.length; i++) {
      const timeMs = Number(hourly.time[i]) * 1000;
      if (Number.isFinite(timeMs) && timeMs === targetMs) { selected = i; break; }
    }
    if (selected < 0) return null;
    return {
      value: validPM25(hourly.pm2_5[selected]),
      timeMs: targetMs
    };
  }

  function stationPM25ForCurrent(record, nowMs = Date.now()) {
    const current = record && record.current;
    if (current && Number.isFinite(Number(current.time))) {
      const value = validPM25(current.pm2_5);
      if (value !== null) return { value, timeMs: Number(current.time) * 1000, source: "current" };
    }
    const hourly = stationPM25ForHour(record, nowMs);
    return hourly ? { ...hourly, source: "hourly" } : { value: null, timeMs: null, source: "unavailable" };
  }

  function stationPM25ForStation(records, stationKey, nowMs = Date.now()) {
    const pointKey = stationKey === "enka" ? "besiktas" : stationKey === "sisli" ? "sisli" : "eyupsultan";
    const pointIndex = STATION_PM25_POINTS.findIndex(point => point.key === pointKey);
    if (pointIndex < 0) return null;
    const rows = Array.isArray(records) ? records : records && records.points ? records.points : (records || {});
    const record = Array.isArray(rows) ? rows[pointIndex] : rows[pointKey];
    if (!record || !record.current || !Number.isFinite(Number(record.current.value))) return {
      point: STATION_PM25_POINTS[pointIndex], value: null, timeMs: null,
      gridLat: null, gridLon: null, source: "FMI SILAM Europe"
    };
    return {
      point: STATION_PM25_POINTS[pointIndex],
      value: Number(record.current.value),
      timeMs: Number(record.current.time_ms) || null,
      gridLat: num(record.latitude),
      gridLon: num(record.longitude),
      source: record.source || "FMI SILAM Europe"
    };
  }

  // PM2.5 concentration cutoffs paired with the US AQI colour categories.
  // EPA breakpoints are defined for 24-hour averages; this is a visual guide
  // when applied to the current SILAM model concentration.
  function pm25Band(value) {
    const n = num(value);
    if (n === null || n < 0) return null;
    if (n <= 9.0) return { key: "good", name: "İyi" };
    if (n <= 35.4) return { key: "moderate", name: "Orta" };
    if (n <= 55.4) return { key: "unhealthy-sensitive", name: "Hassas gruplar için sağlıksız" };
    if (n <= 125.4) return { key: "unhealthy", name: "Sağlıksız" };
    if (n <= 225.4) return { key: "very-unhealthy", name: "Çok sağlıksız" };
    return { key: "hazardous", name: "Tehlikeli" };
  }

  function renderStationPM25(records, nowMs = Date.now()) {
    const node = typeof document !== "undefined" ? document.getElementById("station-current-pm25") : null;
    if (!node) return;
    const activeButton = document.querySelector('.station-switch button[data-station][aria-pressed="true"]');
    const stationKey = activeButton && activeButton.dataset ? activeButton.dataset.station : "eyupsultan";
    const current = stationPM25ForStation(records, stationKey, nowMs);
    if (!current) {
      node.innerHTML = '<span class="station-pm25-label">PM2.5</span><span class="station-pm25-value" data-level="none">—</span>';
      delete node.dataset.level;
      node.setAttribute("aria-label", "PM2.5 verisi yok");
      node.title = "FMI SILAM Avrupa · PM2.5 · µg/m³ · Bu istasyon için geçerli veri yok";
      return;
    }
    const displayValue = current.value === null ? null : current.value.toFixed(1).replace(".", ",");
    const band = pm25Band(current.value);
    node.innerHTML = '<span class="station-pm25-label">PM2.5</span><span class="station-pm25-value" data-level="' +
      (band ? band.key : "none") + '">' + (displayValue === null ? "—" : displayValue) + '</span>';
    delete node.dataset.level;
    node.setAttribute("aria-label", displayValue === null ? "PM2.5 verisi yok" : "PM2.5 " + displayValue + " mikrogram/metreküp · " + (band ? band.name : "Seviye belirlenemedi"));
    const stamp = current.timeMs !== null
      ? new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(current.timeMs)) + " TSİ"
      : "bu saat için veri yok";
    const gridText = current.gridLat !== null && current.gridLon !== null
      ? " · CAMS grid " + Number(current.gridLat).toFixed(3) + ", " + Number(current.gridLon).toFixed(3)
      : "";
    node.title = current.point.place + " · FMI SILAM Avrupa · PM2.5 · µg/m³ · " + current.source +
      (displayValue === null ? " · Veri yok" : " " + displayValue) +
      " · İstenen nokta " + current.point.lat.toFixed(3) + ", " + current.point.lon.toFixed(3) +
      (band ? " · " + band.name + " · yaklaşık PM2.5 renk sınıfı" : "") + gridText + " · " + stamp;
  }

  async function refreshStationPM25(force = false) {
    if (stationPM25Loading || typeof document === "undefined") return;
    if (!document.getElementById("station-current-pm25")) return;
    if (!force && stationPM25CachedRecords && Date.now() - stationPM25LoadedAt < STATION_PM25_CACHE_MS) {
      renderStationPM25(stationPM25CachedRecords, Date.now());
      return;
    }
    stationPM25Loading = true;
    try {
      if (!force) {
        try {
          const cached = JSON.parse(sessionStorage.getItem(STATION_PM25_CACHE_KEY) || "null");
          if (cached && Array.isArray(cached.doc) && Number.isFinite(cached.at) && Date.now() - cached.at < STATION_PM25_CACHE_MS) {
            stationPM25CachedRecords = cached.doc;
            stationPM25LoadedAt = cached.at;
            renderStationPM25(stationPM25CachedRecords, Date.now());
            return;
          }
        } catch (_) { /* storage can be disabled */ }
      }

      const response = await fetch(STATION_PM25_API, { cache: "no-store", headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error("FMI SILAM PM2.5 HTTP " + response.status);
      const doc = await response.json();
      if (!doc || doc.ok !== true || !doc.points ||
          !STATION_PM25_POINTS.some(point => doc.points[point.key] && doc.points[point.key].current)) {
        throw new Error("FMI SILAM yanıtında geçerli PM2.5 noktası bulunamadı");
      }
      const records = doc.points;
      stationPM25CachedRecords = records;
      stationPM25LoadedAt = Date.now();
      renderStationPM25(stationPM25CachedRecords, stationPM25LoadedAt);
      try { sessionStorage.setItem(STATION_PM25_CACHE_KEY, JSON.stringify({ at: stationPM25LoadedAt, doc: records })); } catch (_) { /* storage quota */ }
    } catch (error) {
      console.warn("FMI SILAM istasyon PM2.5 değerleri alınamadı:", error);
    } finally {
      stationPM25Loading = false;
    }
  }

  // doc: Open-Meteo yanıtı (timeformat=unixtime). nowMs: şimdi.
  function analyze(doc, nowMs) {
    const h = doc && doc.hourly;
    if (!h || !Array.isArray(h.time)) return null;
    const rows = h.time.map((t, i) => ({
      ms: t * 1000,
      aqi: num(h.european_aqi && h.european_aqi[i]),
      pm25: num(h.pm2_5 && h.pm2_5[i]),
      pm10: num(h.pm10 && h.pm10[i]),
      uv: num(h.uv_index && h.uv_index[i]),
      dust: num(h.dust && h.dust[i]),
    }));
    const nowIndex = rows.findIndex(r => nowMs >= r.ms && nowMs < r.ms + HOUR_MS);
    if (nowIndex < 0) return null;
    const now = rows[nowIndex];
    const ahead = rows.slice(nowIndex, nowIndex + 48);
    // nowMs gerçek andır; gün, TSİ (UTC+3) gece yarısında biter.
    const dayEnd = Math.floor((nowMs + TSI_OFFSET_MS) / 86400000) * 86400000 + 86400000 - TSI_OFFSET_MS;
    const uvPeakBetween = (from, to) => rows
      .filter(r => r.ms >= from && r.ms < to && r.uv !== null)
      .reduce((best, r) => (!best || r.uv > best.uv ? r : best), null);
    const peak = uvPeakBetween(dayEnd - 86400000, dayEnd);
    const peakTomorrow = uvPeakBetween(dayEnd, dayEnd + 86400000);
    const aqiAhead = ahead.filter(r => r.aqi !== null);
    const worst = aqiAhead.reduce((best, r) => (!best || r.aqi > best.aqi ? r : best), null);
    return { now, ahead, uvPeak: peak, uvPeakTomorrow: peakTomorrow, aqiWorst: worst };
  }

  function aqiAdvice(band) {
    if (!band) return "";
    if (band.key === "good" || band.key === "fair") return "Dış mekân etkinlikleri için uygun.";
    if (band.key === "moderate") return "Hassas kişiler uzun ve yoğun dış mekân eforunu azaltabilir.";
    return "Yoğun dış mekân egzersizini azaltmak, hassas kişilerde maske düşünmek mantıklı.";
  }
  function uvAdvice(value) {
    if (value === null) return "";
    if (value < 3) return "Koruma gerekmez.";
    if (value < 6) return "Öğle saatlerinde güneş kremi ve gölge iyi olur.";
    if (value < 8) return "Güneş kremi, şapka ve gözlük; öğle güneşinden kaçının.";
    return "Çok güçlü UV: mutlaka koruyun, öğle saatlerinde gölgede kalın.";
  }

  // Bu kart model tablolarının saat düzenini kullanmaz: saatler gerçek TSİ'dir (UTC+3).
  const clockFmt = new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const clock = ms => clockFmt.format(new Date(ms));
  const dec = (v, d) => v.toFixed(d).replace(".", ",");

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function tile(title, valueText, bandKey, bandName, lines) {
    const box = el("div", "aq-tile aq-" + (bandKey || "none"));
    box.appendChild(el("div", "aq-title", title));
    const main = el("div", "aq-main");
    main.appendChild(el("span", "aq-value", valueText));
    main.appendChild(el("span", "aq-band", bandName || "Veri yok"));
    box.appendChild(main);
    lines.filter(Boolean).forEach(line => box.appendChild(el("p", "aq-line", line)));
    return box;
  }

  function render(host, analysis) {
    host.textContent = "";
    if (!analysis) { host.appendChild(el("p", "aq-line", "Hava kalitesi verisi alınamadı.")); return; }
    const { now, ahead, uvPeak, uvPeakTomorrow, aqiWorst } = analysis;
    const band = aqiBand(now.aqi);
    const grid = el("div", "aq-grid");
    const pm = [now.pm25 !== null ? "PM2,5 " + dec(now.pm25, 0) + " µg/m³" : "", now.pm10 !== null ? "PM10 " + dec(now.pm10, 0) + " µg/m³" : ""].filter(Boolean).join(" · ");
    const dust = now.dust !== null && now.dust >= 50 ? "Toz taşınımı: " + dec(now.dust, 0) + " µg/m³" : "";
    const worstLine = aqiWorst && aqiBand(aqiWorst.aqi).key !== (band && band.key)
      ? "48 saatte en kötü: " + Math.round(aqiWorst.aqi) + " (" + aqiBand(aqiWorst.aqi).name + ") · " + clock(aqiWorst.ms) : "";
    grid.appendChild(tile("Hava kalitesi · Avrupa endeksi", now.aqi === null ? "–" : String(Math.round(now.aqi)), band && band.key, band && band.name,
      [pm, dust, worstLine, aqiAdvice(band)]));
    const uvNow = uvBand(now.uv);
    const peakText = (label, p) => p ? label + ": " + dec(p.uv, 1) + " (" + uvBand(p.uv).name + ") · " + clock(p.ms) : "";
    const peakLine = [peakText("Bugünün tepesi", uvPeak), peakText("Yarın", uvPeakTomorrow)].filter(Boolean).join(" | ");
    grid.appendChild(tile("UV indeksi", now.uv === null ? "–" : dec(now.uv, 1), uvNow && uvNow.key, uvNow && uvNow.name,
      [peakLine, uvAdvice(uvPeak ? uvPeak.uv : now.uv)]));
    host.appendChild(grid);

    const strip = el("div", "aq-strip");
    ahead.forEach(r => {
      const b = aqiBand(r.aqi);
      const cell = el("i", "aq-cell aq-c-" + (b ? b.key : "none"));
      cell.title = clock(r.ms) + " · " + (r.aqi === null ? "veri yok" : Math.round(r.aqi) + " " + b.name);
      strip.appendChild(cell);
    });
    host.appendChild(el("div", "aq-strip-label", "Önümüzdeki 48 saat · hava kalitesi"));
    host.appendChild(strip);
  }

  async function download() {
    const point = spot();
    if (point.unavailable) throw new Error("Konum kullanılamıyor");
    const cacheKey = CACHE_KEY + ":" + point.lat.toFixed(3) + "," + point.lon.toFixed(3);
    try {
      const cached = JSON.parse(sessionStorage.getItem(cacheKey) || "null");
      if (cached && Date.now() - cached.at < CACHE_MS) return cached.doc;
    } catch (_) { /* depolama kapalı olabilir */ }
    const params = new URLSearchParams({
      latitude: point.lat, longitude: point.lon, hourly: "european_aqi,pm2_5,pm10,uv_index,dust",
      timezone: "Europe/Istanbul", timeformat: "unixtime", past_days: 1, forecast_days: 3,
    });
    const response = await fetch(API + "?" + params);
    if (!response.ok) throw new Error("Open-Meteo HTTP " + response.status);
    const doc = await response.json();
    // Saatlik veri taşımayan yanıt önbelleğe alınmaz; start() yeniden dener.
    if (!analyze(doc, Date.now())) throw new Error("Open-Meteo yanıtında saatlik veri yok");
    try { sessionStorage.setItem(cacheKey, JSON.stringify({ at: Date.now(), doc })); } catch (_) { /* kota */ }
    return doc;
  }

  async function start() {
    const host = document.getElementById("air-quality-body");
    if (!host) return;
    try {
      render(host, analyze(await download(), Date.now()));
    } catch (error) {
      host.textContent = "";
      host.appendChild(el("p", "aq-line", "Hava kalitesi şu an alınamıyor. Birazdan yeniden denenecek."));
      setTimeout(start, 5 * 60000);
    }
  }

  root.IstanbulHavasiAirQuality = { analyze, aqiBand, uvBand, aqiAdvice, uvAdvice, clock, usAqiBand, pm25Band, stationPM25ForHour, stationPM25ForCurrent, stationPM25ForStation, renderStationPM25, refreshStationPM25 };

  if (typeof document !== "undefined" && document.getElementById) {
    // Station card PM2.5 is loaded independently of the lower, lazy-loaded air-quality panel.
    refreshStationPM25();
    document.addEventListener("click", event => {
      const button = event.target && event.target.closest
        ? event.target.closest(".station-switch button[data-station]")
        : null;
      if (button) refreshStationPM25();
    });
    if (typeof window !== "undefined") {
      window.setInterval(() => { if (!document.hidden) refreshStationPM25(); }, STATION_PM25_CACHE_MS);
      document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshStationPM25(); });
    }
    const section = document.getElementById("hava-kalitesi");
    if (section && "IntersectionObserver" in root) {
      const observer = new IntersectionObserver(entries => {
        if (entries.some(e => e.isIntersecting)) { observer.disconnect(); start(); }
      }, { rootMargin: "400px 0px" });
      observer.observe(section);
    } else if (section) start();
  }
})(typeof window !== "undefined" ? window : globalThis);

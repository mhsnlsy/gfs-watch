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
  const API = "https://air-quality-api.open-meteo.com/v1/air-quality";
  const HOUR_MS = 3600000, CACHE_KEY = "air-quality-v1", CACHE_MS = 30 * 60000;

  function num(value) { return typeof value === "number" && Number.isFinite(value) ? value : null; }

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
    // nowMs tablo saatidir (model tablolarındaki gibi UTC saat "TSİ" diye yazılır);
    // tablo günü UTC gece yarısında biter.
    const dayEnd = Math.floor(nowMs / 86400000) * 86400000 + 86400000;
    const today = rows.filter(r => r.ms >= dayEnd - 86400000 && r.ms < dayEnd);
    const uvToday = today.filter(r => r.uv !== null);
    const peak = uvToday.reduce((best, r) => (!best || r.uv > best.uv ? r : best), null);
    const aqiAhead = ahead.filter(r => r.aqi !== null);
    const worst = aqiAhead.reduce((best, r) => (!best || r.aqi > best.aqi ? r : best), null);
    return { now, ahead, uvPeak: peak, aqiWorst: worst };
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

  // Saatler model tablolarıyla aynı düzende: tahminin UTC saati, TSİ etiketiyle.
  const clockFmt = new Intl.DateTimeFormat("tr-TR", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const TABLE_CLOCK_OFFSET_MS = 3 * HOUR_MS;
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
    const { now, ahead, uvPeak, aqiWorst } = analysis;
    const band = aqiBand(now.aqi);
    const grid = el("div", "aq-grid");
    const pm = [now.pm25 !== null ? "PM2,5 " + dec(now.pm25, 0) + " µg/m³" : "", now.pm10 !== null ? "PM10 " + dec(now.pm10, 0) + " µg/m³" : ""].filter(Boolean).join(" · ");
    const dust = now.dust !== null && now.dust >= 50 ? "Toz taşınımı: " + dec(now.dust, 0) + " µg/m³" : "";
    const worstLine = aqiWorst && aqiBand(aqiWorst.aqi).key !== (band && band.key)
      ? "48 saatte en kötü: " + Math.round(aqiWorst.aqi) + " (" + aqiBand(aqiWorst.aqi).name + ") · " + clock(aqiWorst.ms) : "";
    grid.appendChild(tile("Hava kalitesi · Avrupa endeksi", now.aqi === null ? "–" : String(Math.round(now.aqi)), band && band.key, band && band.name,
      [pm, dust, worstLine, aqiAdvice(band)]));
    const uvNow = uvBand(now.uv), peakBand = uvPeak ? uvBand(uvPeak.uv) : null;
    grid.appendChild(tile("UV indeksi", now.uv === null ? "–" : dec(now.uv, 1), uvNow && uvNow.key, uvNow && uvNow.name,
      [uvPeak ? "Bugünün tepesi: " + dec(uvPeak.uv, 1) + " (" + peakBand.name + ") · " + clock(uvPeak.ms) : "", uvAdvice(uvPeak ? uvPeak.uv : now.uv)]));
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
    try { sessionStorage.setItem(cacheKey, JSON.stringify({ at: Date.now(), doc })); } catch (_) { /* kota */ }
    return doc;
  }

  async function start() {
    const host = document.getElementById("air-quality-body");
    if (!host) return;
    try {
      render(host, analyze(await download(), Date.now() + TABLE_CLOCK_OFFSET_MS));
    } catch (error) {
      host.textContent = "";
      host.appendChild(el("p", "aq-line", "Hava kalitesi şu an alınamıyor. Birazdan yeniden denenecek."));
      setTimeout(start, 5 * 60000);
    }
  }

  root.IstanbulHavasiAirQuality = { analyze, aqiBand, uvBand, aqiAdvice, uvAdvice };

  if (typeof document !== "undefined" && document.getElementById) {
    const section = document.getElementById("hava-kalitesi");
    if (section && "IntersectionObserver" in root) {
      const observer = new IntersectionObserver(entries => {
        if (entries.some(e => e.isIntersecting)) { observer.disconnect(); start(); }
      }, { rootMargin: "400px 0px" });
      observer.observe(section);
    } else if (section) start();
  }
})(typeof window !== "undefined" ? window : globalThis);

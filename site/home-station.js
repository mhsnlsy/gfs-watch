/* Ev istasyonu kartı (Novato Tuya sıcaklık-nem sensörü).
 *
 * Bilgi amaçlıdır: MGM istasyon kartını ve model puanlamasını etkilemez.
 * /api/home 404 döndürürse (sensör bağlı değil / henüz veri yok) kart hiç görünmez,
 * böylece anasayfa sensör kurulana kadar bugünkü haliyle kalır. */
(() => {
  "use strict";
  const API = (window.GFS_WATCH_STATIONS_API || "https://gfs-watch-stations.muhsin-ulusoy.workers.dev") + "/api";
  const REFRESH_MS = 5 * 60 * 1000;
  const CARD_ID = "home-station-card";
  let timer = null;

  const esc = value => String(value).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const num = (value, digits = 1) => Number.isFinite(Number(value)) && value !== null
    ? Number(value).toLocaleString("tr-TR", { minimumFractionDigits: digits, maximumFractionDigits: digits }) : "—";

  function ageText(minutes) {
    if (!Number.isFinite(minutes)) return "bilinmiyor";
    if (minutes < 1) return "az önce";
    if (minutes < 90) return Math.round(minutes) + " dk önce";
    const hours = minutes / 60;
    if (hours < 36) return Math.round(hours) + " sa önce";
    return Math.round(hours / 24) + " gün önce";
  }

  function sparkline(samples) {
    const points = (samples || []).map(s => ({ t: Date.parse(s.observed_at_utc), v: Number(s.temperature_c) }))
      .filter(p => Number.isFinite(p.t) && Number.isFinite(p.v));
    if (points.length < 2) return "";
    const w = 300, h = 54, pad = 4;
    const t0 = points[0].t, t1 = points[points.length - 1].t || t0 + 1;
    let lo = Math.min(...points.map(p => p.v)), hi = Math.max(...points.map(p => p.v));
    if (hi - lo < 1) { const mid = (hi + lo) / 2; lo = mid - 0.5; hi = mid + 0.5; }
    const x = p => pad + ((p.t - t0) / Math.max(1, t1 - t0)) * (w - pad * 2);
    const y = p => h - pad - ((p.v - lo) / (hi - lo)) * (h - pad * 2);
    const d = points.map((p, i) => (i ? "L" : "M") + x(p).toFixed(1) + " " + y(p).toFixed(1)).join(" ");
    return '<svg viewBox="0 0 ' + w + " " + h + '" role="img" aria-label="Son 24 saat ev sıcaklığı" preserveAspectRatio="none">' +
      '<path d="' + d + '" fill="none" stroke="#7dd3d7" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>' +
      '<div class="home-station-range">24 sa: ' + num(lo) + "–" + num(hi) + " °C</div>";
  }

  function ensureCard() {
    let card = document.getElementById(CARD_ID);
    if (card) return card;
    const anchor = document.getElementById("balmumcu");
    if (!anchor || !anchor.parentNode) return null;
    card = document.createElement("article");
    card.id = CARD_ID;
    card.className = "weather-card home-station-card";
    card.setAttribute("role", "region");
    card.setAttribute("aria-label", "Ev istasyonu");
    card.hidden = true;
    anchor.insertAdjacentElement("afterend", card);
    return card;
  }

  function render(card, station, samples) {
    const stale = station.status !== "live";
    const lowBattery = Number.isFinite(station.battery_percent) && station.battery_percent <= 20;
    card.innerHTML =
      '<div class="weather-top"><div><div class="label">EV İSTASYONU · BİLGİ AMAÇLI</div>' +
      '<div class="place">Kendi sensörüm</div></div>' +
      '<span class="model-state' + (stale ? " stale" : "") + '">' + (stale ? "Veri eski" : "Canlı") + "</span></div>" +
      '<div class="temp-row"><div class="temperature">' + num(station.temperature_c) + '<span class="unit-deg">°</span></div></div>' +
      '<div class="temp-caption">Son ölçüm: ' + esc(ageText(station.age_minutes)) +
      ' · sensör değişim olunca ya da en geç saatte bir bildirir</div>' +
      '<div class="weather-stats">' +
      '<div class="stat"><div class="name">Nem</div><div class="value">' + num(station.humidity_percent, 0) + '<span class="unit">%</span></div></div>' +
      '<div class="stat"><div class="name">Yaş termometre</div><div class="value">' + num(station.wet_bulb_c) + '<span class="unit">°C</span></div></div>' +
      '<div class="stat"><div class="name">Pil</div><div class="value">' + (Number.isFinite(station.battery_percent) ? num(station.battery_percent, 0) + '<span class="unit">%</span>' : "—") + "</div></div></div>" +
      (lowBattery ? '<div class="station-alert" role="status">Sensör pili azalıyor (2 × AAA).</div>' : "") +
      (stale && station.online === false ? '<div class="station-alert" role="status">Sensör çevrimdışı görünüyor; Wi-Fi ve pili kontrol et.</div>' : "") +
      '<div class="home-station-chart">' + sparkline(samples) + "</div>";
    card.hidden = false;
  }

  async function getJson(path) {
    const response = await fetch(API + path + (path.includes("?") ? "&" : "?") + "_=" + Date.now(), { cache: "no-store" });
    if (!response.ok) return null;
    return response.json();
  }

  async function refresh() {
    const card = ensureCard();
    if (!card) return;
    try {
      const current = await getJson("/home");
      if (!current || current.ok !== true || !current.station) { card.hidden = true; return; }
      const history = await getJson("/home/history?hours=24").catch(() => null);
      render(card, current.station, history && history.samples);
    } catch (_) {
      /* ağ hatası: kart olduğu gibi kalır, yoksa gizli kalır */
    }
  }

  function start() {
    refresh();
    timer = setInterval(() => { if (!document.hidden) refresh(); }, REFRESH_MS);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();

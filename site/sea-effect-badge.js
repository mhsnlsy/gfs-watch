// Live sea-effect precipitation indicator: measured rain plus two-layer GFS wind support.
(function () {
  "use strict";
  const BADGE_ID = "sea-effect-precip-badge";
  const SST_URL = "/data/istanbul-north-sst.json";
  const GFS_URLS = ["/gfs/latest", "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev/gfs/latest"];
  const WIND_MIN_KMH = 20;
  const MAX_CURRENT_STEP_DISTANCE_MS = 90 * 60000;
  const MAX_GFS_RUN_AGE_MS = 18 * 3600000;
  const SST_MAX_AGE_MS = 48 * 3600000;
  let sst = null, sstReadAt = 0, forecast = null, forecastReadAt = 0, forecastPromise = null;

  function ensureBadge() {
    let el = document.getElementById(BADGE_ID);
    if (!el) {
      el = document.createElement("div");
      el.id = BADGE_ID;
      el.className = "delta-badge";
      el.hidden = true;
      el.style.cssText = "background:#1e3a5f;color:#7dd3fc;border-color:#38bdf8;display:inline-flex;width:fit-content;max-width:100%;align-self:flex-start;margin:6px 0;";
      el.textContent = "Deniz etkili yağış olabilir";
      const host = document.getElementById("weather-alerts-sea-effect") || document.getElementById("rain-brief");
      if (host) host.appendChild(el);
      else {
        const alert = document.getElementById("station-alert");
        if (alert && alert.parentNode) alert.parentNode.insertBefore(el, alert.nextSibling);
        else document.body.appendChild(el);
      }
    }
    return el;
  }

  function setVisible(badge, visible) {
    badge.hidden = !visible;
    const row = document.getElementById("weather-alerts-sea-effect");
    if (row) row.hidden = !visible;
  }

  function usableSea(data, now) {
    if (!data || data.schema !== "istanbul-north-sst.v1") return null;
    const value = data.average_c;
    const updated = Date.parse(data.updated_at_utc || "");
    const valid = Date.parse(data.valid_at_utc || "");
    if (typeof value !== "number" || !Number.isFinite(value) ||
        !Number.isFinite(updated) || !Number.isFinite(valid)) return null;
    if (now - updated < -3600000 || now - updated > SST_MAX_AGE_MS) return null;
    if (now - valid < -3600000 || now - valid > SST_MAX_AGE_MS) return null;
    return data;
  }

  async function loadSst() {
    const now = Date.now();
    if (sst && now - sstReadAt < 3600000) return usableSea(sst, now);
    try {
      const response = await fetch(SST_URL + "?v=" + now, { cache: "no-store" });
      if (!response.ok) return usableSea(sst, now);
      sst = await response.json();
      sstReadAt = Date.now();
      return usableSea(sst, Date.now());
    } catch (_) { return usableSea(sst, Date.now()); }
  }

  function usableForecast(data, now) {
    if (!data || !["gfs-watch.forecast.v1", "gfs-watch.forecast.v2"].includes(data.schema) ||
        !Array.isArray(data.forecast_6_hourly)) return null;
    const run = Date.parse(data.run_id_utc || "");
    if (!Number.isFinite(run) || now - run < -3600000 || now - run > MAX_GFS_RUN_AGE_MS) return null;
    return data;
  }

  async function loadForecast() {
    const now = Date.now();
    const pageForecast = usableForecast(window.__METEOPT_F180_DOCUMENT, now);
    if (pageForecast) return pageForecast;
    if (forecast && now - forecastReadAt < 5 * 60000) return usableForecast(forecast, now);
    if (forecastPromise) return forecastPromise;
    const pending = (async () => {
      for (const url of GFS_URLS) {
        try {
          const response = await fetch(url + (url.includes("?") ? "&" : "?") + "sea-effect=" + Date.now(), {
            cache: "no-store", mode: url.startsWith("/") ? "same-origin" : "cors"
          });
          if (!response.ok) continue;
          const data = usableForecast(await response.json(), Date.now());
          if (data) { forecast = data; forecastReadAt = Date.now(); return data; }
        } catch (_) {}
      }
      return null;
    })();
    forecastPromise = pending;
    try { return await pending; }
    finally { if (forecastPromise === pending) forecastPromise = null; }
  }

  function currentForecastPoint(data, now) {
    const points = Array.isArray(data && data.forecast_6_hourly) ? data.forecast_6_hourly : [];
    let best = null, bestDiff = Infinity;
    for (const point of points) {
      const stamp = Date.parse(point && point.valid_time_utc || "");
      if (!Number.isFinite(stamp)) continue;
      const diff = Math.abs(stamp - now);
      if (diff < bestDiff) { best = point; bestDiff = diff; }
    }
    return best && bestDiff <= MAX_CURRENT_STEP_DISTANCE_MS ? best : null;
  }

  function normaliseDirection(value) {
    return String(value || "").trim().toLocaleUpperCase("tr-TR")
      .replace(/İ/g, "I").replace(/\s+/g, "-");
  }

  function isNortherly(direction) {
    if (direction === null || direction === undefined || direction === "") return false;
    const bearing = Number(direction);
    if (Number.isFinite(bearing)) {
      const value = ((bearing % 360) + 360) % 360;
      return value >= 292.5 || value <= 67.5;
    }
    return new Set([
      "N", "NNW", "NW", "WNW", "NNE", "NE", "ENE",
      "KARAYEL", "POYRAZ", "YILDIZ", "KUZEY", "KUZEYBATI",
      "KUZEYDOĞU", "KUZEY-KUZEYBATI", "KUZEY-KUZEYDOĞU",
      "BATI-KUZEYBATI", "DOĞU-KUZEYDOĞU"
    ].map(normaliseDirection)).has(normaliseDirection(direction));
  }

  function reading(element) {
    return parseFloat(String(element && element.textContent || "")
      .replace(",", ".").replace(/[^\d.-]/g, ""));
  }

  function checkAndShow() {
    const badge = ensureBadge();
    const tempEl = document.getElementById("temperature");
    const rainEl = document.getElementById("rain-brief-current");
    if (!tempEl || !rainEl) { setVisible(badge, false); return; }

    // renderStationCard writes "Yağışlı" only when observed 1-hour rain is >0.
    const rainLabel = String(rainEl.textContent || "").trim();
    const hasObservedRain = /^Yağışlı(?:\s|·|$)/u.test(rainLabel);
    const landTemp = reading(tempEl);
    if (!hasObservedRain || !Number.isFinite(landTemp)) { setVisible(badge, false); return; }

    Promise.all([loadSst(), loadForecast()]).then(([sea, data]) => {
      const point = currentForecastPoint(data, Date.now());
      const wind10 = point && Number(point.wind_speed_10m_kmh);
      const direction10 = point && point.wind_direction_10m_deg;
      const wind850 = point && Number(point.wind_speed_850hpa_kmh);
      const direction850 = point && point.wind_direction_850hpa_deg;
      const wind10Ok = Number.isFinite(wind10) && wind10 > WIND_MIN_KMH && isNortherly(direction10);
      const wind850Ok = Number.isFinite(wind850) && wind850 > WIND_MIN_KMH && isNortherly(direction850);
      const visible = !!sea && landTemp < sea.average_c && wind10Ok && wind850Ok;
      setVisible(badge, visible);
      badge.title = visible
        ? "Anlık istasyon yağışı mevcut · 10 m kuzeyli rüzgâr " +
          wind10.toLocaleString("tr-TR", { maximumFractionDigits: 1 }) +
          " km/sa · 850 hPa kuzeyli rüzgâr " +
          wind850.toLocaleString("tr-TR", { maximumFractionDigits: 1 }) +
          " km/sa · deniz suyu " +
          sea.average_c.toLocaleString("tr-TR", { minimumFractionDigits: 1 }) + " °C"
        : "";
    }).catch(() => setVisible(badge, false));
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => setTimeout(checkAndShow, 800));
  } else setTimeout(checkAndShow, 800);
  setInterval(checkAndShow, 10 * 60000);
  const observer = new MutationObserver(() => setTimeout(checkAndShow, 200));
  const card = document.querySelector(".station-card");
  if (card) observer.observe(card, { childList: true, subtree: true, characterData: true });
  if (typeof window.addEventListener === "function") {
    window.addEventListener("meteopt-gfs-f72-updated", event => {
      const updated = usableForecast(event && event.detail && event.detail.document, Date.now());
      if (updated) { forecast = updated; forecastReadAt = Date.now(); checkAndShow(); }
    });
  }
})();

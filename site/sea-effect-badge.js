// Live sea-effect precipitation badge on the live station card: ECMWF precipitation for the current
// time step (>= 0.1 mm), land colder than the sea, and two-layer northerly GFS wind support.
(function () {
  "use strict";
  const BADGE_ID = "sea-effect-precip-badge";
  const SST_URL = "/data/istanbul-north-sst.json";
  const GFS_URLS = ["/gfs/latest?runs=4", "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev/gfs/latest?runs=4"];
  const ECMWF_URLS = ["/api/ecmwf/latest", "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev/ecmwf/latest"];
  const ECMWF_MIN_RAIN_MM = 0.1;
  const MAX_ECMWF_RUN_AGE_MS = 36 * 3600000;
  // Both wind speeds come from the GFS forecast (never from the ECMWF package).
  const WIND10_MIN_KMH = 11;
  const WIND850_MIN_KMH = 20;
  const MAX_CURRENT_STEP_DISTANCE_MS = 90 * 60000;
  const MAX_GFS_RUN_AGE_MS = 18 * 3600000;
  const SST_MAX_AGE_MS = 48 * 3600000;
  let sst = null, sstReadAt = 0, forecast = null, forecastReadAt = 0, forecastPromise = null;
  let ecmwf = null, ecmwfReadAt = 0, ecmwfPromise = null;

  // Tell other widgets (the homepage rain sentence) when sea or GFS wind data actually changed.
  function notifyDataUpdated() {
    try { window.dispatchEvent(new CustomEvent("sea-effect-data-updated")); } catch (_) {}
  }

  function ensureBadge() {
    let el = document.getElementById(BADGE_ID);
    if (!el) {
      el = document.createElement("div");
      el.id = BADGE_ID;
      el.className = "delta-badge";
      el.hidden = true;
      el.style.cssText = "background:#1e3a5f;color:#7dd3fc;border-color:#38bdf8;display:inline-flex;width:fit-content;max-width:100%;align-self:flex-start;margin:6px 0;";
      el.textContent = "Deniz etkili yağış olabilir";
      const host = document.getElementById("rain-brief");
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
      const response = await sharedFetchFor(SST_URL)(SST_URL + "?v=" + now, { cache: "no-store" });
      if (!response.ok) return usableSea(sst, now);
      sst = await response.json();
      sstReadAt = Date.now();
      setTimeout(notifyDataUpdated, 0);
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
          const response = await sharedFetchFor(url)(url + (url.includes("?") ? "&" : "?") + "sea-effect=" + Date.now(), {
            cache: "no-store", mode: url.startsWith("/") ? "same-origin" : "cors"
          });
          if (!response.ok) continue;
          const data = usableForecast(await response.json(), Date.now());
          if (data) { forecast = data; forecastReadAt = Date.now(); setTimeout(notifyDataUpdated, 0); return data; }
        } catch (_) {}
      }
      return null;
    })();
    forecastPromise = pending;
    try { return await pending; }
    finally { if (forecastPromise === pending) forecastPromise = null; }
  }

  // Aynı sayfadaki diğer modüllerle tek ağ isteği paylaşılır (shared-fetch.js).
  function sharedFetchFor(key) {
    return typeof window.istanbulSharedFetch === "function"
      ? (url, init) => window.istanbulSharedFetch(key, url, init)
      : fetch;
  }

  function usableEcmwf(data, now) {
    if (!data || data.schema !== "gfs-watch.ecmwf-eps.v1" || data.status !== "ready" ||
        !Array.isArray(data.forecasts) || !data.forecasts.length) return null;
    const run = Date.parse(data.run_id_utc || "");
    if (!Number.isFinite(run) || now - run < -3600000 || now - run > MAX_ECMWF_RUN_AGE_MS) return null;
    return data;
  }

  async function loadEcmwf() {
    const now = Date.now();
    if (ecmwf && now - ecmwfReadAt < 5 * 60000) return usableEcmwf(ecmwf, now);
    if (ecmwfPromise) return ecmwfPromise;
    const pending = (async () => {
      for (const url of ECMWF_URLS) {
        try {
          const response = await sharedFetchFor(url)(url + (url.includes("?") ? "&" : "?") + "sea-effect=" + Date.now(), {
            cache: "no-store", mode: url.startsWith("/") ? "same-origin" : "cors"
          });
          if (!response.ok) continue;
          const data = usableEcmwf(await response.json(), Date.now());
          if (data) { ecmwf = data; ecmwfReadAt = Date.now(); return data; }
        } catch (_) {}
      }
      return usableEcmwf(ecmwf, Date.now());
    })();
    ecmwfPromise = pending;
    try { return await pending; }
    finally { if (ecmwfPromise === pending) ecmwfPromise = null; }
  }

  // The ECMWF step whose precipitation interval (valid - interval hours, valid]
  // contains "now". precipitation_interval_mm is the amount for that interval.
  function currentEcmwfRain(data, now) {
    const points = (Array.isArray(data && data.forecasts) ? data.forecasts : [])
      .map(point => ({ point, stamp: Date.parse(point && point.valid_time_utc || "") }))
      .filter(item => Number.isFinite(item.stamp))
      .sort((a, b) => a.stamp - b.stamp);
    for (let i = 0; i < points.length; i++) {
      const { point, stamp } = points[i];
      if (stamp < now) continue;
      let hours = Number(point.precipitation_interval_hours);
      if (!Number.isFinite(hours) || hours <= 0) {
        hours = i > 0 ? (stamp - points[i - 1].stamp) / 3600000 : NaN;
      }
      if (!Number.isFinite(hours) || hours <= 0 || stamp - hours * 3600000 >= now) return null;
      const rain = Number(point.precipitation_interval_mm);
      return Number.isFinite(rain) ? rain : null;
    }
    return null;
  }

  function nearestForecastPoint(data, target) {
    const points = Array.isArray(data && data.forecast_6_hourly) ? data.forecast_6_hourly : [];
    let best = null, bestDiff = Infinity;
    for (const point of points) {
      const stamp = Date.parse(point && point.valid_time_utc || "");
      if (!Number.isFinite(stamp)) continue;
      const diff = Math.abs(stamp - target);
      if (diff < bestDiff) { best = point; bestDiff = diff; }
    }
    return best && bestDiff <= MAX_CURRENT_STEP_DISTANCE_MS ? best : null;
  }

  function currentForecastPoint(data, now) {
    return nearestForecastPoint(data, now);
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

  // Wind half of the rule, from GFS: 10 m wind > 11 km/h and 850 hPa wind > 20 km/h, both northerly.
  function windSupport(point) {
    const wind10 = point && Number(point.wind_speed_10m_kmh);
    const wind850 = point && Number(point.wind_speed_850hpa_kmh);
    const ok = Number.isFinite(wind10) && wind10 > WIND10_MIN_KMH && isNortherly(point.wind_direction_10m_deg) &&
      Number.isFinite(wind850) && wind850 > WIND850_MIN_KMH && isNortherly(point.wind_direction_850hpa_deg);
    return ok ? { wind10, wind850 } : null;
  }

  // Same rule as the badge, for any forecast slot: ECMWF rain >= 0.1 mm, forecast land
  // temperature below the sea, and northerly two-layer GFS wind at that slot's valid time.
  // Uses only data already loaded; returns false until sea and GFS data are available.
  window.GFSWatchSeaEffect = {
    minRainMm: ECMWF_MIN_RAIN_MM,
    slotActive(validTimeUtc, landTempC, rainMm) {
      const now = Date.now();
      const stamp = Date.parse(validTimeUtc || "");
      if (!Number.isFinite(stamp) || !(Number(rainMm) >= ECMWF_MIN_RAIN_MM)) return false;
      const temp = Number(landTempC);
      if (!Number.isFinite(temp)) return false;
      const sea = usableSea(sst, now);
      const data = usableForecast(window.__METEOPT_F180_DOCUMENT, now) || usableForecast(forecast, now);
      if (!sea || !data || !(temp < sea.average_c)) return false;
      return !!windSupport(nearestForecastPoint(data, stamp));
    }
  };

  function reading(element) {
    return parseFloat(String(element && element.textContent || "")
      .replace(",", ".").replace(/[^\d.-]/g, ""));
  }

  function checkAndShow() {
    const badge = ensureBadge();
    const tempEl = document.getElementById("temperature");
    if (!tempEl) { setVisible(badge, false); return; }
    const landTemp = reading(tempEl);
    if (!Number.isFinite(landTemp)) { setVisible(badge, false); return; }

    Promise.all([loadSst(), loadForecast(), loadEcmwf()]).then(([sea, data, ecmwfData]) => {
      const now = Date.now();
      const ecmwfRain = currentEcmwfRain(ecmwfData, now);
      const hasEcmwfRain = ecmwfRain !== null && ecmwfRain >= ECMWF_MIN_RAIN_MM;
      const support = windSupport(currentForecastPoint(data, now));
      const visible = hasEcmwfRain && !!sea && landTemp < sea.average_c && !!support;
      setVisible(badge, visible);
      badge.title = visible
        ? "ECMWF anlık dilim yağışı " +
          ecmwfRain.toLocaleString("tr-TR", { maximumFractionDigits: 2 }) +
          " mm · 10 m kuzeyli rüzgâr " +
          support.wind10.toLocaleString("tr-TR", { maximumFractionDigits: 1 }) +
          " km/sa · 850 hPa kuzeyli rüzgâr " +
          support.wind850.toLocaleString("tr-TR", { maximumFractionDigits: 1 }) +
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
      if (updated) { forecast = updated; forecastReadAt = Date.now(); checkAndShow(); setTimeout(notifyDataUpdated, 0); }
    });
  }
})();

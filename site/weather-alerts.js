// Compact forecast and weather-warning accordion for the live observation card.
(function () {
  "use strict";

  const GFS_URLS = [
    "/gfs/latest",
    "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev/gfs/latest"
  ];
  const HOUR_MS = 3600000;
  const FIVE_DAYS_MS = 120 * HOUR_MS;
  const SEVEN_DAYS_MS = 168 * HOUR_MS;
  const $ = id => document.getElementById(id);
  const finite = value => value !== null && value !== undefined && value !== "" &&
    Number.isFinite(Number(value));
  const num = value => finite(value) ? Number(value) : null;
  const fmt = value => Number(value).toLocaleString("tr-TR", {
    minimumFractionDigits: 1, maximumFractionDigits: 1
  });

  function localDateKey(ms) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(new Date(ms));
    const part = type => parts.find(item => item.type === type)?.value || "";
    return part("year") + "-" + part("month") + "-" + part("day");
  }

  function localDayLabel(key) {
    const date = new Date(key + "T12:00:00+03:00");
    return new Intl.DateTimeFormat("tr-TR", {
      timeZone: "Europe/Istanbul", weekday: "short", day: "numeric", month: "short"
    }).format(date);
  }

  function localTimeLabel(ms) {
    return new Intl.DateTimeFormat("tr-TR", {
      timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
    }).format(new Date(ms));
  }

  function wetBulb(tempC, humidityPercent) {
    if (!Number.isFinite(tempC) || !Number.isFinite(humidityPercent) ||
        tempC < -20 || tempC > 50 || humidityPercent < 5 || humidityPercent > 100) return null;
    if (humidityPercent === 100) return tempC;
    const rh = Math.min(humidityPercent, 99);
    const value = tempC * Math.atan(0.151977 * Math.sqrt(rh + 8.313659))
      + Math.atan(tempC + rh) - Math.atan(rh - 1.676331)
      + 0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh) - 4.686035;
    return Number.isFinite(value) ? Math.min(tempC, value) : null;
  }

  function evaluateForecast(doc, nowMs) {
    const now = Number.isFinite(nowMs) ? nowMs : Date.now();
    const raw = Array.isArray(doc?.forecast_6_hourly) ? doc.forecast_6_hourly : [];
    const points = raw.map(point => ({
      point,
      stamp: Date.parse(point?.valid_time_utc || "")
    })).filter(item => Number.isFinite(item.stamp) &&
      item.stamp >= now - 30 * 60000 && item.stamp <= now + SEVEN_DAYS_MS)
      .sort((a, b) => a.stamp - b.stamp);

    const fiveDayEnd = now + FIVE_DAYS_MS;
    const rainByDay = new Map();
    const tempByDay = new Map();
    let rainTotal = 0;
    let rainPointCount = 0;

    for (const item of points) {
      if (item.stamp > fiveDayEnd) continue;
      const point = item.point;
      const key = localDateKey(item.stamp);
      const rain = num(point.precipitation_6h_mm ?? point.precipitation_interval_mm);
      if (rain !== null) {
        rainPointCount += 1;
        rainTotal += Math.max(0, rain);
        rainByDay.set(key, (rainByDay.get(key) || 0) + Math.max(0, rain));
      }
      const temp = num(point.temperature_2m_c);
      if (temp !== null) {
        const day = tempByDay.get(key) || { key, min: temp, max: temp };
        day.min = Math.min(day.min, temp);
        day.max = Math.max(day.max, temp);
        tempByDay.set(key, day);
      }
    }

    const snowByDay = new Map();
    for (const item of points) {
      if (item.stamp > now + SEVEN_DAYS_MS) continue;
      const point = item.point;
      const rain = num(point.precipitation_6h_mm ?? point.precipitation_interval_mm);
      const temp2 = num(point.temperature_2m_c);
      const temp850 = num(point.temperature_850hpa_c);
      const humidity = num(point.humidity_2m_percent);
      const snowline = num(point.snowln ?? point.snowln_m ?? point.snow_level_m);
      const wet = temp2 === null || humidity === null ? null : wetBulb(temp2, humidity);

      // Use the same three-field snow-favourable setup already highlighted in
      // the GFS table, and require precipitation at that same valid time.
      const setup = temp850 !== null && temp850 >= -11 && temp850 <= -9 &&
        wet !== null && wet >= -0.5 && wet <= 0.5 &&
        snowline !== null && snowline >= 0 && snowline <= 100 &&
        rain !== null && rain >= 0.2;
      if (!setup) continue;

      const key = localDateKey(item.stamp);
      const candidate = {
        key,
        stamp: item.stamp,
        temp2,
        temp850,
        wet,
        snowline,
        rain
      };
      const previous = snowByDay.get(key);
      if (!previous || candidate.snowline < previous.snowline ||
          (candidate.snowline === previous.snowline && candidate.rain > previous.rain)) {
        snowByDay.set(key, candidate);
      }
    }

    return {
      runId: doc?.run_id_utc || null,
      forecastHorizonHours: num(doc?.forecast_horizon_hours),
      rainTotalMm: rainTotal,
      rainPointCount,
      rainByDay: [...rainByDay.values()].map((amount, index) => ({
        key: [...rainByDay.keys()][index], amount
      })).sort((a, b) => a.key.localeCompare(b.key)),
      temperatureDays: [...tempByDay.values()].sort((a, b) => a.key.localeCompare(b.key)).slice(0, 5),
      snowAlerts: [...snowByDay.values()].sort((a, b) => a.stamp - b.stamp)
    };
  }

  function setText(id, value) {
    const element = $(id);
    if (element) element.textContent = value;
  }

  function render(result) {
    const rainSection = $("weather-alerts-rain");
    const temperatureSection = $("weather-alerts-temperature");
    const snowSection = $("weather-alerts-snow");
    const status = $("weather-alerts-status");

    if (rainSection) {
      rainSection.hidden = result.rainPointCount === 0;
      if (result.rainPointCount > 0) {
        setText("weather-alerts-rain-total", fmt(result.rainTotalMm) + " mm");
        const days = result.rainByDay.slice(0, 5);
        const host = $("weather-alerts-rain-days");
        if (host) host.innerHTML = days.map(day =>
          '<div class="weather-alert-day"><span>' + localDayLabel(day.key) +
          '</span><strong>' + fmt(day.amount) + ' mm</strong></div>'
        ).join("");
      }
    }

    if (temperatureSection) {
      const days = result.temperatureDays;
      temperatureSection.hidden = !days.length;
      const host = $("weather-alerts-temperature-days");
      if (host) host.innerHTML = days.map(day =>
        '<div class="weather-alert-day"><span>' + localDayLabel(day.key) +
        '</span><strong>' + fmt(day.min) + '° / ' + fmt(day.max) + '°</strong></div>'
      ).join("");
    }

    if (snowSection) {
      snowSection.hidden = !result.snowAlerts.length;
      const host = $("weather-alerts-snow-days");
      if (host) host.innerHTML = result.snowAlerts.map(item =>
        '<div class="weather-alert-snow-day"><strong>' + localDayLabel(item.key) +
        ' · ' + localTimeLabel(item.stamp) + ' TSİ</strong><span>T.850 ' +
        fmt(item.temp850) + '°C · Wet-bulb ' + fmt(item.wet) +
        '°C · Snowln ' + Math.round(item.snowline) + ' m · Yağış ' +
        fmt(item.rain) + ' mm</span></div>'
      ).join("");
    }

    if (status) {
      status.hidden = false;
      const runDate = result.runId ? new Date(result.runId) : null;
      const runText = runDate && Number.isFinite(runDate.getTime())
        ? new Intl.DateTimeFormat("tr-TR", {
          timeZone: "Europe/Istanbul", day: "2-digit", month: "2-digit",
          hour: "2-digit", minute: "2-digit", hourCycle: "h23"
        }).format(runDate) + " TSİ"
        : "—";
      status.textContent = "GFS · MeteoPT · Döngü " + runText;
    }
  }

  let lastLoadedAt = 0;
  let loading = false;
  let lastDocument = null;

  async function loadForecast(force) {
    if (loading || (!force && lastLoadedAt && Date.now() - lastLoadedAt < 4 * 60000)) return;
    loading = true;
    let lastError = null;
    try {
      for (const base of GFS_URLS) {
        try {
          const url = base + (base.includes("?") ? "&" : "?") + "weather-alerts=" + Date.now();
          const response = await fetch(url, {
            cache: "no-store",
            mode: base.startsWith("/") ? "same-origin" : "cors"
          });
          if (!response.ok) {
            lastError = new Error("GFS HTTP " + response.status);
            continue;
          }
          const doc = await response.json();
          const points = Array.isArray(doc?.forecast_6_hourly) ? doc.forecast_6_hourly : [];
          const maxLead = points.reduce((max, point) =>
            Math.max(max, Number(point?.forecast_hour) || 0), 0);
          if (!doc || !["gfs-watch.forecast.v1", "gfs-watch.forecast.v2"].includes(doc.schema) ||
              points.length < 2 || maxLead < 120) {
            lastError = new Error("GFS F120+ tahmin paketi henüz hazır değil.");
            continue;
          }
          lastDocument = doc;
          lastLoadedAt = Date.now();
          render(evaluateForecast(doc, Date.now()));
          return;
        } catch (error) {
          lastError = error;
        }
      }
      if (!lastDocument) {
        const status = $("weather-alerts-status");
        if (status) {
          status.hidden = false;
          status.textContent = "GFS uzun vadeli tahmin özeti şu anda alınamıyor.";
        }
      }
    } finally {
      loading = false;
    }
    if (lastError) console.warn("UYARILAR GFS özeti:", lastError);
  }

  function init() {
    const button = $("weather-alerts-toggle");
    const panel = $("weather-alerts-panel");
    if (button && panel) {
      button.addEventListener("click", () => {
        const open = button.getAttribute("aria-expanded") !== "true";
        button.setAttribute("aria-expanded", String(open));
        panel.hidden = !open;
        if (open) loadForecast(false);
      });
    }
    loadForecast(true);
    window.setInterval(() => loadForecast(true), 5 * 60000);
  }

  // Pure evaluator is exposed for offline contract tests; the page UI remains private.
  window.__ISTANBUL_HAVASI_ALERTS__ = { evaluateForecast, wetBulb };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();

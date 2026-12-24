(() => {
  "use strict";
  const ROOT = "meteopt-gfs-table";
  const MULTI_MODEL_TABLE = !!document.querySelector('[data-forecast-model-table="true"]');
  // The homepage MeteoPT table uses the canonical F180-ready payload.
  // This is the same MeteoPT GFS run, not a second forecast source.
  const API_BASE = () => String(window.ISTANBUL_GFS_API_BASE || window.location.origin || "").replace(/\/+$/, "");
  const DATA_URL = () => API_BASE() + "/gfs/latest?runs=4";
  const DATA_URL_FALLBACK = "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev/gfs/latest?runs=4";
  async function fetchForecast() {
    const urls = [DATA_URL()];
    if (urls[0] !== DATA_URL_FALLBACK) urls.push(DATA_URL_FALLBACK);
    let lastError = null;
    for (const url of urls) {
      try {
        // The sea-effect badge reads the same payload: both share one request (shared-fetch.js).
        const load = typeof window.istanbulSharedFetch === "function"
          ? (target, init) => window.istanbulSharedFetch(url === DATA_URL() ? "/gfs/latest?runs=4" : url, target, init)
          : fetch;
        const response = await load(url + (url.includes("?") ? "&" : "?") + "meteopt-table-f180=" + Date.now(), {
          cache: "no-store",
          mode: url.startsWith(window.location.origin) ? "same-origin" : "cors"
        });
        if (!response.ok) {
          lastError = new Error("F180 HTTP " + response.status);
          continue;
        }
        return response;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error("F180 verisi alınamadı.");
  }
  const $ = (id) => document.getElementById(id);
  const finite = (value) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
  const number = (value) => finite(value) ? Number(value) : null;

  function snowlnTextColor(value) {
    // Snowline near sea level is the strongest snow-favourable signal.
    // 0–100 m is the Deep Purple core; higher snowlines move away through
    // violet, blue, cyan, green, yellow, orange and red.
    const v = Number(value);
    if (!Number.isFinite(v)) return "";
    const stops = [
      [0,    [168, 85, 247]],
      [100,  [168, 85, 247]],
      [200,  [192, 132, 252]],
      [300,  [167, 139, 250]],
      [500,  [129, 140, 248]],
      [750,  [59, 130, 246]],
      [1000, [14, 165, 233]],
      [1500, [6, 182, 212]],
      [2000, [20, 184, 166]],
      [2500, [34, 197, 94]],
      [3000, [132, 204, 22]],
      [3500, [234, 179, 8]],
      [4000, [249, 115, 22]],
      [5000, [220, 38, 38]]
    ];
    if (v <= stops[0][0]) return "rgb(" + stops[0][1].join(",") + ")";
    if (v >= stops[stops.length - 1][0]) return "rgb(" + stops[stops.length - 1][1].join(",") + ")";
    for (let i = 1; i < stops.length; i++) {
      const [upperValue, upperColor] = stops[i];
      const [lowerValue, lowerColor] = stops[i - 1];
      if (v <= upperValue) {
        const t = (v - lowerValue) / (upperValue - lowerValue);
        const rgb = lowerColor.map((channel, index) =>
          Math.round(channel + (upperColor[index] - channel) * t)
        );
        return "rgb(" + rgb.join(",") + ")";
      }
    }
    return "rgb(220,38,38)";
  }

  function isSnowSetup(t850, wetbulbValue, snowline) {
    // Combined scenario: T.850 near -10 °C, wet-bulb near 0 °C,
    // and snowline close to sea level. Highlight only when all three
    // model fields agree in the same forecast row.
    return t850 !== null && wetbulbValue !== null && snowline !== null &&
      t850 >= -11 && t850 <= -9 &&
      wetbulbValue >= -0.5 && wetbulbValue <= 0.5 &&
      snowline >= 0 && snowline <= 100;
  }


  function wetBulbTextColor(value) {
    // wet-bulb: zero is vivid deep purple; +2 °C reaches clear blue.
    // Higher positive values progress through increasingly deep blues.
    // Sub-zero values retain the red scale.
    const v = Number(value);
    if (!Number.isFinite(v)) return "";
    if (v === 0) return "rgb(168,85,247)";

    const stops = v < 0 ? [
      [-30, [153, 27, 27]],
      [-20, [185, 28, 28]],
      [-10, [220, 38, 38]],
      [-5,  [239, 68, 68]],
      [-1,  [248, 113, 113]],
      [-0.5,[168, 85, 247]],
      [-0.1,[168, 85, 247]]
    ] : [
      [0,   [168, 85, 247]],  // deep purple snow-favourable centre
      [0.5, [168, 85, 247]],  // retain the core through +0.5 °C
      [1,   [99, 102, 241]],  // indigo
      [1,   [99, 102, 241]],  // indigo
      [1.5, [79, 100, 246]],  // blue-violet
      [2,   [59, 130, 246]],  // clear blue from +2 °C
      [5,   [37, 99, 235]],   // royal blue
      [10,  [29, 78, 216]],   // strong blue
      [20,  [30, 64, 175]],   // deep blue
      [30,  [30, 58, 138]]    // darkest blue
    ];

    if (v < 0 && v <= stops[0][0]) return "rgb(" + stops[0][1].join(",") + ")";
    if (v > 0 && v >= stops[stops.length - 1][0]) return "rgb(" + stops[stops.length - 1][1].join(",") + ")";

    for (let i = 1; i < stops.length; i++) {
      const [upperValue, upperColor] = stops[i];
      const [lowerValue, lowerColor] = stops[i - 1];
      if (v <= upperValue) {
        const t = (v - lowerValue) / (upperValue - lowerValue);
        const rgb = lowerColor.map((channel, index) =>
          Math.round(channel + (upperColor[index] - channel) * t)
        );
        return "rgb(" + rgb.join(",") + ")";
      }
    }
    return v < 0 ? "rgb(252,165,165)" : "rgb(30,58,138)";
  }
  function t850TextColor(value) {
    // Dedicated upper-air temperature palette, anchored at -10 °C purple.
    // Colder air moves through blue; warmer air moves through violet, pink,
    // orange and progressively deeper red.
    const v = Number(value);
    if (!Number.isFinite(v)) return "";
    const stops = [
      [-40, [30, 58, 138]],
      [-30, [37, 99, 235]],
      [-20, [59, 130, 246]],
      [-15, [96, 165, 250]],
      [-12, [129, 140, 248]],
      [-11, [168, 85, 247]],
      [-9,  [168, 85, 247]],
      [-8,  [216, 180, 254]],
      [-5,  [232, 121, 249]],
      [0,   [244, 114, 182]],
      [5,   [251, 146, 60]],
      [10,  [239, 68, 68]],
      [15,  [185, 28, 28]],
      [20,  [127, 29, 29]]
    ];
    if (v <= stops[0][0]) return "rgb(" + stops[0][1].join(",") + ")";
    if (v >= stops[stops.length - 1][0]) return "rgb(" + stops[stops.length - 1][1].join(",") + ")";
    for (let i = 1; i < stops.length; i++) {
      const [upperValue, upperColor] = stops[i];
      const [lowerValue, lowerColor] = stops[i - 1];
      if (v <= upperValue) {
        const t = (v - lowerValue) / (upperValue - lowerValue);
        const rgb = lowerColor.map((channel, index) =>
          Math.round(channel + (upperColor[index] - channel) * t)
        );
        return "rgb(" + rgb.join(",") + ")";
      }
    }
    return "rgb(192,132,252)";
  }

  function windTextColor(value) {
    // Wind speed scale in km/h: calm grey, then green, yellow, pink,
    // and Deep Purple from 40 km/h upward.
    const v = Number(value);
    if (!Number.isFinite(v)) return "";
    const stops = [
      [0,  [156, 163, 175]], // grey
      [10, [34, 197, 94]],   // green
      [20, [250, 204, 21]],  // yellow
      [30, [236, 72, 153]],  // pink
      [40, [168, 85, 247]]   // Deep Purple
    ];
    if (v <= 0) return "rgb(" + stops[0][1].join(",") + ")";
    if (v >= 40) return "rgb(" + stops[4][1].join(",") + ")";
    for (let i = 1; i < stops.length; i++) {
      const [upperValue, upperColor] = stops[i];
      const [lowerValue, lowerColor] = stops[i - 1];
      if (v <= upperValue) {
        const t = (v - lowerValue) / (upperValue - lowerValue);
        const rgb = lowerColor.map((channel, index) =>
          Math.round(channel + (upperColor[index] - channel) * t)
        );
        return "rgb(" + rgb.join(",") + ")";
      }
    }
    return "rgb(168,85,247)";
  }

  function metricTextColor(field, value) {
    const v = Number(value);
    if (!Number.isFinite(v)) return "";
    if (field === "wetbulb") return wetBulbTextColor(v);
    if (field === "t850") return t850TextColor(v);
    if (field === "wind") return windTextColor(v);
    if (field === "precip") {
      // Six-hour precipitation: dry grey, then blue at 1 mm,
      // purple at 3 mm and red from 5 mm upward. Interpolate smoothly.
      if (v <= 0) return "rgb(156,163,175)";
      const stops = [
        [1, [59, 130, 246]],
        [3, [168, 85, 247]],
        [5, [239, 68, 68]]
      ];
      if (v <= stops[0][0]) return "rgb(" + stops[0][1].join(",") + ")";
      if (v >= stops[stops.length - 1][0]) return "rgb(" + stops[stops.length - 1][1].join(",") + ")";
      for (let i = 1; i < stops.length; i++) {
        const [upperValue, upperColor] = stops[i];
        const [lowerValue, lowerColor] = stops[i - 1];
        if (v <= upperValue) {
          const t = (v - lowerValue) / (upperValue - lowerValue);
          const rgb = lowerColor.map((channel, index) =>
            Math.round(channel + (upperColor[index] - channel) * t)
          );
          return "rgb(" + rgb.join(",") + ")";
        }
      }
    }
    let min, max, hueStart, hueEnd;

    // Each remaining column has its own physically intuitive colour progression.
    if (field === "t2m") {
      min = -10; max = 35; hueStart = 220; hueEnd = 5;       // cold blue → warm red
    } else if (field === "rh2m") {
      min = 0; max = 100; hueStart = 28; hueEnd = 210;       // dry orange → green → humid blue
    } else {
      return "";
    }

    const t = Math.max(0, Math.min(1, (v - min) / (max - min)));
    const hue = hueStart + (hueEnd - hueStart) * t;
    return "hsl(" + hue.toFixed(1) + " 78% 72%)";
  }


  function display(value, digits = 1) {
    return value === null ? "—" : value.toLocaleString("en-GB", { useGrouping: false, minimumFractionDigits: digits, maximumFractionDigits: digits });
  }

  function wetbulb(tempC, humidityPercent) {
    if (!Number.isFinite(tempC) || !Number.isFinite(humidityPercent) ||
        tempC < -20 || tempC > 50 || humidityPercent < 5 || humidityPercent > 100) return null;
    if (humidityPercent === 100) return tempC;
    const rh = Math.min(humidityPercent, 99);
    const value = tempC * Math.atan(0.151977 * Math.sqrt(rh + 8.313659))
      + Math.atan(tempC + rh)
      - Math.atan(rh - 1.676331)
      + 0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh)
      - 4.686035;
    return Number.isFinite(value) ? Math.min(tempC, value) : null;
  }

  function valueCell(value, field, digits = 1, snowSetup = false, noPrecipitation = false) {
    if (value === null) return '<span class="meteopt-value">—</span>';
    const snowSetupField = field === "t850" || field === "wetbulb" || field === "snowln";
    const noPrecipField = field === "wetbulb" || field === "snowln";
    const textColor = noPrecipitation && noPrecipField
      ? "rgb(156,163,175)"
      : (snowSetup && snowSetupField
        ? "rgb(168,85,247)"
        : (field === "snowln" ? snowlnTextColor(value) : metricTextColor(field, value)));
    return '<span class="meteopt-value" style="color:' + textColor + '">' + display(value, digits) + '</span>';
  }

  function windValueCell(speed, direction, digits = 0) {
    if (speed === null) return '<span class="meteopt-value">—</span>';
    const textColor = metricTextColor("wind", speed);
    const rawBearing = direction === null ? NaN : Number(direction);
    const bearing = Number.isFinite(rawBearing) ? ((rawBearing % 360) + 360) % 360 : null;
    // Meteorological direction is where wind comes FROM; show where it travels.
    const travel = bearing === null ? null : (bearing + 180) % 360;
    const arrow = travel === null
      ? ""
      : '<span class="meteopt-wind-arrow" style="--wind-angle:' + travel + 'deg" title="Rüzgârın gidiş yönü ' + Math.round(travel) + '°" aria-label="Rüzgârın gidiş yönü ' + Math.round(travel) + '°">↑</span>';
    return '<span class="meteopt-value meteopt-wind-value" style="color:' + textColor + '">' + display(speed, digits) + arrow + '</span>';
  }

  function dateLabel(point, runId, step) {
    // Match the product's TSİ cycle clock: 12Z F003 = 15:00 TSİ.
    let date=null;
    const utcMs=Date.parse(point&&point.valid_time_utc||"");
    if(Number.isFinite(utcMs))date=new Date(utcMs);
    if(!date){
      const local=String(point&&point.valid_time_istanbul||"").match(/^([0-9]{4})-([0-9]{2})-([0-9]{2})[T ]([0-9]{2}):([0-9]{2})/);
      if(local){
        const p=local.slice(1).map(Number);
        const localClock=new Date(Date.UTC(p[0],p[1]-1,p[2],p[3],p[4]));
        if(localClock.getUTCFullYear()===p[0]&&localClock.getUTCMonth()===p[1]-1&&localClock.getUTCDate()===p[2]&&localClock.getUTCHours()===p[3]&&localClock.getUTCMinutes()===p[4])
          date=new Date(localClock.getTime()-3*3600000);
      }
    }
    if(!date){
      const runMs=Date.parse(runId||""),lead=Number(step);
      if(!Number.isFinite(runMs)||!Number.isFinite(lead))return "—";
      date=new Date(runMs+lead*3600000);
    }
    const datePart=new Intl.DateTimeFormat("en-GB",{
      timeZone:"UTC",weekday:"short",day:"numeric",month:"short"
    }).format(date);
    const hour=new Intl.DateTimeFormat("en-GB",{
      timeZone:"UTC",hour:"2-digit",hourCycle:"h23"
    }).format(date);
    return datePart+" "+hour+" TSİ";
  }

  function render(document) {
    // The shared AIFS/AIGFS/GFS/ECMWF table owns the visible rows on both pages.
    // This legacy fetch remains active only to publish the existing F72 rain event.
    if (MULTI_MODEL_TABLE) return;
    const body = $("meteopt-table-body");
    if (!body) return;

    const points = Array.isArray(document.forecast_6_hourly)
      ? document.forecast_6_hourly
      : [];

    // Show all 3-hourly forecast steps from the F180-ready MeteoPT payload.
    const pointsThrough180h = points.filter(point => {
      const step = Number(point.forecast_hour);
      return Number.isFinite(step) && step > 0 && step <= 180 && step % 3 === 0;
    });

    const pointByHour = new Map(points.map(point => [Number(point.forecast_hour), point]));
    const rows = [];
    const hours = pointsThrough180h
      .map(point => ({ step: Number(point.forecast_hour), point }))
      .sort((a, b) => a.step - b.step);

    for (const item of hours) {
      if (!Number.isFinite(item.step) || item.step <= 0 || item.step > 180) continue;

      const point = item.point || pointByHour.get(item.step) || null;
      const wind10 = point ? number(point.wind_speed_10m_kmh) : null;
      const wind10Direction = point ? number(point.wind_direction_10m_deg) : null;
      const wind850 = point ? number(point.wind_speed_850hpa_kmh) : null;
      const wind850Direction = point ? number(point.wind_direction_850hpa_deg) : null;
      const precip = point ? number(point.precipitation_6h_mm) : null;
      const temp2 = point ? number(point.temperature_2m_c) : null;
      const rh2m = point ? number(point.humidity_2m_percent) : null;
      const temp850 = point ? number(point.temperature_850hpa_c) : null;
      const snowln = point ? number(point.snowln) : null;
      const wetBulbValue = wetbulb(temp2, rh2m);
      const snowSetup = isSnowSetup(temp850, wetBulbValue, snowln);
      const noPrecipitation = precip !== null && Number(precip.toFixed(1)) === 0;

      const values = [
        valueCell(temp2, "t2m"),
        valueCell(precip, "precip"),
        windValueCell(wind10, wind10Direction, 0),
        valueCell(temp850, "t850", 1, snowSetup),
        windValueCell(wind850, wind850Direction, 0),
        valueCell(rh2m, "rh2m", 0),
        valueCell(wetBulbValue, "wetbulb", 1, snowSetup, noPrecipitation),
        valueCell(snowln, "snowln", 0, snowSetup, noPrecipitation)
      ];

      rows.push(
        '<tr><td>' + item.step + '</td><td>' + dateLabel(point, document.run_id_utc, item.step) +
        '</td>' + values.map(value => '<td>' + value + '</td>').join("") + '</tr>'
      );
    }

    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="10" class="meteopt-table-empty">Bu GFS çıktısında tablo satırı bulunamadı.</td></tr>';
      $("meteopt-table-status").textContent = "Tahmin adımı bulunamadı";
      return;
    }

    body.innerHTML = rows.join("");

    const run = document.run_id_utc ? new Date(document.run_id_utc) : null;
    $("meteopt-table-run").textContent = run && Number.isFinite(run.getTime())
      ? "Run: " + new Intl.DateTimeFormat("en-GB", {
          timeZone: "UTC",
          weekday: "short",
          day: "numeric",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          hourCycle: "h23"
        }).format(run) + "Z"
      : "GFS döngüsü";

    $("meteopt-table-updated").textContent = document.published_at_utc
      ? "Yayın: " + new Intl.DateTimeFormat("tr-TR", {
          timeZone: "Europe/Istanbul",
          day: "2-digit",
          month: "2-digit",
          hour: "2-digit",
          minute: "2-digit"
        }).format(new Date(document.published_at_utc)) + " TSİ"
      : "Yayın zamanı bilinmiyor";

    const stepIntervals = Array.from(new Set(hours.slice(1)
      .map((item, index) => item.step - hours[index].step)
      .filter(interval => Number.isFinite(interval) && interval > 0)))
      .sort((a, b) => a - b);
    const cadenceLabel = stepIntervals.length
      ? stepIntervals.map(interval => interval + " saat").join("/")
      : "model";
    const horizon = hours.reduce((max, item) => Math.max(max, item.step), 0);
    const invalidSteps = hours
      .filter(item => {
        const p = item.point || {};
        return ![
          p.temperature_2m_c,
          p.precipitation_6h_mm,
          p.wind_speed_10m_kmh,
          p.temperature_850hpa_c
        ].some(finite);
      })
      .map(item => item.step);
    const qualityNote = invalidSteps.length
      ? " · " + invalidSteps.length + " geçersiz adım: F" + invalidSteps.join(", F")
      : "";
    const complete = document.f180?.available === true || horizon >= 180;
    $("meteopt-table-status").textContent = complete
      ? rows.length + " adım · " + cadenceLabel + " aralıklı · 180. saate kadar" + qualityNote
      : "Yeni çıktı yükleniyor, şu an " + horizon + ". saate kadar" + qualityNote;
  }

  async function refresh() {
    const status = $("meteopt-table-status");

    try {
      const response = await fetchForecast();
      if (!response.ok) throw new Error("F180 HTTP " + response.status);

      const document = await response.json();

      if (
        !document ||
        document.forecast_source !== "meteopt" ||
        !Array.isArray(document.forecast_6_hourly)
      ) {
        throw new Error("MeteoPT GFS verisi henüz yayınlanmadı.");
      }

      // Render the live payload before publishing the shared event used by
      // the homepage rain badges. Without this call the fetch succeeds but
      // the visible table status never advances beyond its initial state.
      render(document);

      // Publish only the first 72h to the existing rain-badge event so its
      // current consumers keep their original near-term contract.
      const points72 = Array.isArray(document.forecast_6_hourly)
        ? document.forecast_6_hourly.map(point => ({
            modelLead: Number(point.forecast_hour),
            stamp: Date.parse(point.valid_time_utc),
            precipitation_6h_mm: number(point.precipitation_6h_mm)
          })).filter(point =>
            Number.isFinite(point.modelLead) &&
            Number.isFinite(point.stamp) &&
            point.modelLead > 0 &&
            point.modelLead <= 72 &&
            point.modelLead % 3 === 0
          )
        : [];
      window.__METEOPT_F180_DOCUMENT = document;
      window.__METEOPT_F72_DOCUMENT = document;
      window.dispatchEvent(new CustomEvent("meteopt-gfs-f72-updated", {
        detail: { document, points: points72 }
      }));
    } catch (error) {
      if (MULTI_MODEL_TABLE) {
        console.warn("[METEOPT F72 EVENT]", error);
        return;
      }
      if (status) status.textContent = "MeteoPT tablosu yüklenemedi: " + error.message;

      const body = $("meteopt-table-body");
      if (body && !body.querySelector("tr")) {
        body.innerHTML = '<tr><td colspan="10" class="meteopt-table-empty">Veri bekleniyor…</td></tr>';
      }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", refresh, { once: true });
  } else {
    refresh();
  }

  window.setInterval(() => {
    if (document.visibilityState !== "hidden") refresh();
  }, 300000);
})();
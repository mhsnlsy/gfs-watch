(() => {
  "use strict";

  const root = document.getElementById("meteopt-gfs-table");
  if (!root || root.getAttribute("data-forecast-model-table") !== "true") return;

  const locationName = root.getAttribute("data-model-table-location") === "koy" ? "koy" : "istanbul";
  // Köy koordinatı depoda yoktur: sunucu, yetkili /koy sayfasına #kar-penceresi
  // data-latitude / data-longitude olarak yazar. Yoksa NaN kalır (Köy uyarıları kapalı).
  const KOY_TABLE_COORDINATES = (() => {
    const section = document.getElementById("kar-penceresi");
    const lat = section ? section.dataset.latitude : "";
    const lon = section ? section.dataset.longitude : "";
    return {
      latitude: lat === undefined || lat === "" ? NaN : Number(lat),
      longitude: lon === undefined || lon === "" ? NaN : Number(lon)
    };
  })();
  const KOY_COORDINATE_TEXT = Number.isFinite(KOY_TABLE_COORDINATES.latitude) && Number.isFinite(KOY_TABLE_COORDINATES.longitude)
    ? ": " + KOY_TABLE_COORDINATES.latitude + "°N, " + KOY_TABLE_COORDINATES.longitude + "°E"
    : "";
  const MODELS = ["aifs", "aigfs", "gfs", "ecmwf"];
  const MODEL_NAMES = {
    aifs: "AIFS",
    aigfs: "AIGFS",
    gfs: "GFS",
    ecmwf: "ECMWF"
  };
  const SOURCE_LABELS = {
    aifs: "Open-Meteo Single Runs · ECMWF AIFS",
    aigfs: "Open-Meteo Single Runs · NOAA AIGFS",
    gfs: "MeteoPT GFS",
    ecmwf: "MeteoPT ECMWF IFS"
  };
  const COORDINATE_DETAILS = locationName === "koy" ? {
    aifs: "Yüzey + üst seviye (850/500 hPa)" + KOY_COORDINATE_TEXT,
    aigfs: "Yüzey + üst seviye (850/500 hPa)" + KOY_COORDINATE_TEXT,
    gfs: "MeteoPT GFS istek noktası" + KOY_COORDINATE_TEXT,
    ecmwf: "MeteoPT ECMWF tahmin noktası" + KOY_COORDINATE_TEXT
  } : {
    aifs: "Yüzey + üst seviye (850/500 hPa): 41.09068801924453°N, 28.94343618192323°E",
    aigfs: "Yüzey + üst seviye (850/500 hPa): 41.09068801924453°N, 28.94343618192323°E",
    gfs: "İstek noktası: 41.09068801924453°N, 28.94343618192323°E · 0,25° GFS en yakın grid düğümü: 41.000°N, 29.000°E",
    ecmwf: "MeteoPT tahmin noktası: 41.09068801924453°N, 28.94343618192323°E"
  };
  const requestedDefault = root.getAttribute("data-default-model");
  const defaultModel = MODELS.includes(requestedDefault)
    ? requestedDefault
    : (locationName === "istanbul" ? "gfs" : "aifs");
  const defaultLocked = root.getAttribute("data-default-locked") === "true";
  const state = {
    defaultModel,
    defaultLocked,
    // A locked default is applied on every fresh page load; user clicks can
    // still switch models during the current visit.
    selected: defaultModel,
    selectedRuns: {},
    runs: { aifs: [], aigfs: [], gfs: [], ecmwf: [] },
    docs: {},
    errors: {},
    loading: false,
    lastUpdated: 0
  };

  const $ = id => document.getElementById(id);
  const apiBase = String(window.ISTANBUL_GFS_API_BASE || window.location.origin || "").replace(/\/+$/, "");
  const sameOriginBase = String(window.location.origin || "").replace(/\/+$/, "");

  function finite(value) {
    return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
  }
  function num(value) {
    return finite(value) ? Number(value) : null;
  }
  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[char]));
  }
  function format(value, digits) {
    // No thousands separator: "1,000" reads as 1,0 in Turkish and is clipped on phones.
    return value === null ? "—" : Number(value).toLocaleString("en-GB", {
      useGrouping: false,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits
    });
  }
  function runLabel(run) {
    const date = new Date(run && run.run_id_utc || "");
    if (!Number.isFinite(date.getTime())) return "—";
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "UTC", weekday: "short", day: "numeric", month: "short",
      year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
    }).format(date) + "Z";
  }
  function timeLabel(value) {
    const date = new Date(value || "");
    if (!Number.isFinite(date.getTime())) return "—";
    return new Intl.DateTimeFormat("tr-TR", {
      timeZone: "Europe/Istanbul", day: "2-digit", month: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23"
    }).format(date) + " TSİ";
  }
  // Interpret an Istanbul +03 timestamp as its corresponding UTC clock.
  // The forecast table's display convention is UTC run + forecast lead, labelled TSİ:
  // 12Z F003 = 15:00 TSİ and F006 = 18:00 TSİ. Do not add another +03 hours.
  function parseIstanbulWallClock(value) {
    const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})[T ]([0-9]{2}):([0-9]{2})(?::([0-9]{2}))?/.exec(String(value || ""));
    if (!match) return null;
    const parts = match.slice(1).map(value => value == null ? 0 : Number(value));
    const [year, month, day, hour, minute, second] = parts;
    const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 ||
        date.getUTCDate() !== day || date.getUTCHours() !== hour ||
        date.getUTCMinutes() !== minute || date.getUTCSeconds() !== second) return null;
    return date;
  }
  function forecastIstanbulWallClock(point, runId, step) {
    // Prefer the true UTC instant. This is also what parses an ISO +03:00
    // valid_time_istanbul value to the corresponding UTC clock, without +3 again.
    const utcMs = Date.parse(point && point.valid_time_utc || "");
    if (Number.isFinite(utcMs)) return new Date(utcMs);

    // If only a local wall-clock exists, convert that +03:00 clock back to UTC.
    const localClock = parseIstanbulWallClock(point && point.valid_time_istanbul);
    if (localClock) return new Date(localClock.getTime() - 3 * 3600000);

    // Last-resort reconstruction: run timestamp + lead, with no extra offset.
    const runMs = Date.parse(runId || "");
    const leadHours = Number(step);
    return Number.isFinite(runMs) && Number.isFinite(leadHours)
      ? new Date(runMs + leadHours * 3600000)
      : null;
  }
  function dateLabel(point, runId, step) {
    // The table clock is deliberately formatted as UTC because its displayed
    // wall-clock follows run + lead and is labelled TSİ by product convention.
    const date = forecastIstanbulWallClock(point, runId, step);
    if (!date) return "—";
    const datePart = new Intl.DateTimeFormat("en-GB", {
      timeZone: "UTC", weekday: "short", day: "numeric", month: "short"
    }).format(date);
    const hour = new Intl.DateTimeFormat("en-GB", {
      timeZone: "UTC", hour: "2-digit", hourCycle: "h23"
    }).format(date);
    return datePart + " " + hour + " TSİ";
  }
  function interpolateDirection(a, b, ratio) {
    // A missing endpoint cannot support a defensible intermediate direction.
    if (a === null || b === null) return null;
    const delta = ((b - a + 540) % 360) - 180;
    return ((a + delta * ratio) % 360 + 360) % 360;
  }
  function interpolateScalar(a, b, ratio) {
    // Never carry a neighbouring model value into a missing valid time.
    if (a === null || b === null) return null;
    return a + (b - a) * ratio;
  }

  function rawPoint(point, model) {
    const ai = model === "aifs" || model === "aigfs";
    return {
      forecast_hour: num(point.forecast_hour),
      valid_time_utc: point.valid_time_utc || null,
      valid_time_istanbul: point.valid_time_istanbul || null,
      temperature_2m_c: num(point.temperature_2m_c),
      precipitation_3h_mm: ai ? null : num(point.precipitation_3h_mm),
      precipitation_6h_mm: num(point.precipitation_6h_mm),
      precipitation_interval_hours: ai ? 6 : num(point.precipitation_interval_hours),
      wind_speed_10m_kmh: num(point.wind_speed_10m_kmh),
      wind_direction_10m_deg: num(point.wind_direction_10m_deg),
      temperature_850hpa_c: num(point.temperature_850hpa_c),
      wind_speed_850hpa_kmh: num(point.wind_speed_850hpa_kmh),
      wind_direction_850hpa_deg: num(point.wind_direction_850hpa_deg),
      humidity_2m_percent: num(point.humidity_2m_percent),
      snowln_m: num(point.snowln_m) !== null ? num(point.snowln_m) : num(point.snowln)
    };
  }

  function buildThreeHourlyRows(run, model) {
    const ai = model === "aifs" || model === "aigfs";
    const source = ai
      ? (Array.isArray(run.forecast_3_hourly) ? run.forecast_3_hourly : [])
      : (Array.isArray(run.forecast_6_hourly) ? run.forecast_6_hourly : []);
    const nativeRain = ai
      ? new Map((Array.isArray(run.forecast_6_hourly) ? run.forecast_6_hourly : [])
        .map(point => [num(point.forecast_hour), num(point.precipitation_6h_mm)]))
      : null;
    const raw = source.map(point => {
      const normalized = rawPoint(point, model);
      if (ai && normalized.precipitation_6h_mm === null &&
          normalized.forecast_hour !== null && normalized.forecast_hour % 6 === 0) {
        // Backward compatibility: old archives still contain the correct
        // native six-hour total in forecast_6_hourly, even though their
        // three-hour enrichment divided it into two artificial halves.
        normalized.precipitation_6h_mm = nativeRain.get(normalized.forecast_hour) ?? null;
      }
      return normalized;
    })
      .filter(point => point.forecast_hour !== null && point.forecast_hour > 0 &&
        point.forecast_hour <= 180 && point.forecast_hour % 3 === 0)
      .sort((a, b) => a.forecast_hour - b.forecast_hour);

    if (ai) return raw;

    const rows = new Map();
    raw.forEach(point => rows.set(point.forecast_hour, { ...point }));

    // Fill intermediate 3-hour valid times for models that publish a 6-hour tail.
    const scalarFields = [
      "temperature_2m_c", "wind_speed_10m_kmh", "temperature_850hpa_c",
      "wind_speed_850hpa_kmh", "humidity_2m_percent", "snowln_m"
    ];
    const directionFields = ["wind_direction_10m_deg", "wind_direction_850hpa_deg"];
    for (let index = 1; index < raw.length; index += 1) {
      const previous = raw[index - 1];
      const current = raw[index];
      const gap = current.forecast_hour - previous.forecast_hour;
      if (gap <= 3 || gap % 3 !== 0) continue;
      for (let hour = previous.forecast_hour + 3; hour < current.forecast_hour; hour += 3) {
        const ratio = (hour - previous.forecast_hour) / gap;
        const row = {
          forecast_hour: hour,
          valid_time_utc: new Date(new Date(run.run_id_utc).getTime() + hour * 3600000).toISOString(),
          precipitation_3h_mm: null,
          precipitation_6h_mm: null,
          precipitation_interval_hours: 3
        };
        scalarFields.forEach(field => {
          row[field] = interpolateScalar(previous[field], current[field], ratio);
        });
        directionFields.forEach(field => {
          row[field] = interpolateDirection(previous[field], current[field], ratio);
        });
        rows.set(hour, row);
      }
    }

    // Re-bin precipitation to 3-hour periods. Exact 3-hour values are retained;
    // 6-hour published totals are split into two bins without changing their sum.
    let previousHour = 0;
    raw.forEach(point => {
      const amount = point.precipitation_6h_mm;
      const inferredInterval = point.forecast_hour - previousHour;
      const interval = point.precipitation_interval_hours || inferredInterval;
      previousHour = point.forecast_hour;
      if (amount === null || interval < 3 || interval % 3 !== 0) return;
      const bins = interval / 3;
      for (let index = 1; index <= bins; index += 1) {
        const hour = point.forecast_hour - (bins - index) * 3;
        if (hour <= 0 || hour > 180) continue;
        const row = rows.get(hour) || {
          forecast_hour: hour,
          valid_time_utc: new Date(new Date(run.run_id_utc).getTime() + hour * 3600000).toISOString()
        };
        row.precipitation_3h_mm = amount / bins;
        rows.set(hour, row);
      }
    });

    return [...rows.values()]
      .filter(point => point.forecast_hour >= 3 && point.forecast_hour <= 180 && point.forecast_hour % 3 === 0)
      .sort((a, b) => a.forecast_hour - b.forecast_hour)
      .map(point => ({
        ...point,
        precipitation_3h_mm: num(point.precipitation_3h_mm)
      }));
  }

  function interpolateRgb(value, stops) {
    const v = Number(value);
    if (!Number.isFinite(v)) return "";
    if (v <= stops[0][0]) return "rgb(" + stops[0][1].join(",") + ")";
    if (v >= stops[stops.length - 1][0]) return "rgb(" + stops[stops.length - 1][1].join(",") + ")";
    for (let index = 1; index < stops.length; index += 1) {
      const upper = stops[index], lower = stops[index - 1];
      if (v <= upper[0]) {
        const ratio = (v - lower[0]) / (upper[0] - lower[0]);
        const rgb = lower[1].map((channel, i) => Math.round(channel + (upper[1][i] - channel) * ratio));
        return "rgb(" + rgb.join(",") + ")";
      }
    }
    return "";
  }
  function snowlnTextColor(value) {
    return interpolateRgb(value, [
      [0, [168,85,247]], [100, [168,85,247]], [200, [192,132,252]], [300, [167,139,250]],
      [500, [129,140,248]], [750, [59,130,246]], [1000, [14,165,233]], [1500, [6,182,212]],
      [2000, [20,184,166]], [2500, [34,197,94]], [3000, [132,204,22]], [3500, [234,179,8]],
      [4000, [249,115,22]], [5000, [220,38,38]]
    ]);
  }
  function wetBulbTextColor(value) {
    const v = Number(value);
    if (!Number.isFinite(v)) return "";
    if (v === 0) return "rgb(168,85,247)";
    const stops = v < 0 ? [
      [-30,[153,27,27]],[-20,[185,28,28]],[-10,[220,38,38]],[-5,[239,68,68]],
      [-1,[248,113,113]],[-0.5,[168,85,247]],[-0.1,[168,85,247]]
    ] : [
      [0,[168,85,247]],[0.5,[168,85,247]],[1,[99,102,241]],[1.5,[79,100,246]],
      [2,[59,130,246]],[5,[37,99,235]],[10,[29,78,216]],[20,[30,64,175]],[30,[30,58,138]]
    ];
    if (v < 0 && v <= stops[0][0]) return "rgb(" + stops[0][1].join(",") + ")";
    if (v > 0 && v >= stops[stops.length - 1][0]) return "rgb(" + stops[stops.length - 1][1].join(",") + ")";
    for (let index = 1; index < stops.length; index += 1) {
      const upper = stops[index], lower = stops[index - 1];
      if (v <= upper[0]) {
        const ratio = (v - lower[0]) / (upper[0] - lower[0]);
        const rgb = lower[1].map((channel, i) => Math.round(channel + (upper[1][i] - channel) * ratio));
        return "rgb(" + rgb.join(",") + ")";
      }
    }
    return v < 0 ? "rgb(252,165,165)" : "rgb(30,58,138)";
  }
  function t850TextColor(value) {
    return interpolateRgb(value, [
      [-40,[30,58,138]],[-30,[37,99,235]],[-20,[59,130,246]],[-15,[96,165,250]],
      [-12,[129,140,248]],[-11,[168,85,247]],[-9,[168,85,247]],[-8,[216,180,254]],
      [-5,[232,121,249]],[0,[244,114,182]],[5,[251,146,60]],[10,[239,68,68]],
      [15,[185,28,28]],[20,[127,29,29]]
    ]);
  }
  function windTextColor(value) {
    return interpolateRgb(value, [
      [0,[156,163,175]],[10,[34,197,94]],[20,[250,204,21]],[30,[236,72,153]],[40,[168,85,247]]
    ]);
  }
  function metricTextColor(field, value) {
    const v = Number(value);
    if (!Number.isFinite(v)) return "";
    if (field === "wetbulb") return wetBulbTextColor(v);
    if (field === "t850") return t850TextColor(v);
    if (field === "wind") return windTextColor(v);
    if (field === "precip") {
      // Six-hour precipitation: grey at 0, blue at 1 mm,
      // purple at 3 mm, red from 5 mm upward; smooth between anchors.
      if (v <= 0) return "rgb(156,163,175)";
      const stops = [[1, [59,130,246]], [3, [168,85,247]], [5, [239,68,68]]];
      if (v <= stops[0][0]) return "rgb(" + stops[0][1].join(",") + ")";
      if (v >= stops[stops.length - 1][0]) return "rgb(" + stops[stops.length - 1][1].join(",") + ")";
      for (let i = 1; i < stops.length; i++) {
        const [upperValue, upperColor] = stops[i];
        const [lowerValue, lowerColor] = stops[i - 1];
        if (v <= upperValue) {
          const ratio = (v - lowerValue) / (upperValue - lowerValue);
          const rgb = lowerColor.map((channel, index) =>
            Math.round(channel + (upperColor[index] - channel) * ratio)
          );
          return "rgb(" + rgb.join(",") + ")";
        }
      }
      return "rgb(239,68,68)";
    }
    let min, max, hueStart, hueEnd;
    if (field === "t2m") { min = -10; max = 35; hueStart = 220; hueEnd = 5; }
    else if (field === "rh2m") { min = 0; max = 100; hueStart = 28; hueEnd = 210; }
    else return "";
    const ratio = Math.max(0, Math.min(1, (v - min) / (max - min)));
    return "hsl(" + (hueStart + (hueEnd - hueStart) * ratio).toFixed(1) + " 78% 72%)";
  }
  function wetbulb(tempC, humidityPercent) {
    if (!Number.isFinite(tempC) || !Number.isFinite(humidityPercent) ||
        tempC < -20 || tempC > 50 || humidityPercent < 5 || humidityPercent > 100) return null;
    if (humidityPercent === 100) return tempC;
    const rh = Math.min(humidityPercent, 99);
    const value = tempC * Math.atan(0.151977 * Math.sqrt(rh + 8.313659))
      + Math.atan(tempC + rh) - Math.atan(rh - 1.676331)
      + 0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh) - 4.686035;
    return Number.isFinite(value) ? Math.min(tempC, value) : null;
  }
  function snowSetup(t850, wetbulbValue, snowline) {
    return t850 !== null && wetbulbValue !== null && snowline !== null &&
      t850 >= -11 && t850 <= -9 && wetbulbValue >= -0.5 && wetbulbValue <= 0.5 &&
      snowline >= 0 && snowline <= 100;
  }
  function valueCell(value, field, digits, setup, noPrecipitation) {
    if (value === null) return '<span class="meteopt-value">—</span>';
    const snowField = field === "t850" || field === "wetbulb" || field === "snowln";
    const noPrecipField = field === "wetbulb" || field === "snowln";
    const color = noPrecipitation && noPrecipField
      ? "rgb(156,163,175)"
      : (setup && snowField ? "rgb(168,85,247)" :
        (field === "snowln" ? snowlnTextColor(value) : metricTextColor(field, value)));
    return '<span class="meteopt-value" style="color:' + color + '">' + format(value, digits) + '</span>';
  }
  function windCell(speed, direction) {
    if (speed === null) return '<span class="meteopt-value">—</span>';
    const raw = direction === null ? NaN : Number(direction);
    const bearing = Number.isFinite(raw) ? ((raw % 360) + 360) % 360 : null;
    const travel = bearing === null ? null : (bearing + 180) % 360;
    const arrow = travel === null ? "" :
      '<span class="meteopt-wind-arrow" style="--wind-angle:' + travel +
      'deg" title="Rüzgârın gidiş yönü ' + Math.round(travel) +
      '°" aria-label="Rüzgârın gidiş yönü ' + Math.round(travel) + '°">↑</span>';
    return '<span class="meteopt-value meteopt-wind-value" style="color:' +
      metricTextColor("wind", speed) + '">' + format(speed, 0) + arrow + '</span>';
  }

  function sourcePath(model) {
    if (locationName === "koy") {
      if (model === "aifs" || model === "aigfs") return "/ai/koy-verification?runs=4";
      if (model === "gfs") return "/api/koy-gfs/comparison";
      return "/api/ecmwf/comparison?location=koy";
    }
    if (model === "aifs" || model === "aigfs") return "/ai/verification?runs=4";
    if (model === "gfs") return "/gfs/comparison";
    return "/api/ecmwf/comparison";
  }
  function sourceUrls(model) {
    const path = sourcePath(model);
    const urls = [sameOriginBase + path];
    const gateway = apiBase + path;
    if (gateway && urls.indexOf(gateway) === -1) urls.push(gateway);
    return urls;
  }
  async function fetchSource(model) {
    const urls = sourceUrls(model);
    let lastError = null;
    for (let index = 0; index < urls.length; index += 1) {
      // A hanging request must fail instead of blocking later refreshes.
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 25000);
      try {
        const doFetch = typeof window.istanbulSharedFetch === "function"
          ? function (u, i) { return window.istanbulSharedFetch(urls[index], u, i); }
          : fetch;
        const response = await doFetch(urls[index] + (urls[index].indexOf("?") >= 0 ? "&" : "?") + "table-refresh=" + Date.now(), {
          cache: "no-store",
          signal: controller.signal,
          mode: urls[index].indexOf(sameOriginBase) === 0 ? "same-origin" : "cors"
        });
        if (!response.ok) throw new Error("HTTP " + response.status);
        return await response.json();
      } catch (error) {
        lastError = error && error.name === "AbortError" ? new Error("zaman aşımı") : error;
      } finally {
        window.clearTimeout(timer);
      }
    }
    throw lastError || new Error("Veri kaynağı yanıt vermedi");
  }

  function pickRuns(model, doc) {
    let list = [];
    if (model === "aifs" || model === "aigfs") {
      list = doc && doc.models && doc.models[model] && doc.models[model].runs || [];
    } else {
      list = doc && doc.runs || [];
    }
    const ready = run => {
      if (!run || !run.run_id_utc) return false;
      if (model === "aifs" || model === "aigfs") {
        const rows = Array.isArray(run.forecast_3_hourly) ? run.forecast_3_hourly : [];
        return rows.length === 60 && Number(rows[0] && rows[0].forecast_hour) === 3 &&
          Number(rows[rows.length - 1] && rows[rows.length - 1].forecast_hour) === 180;
      }
      const rows = Array.isArray(run.forecast_6_hourly) ? run.forecast_6_hourly : [];
      return rows.some(point => Number(point && point.forecast_hour) === 180);
    };
    const byId = new Map();
    list.filter(ready).forEach(run => byId.set(String(run.run_id_utc), run));
    return [...byId.values()]
      .sort((a, b) => Date.parse(b.run_id_utc) - Date.parse(a.run_id_utc))
      .slice(0, 4);
  }
  function runFor(model) {
    const runs = state.runs[model] || [];
    const selected = state.selectedRuns[model];
    return runs.find(run => String(run.run_id_utc) === String(selected)) || runs[0] || null;
  }
  function updateModelButtons() {
    const buttons = root.querySelectorAll("#meteopt-table-model-buttons button[data-model]");
    buttons.forEach(button => {
      const active = button.getAttribute("data-model") === state.selected;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }
  function renderCycleButtons() {
    const holder = $("meteopt-table-cycle-buttons");
    if (!holder) return;
    const model = state.selected;
    const runs = state.runs[model] || [];
    const selected = runFor(model);
    if (selected) state.selectedRuns[model] = String(selected.run_id_utc);
    holder.innerHTML = runs.map(run => {
      const active = selected && String(run.run_id_utc) === String(selected.run_id_utc);
      const label = runs[0] && String(run.run_id_utc) === String(runs[0].run_id_utc)
        ? "En yeni · " + runLabel(run) : runLabel(run);
      return '<button class="ai-cycle-button' + (active ? ' active' : '') +
        '" type="button" data-run="' + esc(run.run_id_utc) + '">' + esc(label) + '</button>';
    }).join("");
    if (!runs.length) holder.innerHTML = "";
  }
  function renderTable() {
    const model = state.selected;
    const modelName = MODEL_NAMES[model];
    const runs = state.runs[model] || [];
    const run = runFor(model);
    const body = $("meteopt-table-body");
    const status = $("meteopt-table-status");
    if (!body || !status) return;

    $("meteopt-table-heading").textContent = modelName + " · Önümüzdeki 180 saat";
    $("meteopt-table-source-label").textContent = "Kaynak: " + SOURCE_LABELS[model];
    const precipitationHeading = root.querySelector("#meteopt-precip-heading");
    if (precipitationHeading) {
      precipitationHeading.textContent = model === "aifs" || model === "aigfs"
        ? "Prec. (6h)"
        : "Prec.";
      precipitationHeading.title = model === "aifs" || model === "aigfs"
        ? "AIFS/AIGFS yağışı modelin yerel 6 saatlik birikimidir; F003, F009 gibi ara satırlarda yağış gösterilmez."
        : "Seçili modelin yağış birikim aralığı.";
    }
    $("meteopt-table-run").textContent = run ? modelName + " · Run: " + runLabel(run) : "Model döngüsü bekleniyor";

    const doc = state.docs[model] || {};
    const updated = doc.checked_at_utc || doc.updated_at_utc || doc.generated_at_utc ||
      (run && (run.published_at_utc || run.updated_at_utc || run.table_enrichment_checked_at_utc)) ||
      (run && run.run_id_utc);
    $("meteopt-table-updated").textContent = updated ? "Veri kontrolü: " + timeLabel(updated) : "Veri kontrolü bekleniyor";

    if (!run) {
      const error = state.errors[model];
      body.innerHTML = '<tr><td colspan="10" class="meteopt-table-empty">' +
        esc(error ? modelName + " verisi alınamadı: " + error : modelName + " tahmin döngüsü bekleniyor.") +
        '</td></tr>';
      status.textContent = error ? "Model verisi alınamadı" : "Tahmin döngüsü bulunamadı";
      return;
    }

    const points = buildThreeHourlyRows(run, model)
      .filter(point => point.forecast_hour >= 3 && point.forecast_hour <= 180 && point.forecast_hour % 3 === 0)
      .sort((a, b) => a.forecast_hour - b.forecast_hour);
    if (!points.length) {
      body.innerHTML = '<tr><td colspan="10" class="meteopt-table-empty">Bu döngünün 3 saatlik tahmin verisi henüz hazır değil.</td></tr>';
      status.textContent = "Üç saatlik veri bekleniyor · " + runLabel(run);
      return;
    }

    body.innerHTML = points.map(point => {
      const temp2 = num(point.temperature_2m_c);
      const precip = model === "aifs" || model === "aigfs"
        ? num(point.precipitation_6h_mm)
        : num(point.precipitation_3h_mm);
      const wind10 = num(point.wind_speed_10m_kmh);
      const temp850 = num(point.temperature_850hpa_c);
      const wind850 = num(point.wind_speed_850hpa_kmh);
      const rh = num(point.humidity_2m_percent);
      const snowline = num(point.snowln_m);
      const wet = wetbulb(temp2, rh);
      const setup = snowSetup(temp850, wet, snowline);
      const noPrecip = precip !== null && Number(precip.toFixed(1)) === 0;
      const values = [
        valueCell(temp2, "t2m", 1, false, false),
        valueCell(precip, "precip", 1, false, false),
        windCell(wind10, num(point.wind_direction_10m_deg)),
        valueCell(temp850, "t850", 1, setup, false),
        windCell(wind850, num(point.wind_direction_850hpa_deg)),
        valueCell(rh, "rh2m", 0, false, false),
        valueCell(wet, "wetbulb", 1, setup, noPrecip),
        valueCell(snowline, "snowln", 0, setup, noPrecip)
      ];
      return '<tr><td class="step">F' + String(point.forecast_hour).padStart(3, "0") +
        '</td><td>' + dateLabel(point, run.run_id_utc, point.forecast_hour) + '</td>' +
        values.map(value => '<td>' + value + '</td>').join("") + '</tr>';
    }).join("");

    const missing = 60 - points.length;
    status.textContent = points.length + " adım · 3 saat aralıklı · F180" +
      (missing > 0 ? " · " + missing + " adım henüz yok" : " · tamamlandı") +
      " · " + runLabel(run);
  }

  function renderCoordinates() {
    const toolbar = root.querySelector(".meteopt-table-toolbar");
    if (!toolbar) return;
    let note = $("meteopt-table-coordinates");
    if (!note) {
      note = document.createElement("div");
      note.id = "meteopt-table-coordinates";
      note.className = "model-coordinate-note";
      note.setAttribute("aria-live", "polite");
      toolbar.insertAdjacentElement("afterend", note);
    }
    note.innerHTML = '<span class="model-coordinate-label">Veri koordinatı</span><span>' +
      esc(COORDINATE_DETAILS[state.selected] || "Koordinat bilgisi bulunamadı") + '</span>';
  }

  function publishForecastSnapshot() {
    if (locationName !== "koy") return;
    const latestRun = model => (state.runs[model] || [])[0] || null;
    const gfsRun = latestRun("gfs");
    const aifsRun = latestRun("aifs");
    const snapshot = {
      version: 1,
      locationName: "koy",
      coordinates: { ...KOY_TABLE_COORDINATES },
      docs: {
        gfs: state.docs.gfs || null,
        aifs: state.docs.aifs || null,
        ecmwf: state.docs.ecmwf || null
      },
      runs: {
        gfs: (state.runs.gfs || []).slice(),
        aifs: (state.runs.aifs || []).slice(),
        ecmwf: (state.runs.ecmwf || []).slice()
      },
      // These are the exact normalized 3-hour rows used by renderTable().
      rows: {
        gfs: gfsRun ? buildThreeHourlyRows(gfsRun, "gfs") : [],
        aifs: aifsRun ? buildThreeHourlyRows(aifsRun, "aifs") : []
      },
      errors: { ...state.errors },
      updatedAt: state.lastUpdated ? new Date(state.lastUpdated).toISOString() : null
    };
    window.__KOY_FORECAST_MODEL_TABLE__ = snapshot;
    window.dispatchEvent(new CustomEvent("koy-forecast-model-table-updated", {
      detail: snapshot
    }));
  }

  function render() {
    updateModelButtons();
    renderCycleButtons();
    renderTable();
    renderCoordinates();
    publishForecastSnapshot();
  }
  function bindControls() {
    const modelHolder = $("meteopt-table-model-buttons");
    const cycleHolder = $("meteopt-table-cycle-buttons");
    if (modelHolder) {
      modelHolder.addEventListener("click", event => {
        const button = event.target.closest("button[data-model]");
        if (!button) return;
        state.selected = button.getAttribute("data-model");
        render();
      });
    }
    if (cycleHolder) {
      cycleHolder.addEventListener("click", event => {
        const button = event.target.closest("button[data-run]");
        if (!button) return;
        state.selectedRuns[state.selected] = button.getAttribute("data-run");
        render();
      });
    }
  }

  async function refresh() {
    if (state.loading) return;
    state.loading = true;
    try {
      const tasks = [];
      // The initial render must expose the chosen default, but keep the
      // placeholder status explicit until the model payload has arrived.
      const requestedDefault = state.defaultModel;
      tasks.push((async () => {
        try {
          const doc = await fetchSource("aifs");
          ["aifs", "aigfs"].forEach(model => {
            const runs = pickRuns(model, doc);
            if (!runs.length) {
              state.errors[model] = "Dört tam F180 döngüsü henüz bulunamadı";
              return;
            }
            state.docs[model] = doc;
            state.runs[model] = runs;
            delete state.errors[model];
            if (!state.selectedRuns[model] || !runs.some(run => String(run.run_id_utc) === state.selectedRuns[model])) {
              state.selectedRuns[model] = String(runs[0].run_id_utc);
            }
          });
        } catch (error) {
          state.errors.aifs = String(error && error.message || error);
          state.errors.aigfs = state.errors.aifs;
        }
        // Show each source as soon as it arrives; never wait for the slowest one.
        if (state.selected === "aifs" || state.selected === "aigfs") render();
      })());
      ["gfs", "ecmwf"].forEach(model => {
        tasks.push((async () => {
          try {
            const doc = await fetchSource(model);
            const runs = pickRuns(model, doc);
            if (!runs.length) throw new Error("Dört tam F180 döngüsü henüz bulunamadı");
            state.docs[model] = doc;
            state.runs[model] = runs;
            delete state.errors[model];
            if (!state.selectedRuns[model] || !runs.some(run => String(run.run_id_utc) === state.selectedRuns[model])) {
              state.selectedRuns[model] = String(runs[0].run_id_utc);
            }
          } catch (error) {
            state.errors[model] = String(error && error.message || error);
          }
          if (state.selected === model) render();
        })());
      });
      await Promise.all(tasks);
      // If the selected model's request is unavailable, do not silently
      // switch the UI to another model: preserve the configured default and
      // show its source error in the status row.
      if (requestedDefault && !state.runs[requestedDefault]?.length) {
        state.selected = requestedDefault;
      }
      state.lastUpdated = Date.now();
      render(); // Publish a complete snapshot after all model-table sources settle.
    } finally {
      state.loading = false;
    }
  }

  // Re-apply the locked homepage default when the browser restores this page
  // from its back/forward cache. Manual model changes remain available afterwards.
  window.addEventListener("pageshow", () => {
    if (!state.defaultLocked) return;
    state.selected = state.defaultModel;
    render();
  });

  bindControls();
  render();
  refresh();
  window.setInterval(() => {
    if (document.visibilityState !== "hidden") refresh();
  }, 300000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && Date.now() - state.lastUpdated > 60000) refresh();
  });
})();
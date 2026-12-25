// Fresh ECMWF AIFS and NOAA AIGFS cycles for the model comparison panel.
// Source: Open-Meteo Single Runs API (CC BY 4.0, non-commercial free tier).
// Only the newest few cycles live here; scripts/update_ai_models.py keeps the
// longer history. The parsing rules must match that script.

export const AI_RUNS_KEY = "data/ai/model-runs.json";
export const AI_KOY_RUNS_KEY = "data/ai/koy-model-runs.json";
export const AI_RUNS_SCHEMA = "istanbul-ai-model-runs.v2";
export const AI_MODELS = {
  aifs: { id: "ecmwf_aifs025_single", label: "ECMWF AIFS Single 0.25°", maxHour: 360 },
  aigfs: { id: "ncep_aigfs025", label: "NOAA NCEP AIGFS 0.25°", maxHour: 384 },
};
const API = "https://single-runs-api.open-meteo.com/v1/forecast";
// All Istanbul AIFS/AIGFS table fields use this one requested point.
// The sounding observation station remains separate; model upper-air values
// are deliberately fetched at the same point as surface values.
const SURFACE_POINT = [41.09068801924453, 28.94343618192323];
export const AI_LOCATIONS = {
  istanbul: {
    key: AI_RUNS_KEY,
    name: "İstanbul / Eyüpsultan",
    latitude: 41.09068801924453,
    longitude: 28.94343618192323,
    surfacePoint: SURFACE_POINT,
    upperPoint: SURFACE_POINT,
  },
  // Köy koordinatı depoda tutulmaz; Worker girişinde KOY_LATITUDE / KOY_LONGITUDE
  // secret'larından yazılır (shared/koy-config.js).
  koy: {
    key: AI_KOY_RUNS_KEY,
    name: "Giresun / Çanakçı",
    latitude: null,
    longitude: null,
    surfacePoint: [null, null],
    upperPoint: [null, null],
  },
};
const SURFACE_HOURLY = "temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,precipitation,rain,showers,snowfall_water_equivalent,snowfall_height,freezing_level_height,temperature_1000hPa,relative_humidity_1000hPa,geopotential_height_1000hPa,temperature_925hPa,relative_humidity_925hPa,geopotential_height_925hPa,temperature_850hPa,relative_humidity_850hPa,geopotential_height_850hPa,temperature_700hPa,relative_humidity_700hPa,geopotential_height_700hPa,temperature_600hPa,relative_humidity_600hPa,geopotential_height_600hPa,temperature_500hPa,relative_humidity_500hPa,geopotential_height_500hPa";
const UPPER_HOURLY = "geopotential_height_850hPa,temperature_850hPa,relative_humidity_850hPa,wind_speed_850hPa,wind_direction_850hPa,geopotential_height_700hPa,temperature_700hPa,relative_humidity_700hPa,geopotential_height_600hPa,temperature_600hPa,relative_humidity_600hPa,geopotential_height_500hPa,temperature_500hPa,relative_humidity_500hPa,geopotential_height_400hPa,temperature_400hPa,relative_humidity_400hPa";
// Longest model horizon; each model ends at its own maxHour. A cycle is still usable from F180.
const MAX_HOUR = 384;
const STEP = 6;
const TABLE_STEP = 3;
const TABLE_MAX_HOUR = 180;
const HOUR_MS = 3600000;
const WINDOW_HOURS = 72;
const KEEP_RUNS = 12;
const EARLIEST_AGE_HOURS = 3;
// On first point migration, allow enough candidates to fill four public cycles
// per model even when the newest provider runs are not published yet.
const MAX_ATTEMPTS = 6;

const iso = ms => new Date(ms).toISOString().replace(".000Z", "Z");
const finite = value => (typeof value === "number" && Number.isFinite(value) ? value : null);

const AIFS_FAST_WINDOWS = [[2, 5], [8, 11], [14, 17], [20, 23]];
export function aifsRefreshIntervalMinutes(nowMs) {
  const local = new Date(Number(nowMs) + 3 * HOUR_MS);
  const hour = local.getUTCHours();
  return AIFS_FAST_WINDOWS.some(([start, end]) => hour >= start && hour < end) ? 2 : 15;
}

export function isAifsRefreshDue(nowMs) {
  const local = new Date(Number(nowMs) + 3 * HOUR_MS);
  return local.getUTCMinutes() % aifsRefreshIntervalMinutes(nowMs) === 0;
}

// Read-through freshness guard for public pages. Cron normally refreshes AIFS
// every 2 minutes in fast windows and every 15 minutes otherwise. If Cron is
// delayed or disabled, the next page request repairs the archive instead of
// silently serving an old model check forever.
export function aiArchiveNeedsRefresh(doc, nowMs = Date.now()) {
  const checkedAt = Date.parse(doc?.checked_at_utc || "");
  if (!Number.isFinite(checkedAt)) return true;
  const ageMs = nowMs - checkedAt;
  const staleAfterMs = Math.max(5 * 60 * 1000, aifsRefreshIntervalMinutes(nowMs) * 2 * 60 * 1000);
  return ageMs < -60 * 1000 || ageMs > staleAfterMs;
}

export function candidateCycles(nowMs) {
  const latest = Math.floor((nowMs - EARLIEST_AGE_HOURS * HOUR_MS) / (STEP * HOUR_MS)) * STEP * HOUR_MS;
  const cycles = [];
  for (let at = latest; at >= nowMs - WINDOW_HOURS * HOUR_MS; at -= STEP * HOUR_MS) cycles.push(at);
  return cycles;
}

function requestUrl(model, runMs, point, hourly) {
  return API + "?" + new URLSearchParams({
    latitude: String(point[0]),
    longitude: String(point[1]),
    run: new Date(runMs).toISOString().slice(0, 16),
    models: AI_MODELS[model].id,
    hourly,
    forecast_hours: String(AI_MODELS[model].maxHour + 1),
    wind_speed_unit: "kmh",
    timezone: "GMT",
    timeformat: "iso8601",
  });
}

function hourlyRows(doc, runMs) {
  const hourly = doc?.hourly || {};
  const times = Array.isArray(hourly.time) ? hourly.time : [];
  const stamp = raw => Date.parse(String(raw).endsWith("Z") ? raw : raw + "Z");
  if (!times.length || stamp(times[0]) !== runMs) return null; // mislabelled cycle
  const rows = new Map();
  times.forEach((raw, index) => {
    const row = {};
    for (const [key, values] of Object.entries(hourly)) {
      if (key !== "time") row[key] = finite(values?.[index]);
    }
    rows.set(Math.round((stamp(raw) - runMs) / HOUR_MS), row);
  });
  return rows;
}

// Open-Meteo precipitation is the preferred total (rain + showers + snow,
// mm water equivalent). Component fallback is used only when that total is
// absent; snowfall_water_equivalent is already in mm, unlike snowfall (cm).
function hourlyPrecipitation(row) {
  const total = finite(row?.precipitation);
  if (total !== null) return total;
  const components = [
    finite(row?.rain),
    finite(row?.showers),
    finite(row?.snowfall_water_equivalent),
  ];
  // Do not publish a partial sum when one component is absent.
  if (components.some(value => value === null)) return null;
  return Math.round(components.reduce((sum, value) => sum + value, 0) * 100) / 100;
}

function hasUsableTableFields(points) {
  const rows = Array.isArray(points) ? points : [];
  // A complete AIFS/AIGFS table must contain exactly F003..F180 (60 slots).
  // Older archived 59-row payloads are intentionally considered incomplete
  // so the Worker can rebuild them from the original model runs.
  if (rows.length !== 60 ||
      Number(rows[0]?.forecast_hour) !== 3 ||
      Number(rows.at(-1)?.forecast_hour) !== 180) return false;
  // RH.2m is the source field for the client-side wet-bulb calculation.
  // Older cached AIFS/AIGFS tables could be marked complete without RH,
  // leaving both RH.2m and Wet-bulb as em dashes forever. Require the two
  // columns to be populated on every one of the 60 F003..F180 rows so those
  // legacy runs are automatically rebuilt from the provider.
  const temperatureCount = rows.filter(point => finite(point?.temperature_2m_c) !== null).length;
  const humidityCount = rows.filter(point => finite(point?.humidity_2m_percent) !== null).length;
  const rainCount = rows.filter(point => finite(point?.precipitation_6h_mm) !== null &&
    Number(point?.precipitation_interval_hours) === 6).length;
  const snowCount = rows.filter(point => finite(point?.snowln_m) !== null).length;
  // Legacy AIFS archives stored 3-hour halves alongside native 6-hour
  // endpoint totals. Those 3-hour values are synthetic; any presence means
  // the row set must be rebuilt from the provider's original hourly series.
  const hasLegacySplitRain = rows.some(point => finite(point?.precipitation_3h_mm) !== null);
  // RH.2m and the derived Wet-bulb column must exist on all 60 rows. Rain
  // accumulation and snowfall-limit height are intermittent model products,
  // so retain their established minimum coverage rather than forcing endless
  // rebuilds when a physically valid row has no snowline diagnostic.
  return !hasLegacySplitRain &&
    temperatureCount === 60 &&
    humidityCount === 60 &&
    rainCount >= 20 &&
    snowCount >= 20 &&
    aiCycleReadyAtF180({ forecast_3_hourly: rows });
}

// Let the first page visit repair legacy cycles immediately, while throttling
// retries for 15 minutes if a provider temporarily omits one of the fields.
export function aiTableNeedsEnrichment(doc, nowMs = Date.now()) {
  for (const model of Object.keys(AI_MODELS)) {
    const runs = (doc?.models?.[model]?.runs || [])
      .slice()
      .sort((a, b) => Date.parse(b.run_id_utc) - Date.parse(a.run_id_utc))
      .slice(0, 4);
    for (const run of runs) {
      const rows = Array.isArray(run?.forecast_3_hourly) ? run.forecast_3_hourly : [];
      // Legacy rows sometimes carried both synthetic 3-hour halves and the
      // six-hour totals at native endpoints. Remove that representation only
      // through a full provider rebuild, regardless of the previous check time.
      const hasLegacySplitRain = rows.some(point =>
        finite(point?.precipitation_3h_mm) !== null);
      if (hasLegacySplitRain) return true;
      if (hasUsableTableFields(rows)) continue;
      const checkedAt = Date.parse(run?.table_enrichment_checked_at_utc || "");
      if (!Number.isFinite(checkedAt) || nowMs - checkedAt >= 15 * 60 * 1000) return true;
    }
  }
  return false;
}
export function surfacePoints(doc, runMs) {
  const rows = hourlyRows(doc, runMs);
  const points = [];
  if (!rows) return points;
  for (let lead = STEP; lead <= MAX_HOUR; lead += STEP) {
    const row = rows.get(lead) || {};
    const rain = [];
    for (let hour = lead - STEP + 1; hour <= lead; hour += 1) {
      rain.push(hourlyPrecipitation(rows.get(hour)));
    }
    // A missing hour means no 6 h total, never a partial one.
    const total = rain.includes(null) ? null : Math.round(rain.reduce((a, b) => a + b, 0) * 100) / 100;
    const temperature = row.temperature_2m ?? null;
    const wind = row.wind_speed_10m ?? null;
    if (temperature === null && wind === null && total === null) continue;
    points.push({
      forecast_hour: lead,
      valid_time_utc: iso(runMs + lead * HOUR_MS),
      temperature_2m_c: temperature,
      // AIGFS has no direct 2 m humidity: same pressure-level estimate as the table.
      humidity_2m_percent: row.relative_humidity_2m ??
        nearSurfaceHumidityFrom1000hPa(temperature, row.temperature_1000hPa, row.relative_humidity_1000hPa) ??
        nearSurfaceHumidityFrom1000hPa(temperature, row.temperature_925hPa, row.relative_humidity_925hPa),
      wind_speed_10m_kmh: wind,
      wind_direction_10m_deg: row.wind_direction_10m ?? null,
      precipitation_6h_mm: total,
      snowln_m: row.freezing_level_height ?? null,
    });
  }
  return points;
}

function saturationVapourPressure(tempC) {
  return 6.112 * Math.exp((17.67 * tempC) / (tempC + 243.5));
}

// AIGFS may publish near-surface humidity on pressure levels rather than as
// a direct 2 m field. When direct RH2m is absent, carry the nearest 1000 hPa
// moisture estimate down to the surface using its vapour pressure. This is
// explicitly tagged as a proxy; it is not misrepresented as a direct 2 m
// model output. AIFS and any AIGFS run with direct RH2m keep the exact field.
function interpolateHourlyValue(rows, forecastHour, field) {
  const exact = finite(rows?.get(forecastHour)?.[field]);
  if (exact !== null) return exact;
  let lower = null;
  let upper = null;
  // AIGFS may expose native six-hour values or sparse data at the
  // beginning of a cycle. At a missing three-hour midpoint, use values
  // bracketed by adjacent endpoints (±3 h), or the sole nearest valid
  // endpoint when only one side is available. These remain derived values,
  // never direct 2 m model output.
  for (let offset = 1; offset <= 3; offset += 1) {
    if (lower === null) {
      const value = finite(rows?.get(forecastHour - offset)?.[field]);
      if (value !== null) lower = { hour: forecastHour - offset, value };
    }
    if (upper === null) {
      const value = finite(rows?.get(forecastHour + offset)?.[field]);
      if (value !== null) upper = { hour: forecastHour + offset, value };
    }
    if (lower && upper) break;
  }
  if (!lower && !upper) return null;
  // A provider can omit one side of the first forecast interval. In that
  // case, use the nearest available model value within three hours rather
  // than leaving the F003 row blank. The caller records that the value is
  // derived; it is not labelled as a direct 2 m model field.
  if (!lower) return upper.value;
  if (!upper) return lower.value;
  const fraction = (forecastHour - lower.hour) / (upper.hour - lower.hour);
  return lower.value + (upper.value - lower.value) * fraction;
}

function nearSurfaceTemperatureFromPressureLevel(surfaceDoc, rows, row, forecastHour, level) {
  const tempField = "temperature_" + level + "hPa";
  const heightField = "geopotential_height_" + level + "hPa";
  const levelTemp = finite(row?.[tempField]) ?? interpolateHourlyValue(rows, forecastHour, tempField);
  if (levelTemp === null) return null;
  const surfaceElevation = finite(surfaceDoc?.elevation) ?? 40;
  const fallbackHeights = { 1000: 110, 925: 800 };
  const levelHeight = finite(row?.[heightField]) ??
    interpolateHourlyValue(rows, forecastHour, heightField) ??
    fallbackHeights[level];
  if (!Number.isFinite(levelHeight)) return null;
  // Standard lower-troposphere lapse-rate approximation: move the pressure
  // level temperature down to the model grid's surface elevation.
  const estimate = levelTemp + 0.0065 * (levelHeight - surfaceElevation);
  if (!Number.isFinite(estimate) || estimate < -80 || estimate > 60) return null;
  return Math.round(estimate * 10) / 10;
}

function nearSurfaceHumidityFrom1000hPa(surfaceTemp, levelTemp, levelRh) {
  const t2 = finite(surfaceTemp);
  const t1000 = finite(levelTemp);
  const rh1000 = finite(levelRh);
  if (t2 === null || t1000 === null || rh1000 === null ||
      t2 < -80 || t2 > 60 || t1000 < -80 || t1000 > 60 ||
      rh1000 < 1 || rh1000 > 100) return null;
  const vapourPressure = saturationVapourPressure(t1000) * rh1000 / 100;
  const estimate = 100 * vapourPressure / saturationVapourPressure(t2);
  if (!Number.isFinite(estimate)) return null;
  return Math.round(Math.max(1, Math.min(100, estimate)) * 10) / 10;
}

function wetBulbC(temperature, relativeHumidity) {
  const t = finite(temperature);
  const rh = finite(relativeHumidity);
  // Stull approximation is valid for typical near-surface/lower-troposphere
  // conditions (roughly -20..50 °C and 5..99% RH).
  if (t === null || rh === null || rh < 5 || rh > 100 || t < -20 || t > 50) return null;
  const r = Math.min(99, rh);
  const value =
    t * Math.atan(0.151977 * Math.sqrt(r + 8.313659)) +
    Math.atan(t + r) -
    Math.atan(r - 1.676331) +
    0.00391838 * Math.pow(r, 1.5) * Math.atan(0.023101 * r) -
    4.686035;
  return Number.isFinite(value) ? value : null;
}

function wetBulbSnowline(surfaceDoc, surfaceRow, upperRow) {
  const surfaceElevation = finite(surfaceDoc?.elevation);
  const profile = [];
  let usedDryBulbFallback = false;

  const surfaceWetBulb = wetBulbC(
    surfaceRow?.temperature_2m,
    surfaceRow?.relative_humidity_2m,
  );
  if (surfaceElevation !== null && surfaceWetBulb !== null) {
    profile.push({ height: surfaceElevation, wetBulb: surfaceWetBulb });
  }

  // Prefer the lower-troposphere profile at the same surface point when the
  // provider supplies it; otherwise continue with the upper-air profile used
  // for the table's T850/W850 columns.
  const levels = [
    { row: surfaceRow, level: 1000, fallbackHeight: 110 },
    { row: surfaceRow, level: 925, fallbackHeight: 800 },
    { row: surfaceRow, level: 850, fallbackHeight: 1500 },
    { row: surfaceRow, level: 700, fallbackHeight: 3000 },
    { row: surfaceRow, level: 600, fallbackHeight: 4200 },
    { row: surfaceRow, level: 500, fallbackHeight: 5600 },
    { row: upperRow, level: 850, fallbackHeight: 1500 },
    { row: upperRow, level: 700, fallbackHeight: 3000 },
    { row: upperRow, level: 600, fallbackHeight: 4200 },
    { row: upperRow, level: 500, fallbackHeight: 5600 },
    { row: upperRow, level: 400, fallbackHeight: 7200 },
  ];

  for (const item of levels) {
    const row = item.row || {};
    const temperature = finite(row["temperature_" + item.level + "hPa"]);
    if (temperature === null) continue;
    const humidity = finite(row["relative_humidity_" + item.level + "hPa"]);
    let value;
    if (humidity === null) {
      // Explicit dry-bulb fallback only when the provider omits RH.
      value = temperature;
      usedDryBulbFallback = true;
    } else {
      // Skip levels outside the Stull wet-bulb approximation's validity
      // range; do not silently relabel them as dry-bulb fallback levels.
      value = wetBulbC(temperature, humidity);
      if (value === null) continue;
    }
    const height = finite(row["geopotential_height_" + item.level + "hPa"]) ?? item.fallbackHeight;
    if (height !== null) profile.push({ height, wetBulb: value });
  }

  profile.sort((a, b) => a.height - b.height);
  if (!profile.length) return null;

  // Snowfall-limit height: interpolate the first upward crossing of 1.3 °C
  // wet-bulb temperature. If the whole near-surface column is colder, snow
  // reaches the ground (site elevation); if no crossing is found, leave blank.
  if (profile[0].wetBulb <= 1.3) {
    return {
      height: Math.round(profile[0].height),
      source: usedDryBulbFallback ? "temperature_profile_fallback" : "wet_bulb_profile",
    };
  }

  for (let i = 1; i < profile.length; i += 1) {
    const lower = profile[i - 1];
    const upper = profile[i];
    if (lower.wetBulb > 1.3 && upper.wetBulb <= 1.3 && upper.height > lower.height) {
      const fraction = (lower.wetBulb - 1.3) / (lower.wetBulb - upper.wetBulb);
      return {
        height: Math.round(lower.height + fraction * (upper.height - lower.height)),
        source: usedDryBulbFallback ? "temperature_profile_fallback" : "wet_bulb_profile",
      };
    }
  }
  return null;
}

export function tablePoints(surfaceDoc, upperDoc, runMs) {
  const rows = hourlyRows(surfaceDoc, runMs);
  const upper = hourlyRows(upperDoc, runMs);
  const points = [];
  if (!rows) return points;

  for (let lead = TABLE_STEP; lead <= TABLE_MAX_HOUR; lead += TABLE_STEP) {
    const row = rows.get(lead) || {};
    const upperRow = upper?.get(lead) || {};
    let total = null;
    // AIFS and AIGFS are natively six-hourly. Open-Meteo interpolates their
    // hourly precipitation series, but those interpolated hourly values do
    // not contain independent three-hour forecast information. Sum the full
    // six preceding hourly accumulations only at F006/F012/...; leave the
    // intervening F003/F009/... rows empty instead of splitting one six-hour
    // total into two fabricated three-hour amounts.
    if (lead % 6 === 0) {
      const rain = [];
      for (let hour = lead - 5; hour <= lead; hour += 1) {
        rain.push(hourlyPrecipitation(rows.get(hour)));
      }
      total = rain.includes(null)
        ? null
        : Math.round(rain.reduce((a, b) => a + b, 0) * 100) / 100;
    }

    // Preserve every requested 3-hour forecast step. If the provider has no
    // value for this valid time, render an explicit em dash instead of
    // collapsing the table to 59 rows and shifting the forecast sequence.

    // Use the model's direct snowfall-limit height for Snowln. If that
    // field is absent, use the model's direct 0 °C freezing-level height.
    // Both are altitudes above mean sea level in metres; no 850/500 hPa
    // extrapolation is substituted here.
    const profileSnowline = wetBulbSnowline(surfaceDoc, row, upperRow);
    const snowline = row.snowfall_height ?? row.freezing_level_height ?? profileSnowline?.height ?? null;
    const directTemperature = finite(row.temperature_2m);
    const interpolatedTemperature = directTemperature === null
      ? interpolateHourlyValue(rows, lead, "temperature_2m")
      : null;
    let pressureLevelTemperature = null;
    let pressureLevelTemperatureSource = null;
    if (directTemperature === null && interpolatedTemperature === null) {
      // If the first AIGFS forecast hour has no surface-temperature values
      // on either side, estimate it from the nearest available pressure
      // level, correcting for the height difference to the model surface.
      for (const level of [1000, 925]) {
        const candidate = nearSurfaceTemperatureFromPressureLevel(surfaceDoc, rows, row, lead, level);
        if (candidate !== null) {
          pressureLevelTemperature = candidate;
          pressureLevelTemperatureSource = level + "hPa_near_surface_estimate";
          break;
        }
      }
    }
    const temperature2m = directTemperature ?? interpolatedTemperature ?? pressureLevelTemperature;
    const directHumidity = finite(row.relative_humidity_2m);
    let estimatedHumidity = null;
    let estimatedHumiditySource = null;
    if (directHumidity === null) {
      // 1000 hPa is the closest standard level to the Istanbul surface.
      // If it is absent at an individual AIGFS lead, fall back to 925 hPa
      // instead of leaving a single isolated RH.2m / Wet-bulb gap.
      for (const level of [1000, 925]) {
        const levelTemp = finite(row["temperature_" + level + "hPa"]) ??
          interpolateHourlyValue(rows, lead, "temperature_" + level + "hPa");
        const levelHumidity = finite(row["relative_humidity_" + level + "hPa"]) ??
          interpolateHourlyValue(rows, lead, "relative_humidity_" + level + "hPa");
        const candidate = nearSurfaceHumidityFrom1000hPa(
          temperature2m,
          levelTemp,
          levelHumidity,
        );
        if (candidate !== null) {
          estimatedHumidity = candidate;
          estimatedHumiditySource = level + "hPa_near_surface_estimate";
          break;
        }
      }
    }
    const humidity = directHumidity ?? estimatedHumidity;

    points.push({
      forecast_hour: lead,
      valid_time_utc: iso(runMs + lead * HOUR_MS),
      temperature_2m_c: temperature2m,
      temperature_2m_source: directTemperature !== null
        ? "direct_2m"
        : (interpolatedTemperature !== null
          ? "adjacent_hour_estimate"
          : pressureLevelTemperatureSource),
      humidity_2m_percent: humidity,
      humidity_2m_source: directHumidity !== null
        ? "direct_2m"
        : estimatedHumiditySource,
      wind_speed_10m_kmh: row.wind_speed_10m ?? null,
      wind_direction_10m_deg: row.wind_direction_10m ?? null,
      precipitation_6h_mm: total,
      precipitation_interval_hours: 6,
      temperature_500hpa_c: upperRow.temperature_500hPa ?? null,
      temperature_850hpa_c: upperRow.temperature_850hPa ?? null,
      wind_speed_850hpa_kmh: upperRow.wind_speed_850hPa ?? null,
      wind_direction_850hpa_deg: upperRow.wind_direction_850hPa ?? null,
      snowln_m: snowline,
      snowln_source: row.snowfall_height != null
        ? "snowfall_height"
        : (row.freezing_level_height != null
          ? "freezing_level_height"
          : (profileSnowline?.source ?? null)),
    });
  }
  return points;
}

export function upperPoints(doc, runMs) {
  const rows = hourlyRows(doc, runMs);
  const points = [];
  if (!rows) return points;
  for (let lead = STEP; lead <= MAX_HOUR; lead += STEP) {
    const row = rows.get(lead) || {};
    const height = row.geopotential_height_500hPa ?? null;
    const temperature500 = row.temperature_500hPa ?? null;
    const temperature850 = row.temperature_850hPa ?? null;
    if (height === null && temperature500 === null && temperature850 === null) continue;
    points.push({
      forecast_hour: lead,
      valid_time_utc: iso(runMs + lead * HOUR_MS),
      geopotential_height_500hpa_m: height,
      temperature_500hpa_c: temperature500,
      temperature_850hpa_c: temperature850,
      wind_speed_850hpa_kmh: row.wind_speed_850hPa ?? null,
    });
  }
  return points;
}

export function completeSeries(points, fields) {
  // The homepage and Telegram comparison reports are F180 products.
  // Do not wait for the optional F240 tail before archiving a usable cycle.
  return fields.every(field =>
    points.some(point => point.forecast_hour === TABLE_MAX_HOUR && point[field] !== null));
}

export function aiCycleReadyAtF180(run) {
  const rows = Array.isArray(run?.forecast_3_hourly) ? run.forecast_3_hourly : [];
  if (rows.length !== 60 ||
      Number(rows[0]?.forecast_hour) !== 3 ||
      Number(rows.at(-1)?.forecast_hour) !== TABLE_MAX_HOUR) return false;
  const endpoint = rows.find(point => Number(point?.forecast_hour) === TABLE_MAX_HOUR);
  const required = [
    "temperature_2m_c",
    "temperature_850hpa_c",
    "precipitation_6h_mm",
    "wind_speed_10m_kmh",
  ];
  return required.every(field =>
    typeof endpoint?.[field] === "number" && Number.isFinite(endpoint[field]));
}

export function reachesMaxHour(run, model) {
  return (run?.forecast_6_hourly || []).some(point =>
    point.forecast_hour === AI_MODELS[model].maxHour && point.temperature_2m_c !== null);
}

class NotReady extends Error {}

async function getJson(fetcher, url) {
  const response = await fetcher(url, {
    headers: { "User-Agent": "Istanbul-Havasi/1.0 model comparison" },
    signal: AbortSignal.timeout(20000),
  });
  if (response.status === 400 || response.status === 404) throw new NotReady("cycle not published");
  if (!response.ok) throw new Error("Open-Meteo HTTP " + response.status);
  return response.json();
}

async function fetchCycle(fetcher, model, runMs, location = AI_LOCATIONS.istanbul) {
  const [surfaceDoc, upperDoc] = await Promise.all([
    getJson(fetcher, requestUrl(model, runMs, location.surfacePoint, SURFACE_HOURLY)),
    getJson(fetcher, requestUrl(model, runMs, location.upperPoint, UPPER_HOURLY)),
  ]);
  const surface = surfacePoints(surfaceDoc, runMs);
  if (!completeSeries(surface, ["temperature_2m_c", "wind_speed_10m_kmh", "precipitation_6h_mm"])) {
    throw new NotReady("surface series does not reach F+180");
  }
  const upper = upperPoints(upperDoc, runMs);
  if (!completeSeries(upper, ["geopotential_height_500hpa_m", "temperature_500hpa_c", "temperature_850hpa_c"])) {
    throw new NotReady("upper-air series does not reach F+180");
  }
  const table = tablePoints(surfaceDoc, upperDoc, runMs);
  return {
    run_id_utc: iso(runMs),
    forecast_6_hourly: surface,
    forecast_3_hourly: table,
    table_enrichment_checked_at_utc: iso(Date.now()),
    radiosonde_forecast_6_hourly: upper,
  };
}

// Response shaping. ?runs=N keeps the newest N cycles and ?table=0 drops the
// 3-hour table rows, so each page downloads only what it draws.
export function viewAiRuns(doc, { runs = null, table = true } = {}) {
  const limit = Number(runs);
  const trim = Number.isInteger(limit) && limit > 0;
  if (!trim && table) return doc;
  const models = {};
  for (const [name, model] of Object.entries(doc.models || {})) {
    let list = model.runs || []; // stored oldest first
    if (trim) list = list.slice(-limit);
    if (!table) list = list.map(({ forecast_3_hourly, ...rest }) => rest);
    models[name] = { ...model, runs: list };
  }
  return { ...doc, models };
}

// A forced rebuild (deploy verification) is ignored if one has just run, so the
// public query parameter cannot be used to hammer the provider.
export const FORCE_COOLDOWN_MS = 120000;
export function aiForceAllowed(doc, nowMs = Date.now()) {
  const checkedAt = Date.parse(doc?.checked_at_utc || "");
  return !Number.isFinite(checkedAt) || nowMs - checkedAt >= FORCE_COOLDOWN_MS;
}

export async function readAiRuns(env, locationName = "istanbul") {
  const location = AI_LOCATIONS[locationName] || AI_LOCATIONS.istanbul;
  const object = await env.ECMWF_ARCHIVE?.get(location.key);
  if (!object) return null;
  const doc = await object.json();
  const matchesPoint = Math.abs(Number(doc?.location?.latitude) - location.latitude) < 1e-8 &&
    Math.abs(Number(doc?.location?.longitude) - location.longitude) < 1e-8;
  if (!matchesPoint) return null;

  // A Köy v1 archive can be read without changing its already-correct point.
  // Istanbul's old v1 point is different, so it is rejected and rebuilt.
  if (doc?.schema === AI_RUNS_SCHEMA) return doc;
  if (locationName === "koy" && doc?.schema === "istanbul-ai-model-runs.v1") {
    return { ...doc, schema: AI_RUNS_SCHEMA };
  }
  return null;
}

export async function refreshAiRuns(env, nowMs = Date.now(), fetcher = fetch, options = {}) {
  if (!env.ECMWF_ARCHIVE) return null;
  const locationName = options?.location === "koy" ? "koy" : "istanbul";
  const location = AI_LOCATIONS[locationName];
  const previous = await readAiRuns(env, locationName);
  const forceTableEnrichment = options?.forceTableEnrichment === true;
  const cycles = candidateCycles(nowMs);
  const selectedModels = Array.isArray(options?.models) ? new Set(options.models) : null;
  const models = { ...(previous?.models || {}) };
  let added = 0;
  for (const [model, meta] of Object.entries(AI_MODELS)) {
    if (selectedModels && !selectedModels.has(model)) continue;
    const kept = new Map((previous?.models?.[model]?.runs || []).map(run => [run.run_id_utc, run]));
    let attempts = 0;
    let addedForModel = 0;
    let lastError = null;
    // A point/schema migration starts with an empty matching archive. Fill the
    // four cycles the homepage displays in one bootstrap pass; after that,
    // keep the steady-state one-new-cycle-per-cron behaviour.
    const bootstrapCycleTarget = previous ? 1 : 4;
    for (const runMs of cycles) {
      if (kept.has(iso(runMs))) continue;
      if (attempts >= MAX_ATTEMPTS) break;
      attempts += 1;
      try {
        kept.set(iso(runMs), {
          ...await fetchCycle(fetcher, model, runMs, location),
          horizon_checked_at_utc: iso(nowMs), // just fetched: no tail retry yet
        });
        added += 1;
        addedForModel += 1;
        if (addedForModel >= bootstrapCycleTarget) break;
      } catch (error) {
        if (error instanceof NotReady) continue;
        lastError = String(error?.message || error).slice(0, 200);
        break; // provider trouble: stop and retry on the next tick
      }
    }
    const orderedRuns = [...kept.values()]
      .sort((a, b) => Date.parse(b.run_id_utc) - Date.parse(a.run_id_utc));
    // Backfill the richer 3-hour table payload for the newest four stored
    // cycles. Existing 6-hour chart data remains untouched.
    for (const run of orderedRuns.slice(0, 4)) {
      if (hasUsableTableFields(run.forecast_3_hourly)) continue;
      const checkedAt = Date.parse(run.table_enrichment_checked_at_utc || "");
      const hasLegacySplitRain = Array.isArray(run.forecast_3_hourly) &&
        run.forecast_3_hourly.some(point => finite(point?.precipitation_3h_mm) !== null) &&
        !run.forecast_3_hourly.some(point => finite(point?.precipitation_6h_mm) !== null);
      if (!forceTableEnrichment && !hasLegacySplitRain &&
          Number.isFinite(checkedAt) && nowMs - checkedAt < 15 * 60 * 1000) continue;
      try {
        const runMs = Date.parse(run.run_id_utc);
        const [tableDoc, upperDoc] = await Promise.all([
          getJson(fetcher, requestUrl(model, runMs, location.surfacePoint, SURFACE_HOURLY)),
          getJson(fetcher, requestUrl(model, runMs, location.upperPoint, UPPER_HOURLY)),
        ]);
        run.forecast_3_hourly = tablePoints(tableDoc, upperDoc, runMs);
        run.table_enrichment_checked_at_utc = iso(nowMs);
      } catch (error) {
        run.table_enrichment_checked_at_utc = iso(nowMs);
        lastError = String(error?.message || error).slice(0, 200);
      }
    }
    // Cycles stored with a shorter horizon (older F240 archives, or fetched
    // while the provider was still publishing) get their tail filled in.
    for (const run of orderedRuns.slice(0, 2)) {
      if (reachesMaxHour(run, model)) continue;
      const checkedAt = Date.parse(run.horizon_checked_at_utc || "");
      if (Number.isFinite(checkedAt) && nowMs - checkedAt < 15 * 60 * 1000) continue;
      run.horizon_checked_at_utc = iso(nowMs);
      try { // one cycle per model per tick
        const fresh = await fetchCycle(fetcher, model, Date.parse(run.run_id_utc), location);
        // Never replace a series with a shorter one.
        for (const key of ["forecast_6_hourly", "radiosonde_forecast_6_hourly"]) {
          if (fresh[key].length >= (run[key]?.length || 0)) run[key] = fresh[key];
        }
      } catch (error) {
        if (!(error instanceof NotReady)) lastError = String(error?.message || error).slice(0, 200);
      }
      break;
    }
    models[model] = {
      label: meta.label,
      provider_model_id: meta.id,
      last_error: lastError,
      runs: orderedRuns
        .sort((a, b) => Date.parse(a.run_id_utc) - Date.parse(b.run_id_utc))
        .slice(-KEEP_RUNS),
    };
  }
  const doc = {
    schema: AI_RUNS_SCHEMA,
    location: {
      name: location.name,
      latitude: location.latitude,
      longitude: location.longitude,
    },
    checked_at_utc: iso(Math.floor(nowMs / 1000) * 1000),
    generated_at_utc: added || !previous
      ? iso(Math.floor(nowMs / 1000) * 1000) : previous.generated_at_utc,
    attribution: { provider: "Open-Meteo Single Runs API", url: "https://open-meteo.com/", licence: "CC BY 4.0" },
    models,
  };
  await env.ECMWF_ARCHIVE.put(location.key, JSON.stringify(doc), {
    httpMetadata: { contentType: "application/json; charset=utf-8" },
  });
  return { added };
}

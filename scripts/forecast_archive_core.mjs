// Kalıcı tahmin–gerçekleşen arşivi: saf işlevler (ağ ve dosya yok).
//
// Aylık belge:
//   observations["2026-12-25T00"] = { tmp2m, rain6h, wind10m, tmp850mb, hgt500mb }   gerçekleşen (UTC saat)
//   forecasts.gfs["2026-12-25T00"] = { tmp2m: [F6, F12, …], …, tmp850mb: [F24, F48, …], … }   çalışma başına
// Yazılan değer değiştirilmez ve silinmez; yalnızca boş yerler dolar.
export const SCHEMA = "istanbul-forecast-archive.v1";
export const MODELS = ["ecmwf", "aifs", "gfs", "aigfs"];
export const MAX_LEAD = 384;
export const SURFACE = { tmp2m: "temperature_2m_c", wind10m: "wind_speed_10m_kmh", rain6h: "precipitation_6h_mm" };
export const UPPER = { tmp850mb: "temperature_850hpa_c", hgt500mb: "geopotential_height_500hpa_m" };
export const stepOf = variable => (variable in UPPER ? 24 : 6);
const HOUR = 3600000;
const STATION_MATCH = 20 * 60000;
const WIND_WINDOW = 30 * 60000;

export const finite = value => {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};
const round = (value, digits) => value === null ? null : Number(value.toFixed(digits));
const DIGITS = { tmp2m: 1, wind10m: 1, rain6h: 2, tmp850mb: 1, hgt500mb: 0 };
export const stamp = ms => new Date(ms).toISOString().slice(0, 13);
export const stampMs = key => Date.parse(key + ":00:00Z");

// Modeller yağışı 3 ya da 6 saatlik toplam verir; hepsi 6 saatlik toplama çevrilir.
export function rainSixHours(points, lead) {
  let total = 0, covered = 0;
  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i].lead > lead) continue;
    if (points[i].lead <= lead - 6) break;
    const value = finite(points[i].point.precipitation_6h_mm);
    const interval = finite(points[i].point.precipitation_interval_hours) ??
      points[i].lead - (i > 0 ? points[i - 1].lead : 0);
    if (value === null) return null;
    total += value;
    covered += interval;
  }
  return covered === 6 ? total : null;
}
export const leadPoints = list => (Array.isArray(list) ? list : [])
  .map(point => ({ lead: finite(point?.forecast_hour), point }))
  .filter(item => item.lead !== null && item.lead > 0 && item.lead <= MAX_LEAD)
  .sort((a, b) => a.lead - b.lead);

const trimmed = values => {
  let end = values.length;
  while (end && values[end - 1] === null) end--;
  return values.slice(0, end);
};

// Bir model çalışması → değişken başına vade dizisi. Model nerede bitiyorsa dizi de orada biter.
export function compactRun(run) {
  const points = leadPoints(run?.forecast_6_hourly);
  const byLead = new Map(points.map(item => [item.lead, item.point]));
  const upper = new Map(leadPoints(run?.radiosonde_forecast_6_hourly).map(item => [item.lead, item.point]));
  const result = {};
  for (const [variable, field] of Object.entries(SURFACE)) {
    const values = [];
    for (let lead = 6; lead <= MAX_LEAD; lead += 6) {
      values.push(round(variable === "rain6h" ? rainSixHours(points, lead) : finite(byLead.get(lead)?.[field]), DIGITS[variable]));
    }
    result[variable] = trimmed(values);
  }
  for (const [variable, field] of Object.entries(UPPER)) {
    const values = [];
    for (let lead = 24; lead <= MAX_LEAD; lead += 24) {
      values.push(round(finite(upper.get(lead)?.[field]) ?? finite(byLead.get(lead)?.[field]), DIGITS[variable]));
    }
    result[variable] = trimmed(values);
  }
  return Object.fromEntries(Object.entries(result).filter(([, values]) => values.length));
}

// İstasyon arşivi → her 6 saatte bir gerçekleşen değer. Penceresi kapanmamış saat yazılmaz.
export function stationObservations(samples, now) {
  const byTime = new Map();
  for (const sample of Array.isArray(samples) ? samples : []) {
    const time = Date.parse(sample?.observed_at_utc || "");
    if (Number.isFinite(time) && time <= now) byTime.set(time, sample);
  }
  const slots = new Map();
  for (const [time, sample] of byTime) {
    const target = Math.round(time / (6 * HOUR)) * 6 * HOUR;
    const gap = Math.abs(time - target);
    if (gap > WIND_WINDOW || target + WIND_WINDOW > now) continue;
    if (!slots.has(target)) slots.set(target, { wind: [], tmp2m: null, rain6h: null, tGap: Infinity, rGap: Infinity });
    const slot = slots.get(target);
    // Tek rüzgâr okuması çok oynaktır: ±30 dakikanın ortalaması alınır.
    const wind = finite(sample.wind_speed_kmh);
    if (wind !== null) slot.wind.push(wind);
    if (gap > STATION_MATCH) continue;
    const temperature = finite(sample.temperature_c), rain = finite(sample.rain_6h_mm);
    if (temperature !== null && gap < slot.tGap) { slot.tmp2m = temperature; slot.tGap = gap; }
    if (rain !== null && gap < slot.rGap) { slot.rain6h = rain; slot.rGap = gap; }
  }
  const result = {};
  for (const [target, slot] of slots) {
    const wind = slot.wind.length ? slot.wind.reduce((a, b) => a + b, 0) / slot.wind.length : null;
    const values = { tmp2m: round(slot.tmp2m, 1), rain6h: round(slot.rain6h, 2), wind10m: round(wind, 1) };
    const known = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null));
    if (Object.keys(known).length) result[stamp(target)] = known;
  }
  return result;
}

export function sondeObservations(soundings) {
  const result = {};
  for (const sounding of Array.isArray(soundings) ? soundings : []) {
    const time = Date.parse(sounding?.nominal_time_utc || "");
    if (!Number.isFinite(time) || ![0, 12].includes(new Date(time).getUTCHours())) continue;
    const values = {};
    for (const variable of Object.keys(UPPER)) {
      const value = round(finite(sounding.levels?.[variable]?.value), DIGITS[variable]);
      if (value !== null) values[variable] = value;
    }
    if (Object.keys(values).length) result[stamp(time)] = values;
  }
  return result;
}

// Nisan 2026'dan beri biriken eski eşleşmeler (…-score-backfill.json) → aynı biçim.
export function fromPairs(pairs) {
  const observations = {}, forecasts = {};
  for (const [model, variables] of Object.entries(pairs || {})) {
    if (!MODELS.includes(model)) continue;
    for (const variable of Object.keys(UPPER)) {
      for (const [lead, list] of Object.entries(variables?.[variable] || {})) {
        for (const pair of list) {
          const id = /(\d{4})(\d{2})(\d{2})(\d{2})$/.exec(String(pair?.referenceRun || ""));
          const forecast = finite(pair?.forecast), actual = finite(pair?.reference);
          if (!id || forecast === null || actual === null) continue;
          const valid = Date.parse(`${id[1]}-${id[2]}-${id[3]}T${id[4]}:00:00Z`);
          (observations[stamp(valid)] ||= {})[variable] ??= round(actual, DIGITS[variable]);
          const run = (forecasts[model] ||= {})[stamp(valid - Number(lead) * HOUR)] ||= {};
          const values = run[variable] ||= [];
          const index = Number(lead) / 24 - 1;
          while (values.length <= index) values.push(null);
          values[index] ??= round(forecast, DIGITS[variable]);
        }
      }
    }
  }
  return { observations, forecasts };
}

const monthOf = key => key.slice(0, 7);
function month(archive, key) {
  return archive[monthOf(key)] ||= { schema: SCHEMA, month: monthOf(key), observations: {}, forecasts: {} };
}
// Yalnızca ekler: dolu bir değer ne değişir ne silinir.
export function addObservations(archive, observations) {
  let added = 0;
  for (const [key, values] of Object.entries(observations)) {
    const target = month(archive, key).observations[key] ||= {};
    for (const [variable, value] of Object.entries(values)) {
      if (finite(target[variable]) === null && finite(value) !== null) { target[variable] = value; added++; }
    }
  }
  return added;
}
export function addForecast(archive, model, key, values) {
  let added = 0;
  if (!Object.keys(values).length) return added;
  const target = (month(archive, key).forecasts[model] ||= {})[key] ||= {};
  for (const [variable, list] of Object.entries(values)) {
    const stored = target[variable] ||= [];
    list.forEach((value, index) => {
      while (stored.length <= index) stored.push(null);
      if (stored[index] === null && value !== null) { stored[index] = value; added++; }
    });
  }
  return added;
}
export function counts(archive) {
  let observations = 0, forecasts = 0;
  for (const doc of Object.values(archive)) {
    for (const values of Object.values(doc.observations)) observations += Object.keys(values).length;
    for (const runs of Object.values(doc.forecasts)) for (const run of Object.values(runs)) {
      for (const list of Object.values(run)) forecasts += list.filter(value => value !== null).length;
    }
  }
  return { observations, forecasts };
}
const sorted = object => Object.fromEntries(Object.keys(object).sort().map(key => [key, object[key]]));
// Satır başına bir kayıt: git yalnızca değişen satırı saklar.
export function serialize(doc) {
  const lines = object => Object.entries(sorted(object)).map(([key, value]) => JSON.stringify(key) + ":" + JSON.stringify(value)).join(",\n");
  return `{"schema":"${SCHEMA}","month":"${doc.month}",\n"observations":{\n${lines(doc.observations)}\n},\n"forecasts":{\n` +
    MODELS.filter(model => doc.forecasts[model]).map(model => `"${model}":{\n${lines(doc.forecasts[model])}\n}`).join(",\n") + "\n}}\n";
}

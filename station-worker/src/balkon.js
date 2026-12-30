// Balkon istasyonu: türetilmiş (derived) istasyon.
//  - Sıcaklık, nem, yaş termometre ve hissedilen: balkondaki Tuya sensöründen.
//  - Basınç: evdeki telefonun barometresinden (MGM'ye göre ayarlı); telefon yoksa/eskiyse MGM Eyüpsultan.
//  - Rüzgâr, yağış ve diğer her şey: MGM Eyüpsultan (18101) istasyonundan.
//
// Bilerek STATION_DEFS/collectAll dışında tutulur ve hiçbir şey yazmaz; yalnızca
// okuma anında, zaten toplanmış iki kaynağı birleştirir. Böylece MGM/ENKA toplaması
// ve deploy doğrulamaları Balkon'dan etkilenmez.

export const BALKON_STATION_ID = "BALKON-NOVATO-SHT40";
export const BALKON_STATION_NAME = "Balkon";
// home-sensor.js LIVE_MAX_AGE_MINUTES ile aynı: değer değişmezse iki bildirim arası ~131 dk olabilir.
const SENSOR_CARRY_FORWARD_MS = 150 * 60 * 1000;
// Telefon 30 dakikada bir gönderir; en az iki gönderim kaçınca bayat sayılır.
const PHONE_PRESSURE_CARRY_FORWARD_MS = 75 * 60 * 1000;
export const BALKON_PHONE_PRESSURE_SOURCE = "Telefon barometresi (MGM Eyüpsultan'a göre ayarlı)";

const num = value => (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) ? null : Number(value);

// Geçmiş: her Eyüpsultan örneği için, o ana kadarki son sensör ölçümünü kullan
// (sensör değişim olunca bildirir; iki bildirim arası değer sabit kabul edilir).
export function buildBalkonHistory(eyupRows, homeSamples, { feelsLike, pressureSamples } = {}) {
  const home = (homeSamples || [])
    .map(s => ({ t: Date.parse(s.observed_at_utc || ""), temp: num(s.temperature_c), hum: num(s.humidity_percent) }))
    .filter(s => Number.isFinite(s.t) && s.temp !== null && s.hum !== null)
    .sort((a, b) => a.t - b.t);
  const phone = (pressureSamples || [])
    .map(s => ({ t: Date.parse(s.observed_at_utc || ""), p: num(s.msl_hpa) }))
    .filter(s => Number.isFinite(s.t) && s.p !== null && s.p >= 900 && s.p <= 1100)
    .sort((a, b) => a.t - b.t);
  let phoneIndex = -1;
  const rows = [...(eyupRows || [])].sort((a, b) =>
    Date.parse(a.observed_at_utc || a.fetched_at_utc || "") - Date.parse(b.observed_at_utc || b.fetched_at_utc || ""));
  let index = -1;
  return rows.map(row => {
    const t = Date.parse(row.observed_at_utc || row.fetched_at_utc || "");
    while (index + 1 < home.length && home[index + 1].t <= t) index += 1;
    const sample = index >= 0 && Number.isFinite(t) && t - home[index].t <= SENSOR_CARRY_FORWARD_MS ? home[index] : null;
    while (phoneIndex + 1 < phone.length && phone[phoneIndex + 1].t <= t) phoneIndex += 1;
    const phoneSample = phoneIndex >= 0 && Number.isFinite(t) && t - phone[phoneIndex].t <= PHONE_PRESSURE_CARRY_FORWARD_MS
      ? phone[phoneIndex] : null;
    const temperature = sample ? sample.temp : null;
    const humidity = sample ? sample.hum : null;
    return {
      ...row,
      station_id: BALKON_STATION_ID,
      station_name: BALKON_STATION_NAME,
      temperature_c: temperature,
      humidity_percent: humidity,
      ...(phoneSample ? { pressure_hpa: phoneSample.p, pressure_source: "phone" } : {}),
      feels_like_c: sample && typeof feelsLike === "function"
        ? feelsLike(temperature, humidity, num(row.wind_speed_kmh)) : null
    };
  });
}

export function buildBalkonCurrent(eyupRow, home, { feelsLike, feelsRange = null, phonePressure = null } = {}) {
  if (!eyupRow || !home || home.configured === false || home.has_data !== true) return null;
  const temperature = num(home.temperature_c);
  const humidity = num(home.humidity_percent);
  if (temperature === null || humidity === null) return null;
  const wind = num(eyupRow.wind_speed_10m_kmh);
  const live = home.status === "live";
  // Telefon basıncı yalnızca güncel ve ayarlıysa kullanılır; değilse MGM Eyüpsultan basıncı aynen kalır.
  const phoneOk = Boolean(phonePressure && phonePressure.has_data === true && phonePressure.status === "live" &&
    num(phonePressure.msl_hpa) !== null && num(phonePressure.msl_hpa) >= 900 && num(phonePressure.msl_hpa) <= 1100);
  const phoneMsl = phoneOk ? Math.round(num(phonePressure.msl_hpa) * 10) / 10 : null;
  const pressureFields = phoneOk ? {
    pressure_hpa: phoneMsl,
    station_pressure_hpa: phoneMsl,
    actual_station_pressure_hpa: phoneMsl,
    pressure_source: "phone",
    pressure_source_label: BALKON_PHONE_PRESSURE_SOURCE,
    phone_pressure_observed_at_utc: phonePressure.observed_at_utc || null,
    phone_pressure_age_minutes: phonePressure.age_minutes ?? null,
    phone_pressure_raw_hpa: num(phonePressure.raw_hpa),
    phone_pressure_offset_hpa: num(phonePressure.offset_hpa),
    mgm_pressure_hpa: num(eyupRow.pressure_hpa ?? eyupRow.actual_station_pressure_hpa ?? eyupRow.station_pressure_hpa)
  } : { pressure_source: "mgm" };
  return {
    ...eyupRow,
    station_id: BALKON_STATION_ID,
    station_name: BALKON_STATION_NAME,
    ...pressureFields,
    source: phoneOk
      ? "Balkon sensörü (sıcaklık, nem) · Telefon barometresi (basınç) · MGM Eyüpsultan 18101 (diğer veriler)"
      : "Balkon sensörü (sıcaklık, nem) · MGM Eyüpsultan 18101 (diğer veriler)",
    observation_method: "home-sensor-tuya",
    observed_at_utc: home.observed_at_utc,
    fetched_at_utc: home.fetched_at_utc,
    age_minutes: home.age_minutes,
    status: live ? "live" : "stale",
    is_stale: !live,
    temperature_2m_c: temperature,
    humidity_percent: humidity,
    wet_bulb_c: num(home.wet_bulb_c),
    feels_like_c: typeof feelsLike === "function" ? feelsLike(temperature, humidity, wind) : null,
    feels_like_24h_min_c: feelsRange ? feelsRange.min : null,
    feels_like_24h_max_c: feelsRange ? feelsRange.max : null,
    sensor_battery_percent: home.battery_percent ?? null,
    sensor_battery_state: home.battery_state ?? null,
    companion_station: "MGM Eyüpsultan 18101",
    companion_observed_at_utc: eyupRow.observed_at_utc || null,
    companion_status: eyupRow.status || null
  };
}

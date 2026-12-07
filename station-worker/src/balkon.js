// Balkon istasyonu: türetilmiş (derived) istasyon.
//  - Sıcaklık, nem, yaş termometre ve hissedilen: balkondaki Tuya sensöründen.
//  - Rüzgâr, basınç, yağış ve diğer her şey: MGM Eyüpsultan (18101) istasyonundan.
//
// Bilerek STATION_DEFS/collectAll dışında tutulur ve hiçbir şey yazmaz; yalnızca
// okuma anında, zaten toplanmış iki kaynağı birleştirir. Böylece MGM/ENKA toplaması
// ve deploy doğrulamaları Balkon'dan etkilenmez.

export const BALKON_STATION_ID = "BALKON-NOVATO-SHT40";
export const BALKON_STATION_NAME = "Balkon";
const SENSOR_CARRY_FORWARD_MS = 90 * 60 * 1000;

const num = value => (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) ? null : Number(value);

// Geçmiş: her Eyüpsultan örneği için, o ana kadarki son sensör ölçümünü kullan
// (sensör değişim olunca bildirir; iki bildirim arası değer sabit kabul edilir).
export function buildBalkonHistory(eyupRows, homeSamples, { feelsLike } = {}) {
  const home = (homeSamples || [])
    .map(s => ({ t: Date.parse(s.observed_at_utc || ""), temp: num(s.temperature_c), hum: num(s.humidity_percent) }))
    .filter(s => Number.isFinite(s.t) && s.temp !== null && s.hum !== null)
    .sort((a, b) => a.t - b.t);
  const rows = [...(eyupRows || [])].sort((a, b) =>
    Date.parse(a.observed_at_utc || a.fetched_at_utc || "") - Date.parse(b.observed_at_utc || b.fetched_at_utc || ""));
  let index = -1;
  return rows.map(row => {
    const t = Date.parse(row.observed_at_utc || row.fetched_at_utc || "");
    while (index + 1 < home.length && home[index + 1].t <= t) index += 1;
    const sample = index >= 0 && Number.isFinite(t) && t - home[index].t <= SENSOR_CARRY_FORWARD_MS ? home[index] : null;
    const temperature = sample ? sample.temp : null;
    const humidity = sample ? sample.hum : null;
    return {
      ...row,
      station_id: BALKON_STATION_ID,
      station_name: BALKON_STATION_NAME,
      temperature_c: temperature,
      humidity_percent: humidity,
      feels_like_c: sample && typeof feelsLike === "function"
        ? feelsLike(temperature, humidity, num(row.wind_speed_kmh)) : null
    };
  });
}

export function buildBalkonCurrent(eyupRow, home, { feelsLike, feelsRange = null } = {}) {
  if (!eyupRow || !home || home.configured === false || home.has_data !== true) return null;
  const temperature = num(home.temperature_c);
  const humidity = num(home.humidity_percent);
  if (temperature === null || humidity === null) return null;
  const wind = num(eyupRow.wind_speed_10m_kmh);
  const live = home.status === "live";
  return {
    ...eyupRow,
    station_id: BALKON_STATION_ID,
    station_name: BALKON_STATION_NAME,
    source: "Balkon sensörü (sıcaklık, nem) · MGM Eyüpsultan 18101 (diğer veriler)",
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

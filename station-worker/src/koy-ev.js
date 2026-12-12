// Köy Ev sanal istasyonu: MGM Çanakçı ölçümünden Köy Ev rakımına (363 m) düzeltilmiş anlık değerler.
// site/koy.js içindeki buildVirtualHomeObservation ile aynı hesap (6,5 K/km düşüş oranı);
// scripts/test_home_bot.mjs iki hesabın aynı sonucu verdiğini denetler.
export const KOY_EV_ELEVATION_M = 363;
export const KOY_MGM_ELEVATION_M = 146;
const DELTA_M = KOY_EV_ELEVATION_M - KOY_MGM_ELEVATION_M;
const LAPSE_K_PER_KM = 6.5;
export const KOY_EV_TEMP_CORRECTION_C = DELTA_M / 1000 * LAPSE_K_PER_KM;

function num(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function buildKoyEvObservation(source, feelsLike) {
  if (!source) return null;
  const t = num(source.temperature_2m_c);
  const rh = num(source.humidity_percent);
  const wind = num(source.wind_speed_10m_kmh);
  if (t === null) return null;
  const correctedT = Number((t - KOY_EV_TEMP_CORRECTION_C).toFixed(1));
  const p = num(source.pressure_hpa == null ? (source.station_pressure_hpa == null ? source.actual_station_pressure_hpa : source.station_pressure_hpa) : source.pressure_hpa);
  let correctedP = null;
  if (p !== null) {
    const tk = t + 273.15, tev = correctedT + 273.15, L = LAPSE_K_PER_KM / 1000;
    correctedP = Number((p * Math.pow(tev / tk, 9.80665 / (287.05 * L))).toFixed(1));
  }
  return {
    ...source,
    station_id: "KOY-EV-363M",
    station_name: "Köy Ev",
    elevation_m: KOY_EV_ELEVATION_M,
    source_station_name: "Çanakçı",
    virtual_station: true,
    temperature_2m_c: correctedT,
    pressure_hpa: correctedP,
    station_pressure_hpa: correctedP,
    actual_station_pressure_hpa: correctedP,
    feels_like_c: typeof feelsLike === "function" ? feelsLike(correctedT, rh, wind) : null
  };
}

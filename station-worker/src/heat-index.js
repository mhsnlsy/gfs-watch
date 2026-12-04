// NWS heat index procedure (Steadman simple formula, Rothfusz regression above 80 F).
// It returns a value at every temperature so the history chart always has a line;
// in cool weather it is close to the air temperature, in heat it is the familiar heat index.
export function heatIndexC(temperatureC, humidityPercent) {
  if (!Number.isFinite(temperatureC) || !Number.isFinite(humidityPercent)) return null;
  const t = temperatureC * 9 / 5 + 32;
  const rh = Math.max(0, Math.min(100, humidityPercent));
  let hi = 0.5 * (t + 61 + (t - 68) * 1.2 + rh * 0.094);
  if ((hi + t) / 2 >= 80) {
    hi = -42.379 + 2.04901523 * t + 10.14333127 * rh - 0.22475541 * t * rh
      - 0.00683783 * t * t - 0.05481717 * rh * rh
      + 0.00122874 * t * t * rh + 0.00085282 * t * rh * rh
      - 0.00000199 * t * t * rh * rh;
    if (rh < 13 && t >= 80 && t <= 112) {
      hi -= ((13 - rh) / 4) * Math.sqrt((17 - Math.abs(t - 95)) / 17);
    } else if (rh > 85 && t >= 80 && t <= 87) {
      hi += ((rh - 85) / 10) * ((87 - t) / 5);
    }
  }
  return Math.round((hi - 32) * 5 / 9 * 10) / 10;
}

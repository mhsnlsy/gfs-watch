// Single source of truth for the "hissedilen" value. site/home-app.js and site/koy.js carry
// identical copies between the feels-like markers; scripts/test_feels_like.mjs keeps them in sync.
/* feels-like:start */
export function feelsLike(tempC, humidity, windKmh) {
  if (!Number.isFinite(tempC)) return null;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const rh = Number.isFinite(humidity) ? clamp(humidity, 0, 100) : 50;
  const wind = Number.isFinite(windKmh) ? Math.max(0, windKmh) : 0;
  // Base: Australian Apparent Temperature (Steadman, shade), used from 10 to 27 C.
  const vapour = (rh / 100) * 6.105 * Math.exp((17.27 * tempC) / (237.7 + tempC));
  const apparent = tempC + 0.348 * vapour - 0.7 * (wind / 3.6) - 4.25;
  let value = apparent;
  // Cold (fades in between 10 and 8 C): wind chill, fading in with wind 4.8-9.8 km/h.
  const cold = clamp((10 - tempC) / 2, 0, 1);
  if (cold > 0) {
    const p = Math.pow(Math.max(wind, 0.1), 0.16);
    const chill = 13.12 + 0.6215 * tempC - 11.37 * p + 0.3965 * tempC * p;
    const target = tempC + (chill - tempC) * clamp((wind - 4.8) / 5, 0, 1);
    value = apparent * (1 - cold) + target * cold;
  }
  // Hot (fades in between 27 and 29 C): NWS heat index, fading in with humidity 40-50 %.
  const hot = clamp((tempC - 27) / 2, 0, 1);
  if (hot > 0) {
    const t = tempC * 9 / 5 + 32;
    let hi = -42.379 + 2.04901523 * t + 10.14333127 * rh - 0.22475541 * t * rh
      - 0.00683783 * t * t - 0.05481717 * rh * rh + 0.00122874 * t * t * rh
      + 0.00085282 * t * rh * rh - 0.00000199 * t * t * rh * rh;
    if (rh > 85 && t >= 80 && t <= 87) hi += ((rh - 85) / 10) * ((87 - t) / 5);
    const index = (hi - 32) * 5 / 9;
    const humid = clamp((rh - 40) / 10, 0, 1);
    value = value * (1 - hot) + (apparent * (1 - humid) + index * humid) * hot;
  }
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : null;
}
/* feels-like:end */

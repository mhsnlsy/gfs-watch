// wstatmap.com'a Wunderground (PWS) protokolüyle ev sensörü gönderimi.
//
// Bilerek home-sensor.js'ten AYRI tutulur ve hiçbir koşulda hata fırlatmaz:
//  - WSTATMAP_KEY tanımlı değilse tamamen devre dışıdır.
//  - wstatmap erişilemezse ya da yavaşsa Tuya toplama, D1 yazımı ve site etkilenmez.
//
// Sensör yalnızca sıcaklık ve nem ölçer; çiğ noktası bu ikisinden hesaplanır.

const WSTATMAP_ENDPOINT = "https://api.wstatmap.com/pws/wu-data.php";
const DEFAULT_STATION_ID = "PWSTR891706";
const TIMEOUT_MS = 8000;

export function wstatmapConfigured(env) {
  return Boolean(env && env.WSTATMAP_KEY);
}

const cToF = c => c * 9 / 5 + 32;
const round1 = n => Math.round(n * 10) / 10;

// Magnus formülü (°C).
export function dewPointC(temperatureC, humidityPercent) {
  const a = 17.62;
  const b = 243.12;
  const gamma = Math.log(Math.max(humidityPercent, 0.1) / 100) + (a * temperatureC) / (b + temperatureC);
  return (b * gamma) / (a - gamma);
}

// Saf fonksiyon: gönderilecek tam URL'yi üretir (test edilebilir).
export function buildWstatmapUrl(env, reading) {
  const params = new URLSearchParams({
    ID: env.WSTATMAP_STATION_ID || DEFAULT_STATION_ID,
    PASSWORD: env.WSTATMAP_KEY,
    action: "updateraw",
    dateutc: "now",
    tempf: String(round1(cToF(reading.temperature_c))),
    humidity: String(Math.round(reading.humidity_percent)),
    dewptf: String(round1(cToF(dewPointC(reading.temperature_c, reading.humidity_percent)))),
    softwaretype: "gfs-watch-tuya"
  });
  return WSTATMAP_ENDPOINT + "?" + params.toString();
}

// Asla fırlatmaz; { ok, skipped?, status?, error? } döner.
export async function pushToWstatmap(env, reading) {
  if (!wstatmapConfigured(env)) return { ok: false, skipped: true };
  if (!reading || !Number.isFinite(reading.temperature_c) || !Number.isFinite(reading.humidity_percent)) {
    return { ok: false, skipped: true };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(buildWstatmapUrl(env, reading), { method: "GET", signal: controller.signal });
    const text = (await response.text()).slice(0, 120).trim();
    if (!response.ok) {
      console.error("[WSTATMAP] HTTP " + response.status + " " + text);
      return { ok: false, status: response.status, error: text };
    }
    return { ok: true, status: response.status, response: text };
  } catch (error) {
    // Anahtar URL'de olduğundan hata metnine URL sızmasın diye yalnızca mesaj yazılır.
    const message = String(error && error.message || error);
    console.error("[WSTATMAP]", message);
    return { ok: false, error: message };
  } finally {
    clearTimeout(timer);
  }
}

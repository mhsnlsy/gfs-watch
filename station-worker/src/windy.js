// Windy (stations.windy.com) kişisel hava istasyonu (PWS) gönderimi — API v2.
//
// wstatmap.js ile aynı ilkeler: ayrı tutulur ve hiçbir koşulda hata fırlatmaz.
//  - WINDY_STATION_PASSWORD tanımlı değilse tamamen devre dışıdır.
//  - Windy erişilemezse ya da yavaşsa Tuya toplama, D1 yazımı ve site etkilenmez.
//
// Kimlik doğrulama: istasyon şifresi "Authorization: Bearer" başlığıyla gider
// (URL'de/log'da görünmesin diye query'ye konmaz). İstasyon kimliği (id) gizli değildir.
// Sensör yalnızca sıcaklık ve nem ölçer; çiğ noktası bu ikisinden hesaplanır.

import { dewPointC } from "./wstatmap.js";

const WINDY_ENDPOINT = "https://stations.windy.com/api/v2/observation/update";
const DEFAULT_STATION_ID = "ZYb7ydS";
const TIMEOUT_MS = 8000;

export function windyConfigured(env) {
  return Boolean(env && env.WINDY_STATION_PASSWORD);
}

const round1 = n => Math.round(n * 10) / 10;

// Saf fonksiyon: gönderilecek tam URL'yi üretir (test edilebilir). Şifre içermez.
export function buildWindyUrl(env, reading) {
  const params = new URLSearchParams({
    id: env.WINDY_STATION_ID || DEFAULT_STATION_ID,
    time: "now",
    ts: String(Math.floor(Date.now() / 1000)),
    temp: String(round1(reading.temperature_c)),
    humidity: String(Math.round(reading.humidity_percent)),
    dewpoint: String(round1(dewPointC(reading.temperature_c, reading.humidity_percent))),
    softwaretype: "gfs-watch-balkon-api"
  });

  // Windy API v2 units: wind m/s, pressure Pa, last-hour precipitation mm.
  if (Number.isFinite(reading.wind_speed_ms)) params.set("wind", String(round1(reading.wind_speed_ms)));
  if (Number.isFinite(reading.wind_direction_degrees)) params.set("winddir", String(Math.round(reading.wind_direction_degrees)));
  if (Number.isFinite(reading.pressure_pa)) params.set("pressure", String(Math.round(reading.pressure_pa)));
  if (Number.isFinite(reading.precipitation_1h_mm)) params.set("precip", String(round1(reading.precipitation_1h_mm)));
  return WINDY_ENDPOINT + "?" + params.toString();
}

// Asla fırlatmaz; { ok, skipped?, status?, error? } döner.
export async function pushToWindy(env, reading) {
  if (!windyConfigured(env)) return { ok: false, skipped: true };
  if (!reading || !Number.isFinite(reading.temperature_c) || !Number.isFinite(reading.humidity_percent)) {
    return { ok: false, skipped: true };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(buildWindyUrl(env, reading), {
      method: "GET",
      headers: { Authorization: "Bearer " + env.WINDY_STATION_PASSWORD },
      signal: controller.signal
    });
    const raw = (await response.text()).trim();
    const text = response.ok ? raw.slice(0, 120) : raw.slice(0, 500);
    if (!response.ok) {
      console.error("[WINDY] HTTP " + response.status + " " + text);
      return { ok: false, status: response.status, error: text };
    }
    return { ok: true, status: response.status, response: text };
  } catch (error) {
    const message = String(error && error.message || error);
    console.error("[WINDY]", message);
    return { ok: false, error: message };
  } finally {
    clearTimeout(timer);
  }
}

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
  const timestamp = Number.isFinite(reading.windy_ts)
    ? Math.floor(reading.windy_ts)
    : Math.floor(Date.now() / 1000);
  const params = new URLSearchParams({
    id: env.WINDY_STATION_ID || DEFAULT_STATION_ID,
    // API v2 accepts either time=now or ts; use the measured observation timestamp only.
    ts: String(timestamp),
    temp: String(round1(reading.temperature_c)),
    humidity: String(Math.round(reading.humidity_percent)),
    dewpoint: String(round1(dewPointC(reading.temperature_c, reading.humidity_percent))),
    softwaretype: "gfs-watch-balkon-api"
  });

  // Windy API v2: wind m/s, pressure Pa, rh in percent, precip in last-hour mm.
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
    const requestUrl = buildWindyUrl(env, reading);
    const response = await fetch(requestUrl, {
      method: "GET",
      headers: { Authorization: "Bearer " + env.WINDY_STATION_PASSWORD },
      signal: controller.signal
    });
    const raw = (await response.text()).trim();
    const text = response.ok ? raw.slice(0, 200) : raw.slice(0, 500);
    const sentFields = [...new URL(requestUrl).searchParams.keys()].filter(key => key !== "id");
    const result = {
      ok: response.ok,
      status: response.status,
      response: text,
      station_id: env.WINDY_STATION_ID || DEFAULT_STATION_ID,
      sent_fields: sentFields,
      timestamp: Number(new URL(requestUrl).searchParams.get("ts"))
    };
    if (!response.ok) {
      console.error("[WINDY] HTTP " + response.status + " " + text);
      return { ...result, error: text };
    }
    console.log("[WINDY] accepted " + JSON.stringify({
      station_id: result.station_id,
      sent_fields: sentFields,
      timestamp: result.timestamp,
      response: text
    }));
    return result;
  } catch (error) {
    const message = String(error && error.message || error);
    console.error("[WINDY]", message);
    return { ok: false, error: message };
  } finally {
    clearTimeout(timer);
  }
}

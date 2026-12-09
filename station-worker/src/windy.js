// Windy (stations.windy.com) kişisel hava istasyonu (PWS) gönderimi.
//
// wstatmap.js ile aynı ilkeler: ayrı tutulur ve hiçbir koşulda hata fırlatmaz.
//  - WINDY_API_KEY tanımlı değilse tamamen devre dışıdır.
//  - Windy erişilemezse ya da yavaşsa Tuya toplama, D1 yazımı ve site etkilenmez.
//
// Sensör yalnızca sıcaklık ve nem ölçer; çiğ noktası bu ikisinden hesaplanır.

import { dewPointC } from "./wstatmap.js";

const WINDY_ENDPOINT = "https://stations.windy.com/pws/update/";
const TIMEOUT_MS = 8000;

export function windyConfigured(env) {
  return Boolean(env && env.WINDY_API_KEY);
}

const cToF = c => c * 9 / 5 + 32;
const round1 = n => Math.round(n * 10) / 10;

// Saf fonksiyon: gönderilecek tam URL'yi üretir (test edilebilir).
export function buildWindyUrl(env, reading) {
  const params = new URLSearchParams({
    tempf: String(round1(cToF(reading.temperature_c))),
    humidity: String(Math.round(reading.humidity_percent)),
    dewptf: String(round1(cToF(dewPointC(reading.temperature_c, reading.humidity_percent))))
  });
  // Birden fazla istasyon varsa Windy'deki istasyon numarası (varsayılan 0).
  if (env.WINDY_STATION_ID) params.set("station", String(env.WINDY_STATION_ID));
  return WINDY_ENDPOINT + encodeURIComponent(env.WINDY_API_KEY) + "?" + params.toString();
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
    const response = await fetch(buildWindyUrl(env, reading), { method: "GET", signal: controller.signal });
    const raw = (await response.text()).trim();
    const text = response.ok ? raw.slice(0, 120) : raw.slice(0, 700);
    if (!response.ok) {
      console.error("[WINDY] HTTP " + response.status + " " + text);
      return { ok: false, status: response.status, error: text };
    }
    return { ok: true, status: response.status, response: text };
  } catch (error) {
    // Anahtar URL'de olduğundan hata metnine URL sızmasın diye yalnızca mesaj yazılır.
    const message = String(error && error.message || error);
    console.error("[WINDY]", message);
    return { ok: false, error: message };
  } finally {
    clearTimeout(timer);
  }
}

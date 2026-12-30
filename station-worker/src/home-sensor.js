// Ev istasyonu: Tuya/Smart Life Wi-Fi sıcaklık-nem sensörü (Novato, SHT40).
//
// Bu modül bilerek MGM/ENKA istasyonlarından (STATION_DEFS, collectAll) AYRI tutulur:
//  - Tuya yapılandırılmamışsa ya da bulut hata verirse mevcut istasyon toplama,
//    /collect yanıtı ve deploy doğrulamaları hiç etkilenmez.
//  - Ev sensörü model gerçekleşme puanlamasına katılmaz; yalnızca bilgi amaçlıdır.
//
// Tuya bulut API kotasını korumak için sensör 2 dakikada bir (Worker cron aralığı) sorgulanır, erişim
// jetonu ve ölçek bilgisi D1'de önbelleğe alınır (normal turda tek API çağrısı).

import { pushToWstatmap } from "./wstatmap.js";
import { pushToWindy } from "./windy.js";

const TUYA_DEFAULT_ENDPOINT = "https://openapi.tuyaeu.com";
const POLL_EVERY_MINUTES = 1; // Worker cron her 2 dakikada çalışır; her çalışmada okur
const MIN_MANUAL_INTERVAL_MS = 60 * 1000;
// Sensör ~65 dakikada bir bildirir, ancak Tuya update_time çoğunlukla iki bildirimde bir (~131 dk)
// ilerler. Aradaki bildirimde değer aynıysa fark edilemez; eşik iki bildirimi + payı kapsamalı.
// Cihaz çevrimdışıysa (online=false) yaşa bakılmadan bayat sayılır.
export const LIVE_MAX_AGE_MINUTES = 150;
const WINDY_MIN_INTERVAL_MS = 5 * 60 * 1000;

const TEMPERATURE_CODES = ["va_temperature", "temp_current", "temperature"];
const HUMIDITY_CODES = ["va_humidity", "humidity_value", "humidity_current", "humidity"];
const BATTERY_CODES = ["battery_percentage", "battery_state_value"];
const BATTERY_STATES = ["low", "middle", "high"];

export function homeSensorConfigured(env) {
  return Boolean(env && env.TUYA_CLIENT_ID && env.TUYA_CLIENT_SECRET && env.TUYA_DEVICE_ID);
}

function hex(buffer) {
  return [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, "0")).join("");
}
async function sha256Hex(text) {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}
async function hmacHexUpper(message, secret) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message))).toUpperCase();
}

// Tuya "yeni" imza şeması: client_id + [access_token] + t + nonce + stringToSign
export async function tuyaSignature({ clientId, secret, accessToken = "", t, nonce, method, pathWithQuery, body = "" }) {
  const stringToSign = [method.toUpperCase(), await sha256Hex(body), "", pathWithQuery].join("\n");
  return hmacHexUpper(clientId + accessToken + t + nonce + stringToSign, secret);
}

async function tuyaRequest(env, pathWithQuery, accessToken = "") {
  const clientId = env.TUYA_CLIENT_ID;
  const secret = env.TUYA_CLIENT_SECRET;
  const endpoint = (env.TUYA_ENDPOINT || TUYA_DEFAULT_ENDPOINT).replace(/\/+$/, "");
  const t = String(Date.now());
  const nonce = crypto.randomUUID();
  const sign = await tuyaSignature({ clientId, secret, accessToken, t, nonce, method: "GET", pathWithQuery });
  const headers = { client_id: clientId, sign, t, nonce, sign_method: "HMAC-SHA256" };
  if (accessToken) headers.access_token = accessToken;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  let response;
  try {
    response = await fetch(endpoint + pathWithQuery, { method: "GET", headers, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) throw new Error("Tuya HTTP " + response.status);
  const doc = await response.json();
  if (!doc || doc.success !== true) {
    const error = new Error("Tuya hata " + (doc && doc.code) + ": " + (doc && doc.msg));
    error.tuyaCode = doc && doc.code;
    throw error;
  }
  return doc.result;
}

async function getState(env, key) {
  const row = await env.STATIONS_DB.prepare("SELECT value FROM home_sensor_state WHERE key = ?").bind(key).first();
  return row ? row.value : null;
}
async function setState(env, key, value) {
  await env.STATIONS_DB.prepare(
    "INSERT INTO home_sensor_state (key, value, updated_at_utc) VALUES (?, ?, ?) " +
    "ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at_utc=excluded.updated_at_utc"
  ).bind(key, value, new Date().toISOString()).run();
}

async function getAccessToken(env, forceRefresh = false) {
  if (!forceRefresh) {
    const cached = await getState(env, "token");
    if (cached) {
      try {
        const token = JSON.parse(cached);
        if (token.access_token && Date.now() < token.expires_at_ms - 5 * 60 * 1000) return token.access_token;
      } catch (_) { /* bozuk önbellek: yeniden al */ }
    }
  }
  const result = await tuyaRequest(env, "/v1.0/token?grant_type=1");
  await setState(env, "token", JSON.stringify({
    access_token: result.access_token,
    expires_at_ms: Date.now() + Number(result.expire_time || 7200) * 1000
  }));
  return result.access_token;
}

async function withToken(env, run) {
  let token = await getAccessToken(env);
  try {
    return await run(token);
  } catch (error) {
    // 1010 = token geçersiz/süresi dolmuş: bir kez yenileyip tekrar dene.
    if (String(error && error.tuyaCode) === "1010") {
      token = await getAccessToken(env, true);
      return run(token);
    }
    throw error;
  }
}

// Cihazın status değerlerinin ölçeklerini (ör. va_temperature scale=1 → değer/10) öğrenir.
async function getScales(env) {
  const cached = await getState(env, "scales");
  if (cached) {
    try { return JSON.parse(cached); } catch (_) { /* yeniden al */ }
  }
  const spec = await withToken(env, token =>
    tuyaRequest(env, "/v1.0/devices/" + encodeURIComponent(env.TUYA_DEVICE_ID) + "/specifications", token));
  const scales = {};
  for (const item of (spec && spec.status) || []) {
    try {
      const values = typeof item.values === "string" ? JSON.parse(item.values) : item.values;
      if (values && Number.isFinite(Number(values.scale))) scales[item.code] = Number(values.scale);
    } catch (_) { /* ölçeksiz kod */ }
  }
  await setState(env, "scales", JSON.stringify(scales));
  return scales;
}

function pick(statusMap, codes) {
  for (const code of codes) {
    if (Object.prototype.hasOwnProperty.call(statusMap, code)) return { code, value: statusMap[code] };
  }
  return null;
}

// Saf fonksiyon: Tuya status listesi → ölçülmüş değerler. Test edilebilir olsun diye export.
export function parseHomeStatus(statusList, scales = {}) {
  const map = {};
  for (const item of statusList || []) if (item && item.code) map[item.code] = item.value;

  if (String(map.temp_unit_convert || "c").toLowerCase() === "f") {
    throw new Error("Sensör °F gösteriyor; cihaz ayarından °C seçin (temp_unit_convert=f)");
  }
  const t = pick(map, TEMPERATURE_CODES);
  const h = pick(map, HUMIDITY_CODES);
  if (!t || !h) throw new Error("Tuya yanıtında sıcaklık/nem kodu bulunamadı: " + Object.keys(map).join(","));

  const scaled = (entry, fallbackScale) => {
    const raw = Number(entry.value);
    if (!Number.isFinite(raw)) return null;
    const scale = Number.isFinite(scales[entry.code]) ? scales[entry.code] : fallbackScale;
    return raw / Math.pow(10, scale);
  };
  const temperature = scaled(t, 1);
  let humidity = scaled(h, 0);
  if (Number.isFinite(humidity) && humidity > 100 && humidity <= 1000 && !Number.isFinite(scales[h.code])) humidity /= 10;

  if (!Number.isFinite(temperature) || temperature < -40 || temperature > 70) {
    throw new Error("Ev sensörü sıcaklığı geçersiz: " + t.value + " (" + t.code + ")");
  }
  if (!Number.isFinite(humidity) || humidity < 0 || humidity > 100) {
    throw new Error("Ev sensörü nemi geçersiz: " + h.value + " (" + h.code + ")");
  }
  const b = pick(map, BATTERY_CODES);
  let battery = b ? Number(b.value) : null;
  // battery_state_value bazı cihazlarda low/middle/high metnidir; yüzde değilse yok say.
  if (!Number.isFinite(battery) || battery < 0 || battery > 100) battery = null;
  // Bu sensör yüzde yerine battery_state (low/middle/high) bildirir.
  const stateRaw = String(map.battery_state === undefined ? "" : map.battery_state).toLowerCase();
  return {
    temperature_c: Math.round(temperature * 10) / 10,
    humidity_percent: Math.round(humidity * 10) / 10,
    battery_percent: battery,
    battery_state: BATTERY_STATES.includes(stateRaw) ? stateRaw : null
  };
}

// Balkon API'sinin döndürdüğü tekil station nesnesini Windy API v2 birimlerine dönüştürür.
// Endpoint cevabı { ok:true, station:{...} }; D1'deki companion kayıt da aynı alanları taşır.
// Windy: basınç Pa, rüzgâr m/s + derece, yağış son 60 dakika mm.
export function windyFieldsFromBalkon(payload, nowMs = Date.now()) {
  const station = payload && payload.station ? payload.station : payload;
  if (!station || station.status !== "live" || station.is_stale === true) return null;

  // Balkon çıktısında MGM ölçüm zamanı companion_observed_at_utc olarak korunur.
  // Ham Eyüpsultan kaydında aynı zaman observed_at_utc alanındadır.
  const observedAtText = station.companion_observed_at_utc || station.observed_at_utc || station.fetched_at_utc;
  const observedAt = Date.parse(observedAtText || "");
  if (!Number.isFinite(observedAt)) return null;
  const ageMinutes = (nowMs - observedAt) / 60000;
  if (ageMinutes < -5 || ageMinutes > 20) return null;

  const numeric = (...values) => {
    for (const value of values) {
      if (value === null || value === undefined || value === "") continue;
      const number = Number(value);
      if (Number.isFinite(number)) return number;
    }
    return null;
  };
  const fields = {};
  const pressureHpa = numeric(
    station.actual_station_pressure_hpa,
    station.station_pressure_hpa,
    station.pressure_hpa
  );
  const windKmh = numeric(station.wind_speed_10m_kmh, station.wind_speed_kmh);
  const windDirection = numeric(station.wind_direction_degrees, station.wind_direction);
  const rain1h = numeric(station.precipitation_1h_mm, station.rain_1h_mm);

  if (pressureHpa !== null && pressureHpa >= 800 && pressureHpa <= 1100) {
    fields.pressure_pa = Math.round(pressureHpa * 100);
  }
  if (windKmh !== null && windKmh >= 0 && windKmh <= 250) {
    fields.wind_speed_ms = Math.round((windKmh / 3.6) * 10) / 10;
  }
  if (windDirection !== null && windDirection >= 0 && windDirection <= 360) {
    // Windy rejects winddir=360 (valid range 0..359); north is encoded as 0°.
    fields.wind_direction_degrees = ((Math.round(windDirection) % 360) + 360) % 360;
  }
  // precip, Windy API v2'de son 60 dakikanın mm toplamıdır; günlük sayaç değildir.
  if (rain1h !== null && rain1h >= 0 && rain1h <= 1000) {
    fields.precipitation_1h_mm = Math.round(rain1h * 10) / 10;
  }
  if (Object.keys(fields).length) {
    fields.windy_ts = Math.floor(Math.min(observedAt, nowMs) / 1000);
    fields.windy_source_observed_at_utc = new Date(observedAt).toISOString();
    fields.windy_source_age_minutes = Math.round(ageMinutes * 10) / 10;
  }
  return Object.keys(fields).length ? fields : null;
}

async function getWindyBalkonData(env) {
  try {
    const row = await env.STATIONS_DB.prepare(
      "SELECT payload_json FROM station_current WHERE station_key = ?"
    ).bind("eyupsultan").first();
    if (!row?.payload_json) return { fields: null, reason: "mgm-eyupsultan-current-missing" };
    const station = JSON.parse(row.payload_json);
    const fields = windyFieldsFromBalkon(station);
    if (!fields) {
      const age = Date.parse(station.observed_at_utc || "");
      const ageMinutes = Number.isFinite(age) ? Math.round((Date.now() - age) / 6000) / 10 : null;
      return {
        fields: null,
        reason: station.status !== "live" || station.is_stale === true
          ? "mgm-eyupsultan-not-live"
          : "mgm-eyupsultan-data-stale-or-fields-unavailable",
        source_status: station.status || null,
        source_observed_at_utc: station.observed_at_utc || null,
        source_age_minutes: ageMinutes
      };
    }
    return {
      fields,
      reason: null,
      source_status: station.status || null,
      source_observed_at_utc: fields.windy_source_observed_at_utc,
      source_age_minutes: fields.windy_source_age_minutes
    };
  } catch (error) {
    console.warn("[WINDY BALKON SOURCE]", error && error.message || error);
    return { fields: null, reason: "mgm-eyupsultan-read-error" };
  }
}

export function homeStatusFromAge(ageMinutes, online) {
  if (ageMinutes === null || !Number.isFinite(ageMinutes)) return "unknown";
  if (ageMinutes <= LIVE_MAX_AGE_MINUTES && online !== false) return "live";
  return "stale";
}

export function shouldPollNow(scheduledTimeMs) {
  return new Date(scheduledTimeMs).getUTCMinutes() % POLL_EVERY_MINUTES === 0;
}

export async function collectHomeSensor(env, triggerSource = "cron", { force = false } = {}) {
  if (!homeSensorConfigured(env)) return { ok: false, configured: false, error: "Tuya yapılandırılmadı" };
  const startedAt = Date.now();
  const nowIso = new Date(startedAt).toISOString();
  try {
    if (force) {
      const last = Date.parse((await getState(env, "last_attempt_utc")) || "");
      if (Number.isFinite(last) && startedAt - last < MIN_MANUAL_INTERVAL_MS) {
        return { ok: false, configured: true, error: "Çok sık deneme; en az 60 sn bekleyin", throttled: true };
      }
    }
    await setState(env, "last_attempt_utc", nowIso);
    const scales = await getScales(env);
    const device = await withToken(env, token =>
      tuyaRequest(env, "/v1.0/devices/" + encodeURIComponent(env.TUYA_DEVICE_ID), token));
    const reading = parseHomeStatus(device && device.status, scales);
    const updateSec = Number(device && device.update_time);
    let observedAt = Number.isFinite(updateSec) && updateSec > 0
      ? new Date(updateSec * 1000).toISOString() : nowIso;
    // Tuya update_time bazen değer değişse de ilerlemez; aynı damga + farklı değer
    // INSERT OR IGNORE ile sessizce atılıp eski sıcaklığı sitede tutardı.
    const prev = await env.STATIONS_DB.prepare(
      "SELECT observed_at_utc, temperature_c, humidity_percent FROM home_sensor_history ORDER BY observed_at_utc DESC LIMIT 1"
    ).first();
    if (prev && observedAt <= prev.observed_at_utc &&
        (Number(prev.temperature_c) !== reading.temperature_c || Number(prev.humidity_percent) !== reading.humidity_percent)) {
      observedAt = nowIso;
    }
    await env.STATIONS_DB.prepare(
      "INSERT OR IGNORE INTO home_sensor_history (observed_at_utc, fetched_at_utc, temperature_c, humidity_percent, battery_percent) " +
      "VALUES (?, ?, ?, ?, ?)"
    ).bind(observedAt, nowIso, reading.temperature_c, reading.humidity_percent, reading.battery_percent).run();
    await setState(env, "online", device && device.online === false ? "0" : "1");
    await setState(env, "battery_state", reading.battery_state || "");
    await setState(env, "last_success_utc", nowIso);
    await setState(env, "last_error", "");
    // wstatmap.com'a mevcut Tuya sıcaklık/nem akışı devam eder.
    // Windy'ye aynı istasyonda Tuya sıcaklık/nem + Balkon API'sinin MGM
    // basınç/rüzgâr/son-1-saat yağış alanları gönderilir.
    let wstatmap = { skipped: true };
    let windy = { skipped: true, reason: "home-sensor-not-live" };
    const ageMinutes = (Date.now() - Date.parse(observedAt)) / 60000;
    if (homeStatusFromAge(ageMinutes, device && device.online) === "live") {
      wstatmap = await pushToWstatmap(env, reading).catch(() => ({ ok: false }));

      // Windy upload is assembled from the live MGM half of the Balkon station.
      const lastWindyAttempt = Date.parse((await getState(env, "windy_last_attempt_utc")) || "");
      const elapsedSinceWindy = Number.isFinite(lastWindyAttempt) ? Date.now() - lastWindyAttempt : Infinity;
      if (elapsedSinceWindy < WINDY_MIN_INTERVAL_MS) {
        windy = {
          skipped: true,
          reason: "windy-five-minute-rate-limit",
          retry_in_seconds: Math.ceil((WINDY_MIN_INTERVAL_MS - elapsedSinceWindy) / 1000)
        };
      } else {
        const balkon = await getWindyBalkonData(env);
        if (!balkon.fields) {
          windy = {
            skipped: true,
            reason: balkon.reason,
            source_status: balkon.source_status || null,
            source_observed_at_utc: balkon.source_observed_at_utc || null,
            source_age_minutes: balkon.source_age_minutes ?? null
          };
        } else {
          const windyReading = { ...reading, ...balkon.fields };
          windy = await pushToWindy(env, windyReading).catch(error => ({ ok: false, error: String(error) }));
          windy = {
            ...windy,
            station_id: env.WINDY_STATION_ID || "ZYb7ydS",
            sent_fields: ["temp", "humidity", "dewpoint", "pressure", "wind", "winddir", "precip", "ts"],
            source_status: balkon.source_status,
            source_observed_at_utc: balkon.source_observed_at_utc,
            source_age_minutes: balkon.source_age_minutes,
            values: {
              pressure_pa: balkon.fields.pressure_pa ?? null,
              wind_speed_ms: balkon.fields.wind_speed_ms ?? null,
              wind_direction_degrees: balkon.fields.wind_direction_degrees ?? null,
              precipitation_1h_mm: balkon.fields.precipitation_1h_mm ?? null
            }
          };
          // Record the attempt after the network call, not before it.
          await setState(env, "windy_last_attempt_utc", new Date().toISOString());
        }
      }
    }
    const windyCheckedAt = new Date().toISOString();
    const windyCheckRecord = { checked_at_utc: windyCheckedAt, ...windy };
    await setState(env, "windy_last_check_json", JSON.stringify(windyCheckRecord)).catch(() => {});
    // Preserve the last real network attempt; cron rate-limit skips must not erase it.
    if (!windy.skipped) {
      await setState(env, "windy_last_result_json", JSON.stringify(windyCheckRecord)).catch(() => {});
    }
    return { ok: true, configured: true, observed_at_utc: observedAt, wstatmap, windy, duration_ms: Date.now() - startedAt };
  } catch (error) {
    const message = String(error && error.message || error);
    console.error("[HOME SENSOR " + triggerSource + "]", message);
    try { await setState(env, "last_error", message.slice(0, 300)); } catch (_) { /* sessiz */ }
    return { ok: false, configured: true, error: message, duration_ms: Date.now() - startedAt };
  }
}

export async function getHomeCurrent(env, wetBulbC) {
  if (!homeSensorConfigured(env)) return { configured: false };
  const row = await env.STATIONS_DB.prepare(
    "SELECT observed_at_utc, fetched_at_utc, temperature_c, humidity_percent, battery_percent " +
    "FROM home_sensor_history ORDER BY observed_at_utc DESC LIMIT 1"
  ).first();
  const [online, lastSuccess, lastError, batteryState, windyLastResult, windyLastCheck] = await Promise.all([
    getState(env, "online"), getState(env, "last_success_utc"), getState(env, "last_error"),
    getState(env, "battery_state"), getState(env, "windy_last_result_json"),
    getState(env, "windy_last_check_json")
  ]);
  let windyLastDelivery = null;
  let windyLastCheckResult = null;
  try { windyLastDelivery = windyLastResult ? JSON.parse(windyLastResult) : null; } catch (_) {}
  try { windyLastCheckResult = windyLastCheck ? JSON.parse(windyLastCheck) : null; } catch (_) {}
  if (!row) {
    return { configured: true, has_data: false, last_error: lastError || null };
  }
  const age = (Date.now() - Date.parse(row.observed_at_utc)) / 60000;
  const ageMinutes = Number.isFinite(age) ? Math.max(0, Math.round(age * 10) / 10) : null;
  const isOnline = online === "0" ? false : true;
  return {
    configured: true,
    has_data: true,
    station_id: "HOME-NOVATO-SHT40",
    station_name: "Ev istasyonu",
    source: "Novato Wi-Fi sıcaklık/nem sensörü (Tuya bulut)",
    informational_only: true,
    observed_at_utc: row.observed_at_utc,
    fetched_at_utc: row.fetched_at_utc,
    age_minutes: ageMinutes,
    status: homeStatusFromAge(ageMinutes, isOnline),
    online: isOnline,
    temperature_c: row.temperature_c,
    humidity_percent: row.humidity_percent,
    wet_bulb_c: typeof wetBulbC === "function" ? wetBulbC(row.temperature_c, row.humidity_percent) : null,
    battery_percent: row.battery_percent,
    battery_state: batteryState || null,
    last_success_utc: lastSuccess || null,
    last_error: lastError || null,
    windy_last_delivery: windyLastDelivery,
    windy_last_check: windyLastCheckResult
  };
}

export async function getHomeHistory(env, hours) {
  const since = new Date(Date.now() - hours * 3600000).toISOString();
  const rows = await env.STATIONS_DB.prepare(
    "SELECT observed_at_utc, temperature_c, humidity_percent, battery_percent FROM home_sensor_history " +
    "WHERE observed_at_utc >= ? ORDER BY observed_at_utc ASC LIMIT 20000"
  ).bind(since).all();
  return (rows && rows.results) || [];
}

// Homebridge http-temperature-humidity eklentileri düz {"temperature":..,"humidity":..} bekler.
export function homeFlatPayload(home) {
  if (!home || !home.has_data) return null;
  return {
    temperature: home.temperature_c,
    humidity: home.humidity_percent,
    status: home.status,
    observed_at_utc: home.observed_at_utc
  };
}

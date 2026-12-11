// İç mekân sensörü: Xiaomi LYWSD03MMC (Bluetooth) → Android telefon köprüsü → bu Worker.
//
// Bu modül bilerek MGM/ENKA istasyonlarından ve Tuya "ev istasyonu"ndan AYRI tutulur:
//  - yalnızca kendi tablosuna (indoor_sensor_history) yazar,
//  - bozulursa mevcut istasyon toplama, /collect ve deploy doğrulamaları etkilenmez,
//  - model puanlamasına, Windy/wstatmap yüklemesine katılmaz; yalnızca bilgi amaçlıdır.
//
// Telefon uygulaması yaklaşık her 30 dakikada bir POST /api/indoor/ingest çağırır
// (Authorization: Bearer <INDOOR_INGEST_TOKEN>). Okuma uçları herkese açıktır.

// Telefon 30 dakikada bir gönderir; bir tur kaçarsa da "canlı" kalsın diye pay bırakılır.
const LIVE_MAX_AGE_MINUTES = 75;
// Telefon çevrimdışıyken biriken ölçümler sonradan gelebilir; ama çok eski/gelecek damga kabul edilmez.
const MAX_BACKFILL_MS = 6 * 3600 * 1000;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

export function indoorConfigured(env) {
  return Boolean(env && env.INDOOR_INGEST_TOKEN && env.STATIONS_DB);
}

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

// Sabit zamanlı karşılaştırma: iki özetin tüm baytları taranır.
export async function tokenMatches(provided, expected) {
  if (!provided || !expected) return false;
  const [a, b] = await Promise.all([sha256(String(provided)), sha256(String(expected))]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export function bearerToken(request) {
  const header = request.headers.get("Authorization") || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

function finiteNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

// Saf fonksiyon: istek gövdesi → doğrulanmış kayıt. Hata durumunda { error } döner.
export function parseIndoorPayload(body, nowMs = Date.now()) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Gövde JSON nesnesi olmalı" };
  const temperature = finiteNumber(body.temperature_c);
  const humidity = finiteNumber(body.humidity_percent);
  if (temperature === null || temperature < -40 || temperature > 70) {
    return { error: "temperature_c geçersiz (-40..70 °C)" };
  }
  if (humidity === null || humidity < 0 || humidity > 100) {
    return { error: "humidity_percent geçersiz (0..100)" };
  }
  let battery = finiteNumber(body.battery_percent);
  if (battery !== null && (battery < 0 || battery > 100)) battery = null;
  let batteryMv = finiteNumber(body.battery_mv);
  if (batteryMv !== null && (batteryMv < 1000 || batteryMv > 4500)) batteryMv = null;

  // Gözlem zamanı: telefon saatine güvenmeyiz; makul aralıktaysa kullanılır, değilse sunucu saati.
  let observedMs = nowMs;
  const claimed = Date.parse(body.observed_at_utc || "");
  if (Number.isFinite(claimed) && claimed <= nowMs + MAX_FUTURE_SKEW_MS && claimed >= nowMs - MAX_BACKFILL_MS) {
    observedMs = Math.min(claimed, nowMs);
  }
  return {
    record: {
      observed_at_utc: new Date(observedMs).toISOString(),
      received_at_utc: new Date(nowMs).toISOString(),
      temperature_c: Math.round(temperature * 10) / 10,
      humidity_percent: Math.round(humidity * 10) / 10,
      battery_percent: battery === null ? null : Math.round(battery),
      battery_mv: batteryMv === null ? null : Math.round(batteryMv)
    }
  };
}

export function indoorStatusFromAge(ageMinutes) {
  if (ageMinutes === null || !Number.isFinite(ageMinutes)) return "unknown";
  return ageMinutes <= LIVE_MAX_AGE_MINUTES ? "live" : "stale";
}

export async function ingestIndoor(env, request) {
  if (!indoorConfigured(env)) return { status: 404, body: { ok: false, configured: false, error: "İç mekân sensörü yapılandırılmadı" } };
  if (!(await tokenMatches(bearerToken(request), env.INDOOR_INGEST_TOKEN))) {
    return { status: 401, body: { ok: false, error: "Yetkisiz" } };
  }
  let payload;
  try {
    payload = await request.json();
  } catch (_) {
    return { status: 400, body: { ok: false, error: "Geçersiz JSON" } };
  }
  const parsed = parseIndoorPayload(payload);
  if (parsed.error) return { status: 400, body: { ok: false, error: parsed.error } };
  const r = parsed.record;
  const insertResult = await env.STATIONS_DB.prepare(
    "INSERT OR IGNORE INTO indoor_sensor_history " +
    "(observed_at_utc, received_at_utc, temperature_c, humidity_percent, battery_percent, battery_mv) " +
    "VALUES (?, ?, ?, ?, ?, ?)"
  ).bind(r.observed_at_utc, r.received_at_utc, r.temperature_c, r.humidity_percent, r.battery_percent, r.battery_mv).run();

  // Publish only when D1 confirms a genuinely new row. Connected pages receive
  // this event over WebSocket; no client-side polling is needed.
  if (Number(insertResult?.meta?.changes || 0) > 0 && env.INDOOR_EVENTS) {
    try {
      const id = env.INDOOR_EVENTS.idFromName("indoor-sensor");
      await env.INDOOR_EVENTS.get(id).fetch("https://indoor-events.internal/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ observed_at_utc: r.observed_at_utc })
      });
    } catch (error) {
      console.warn("[INDOOR EVENTS] publish failed:", error?.message || error);
    }
  }
  return { status: 200, body: { ok: true, stored: r, new_record: Number(insertResult?.meta?.changes || 0) > 0 } };
}

export async function getIndoorCurrent(env, nowMs = Date.now()) {
  if (!env || !env.STATIONS_DB) return { configured: false };
  const row = await env.STATIONS_DB.prepare(
    "SELECT observed_at_utc, received_at_utc, temperature_c, humidity_percent, battery_percent, battery_mv " +
    "FROM indoor_sensor_history ORDER BY observed_at_utc DESC LIMIT 1"
  ).first();
  if (!row) return { configured: indoorConfigured(env), has_data: false };
  const age = (nowMs - Date.parse(row.observed_at_utc)) / 60000;
  const ageMinutes = Number.isFinite(age) ? Math.max(0, Math.round(age * 10) / 10) : null;
  return {
    configured: indoorConfigured(env),
    has_data: true,
    station_id: "INDOOR-LYWSD03MMC",
    station_name: "İç mekân",
    source: "Xiaomi LYWSD03MMC (Bluetooth, telefon köprüsü)",
    informational_only: true,
    observed_at_utc: row.observed_at_utc,
    received_at_utc: row.received_at_utc,
    age_minutes: ageMinutes,
    status: indoorStatusFromAge(ageMinutes),
    temperature_c: row.temperature_c,
    humidity_percent: row.humidity_percent,
    battery_percent: row.battery_percent,
    battery_mv: row.battery_mv
  };
}

export async function getIndoorHistory(env, hours) {
  const since = new Date(Date.now() - hours * 3600000).toISOString();
  const rows = await env.STATIONS_DB.prepare(
    "SELECT observed_at_utc, temperature_c, humidity_percent, battery_percent, battery_mv FROM indoor_sensor_history " +
    "WHERE observed_at_utc >= ? ORDER BY observed_at_utc ASC LIMIT 20000"
  ).bind(since).all();
  return (rows && rows.results) || [];
}

// Türkiye yıl boyu UTC+3 (yaz saati uygulaması yok); gün/hafta/ay sınırları TSİ'ye göredir.
const TSI_OFFSET_HOURS = 3;
const BUCKET_SQL = {
  hour: "strftime('%Y-%m-%d %H:00', observed_at_utc, '+3 hours')",
  day: "strftime('%Y-%m-%d', observed_at_utc, '+3 hours')",
  // Haftanın Pazartesisi: sonraki (veya aynı) Pazar'a git, 6 gün geri dön.
  week: "date(observed_at_utc, '+3 hours', 'weekday 0', '-6 days')",
  month: "strftime('%Y-%m', observed_at_utc, '+3 hours')"
};

export function isIndoorBucket(value) {
  return Object.prototype.hasOwnProperty.call(BUCKET_SQL, value);
}

// Kova etiketi (TSİ yerel zaman) → kovanın başlangıcı, UTC ISO.
export function bucketStartUtc(bucket, label) {
  const local = bucket === "hour" ? label.replace(" ", "T") + ":00"
    : bucket === "month" ? label + "-01T00:00:00" : label + "T00:00:00";
  const ms = Date.parse(local + "Z") - TSI_OFFSET_HOURS * 3600000;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

// Saatlik/günlük/haftalık/aylık ortalama, en düşük ve en yüksek değerler.
export async function getIndoorSummary(env, hours, bucket) {
  if (!isIndoorBucket(bucket)) throw new Error("Geçersiz kova: " + bucket);
  const since = new Date(Date.now() - hours * 3600000).toISOString();
  const rows = await env.STATIONS_DB.prepare(
    "SELECT bucket, COUNT(*) AS n, " +
    "AVG(temperature_c) AS temp_avg, MIN(temperature_c) AS temp_min, MAX(temperature_c) AS temp_max, " +
    "AVG(humidity_percent) AS hum_avg, MIN(humidity_percent) AS hum_min, MAX(humidity_percent) AS hum_max " +
    "FROM (SELECT temperature_c, humidity_percent, " + BUCKET_SQL[bucket] + " AS bucket " +
    "FROM indoor_sensor_history WHERE observed_at_utc >= ?) GROUP BY bucket ORDER BY bucket ASC"
  ).bind(since).all();
  const round = value => (value === null || value === undefined ? null : Math.round(value * 10) / 10);
  return ((rows && rows.results) || []).map(row => ({
    bucket: row.bucket,
    start_utc: bucketStartUtc(bucket, row.bucket),
    n: row.n,
    temp_avg: round(row.temp_avg), temp_min: round(row.temp_min), temp_max: round(row.temp_max),
    hum_avg: round(row.hum_avg), hum_min: round(row.hum_min), hum_max: round(row.hum_max)
  }));
}

// Telefon barometresi: evdeki Android telefonun basınç sensörü → İç Sensör uygulaması → bu Worker.
//
// Balkon istasyonunun basınç değeri bundan gelir; telefon yoksa, eskiyse ya da henüz ayarlanmadıysa
// Balkon eskisi gibi MGM Eyüpsultan basıncını gösterir. Bu modül:
//  - yalnızca kendi tablosuna (phone_pressure_history) yazar,
//  - MGM/ENKA toplamasına, deploy doğrulamalarına ve model puanlamasına karışmaz,
//  - iç mekân sensörüyle aynı gönderim anahtarını (INDOOR_INGEST_TOKEN) kullanır; tek uygulama, tek anahtar.
//
// Ayar (kalibrasyon): telefon kendi yüksekliğindeki ham basıncı ölçer. Deniz seviyesine indirmek için
// yükseklik ve sensör sapması ayrı ayrı tahmin edilmez; son 7 gündeki eşleşen ölçümlerde
// "MGM Eyüpsultan deniz seviyesi basıncı − telefon ham basıncı" farklarının ortancası eklenir.
// Böylece mutlak değer MGM'ye bağlı kalır, kısa süreli değişimler telefondan gelir.

import { bearerToken, tokenMatches } from "./indoor-sensor.js";

export const PHONE_PRESSURE_LIVE_MAX_AGE_MINUTES = 75;
const MAX_BACKFILL_MS = 6 * 3600 * 1000;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
export const CALIBRATION_WINDOW_HOURS = 7 * 24;
export const CALIBRATION_PAIR_MAX_GAP_MS = 15 * 60 * 1000;
export const CALIBRATION_MIN_PAIRS = 6;
// Eşleşmeler bu kadardan fazla dağılıyorsa (ortanca mutlak sapma) ayar güvenilmez sayılır.
export const CALIBRATION_MAX_MAD_HPA = 1.5;
// Telefon 0–400 m arasında bir yerde; sensör sapması da birkaç hPa. Bunun dışı hatalı eşleşmedir.
const CALIBRATION_OFFSET_RANGE = [-15, 60];

const round1 = value => Math.round(value * 10) / 10;

function finiteNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function phonePressureConfigured(env) {
  return Boolean(env && env.INDOOR_INGEST_TOKEN && env.STATIONS_DB);
}

// Saf fonksiyon: istek gövdesi → doğrulanmış kayıt. Hata durumunda { error } döner.
export function parsePhonePressurePayload(body, nowMs = Date.now()) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Gövde JSON nesnesi olmalı" };
  const pressure = finiteNumber(body.pressure_hpa);
  if (pressure === null || pressure < 800 || pressure > 1100) return { error: "pressure_hpa geçersiz (800..1100 hPa)" };
  let samples = finiteNumber(body.sample_count);
  if (samples !== null && (samples < 1 || samples > 10000)) samples = null;
  let observedMs = nowMs;
  const claimed = Date.parse(body.observed_at_utc || "");
  if (Number.isFinite(claimed) && claimed <= nowMs + MAX_FUTURE_SKEW_MS && claimed >= nowMs - MAX_BACKFILL_MS) {
    observedMs = Math.min(claimed, nowMs);
  }
  return {
    record: {
      observed_at_utc: new Date(observedMs).toISOString(),
      received_at_utc: new Date(nowMs).toISOString(),
      raw_hpa: Math.round(pressure * 100) / 100,
      sample_count: samples === null ? null : Math.round(samples)
    }
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Saf fonksiyon: telefon ham ölçümleri + MGM deniz seviyesi ölçümleri → ayar farkı.
// Her telefon ölçümü, 15 dakika içindeki en yakın MGM ölçümüyle eşleşir.
export function computeCalibration(phoneRows, mgmRows) {
  const mgm = (mgmRows || [])
    .map(r => ({ t: Date.parse(r.observed_at_utc || ""), p: finiteNumber(r.pressure_hpa) }))
    .filter(r => Number.isFinite(r.t) && r.p !== null && r.p >= 900 && r.p <= 1100)
    .sort((a, b) => a.t - b.t);
  const diffs = [];
  for (const row of phoneRows || []) {
    const t = Date.parse(row.observed_at_utc || "");
    const raw = finiteNumber(row.raw_hpa);
    if (!Number.isFinite(t) || raw === null) continue;
    let best = null;
    let gap = CALIBRATION_PAIR_MAX_GAP_MS;
    for (const m of mgm) {
      const d = Math.abs(m.t - t);
      if (d <= gap) { gap = d; best = m; }
    }
    if (best) diffs.push(best.p - raw);
  }
  if (diffs.length < CALIBRATION_MIN_PAIRS) return { ok: false, pairs: diffs.length, reason: "not_enough_pairs" };
  const offset = median(diffs);
  const mad = median(diffs.map(d => Math.abs(d - offset)));
  if (mad > CALIBRATION_MAX_MAD_HPA) return { ok: false, pairs: diffs.length, mad_hpa: round1(mad), reason: "inconsistent" };
  if (offset < CALIBRATION_OFFSET_RANGE[0] || offset > CALIBRATION_OFFSET_RANGE[1]) {
    return { ok: false, pairs: diffs.length, offset_hpa: round1(offset), reason: "implausible_offset" };
  }
  return { ok: true, pairs: diffs.length, offset_hpa: Math.round(offset * 100) / 100, mad_hpa: Math.round(mad * 100) / 100 };
}

export function phonePressureStatusFromAge(ageMinutes) {
  if (ageMinutes === null || !Number.isFinite(ageMinutes)) return "unknown";
  return ageMinutes <= PHONE_PRESSURE_LIVE_MAX_AGE_MINUTES ? "live" : "stale";
}

async function loadCalibrationInputs(env, nowMs) {
  const since = new Date(nowMs - CALIBRATION_WINDOW_HOURS * 3600000).toISOString();
  const [phone, mgm] = await Promise.all([
    env.STATIONS_DB.prepare(
      "SELECT observed_at_utc, raw_hpa FROM phone_pressure_history WHERE observed_at_utc >= ? ORDER BY observed_at_utc ASC LIMIT 5000"
    ).bind(since).all(),
    // Aynı MGM gözlemi her 2 dakikalık yoklamada tekrar yazılır; gözlem zamanına göre tekilleştirilir.
    env.STATIONS_DB.prepare(
      "SELECT observed_at_utc, AVG(pressure_hpa) AS pressure_hpa FROM station_poll_history " +
      "WHERE station_key = 'eyupsultan' AND fetched_at_utc >= ? AND is_stale = 0 AND pressure_hpa IS NOT NULL " +
      "GROUP BY observed_at_utc ORDER BY observed_at_utc ASC LIMIT 20000"
    ).bind(since).all()
  ]);
  return { phoneRows: (phone && phone.results) || [], mgmRows: (mgm && mgm.results) || [] };
}

export async function ingestPhonePressure(env, request, nowMs = Date.now()) {
  if (!phonePressureConfigured(env)) return { status: 404, body: { ok: false, configured: false, error: "Telefon barometresi yapılandırılmadı" } };
  if (!(await tokenMatches(bearerToken(request), env.INDOOR_INGEST_TOKEN))) {
    return { status: 401, body: { ok: false, error: "Yetkisiz" } };
  }
  let payload;
  try {
    payload = await request.json();
  } catch (_) {
    return { status: 400, body: { ok: false, error: "Geçersiz JSON" } };
  }
  const parsed = parsePhonePressurePayload(payload, nowMs);
  if (parsed.error) return { status: 400, body: { ok: false, error: parsed.error } };
  const r = parsed.record;
  const inputs = await loadCalibrationInputs(env, nowMs);
  const calibration = computeCalibration(
    [...inputs.phoneRows.filter(row => row.observed_at_utc !== r.observed_at_utc), r], inputs.mgmRows);
  const offset = calibration.ok ? calibration.offset_hpa : null;
  const msl = offset === null ? null : round1(r.raw_hpa + offset);
  const insert = await env.STATIONS_DB.prepare(
    "INSERT OR IGNORE INTO phone_pressure_history " +
    "(observed_at_utc, received_at_utc, raw_hpa, offset_hpa, msl_hpa, calibration_pairs, sample_count) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).bind(r.observed_at_utc, r.received_at_utc, r.raw_hpa, offset, msl, calibration.pairs, r.sample_count).run();
  return {
    status: 200,
    body: {
      ok: true,
      stored: { ...r, offset_hpa: offset, msl_hpa: msl },
      calibration,
      new_record: Number(insert?.meta?.changes || 0) > 0
    }
  };
}

export async function getPhonePressureCurrent(env, nowMs = Date.now()) {
  if (!env || !env.STATIONS_DB) return { configured: false, has_data: false };
  const row = await env.STATIONS_DB.prepare(
    "SELECT observed_at_utc, received_at_utc, raw_hpa, offset_hpa, msl_hpa, calibration_pairs FROM phone_pressure_history " +
    "ORDER BY observed_at_utc DESC LIMIT 1"
  ).first();
  if (!row) return { configured: phonePressureConfigured(env), has_data: false };
  const age = (nowMs - Date.parse(row.observed_at_utc)) / 60000;
  const ageMinutes = Number.isFinite(age) ? Math.max(0, round1(age)) : null;
  return {
    configured: phonePressureConfigured(env),
    has_data: true,
    source: "Telefon barometresi (MGM Eyüpsultan'a göre ayarlı)",
    observed_at_utc: row.observed_at_utc,
    received_at_utc: row.received_at_utc,
    age_minutes: ageMinutes,
    status: phonePressureStatusFromAge(ageMinutes),
    raw_hpa: row.raw_hpa,
    offset_hpa: row.offset_hpa,
    msl_hpa: row.msl_hpa,
    calibrated: row.msl_hpa !== null && row.msl_hpa !== undefined,
    calibration_pairs: row.calibration_pairs
  };
}

export async function getPhonePressureHistory(env, hours) {
  const since = new Date(Date.now() - hours * 3600000).toISOString();
  const rows = await env.STATIONS_DB.prepare(
    "SELECT observed_at_utc, raw_hpa, msl_hpa FROM phone_pressure_history WHERE observed_at_utc >= ? ORDER BY observed_at_utc ASC LIMIT 20000"
  ).bind(since).all();
  return (rows && rows.results) || [];
}

// Balkon için kullanılabilir, ayarlanmış ve güncel telefon basıncı; yoksa null (Balkon MGM'ye döner).
export function usablePhonePressure(phone) {
  if (!phone || phone.has_data !== true || phone.status !== "live") return null;
  const msl = finiteNumber(phone.msl_hpa);
  if (msl === null || msl < 900 || msl > 1100) return null;
  return msl;
}

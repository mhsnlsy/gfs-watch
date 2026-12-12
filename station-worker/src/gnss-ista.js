// Uydu ölçümü (ISTA): İstanbul'daki IGS istasyonunun verisinden hesaplanan zenit toplam gecikmesi (ZTD)
// ve dikey toplam elektron içeriği (VTEC).
//
// Hesap GitHub Actions'ta yapılır (scripts/gnss_ista/ista_job.py) ve 15 dakikalık noktalar buraya gönderilir.
// Saatlik "ön" değerler ultra-hızlı IGS yörüngesiyle, ertesi günkü "kesin" değerler hızlı IGS ürünleriyle
// hesaplanır; kesin değer ön değerin üstüne yazılır, ön değer kesinin üstüne yazılmaz. Su buharı (PWV)
// okuma sırasında MGM Eyüpsultan basıncı ve sıcaklığıyla hesaplanır. Bu modül yalnızca kendi tablolarına
// yazar (gnss_ista, gnss_ista_runs) ve iç sensörle aynı gönderim anahtarını (INDOOR_INGEST_TOKEN) kullanır.

import { bearerToken, tokenMatches } from "./indoor-sensor.js";

export const GNSS_ISTA_MAX_BYTES = 256 * 1024;
export const GNSS_ISTA_MAX_POINTS = 400;
export const ISTA = {
  name: "ISTA (IGS, İstanbul)",
  latitude: 41.1044,
  longitude: 29.0193,
  ellipsoidal_height_m: 147.2,
  orthometric_height_m: 110 // EGM2008 jeoit ondülasyonu İstanbul'da ~37 m
};
const QUALITIES = new Set(["on", "kesin"]);
const SLOT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:(00|15|30|45):00Z$/;

const finiteIn = (v, lo, hi) => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : null);

// Saf fonksiyon: istek metni → doğrulanmış kayıt. Hata durumunda { error } döner.
export function parseGnssIstaPayload(text) {
  if (typeof text !== "string" || !text.length) return { error: "Boş gövde" };
  if (new TextEncoder().encode(text).length > GNSS_ISTA_MAX_BYTES) return { error: "Gövde çok büyük" };
  let body;
  try {
    body = JSON.parse(text);
  } catch (_) {
    return { error: "Geçersiz JSON" };
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Gövde JSON nesnesi olmalı" };
  if (!QUALITIES.has(body.quality)) return { error: "quality geçersiz" };
  if (!Array.isArray(body.points) || !body.points.length) return { error: "points boş" };
  if (body.points.length > GNSS_ISTA_MAX_POINTS) return { error: "Çok fazla nokta" };
  const points = [];
  for (const p of body.points) {
    if (!p || typeof p.t !== "string" || !SLOT_RE.test(p.t)) return { error: "Nokta zamanı geçersiz" };
    const ztd = finiteIn(p.ztd_m, 1.8, 2.8);
    const sigma = ztd === null ? null : finiteIn(p.ztd_sigma_m, 0, 0.5);
    const vtec = finiteIn(p.vtec_tecu, -10, 200);
    if (ztd === null && vtec === null) continue;
    points.push({ t: p.t, ztd_m: ztd, ztd_sigma_m: sigma, vtec_tecu: vtec });
  }
  if (!points.length) return { error: "Geçerli nokta yok" };
  return {
    record: {
      quality: body.quality,
      orbit_source: typeof body.orbit_source === "string" ? body.orbit_source.slice(0, 80) : null,
      meta_json: JSON.stringify({
        window_start_utc: body.window_start_utc || null,
        window_end_utc: body.window_end_utc || null,
        hours_used: body.hours_used ?? null,
        vtec: body.vtec && typeof body.vtec === "object" ? body.vtec : null
      }).slice(0, 2000),
      points
    }
  };
}

// Kesin değer her şeyin üstüne yazılır; ön değer yalnızca boş ya da ön değerin üstüne yazılır.
const UPSERT_SQL =
  "INSERT INTO gnss_ista (slot_utc, ztd_m, ztd_sigma_m, ztd_quality, vtec_tecu, vtec_quality, updated_at_utc) " +
  "VALUES (?1, ?2, ?3, CASE WHEN ?2 IS NULL THEN NULL ELSE ?5 END, ?4, CASE WHEN ?4 IS NULL THEN NULL ELSE ?5 END, ?6) " +
  "ON CONFLICT(slot_utc) DO UPDATE SET " +
  "ztd_m = CASE WHEN excluded.ztd_m IS NOT NULL AND (gnss_ista.ztd_quality IS NULL OR gnss_ista.ztd_quality = 'on' OR excluded.ztd_quality = 'kesin') THEN excluded.ztd_m ELSE gnss_ista.ztd_m END, " +
  "ztd_sigma_m = CASE WHEN excluded.ztd_m IS NOT NULL AND (gnss_ista.ztd_quality IS NULL OR gnss_ista.ztd_quality = 'on' OR excluded.ztd_quality = 'kesin') THEN excluded.ztd_sigma_m ELSE gnss_ista.ztd_sigma_m END, " +
  "ztd_quality = CASE WHEN excluded.ztd_m IS NOT NULL AND (gnss_ista.ztd_quality IS NULL OR gnss_ista.ztd_quality = 'on' OR excluded.ztd_quality = 'kesin') THEN excluded.ztd_quality ELSE gnss_ista.ztd_quality END, " +
  "vtec_tecu = CASE WHEN excluded.vtec_tecu IS NOT NULL AND (gnss_ista.vtec_quality IS NULL OR gnss_ista.vtec_quality = 'on' OR excluded.vtec_quality = 'kesin') THEN excluded.vtec_tecu ELSE gnss_ista.vtec_tecu END, " +
  "vtec_quality = CASE WHEN excluded.vtec_tecu IS NOT NULL AND (gnss_ista.vtec_quality IS NULL OR gnss_ista.vtec_quality = 'on' OR excluded.vtec_quality = 'kesin') THEN excluded.vtec_quality ELSE gnss_ista.vtec_quality END, " +
  "updated_at_utc = excluded.updated_at_utc";

export async function ingestGnssIsta(env, request) {
  if (!env || !env.INDOOR_INGEST_TOKEN || !env.STATIONS_DB) {
    return { status: 503, body: { ok: false, error: "Uydu ölçümü yapılandırılmadı" } };
  }
  if (!(await tokenMatches(bearerToken(request), env.INDOOR_INGEST_TOKEN))) {
    return { status: 401, body: { ok: false, error: "Yetkisiz" } };
  }
  const parsed = parseGnssIstaPayload(await request.text());
  if (parsed.error) return { status: 400, body: { ok: false, error: parsed.error } };
  const r = parsed.record;
  const now = new Date().toISOString();
  const db = env.STATIONS_DB;
  const statements = r.points.map(p => db.prepare(UPSERT_SQL).bind(p.t, p.ztd_m, p.ztd_sigma_m, p.vtec_tecu, r.quality, now));
  statements.push(db.prepare(
    "INSERT INTO gnss_ista_runs (received_at_utc, quality, orbit_source, point_count, meta_json) VALUES (?, ?, ?, ?, ?)"
  ).bind(now, r.quality, r.orbit_source, r.points.length, r.meta_json));
  statements.push(db.prepare(
    "DELETE FROM gnss_ista_runs WHERE id NOT IN (SELECT id FROM gnss_ista_runs ORDER BY id DESC LIMIT 200)"
  ));
  await db.batch(statements);
  return { status: 200, body: { ok: true, stored: r.points.length, quality: r.quality } };
}

// Deniz seviyesi basıncını istasyon yüksekliğine indirir (standart atmosfer sıcaklık düşüşü, 6,5 K/km).
export function stationPressure(seaLevelHpa, temperatureC, heightM = ISTA.orthometric_height_m) {
  const t0 = temperatureC + 273.15 + 0.0065 * heightM;
  return seaLevelHpa * Math.pow(1 - (0.0065 * heightM) / t0, 5.257);
}

// Saastamoinen hidrostatik gecikme (m).
export function zenithHydrostaticDelay(pressureHpa, latitudeDeg = ISTA.latitude, heightM = ISTA.ellipsoidal_height_m) {
  const phi = (latitudeDeg * Math.PI) / 180;
  return (0.0022768 * pressureHpa) / (1 - 0.00266 * Math.cos(2 * phi) - 0.00028 * (heightM / 1000));
}

// ZTD + yüzey basıncı/sıcaklığı → yağışa dönüşebilir su buharı (mm). Bevis (1992) Tm ilişkisi.
export function precipitableWater(ztdM, seaLevelHpa, temperatureC) {
  if (![ztdM, seaLevelHpa, temperatureC].every(Number.isFinite)) return null;
  const p = stationPressure(seaLevelHpa, temperatureC);
  const zhd = zenithHydrostaticDelay(p);
  const zwd = ztdM - zhd;
  const tm = 70.2 + 0.72 * (temperatureC + 273.15);
  const k2p = 0.221; // K/Pa
  const k3 = 3739; // K²/Pa
  const pi = 1e6 / (1000 * 461.5 * (k3 / tm + k2p));
  return { station_pressure_hpa: p, zhd_m: zhd, zwd_m: zwd, pwv_mm: zwd * 1000 * pi, conversion: pi };
}

// Her nokta için ±2 saat içindeki en yakın Eyüpsultan gözlemini bulur.
export function nearestWeather(slotMs, weather, maxGapMs = 2 * 3600000) {
  let lo = 0, hi = weather.length - 1, best = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (weather[mid].ms < slotMs) lo = mid + 1; else hi = mid - 1;
  }
  for (const i of [lo - 1, lo]) {
    const w = weather[i];
    if (!w) continue;
    const gap = Math.abs(w.ms - slotMs);
    if (gap <= maxGapMs && (!best || gap < best.gap)) best = { ...w, gap };
  }
  return best;
}

const round = (v, d) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

export function buildGnssIstaSeries(rows, weather) {
  return rows.map(row => {
    const ms = Date.parse(row.slot_utc);
    const w = nearestWeather(ms, weather);
    const pw = row.ztd_m !== null && w ? precipitableWater(row.ztd_m, w.pressure_hpa, w.temperature_c) : null;
    return {
      t: row.slot_utc,
      ztd_m: round(row.ztd_m, 4),
      ztd_sigma_m: round(row.ztd_sigma_m, 4),
      ztd_quality: row.ztd_quality || null,
      zwd_m: pw ? round(pw.zwd_m, 4) : null,
      pwv_mm: pw ? round(pw.pwv_mm, 1) : null,
      pressure_hpa: pw ? round(pw.station_pressure_hpa, 1) : null,
      vtec_tecu: round(row.vtec_tecu, 1),
      vtec_quality: row.vtec_quality || null
    };
  });
}

export async function getGnssIsta(env, hoursParam) {
  const hours = Math.min(Math.max(Number.parseInt(hoursParam, 10) || 72, 6), 24 * 31);
  const since = new Date(Date.now() - hours * 3600000).toISOString();
  const db = env.STATIONS_DB;
  const rows = (await db.prepare(
    "SELECT slot_utc, ztd_m, ztd_sigma_m, ztd_quality, vtec_tecu, vtec_quality FROM gnss_ista WHERE slot_utc >= ? ORDER BY slot_utc ASC LIMIT 3000"
  ).bind(since).all()).results || [];
  let weather = [];
  try {
    const wsince = new Date(Date.parse(since) - 3 * 3600000).toISOString();
    const wrows = (await db.prepare(
      "SELECT COALESCE(observed_at_utc, fetched_at_utc) AS t, pressure_hpa, temperature_c FROM station_poll_history " +
      "WHERE station_key = 'eyupsultan' AND fetched_at_utc >= ? AND is_stale = 0 AND pressure_hpa IS NOT NULL AND temperature_c IS NOT NULL " +
      "ORDER BY fetched_at_utc ASC LIMIT 30000"
    ).bind(wsince).all()).results || [];
    weather = wrows
      .map(r => ({ ms: Date.parse(r.t), pressure_hpa: Number(r.pressure_hpa), temperature_c: Number(r.temperature_c) }))
      .filter(r => Number.isFinite(r.ms) && r.pressure_hpa > 950 && r.pressure_hpa < 1060 && Number.isFinite(r.temperature_c))
      .sort((a, b) => a.ms - b.ms);
  } catch (_) { weather = []; }
  const runs = (await db.prepare(
    "SELECT received_at_utc, quality, orbit_source, point_count FROM gnss_ista_runs ORDER BY id DESC LIMIT 5"
  ).all()).results || [];
  const points = buildGnssIstaSeries(rows, weather);
  const latest = [...points].reverse().find(p => p.pwv_mm !== null || p.vtec_tecu !== null) || null;
  return { hours, station: ISTA, points, latest, runs };
}

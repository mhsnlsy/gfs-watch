// Uydu testi: evdeki telefonun (Sensör Köprüsü) ham GNSS ölçümü özetini saklar ve gösterir.
//
// Telefon birkaç dakika boyunca ham uydu ölçümlerini dinler, L1/L5 taşıyıcı faz, ikinci frekans ve
// kesintisiz izleme durumunu sayar, sonucu buraya gönderir. Amaç su buharı / iyonosfer ölçümü için
// telefonun uygun olup olmadığını görmek. Bu modül yalnızca kendi tablosuna (gnss_probe) yazar,
// iç sensörle aynı gönderim anahtarını (INDOOR_INGEST_TOKEN) kullanır.

import { bearerToken, tokenMatches } from "./indoor-sensor.js";

export const GNSS_PROBE_MAX_BYTES = 32 * 1024;
export const GNSS_PROBE_KEEP = 50;
const VERDICT_KEYS = ["raw", "carrier_phase_l1", "dual_frequency", "carrier_phase_l5", "continuous", "ionosphere", "water_vapor"];
const VERDICT_VALUES = new Set(["yes", "no", "unknown"]);

const shortText = (value, max = 80) => (typeof value === "string" ? value.slice(0, max) : null);

// Saf fonksiyon: istek metni → doğrulanmış kayıt. Hata durumunda { error } döner.
export function parseGnssProbePayload(text, nowMs = Date.now()) {
  if (typeof text !== "string" || !text.length) return { error: "Boş gövde" };
  if (new TextEncoder().encode(text).length > GNSS_PROBE_MAX_BYTES) return { error: "Gövde çok büyük" };
  let body;
  try {
    body = JSON.parse(text);
  } catch (_) {
    return { error: "Geçersiz JSON" };
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Gövde JSON nesnesi olmalı" };
  const verdict = body.verdict;
  if (!verdict || typeof verdict !== "object" || Array.isArray(verdict)) return { error: "verdict eksik" };
  for (const key of VERDICT_KEYS) {
    if (!VERDICT_VALUES.has(verdict[key])) return { error: "verdict." + key + " geçersiz" };
  }
  if (!Array.isArray(verdict.lines) || verdict.lines.some(line => typeof line !== "string")) return { error: "verdict.lines geçersiz" };
  const device = body.device && typeof body.device === "object" ? body.device : {};
  return {
    record: {
      received_at_utc: new Date(nowMs).toISOString(),
      device_model: shortText(device.model),
      app_version: shortText(body.app_version, 20),
      payload_json: JSON.stringify(body)
    }
  };
}

export async function ingestGnssProbe(env, request) {
  if (!env || !env.INDOOR_INGEST_TOKEN || !env.STATIONS_DB) {
    return { status: 503, body: { ok: false, error: "Uydu testi yapılandırılmadı" } };
  }
  if (!(await tokenMatches(bearerToken(request), env.INDOOR_INGEST_TOKEN))) {
    return { status: 401, body: { ok: false, error: "Yetkisiz" } };
  }
  const parsed = parseGnssProbePayload(await request.text());
  if (parsed.error) return { status: 400, body: { ok: false, error: parsed.error } };
  const r = parsed.record;
  await env.STATIONS_DB.prepare(
    "INSERT INTO gnss_probe (received_at_utc, device_model, app_version, payload_json) VALUES (?, ?, ?, ?)"
  ).bind(r.received_at_utc, r.device_model, r.app_version, r.payload_json).run();
  await env.STATIONS_DB.prepare(
    "DELETE FROM gnss_probe WHERE id NOT IN (SELECT id FROM gnss_probe ORDER BY id DESC LIMIT ?)"
  ).bind(GNSS_PROBE_KEEP).run();
  return { status: 200, body: { ok: true, received_at_utc: r.received_at_utc } };
}

// Son testler (en yenisi başta). Sonuçta gizli bilgi yoktur: cihaz modeli ve sayımlar.
export async function getGnssProbes(env, limit = 5) {
  if (!env || !env.STATIONS_DB) return [];
  const n = Math.max(1, Math.min(20, Number(limit) || 5));
  const result = await env.STATIONS_DB.prepare(
    "SELECT id, received_at_utc, device_model, app_version, payload_json FROM gnss_probe ORDER BY id DESC LIMIT ?"
  ).bind(n).all();
  return (result.results || []).map(row => {
    let payload = null;
    try { payload = JSON.parse(row.payload_json); } catch (_) {}
    return { id: row.id, received_at_utc: row.received_at_utc, device_model: row.device_model, app_version: row.app_version, probe: payload };
  });
}

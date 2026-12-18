// Production collector: Cloudflare Radar Worker Cron → validated JSON → shared LIVE_ARCHIVE R2.
const API = "https://marine-api.open-meteo.com/v1/marine";
const OUTPUT_KEY = "data/istanbul-north-sst.json";
const SCHEMA = "istanbul-north-sst.v1";
const MIN_POINTS = 2;
const VALID_RANGE_C = [2, 32];
const MAX_SOURCE_AGE_MS = 48 * 60 * 60 * 1000;
export const SST_CRON = "17 4,16 * * *"; // 07:17 and 19:17 Europe/Istanbul

export const SST_POINTS = [
  { name: "Karaburun açıkları", latitude: 41.40, longitude: 28.68 },
  { name: "Kilyos açıkları", latitude: 41.31, longitude: 29.03 },
  { name: "Rumeli Feneri açıkları", latitude: 41.29, longitude: 29.14 },
  { name: "Şile açıkları", latitude: 41.23, longitude: 29.61 },
];

export function sstRequestUrl() {
  const url = new URL(API);
  url.search = new URLSearchParams({
    latitude: SST_POINTS.map(point => point.latitude.toFixed(2)).join(","),
    longitude: SST_POINTS.map(point => point.longitude.toFixed(2)).join(","),
    current: "sea_surface_temperature",
    cell_selection: "sea",
    timezone: "GMT",
  }).toString();
  return url.toString();
}

function isoUtc(value) {
  return value.toISOString().slice(0, 19) + "Z";
}
function parseObservationTime(value) {
  if (typeof value !== "string" || !value.trim()) return NaN;
  const text = value.trim();
  const normalized = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(text) ? text : text + "Z";
  return Date.parse(normalized);
}

export function buildSstDocument(payload, now = new Date()) {
  const answers = Array.isArray(payload) ? payload : [payload];
  if (answers.length !== SST_POINTS.length) {
    throw new Error("expected " + SST_POINTS.length + " marine locations, got " + answers.length);
  }
  const points = [];
  const times = [];
  for (let index = 0; index < SST_POINTS.length; index += 1) {
    const location = SST_POINTS[index];
    const current = answers[index]?.current || {};
    const value = current.sea_surface_temperature;
    if (typeof value !== "number" || !Number.isFinite(value) ||
        value < VALID_RANGE_C[0] || value > VALID_RANGE_C[1]) continue;
    const observedMs = parseObservationTime(current.time);
    if (!Number.isFinite(observedMs) || Math.abs(now.getTime() - observedMs) > MAX_SOURCE_AGE_MS) continue;
    times.push(observedMs);
    points.push({
      name: location.name,
      latitude: location.latitude,
      longitude: location.longitude,
      sst_c: value,
    });
  }
  if (points.length < MIN_POINTS) {
    throw new Error("only " + points.length + " usable sea points; refusing to publish an incomplete average");
  }
  return {
    schema: SCHEMA,
    updated_at_utc: isoUtc(now),
    valid_at_utc: isoUtc(new Date(Math.min(...times))),
    average_c: Math.round(points.reduce((sum, point) => sum + point.sst_c, 0) / points.length * 10) / 10,
    location: "İstanbul'un kuzeyi, Karadeniz kıyısı açıkları",
    points,
    source: "Open-Meteo Marine API · Météo-France / E.U. Copernicus Marine Service",
    source_url: "https://open-meteo.com/en/docs/marine-weather-api",
    licence: "CC BY 4.0",
  };
}

export async function refreshSst(env, now = new Date(), fetcher = fetch) {
  if (!env.LIVE_ARCHIVE || typeof env.LIVE_ARCHIVE.put !== "function") {
    throw new Error("LIVE_ARCHIVE R2 binding is unavailable");
  }
  let payload = null;
  let lastError = null;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const response = await fetcher(sstRequestUrl(), {
        headers: { "User-Agent": "istanbulunhavasi.com", "Accept": "application/json" },
        signal: AbortSignal.timeout(30_000),
        cf: { cacheTtl: 0, cacheEverything: false },
      });
      if (!response.ok) throw new Error("Open-Meteo Marine HTTP " + response.status);
      payload = await response.json();
      lastError = null;
      break;
    } catch (error) {
      lastError = error;
      if (attempt < 4) await new Promise(resolve => setTimeout(resolve, 15_000 * attempt));
    }
  }
  if (lastError) throw lastError;
  const document = buildSstDocument(payload, now);
  const serialized = JSON.stringify(document);
  await env.LIVE_ARCHIVE.put(OUTPUT_KEY, serialized, {
    httpMetadata: {
      contentType: "application/json; charset=utf-8",
      cacheControl: "no-store, max-age=0",
    },
    customMetadata: {
      schema: SCHEMA,
      updated_at_utc: document.updated_at_utc,
      valid_at_utc: document.valid_at_utc,
      source: "Open-Meteo-Marine-API",
    },
  });
  return {
    ok: true,
    status: "published",
    key: OUTPUT_KEY,
    points: document.points.length,
    average_c: document.average_c,
    valid_at_utc: document.valid_at_utc,
    updated_at_utc: document.updated_at_utc,
    bytes: new TextEncoder().encode(serialized).byteLength,
  };
}

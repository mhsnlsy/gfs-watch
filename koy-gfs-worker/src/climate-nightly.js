// Nightly CERRA / ERA5 / ERA5-Land refresh for Köy and İstanbul.
// 04:30 Europe/Istanbul refreshes all six location/model combinations.
// The ten-minute Cron self-heals one missing combination at a time from 04:50.
// Köy keeps legacy cache keys (model:date); İstanbul is namespaced
// (istanbul:model:date), so one location can never overwrite the other.

import {
  MODELS,
  LOCATIONS,
  istanbulParts,
  dateKey,
  downloadHistoricalMonth,
  buildPayload,
} from "../../shared/koy-climate-core.js";

export const NIGHTLY_CRON = "30 1 * * *";
const TICK_NOT_BEFORE_MINUTES = 4 * 60 + 50;
const KEEP_DAYS = 14;

function istanbulMinutes(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Istanbul",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = type => Number(parts.find(part => part.type === type)?.value || 0);
  return get("hour") * 60 + get("minute");
}

export function climateCacheKey(locationKey, model, periodDate) {
  return locationKey === "koy"
    ? model + ":" + periodDate
    : locationKey + ":" + model + ":" + periodDate;
}

async function writePayload(env, payload) {
  const locationKey = payload.location_key || payload.location?.key || "koy";
  await env.GFS_DB.prepare(
    "INSERT INTO climate_cache (cache_key, model, period_date, payload_json, updated_at_utc) " +
    "VALUES (?, ?, ?, ?, ?) " +
    "ON CONFLICT(cache_key) DO UPDATE SET model=excluded.model, period_date=excluded.period_date, " +
    "payload_json=excluded.payload_json, updated_at_utc=excluded.updated_at_utc"
  ).bind(
    climateCacheKey(locationKey, payload.model, payload.period_date),
    payload.model,
    payload.period_date,
    JSON.stringify(payload),
    payload.updated_at_utc
  ).run();
}

async function pruneOld(env, now) {
  const cutoff = new Date(now.getTime() - KEEP_DAYS * 86400000).toISOString().slice(0, 10);
  await env.GFS_DB.prepare("DELETE FROM climate_cache WHERE period_date < ?").bind(cutoff).run();
}

export async function refreshClimateModel(env, model, now = new Date(), locationKey = "koy") {
  const location = LOCATIONS[locationKey];
  if (!location) throw new Error("Unknown climate location: " + locationKey);
  if (!MODELS[model]) throw new Error("Unknown climate model: " + model);

  const parts = istanbulParts(now);
  const downloaded = await downloadHistoricalMonth(model, parts.month, parts.year, location);
  const payload = buildPayload(model, parts, downloaded, "cloudflare-worker", location);
  const bytes = JSON.stringify(payload).length;
  if (bytes > 90000) throw new Error(model + ": " + locationKey + " payload is " + bytes + " bytes (D1 limit ~100000)");
  await writePayload(env, payload);
  return {
    location_key: locationKey,
    location: location.name,
    model,
    period_date: payload.period_date,
    history_years: [payload.historical_start_year, payload.historical_end_year],
    same_day_samples: payload.historical_day_sample_count,
    payload_bytes: bytes,
  };
}

export async function refreshClimateAll(env, now = new Date()) {
  const results = [];
  for (const locationKey of Object.keys(LOCATIONS)) {
    for (const model of Object.keys(MODELS)) {
      try {
        results.push({ ok: true, ...(await refreshClimateModel(env, model, now, locationKey)) });
      } catch (error) {
        results.push({
          ok: false,
          location_key: locationKey,
          model,
          error: String(error?.message || error),
        });
      }
    }
  }
  try { await pruneOld(env, now); } catch (_) { /* pruning is best-effort */ }
  return { ok: results.every(item => item.ok), locations: Object.keys(LOCATIONS), results };
}

export async function climateTick(env, now = new Date()) {
  if (istanbulMinutes(now) < TICK_NOT_BEFORE_MINUTES) {
    return { idle: true, reason: "before-nightly-window" };
  }
  const today = dateKey(istanbulParts(now));
  const rows = await env.GFS_DB.prepare(
    "SELECT cache_key, model FROM climate_cache WHERE period_date = ?"
  ).bind(today).all();
  const have = new Set((rows.results || []).map(row => row.cache_key));
  const missing = [];
  for (const locationKey of Object.keys(LOCATIONS)) {
    for (const model of Object.keys(MODELS)) {
      const cacheKey = climateCacheKey(locationKey, model, today);
      if (!have.has(cacheKey)) missing.push({ location_key: locationKey, model, cache_key: cacheKey });
    }
  }
  if (!missing.length) return { idle: true, reason: "cache-current" };
  const next = missing[0];
  try {
    return {
      ok: true,
      missing,
      ...(await refreshClimateModel(env, next.model, now, next.location_key)),
    };
  } catch (error) {
    return {
      ok: false,
      location_key: next.location_key,
      model: next.model,
      missing,
      error: String(error?.message || error),
    };
  }
}

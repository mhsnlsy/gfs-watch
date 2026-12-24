// Telegram cycle selection is intentionally tied to Istanbul publication windows.
// Manual GFS reconciliation trigger marker: 2026-11-17 19:xx TSİ
import { buildIstanbulInteractiveSvg, buildIstanbulAifsInteractiveSvg, buildIstanbulBriefingSvg, buildIstanbulReportText } from "./publication.js";
import { METEOPT_ECMWF_API, METEOPT_ECMWF_WEB, METEOPT_GFS_API, METEOPT_SOURCE_POLICY, meteoptSourceMetadata } from "../../shared/meteopt-source.js";
import { AI_LOCATIONS, aifsRefreshIntervalMinutes, aiArchiveNeedsRefresh, aiCycleReadyAtF180, aiForceAllowed, aiTableNeedsEnrichment, isAifsRefreshDue, readAiRuns, refreshAiRuns, viewAiRuns } from "./ai-models.js";
import { loadIstanbulTelegramFont, renderIstanbulPhotoPng, renderIstanbulBriefingPhotoPng, renderShareCardPng, shareCardReading } from "./photo.js";
import { applyKoyCoordinates, koyNotConfiguredResponse } from "../../shared/koy-config.js";
import { redactKoyResponse } from "../../shared/koy-redact.js";
import { buildMorningBulletin } from "./morning-bulletin.js";
import { refreshModelRealizationScoreArchives } from "./model-realization-scores.js";
// Istanbul GFS Worker: canonical MeteoPT collector + D1 event dispatcher
const SITE_HOME_URL = "https://istanbulunhavasi.com/";
const API_BASE = METEOPT_GFS_API;
const ISTANBUL_MODEL_POINT = {
  latitude: 41.09068801924453,
  longitude: 28.94343618192323,
};
const LOCATION = {
  name: "Istanbul",
  ...ISTANBUL_MODEL_POINT,
  // MeteoPT receives the exact requested point; GFS has a 0.25° native grid.
  nearest_gfs_grid_latitude: 41.0,
  nearest_gfs_grid_longitude: 29.0,
};
const CYCLES = [18, 12, 6, 0];
// A 45-day observation window plus the 10-day F+240 forecast lead needs
// 55 days of model starts. Keep one extra day of safety margin.
const RETENTION_DAYS = 56;
const GFS_RUN_RETENTION = 224; // four GFS cycles per day × 56 days
const ECMWF_VERIFICATION_RUN_RETENTION = 112; // two ECMWF cycles per day × 56 days
const UTC_OFFSET_MS = 3 * 60 * 60 * 1000;
const ECMWF_API_BASE = METEOPT_ECMWF_API;
const ECMWF_SOURCE_URL = METEOPT_ECMWF_WEB + "?lat=" + ISTANBUL_MODEL_POINT.latitude + "&lon=" + ISTANBUL_MODEL_POINT.longitude;
const ECMWF_LOCATION = {
  name: "Istanbul",
  ...ISTANBUL_MODEL_POINT,
};
// Upper-air model fields must use the same point as every other homepage model.
// The observed radiosonde data itself remains sourced from station TUM00017064.
const RADIOSONDE_LOCATION = {
  name: "İstanbul ortak model noktası",
  ...ISTANBUL_MODEL_POINT,
};
// Köy koordinatı depoda tutulmaz; KOY_LATITUDE / KOY_LONGITUDE secret'larından gelir.
const KOY_ECMWF_LOCATION = {
  name: "Giresun / Çanakçı",
  latitude: null,
  longitude: null,
};
function syncKoyCoordinates(env) {
  return applyKoyCoordinates(env, KOY_ECMWF_LOCATION, AI_LOCATIONS.koy);
}
function isKoyRequest(request) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  return path === "/ai/koy-verification" || url.searchParams.get("location") === "koy";
}
const ECMWF_SCHEMA = "gfs-watch.ecmwf-eps.v1";
const ECMWF_MAX_FORECAST_HOURS = 360;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    },
  });
}

// /gfs/verification and /ecmwf/verification each scan the full run archive
// (up to GFS_RUN_RETENTION / ECMWF_VERIFICATION_RUN_RETENTION rows) just to
// feed the comparison page's score chart. The underlying D1 rows only change
// every five minutes (the Cron refresh), so a short edge cache avoids
// re-scanning the archive on every page view without staling the chart
// beyond one refresh cycle.
function jsonEdgeCached(data, seconds, status = 200) {
  const response = json(data, status);
  if (status === 200) {
    response.headers.set("Cache-Control", `public, max-age=${seconds}, s-maxage=${seconds}`);
  }
  return response;
}

function valuesFromField(field) {
  if (Array.isArray(field)) return field;
  if (!field || typeof field !== "object") return [];
  if (Array.isArray(field.values)) return field.values;
  if (Array.isArray(field.data)) return field.data;
  if (Array.isArray(field.forecast)) return field.forecast;
  if (Array.isArray(field.series)) return field.series;
  return [];
}

function number(values, index) {
  const raw = values?.[index];
  if (raw === null || raw === undefined || raw === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function parseRun(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length < 10) throw new Error("MeteoPT returned an invalid run identifier");
  const key = digits.slice(0, 10);
  const year = Number(key.slice(0, 4));
  const month = Number(key.slice(4, 6)) - 1;
  const day = Number(key.slice(6, 8));
  const hour = Number(key.slice(8, 10));
  const date = new Date(Date.UTC(year, month, day, hour));
  if (!Number.isFinite(date.getTime()) || date.getUTCHours() !== hour) {
    throw new Error("MeteoPT returned an invalid run date");
  }
  return date;
}

function utcIso(date) {
  return date.toISOString().replace(/\.000Z$/, "+00:00").replace(/Z$/, "+00:00");
}

function istanbulIso(date) {
  return new Date(date.getTime() + UTC_OFFSET_MS)
    .toISOString()
    .slice(0, 16) + "+03:00";
}

async function fetchCycle(requestedHour) {
  const url = new URL(API_BASE);
  url.searchParams.set("lat", String(LOCATION.latitude));
  url.searchParams.set("lon", String(LOCATION.longitude));
  url.searchParams.set("run", String(requestedHour).padStart(2, "0"));
  url.searchParams.set("lang", "en");

  const response = await fetch(url.toString(), {
    headers: {
      "User-Agent": "GFS-Watch-Istanbul-Cloudflare/1.0",
      "Cache-Control": "no-cache",
    },
    signal: AbortSignal.timeout(45000),
  });
  if (!response.ok) throw new Error("MeteoPT HTTP " + response.status);

  const document = await response.json();
  if (!document || typeof document !== "object") {
    throw new Error("MeteoPT returned an invalid document");
  }
  const cycle = parseRun(document.run);
  if (cycle.getUTCHours() !== requestedHour) {
    throw new Error(
      "Requested " + String(requestedHour).padStart(2, "0") +
      "Z but MeteoPT returned " + utcIso(cycle)
    );
  }
  return { cycle, document, url: url.toString(), requestedHour };
}

async function fetchCycleAt(runDt, location = LOCATION) {
  const requestedHour = runDt.getUTCHours();
  const url = new URL(API_BASE);
  url.searchParams.set("lat", String(location.latitude));
  url.searchParams.set("lon", String(location.longitude));
  url.searchParams.set("date", runDt.toISOString().slice(0, 10).replaceAll("-", ""));
  url.searchParams.set("run", String(requestedHour).padStart(2, "0"));
  url.searchParams.set("lang", "en");

  const response = await fetch(url.toString(), {
    headers: {
      "User-Agent": "GFS-Watch-Istanbul-Cloudflare/1.0",
      "Cache-Control": "no-cache",
    },
    signal: AbortSignal.timeout(45000),
  });
  if (!response.ok) throw new Error("MeteoPT historical GFS HTTP " + response.status);

  const document = await response.json();
  const cycle = parseRun(document?.run);
  if (cycle.getTime() !== runDt.getTime()) {
    throw new Error("MeteoPT historical GFS returned " + utcIso(cycle) +
      ", expected " + utcIso(runDt));
  }
  return { cycle, document, url: url.toString(), requestedHour };
}

function normalize(candidate, now) {
  const steps = [];
  for (const value of candidate.document?.steps?.values || []) {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed >= 0) steps.push(Math.trunc(parsed));
  }
  if (!steps.length) throw new Error("MeteoPT returned no forecast steps");
  steps.sort((a, b) => a - b);

  const names = {
    tmp2m: "temperature_2m_c",
    rh2m: "humidity_2m_percent",
    snlevel: "snowln",
    hgt500mb: "geopotential_height_500hpa_m",
    tmp500mb: "temperature_500hpa_c",
    tmp850mb: "temperature_850hpa_c",
    wind10m: "wind_speed_10m_kmh",
    wind850: "wind_speed_850hpa_kmh",
    apcp: "precipitation_6h_mm",
  };
  const data = candidate.document?.data || {};
  const series = {};
  for (const key of Object.keys(names)) {
    series[key] = valuesFromField(data[key]);
  }
  const seriesByAlias = (...keys) => {
    for (const key of keys) {
      const values = valuesFromField(data[key]);
      if (values.length) return values;
    }
    return [];
  };
  // Accept both MeteoPT naming variants, matching the Köy GFS collector.
  const windDirection10m = seriesByAlias("wind10mdir", "winddir10m");
  const windDirection850 = seriesByAlias("wind850mdir", "wind850dir", "winddir850");

  const points = [];
  for (let index = 0; index < steps.length; index += 1) {
    const lead = steps[index];
    if (lead <= 0) continue;
    const valid = new Date(candidate.cycle.getTime() + lead * 3600000);
    const point = {
      forecast_hour: lead,
      valid_time_utc: utcIso(valid),
      valid_time_istanbul: istanbulIso(valid),
    };
    for (const [sourceKey, outputKey] of Object.entries(names)) {
      point[outputKey] = number(series[sourceKey], index);
    }
    point.wind_direction_10m_deg = number(windDirection10m, index);
    point.wind_direction_850hpa_deg = number(windDirection850, index);
    points.push(point);
  }

  const byDay = new Map();
  for (const point of points) {
    const day = point.valid_time_istanbul.slice(0, 10);
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(point);
  }

  const daily = [];
  for (const [day, dayPoints] of [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const values = key => dayPoints
      .map(point => point[key])
      .filter(value => value !== null && Number.isFinite(value));
    const temp = values("temperature_2m_c");
    const humidity = values("humidity_2m_percent");
    const temp850 = values("temperature_850hpa_c");
    const rain = values("precipitation_6h_mm");
    const wind = values("wind_speed_10m_kmh");
    const wind850 = values("wind_speed_850hpa_kmh");
    const windPeak = dayPoints
      .filter(point => number(point.wind_speed_10m_kmh) !== null)
      .sort((a, b) => Number(b.wind_speed_10m_kmh) - Number(a.wind_speed_10m_kmh))[0] || null;
    daily.push({
      date_istanbul: day,
      temperature_min_c: temp.length ? Math.min(...temp) : null,
      temperature_max_c: temp.length ? Math.max(...temp) : null,
      humidity_min_percent: humidity.length ? Math.min(...humidity) : null,
      humidity_max_percent: humidity.length ? Math.max(...humidity) : null,
      temperature_850hpa_min_c: temp850.length ? Math.min(...temp850) : null,
      temperature_850hpa_max_c: temp850.length ? Math.max(...temp850) : null,
      precipitation_total_mm: rain.length
        ? rain.reduce((sum, value) => sum + Math.max(0, value), 0)
        : null,
      wind_speed_max_10m_kmh: wind.length ? Math.max(...wind) : null,
      wind_direction_max_10m_deg: windPeak ? windPeak.wind_direction_10m_deg ?? null : null,
      wind_speed_max_850hpa_kmh: wind850.length ? Math.max(...wind850) : null,
    });
  }

  const hasF72 = steps.includes(72);
  const hasF180 = steps.includes(180);
  const hasF360 = steps.includes(360);
  const first = points[0] || {};
  const payload = {
    schema: "gfs-watch.forecast.v1",
    source_policy: METEOPT_SOURCE_POLICY,
    model: "ncep_gfs_global",
    forecast_source: "meteopt",
    source_policy: METEOPT_SOURCE_POLICY,
    run_id_utc: utcIso(candidate.cycle),
    published_at_utc: utcIso(now),
    location: LOCATION,
    sources: meteoptSourceMetadata({
      forecast: "MeteoPT GFS point forecast (Istanbul, TR)",
      forecast_url: candidate.url,
    }),
    // Direction counts make upstream direction-series regressions visible in
    // the live API instead of leaving the table arrows silently blank.
    wind_direction_10m_numeric_points: points.filter(point =>
      point.wind_direction_10m_deg !== null
    ).length,
    wind_direction_850hpa_numeric_points: points.filter(point =>
      point.wind_direction_850hpa_deg !== null
    ).length,
    f72: {
      available: hasF72,
      forecast_hour: 72,
      source: "MeteoPT",
    },
    f180: {
      available: hasF180,
      forecast_hour: 180,
      source: "MeteoPT",
    },
    f360: {
      available: hasF360,
      forecast_hour: 360,
      source: "MeteoPT",
    },
    noaa_source_file: {
      f72_available: hasF72,
      f72_source_name: hasF72 ? "MeteoPT" : null,
      f180_available: hasF180,
      f180_source_name: hasF180 ? "MeteoPT" : null,
      f180_source_url: API_BASE,
      f360_available: hasF360,
      f360_source_name: hasF360 ? "MeteoPT" : null,
      f360_source_url: API_BASE,
    },
    current_conditions: {
      temperature_2m_c: first.temperature_2m_c ?? null,
      precipitation_mm: first.precipitation_6h_mm ?? null,
      wind_speed_10m_kmh: first.wind_speed_10m_kmh ?? null,
      mean_sea_level_pressure_hpa: null,
    },
    daily_summary: daily,
    forecast_6_hourly: points,
    wind_direction_10m_numeric_points: points.filter(point =>
      point.wind_direction_10m_deg !== null
    ).length,
    wind_direction_850hpa_numeric_points: points.filter(point =>
      point.wind_direction_850hpa_deg !== null
    ).length,
    forecast_horizon_hours: Math.max(...steps),
    forecast_valid_until_utc: points.length ? points[points.length - 1].valid_time_utc : null,
  };
  return { payload, hasF72, hasF180, stepCount: steps.length };
}

async function getCurrent(env, key) {
  const row = await env.GFS_DB.prepare(
    "SELECT run_id_utc, payload_json, updated_at_utc FROM gfs_current WHERE key = ?"
  ).bind(key).first();
  if (!row) return null;
  return {
    run_id_utc: row.run_id_utc,
    payload: JSON.parse(row.payload_json),
    updated_at_utc: row.updated_at_utc,
  };
}

async function writeCurrent(env, key, payload) {
  const updatedAt = new Date().toISOString();
  await env.GFS_DB.prepare(
    "INSERT INTO gfs_current (key, run_id_utc, payload_json, updated_at_utc) VALUES (?, ?, ?, ?) " +
    "ON CONFLICT(key) DO UPDATE SET run_id_utc=excluded.run_id_utc, " +
    "payload_json=excluded.payload_json, updated_at_utc=excluded.updated_at_utc"
  ).bind(key, payload.run_id_utc, JSON.stringify(payload), updatedAt).run();
}

async function archiveRun(env, payload) {
  const storedAt = new Date().toISOString();
  const serialized = JSON.stringify(payload);
  const existing = await env.GFS_DB.prepare(
    "SELECT payload_json FROM gfs_runs WHERE run_id_utc = ?"
  ).bind(payload.run_id_utc).first();
  let inserted = false;
  let changed = false;

  if (!existing) {
    const result = await env.GFS_DB.prepare(
      "INSERT OR IGNORE INTO gfs_runs (run_id_utc, payload_json, published_at_utc, stored_at_utc) VALUES (?, ?, ?, ?)"
    ).bind(payload.run_id_utc, serialized, payload.published_at_utc || payload.run_id_utc, storedAt).run();
    inserted = Number(result.meta?.changes || 0) > 0;
    changed = inserted;
  }

  // Refresh an existing cycle with corrected/enriched fields.
  if (existing && existing.payload_json !== serialized) {
    changed = true;
    await env.GFS_DB.prepare(
      "UPDATE gfs_runs SET payload_json = ?, published_at_utc = ?, stored_at_utc = ? WHERE run_id_utc = ?"
    ).bind(serialized, payload.published_at_utc || payload.run_id_utc, storedAt, payload.run_id_utc).run();
  }

  // Keep a durable per-cycle copy in R2 as well as the rolling D1 index.
  // D1 serves the active verification window; R2 preserves older history.
  if (changed && env.ECMWF_ARCHIVE) {
    const archiveKey = "data/gfs/" +
      String(payload.run_id_utc).replace(/[^0-9]/g, "") + ".json";
    try {
      await env.ECMWF_ARCHIVE.put(archiveKey, serialized, {
        httpMetadata: { contentType: "application/json", cacheControl: "public, max-age=3600" },
      });
    } catch (error) {
      console.warn(JSON.stringify({
        event: "gfs_r2_archive_write_failed",
        run_id_utc: payload.run_id_utc,
        message: String(error?.message || error).slice(0, 180),
      }));
    }
  }
  return inserted;
}

async function listRuns(env, limit = GFS_RUN_RETENTION) {
  const result = await env.GFS_DB.prepare(
    "SELECT payload_json FROM gfs_runs ORDER BY run_id_utc DESC LIMIT ?"
  ).bind(limit).all();
  return (result.results || []).map(row => JSON.parse(row.payload_json));
}

async function enqueueReportDispatch(env, runId, createdAt) {
  // Re-open an unfinished publication even when a stale/previous queue row
  // already exists. INSERT OR IGNORE alone cannot recover a row left in a
  // terminal state before the report assets were created.
  await env.GFS_DB.prepare(
    "INSERT INTO gfs_report_dispatch_queue (run_id_utc, status, attempts, created_at_utc, last_error) " +
    "VALUES (?, 'pending', 0, ?, NULL) " +
    "ON CONFLICT(run_id_utc) DO UPDATE SET " +
    "status = CASE WHEN EXISTS (" +
    "SELECT 1 FROM gfs_report_publications p WHERE p.run_id_utc = ? AND p.status = 'sent'" +
    ") THEN gfs_report_dispatch_queue.status ELSE 'pending' END, " +
    "attempts = CASE WHEN EXISTS (" +
    "SELECT 1 FROM gfs_report_publications p WHERE p.run_id_utc = ? AND p.status = 'sent'" +
    ") THEN gfs_report_dispatch_queue.attempts ELSE 0 END, " +
    "last_error = CASE WHEN EXISTS (" +
    "SELECT 1 FROM gfs_report_publications p WHERE p.run_id_utc = ? AND p.status = 'sent'" +
    ") THEN gfs_report_dispatch_queue.last_error ELSE NULL END"
  ).bind(runId, createdAt, runId, runId, runId).run();
}

async function fetchActiveEnkaStationObservation(env) {
  if (!env.STATIONS?.fetch) throw new Error("Active station Service Binding is unavailable");
  const response = await env.STATIONS.fetch("https://internal/api/stations/enka?report=" + Date.now(), {
    headers: { "Cache-Control": "no-cache", "Pragma": "no-cache" }
  });
  if (!response.ok) throw new Error("Active ENKA station panel returned HTTP " + response.status);
  const payload = await response.json();
  if (payload?.ok !== true || !payload?.station) {
    throw new Error("Active ENKA station panel returned no current observation");
  }
  return payload.station;
}

async function processQueuedReports(env) {
  const staleBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  // Telegram reports must follow the Istanbul publication window, not merely
  // the oldest/newest F180 job in the queue. Otherwise a late queue retry can
  // publish yesterday's 06Z report after the 12Z cycle is already due.
  function expectedReportRunId(now) {
    const local = new Date(now.getTime() + UTC_OFFSET_MS);
    const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
    let cycleHour;
    let dayOffset = 0;
    if (minutes >= 19 * 60 + 20) cycleHour = 12;
    else if (minutes >= 13 * 60 + 20) cycleHour = 6;
    else if (minutes >= 7 * 60 + 20) cycleHour = 0;
    else {
      cycleHour = 18;
      dayOffset = -1;
    }
    const date = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), cycleHour));
    date.setUTCDate(date.getUTCDate() + dayOffset);
    return utcIso(date);
  }

  const expectedRun = expectedReportRunId(new Date());
  const result = await env.GFS_DB.prepare(
    "SELECT run_id_utc, attempts FROM gfs_report_dispatch_queue " +
    "WHERE attempts < 288 AND run_id_utc = ? AND " +
    "(status = 'pending' OR (status = 'processing' AND dispatched_at_utc < ?)) " +
    "ORDER BY run_id_utc DESC LIMIT 1"
  ).bind(expectedRun, staleBefore).all();
  let job = (result.results || [])[0];
  // A cycle can already be archived while its dispatch row was missed by a
  // transient reconcile race. In that case create the pending job on demand
  // instead of leaving the current cycle unpublished (and its SVG at 404).
  if (!job) {
    const archivedExpected = await env.GFS_DB.prepare(
      "SELECT run_id_utc FROM gfs_runs WHERE run_id_utc = ? LIMIT 1"
    ).bind(expectedRun).first();
    if (archivedExpected?.run_id_utc) {
      await enqueueReportDispatch(env, expectedRun, new Date().toISOString());
      const retry = await env.GFS_DB.prepare(
        "SELECT run_id_utc, attempts FROM gfs_report_dispatch_queue " +
        "WHERE run_id_utc = ? AND attempts < 288 AND status = 'pending' LIMIT 1"
      ).bind(expectedRun).first();
      job = retry || null;
    }
  }
  if (!job) return {
    queued: 0,
    published: 0,
    failed: 0,
    waiting_for_expected_cycle: expectedRun,
  };

  const claimTime = new Date().toISOString();
  const claim = await env.GFS_DB.prepare(
    "UPDATE gfs_report_dispatch_queue SET status = 'processing', attempts = attempts + 1, " +
    "dispatched_at_utc = ?, last_error = NULL WHERE run_id_utc = ? AND " +
    "(status = 'pending' OR (status = 'processing' AND dispatched_at_utc < ?))"
  ).bind(claimTime, job.run_id_utc, staleBefore).run();
  if (Number(claim.meta?.changes || 0) !== 1) {
    return { queued: 1, published: 0, failed: 0, claimed: false };
  }

  try {
    const archive = await env.GFS_DB.prepare(
      "SELECT payload_json FROM gfs_runs WHERE run_id_utc <= ? ORDER BY run_id_utc DESC LIMIT 4"
    ).bind(job.run_id_utc).all();
    const runs = (archive.results || []).map(row => JSON.parse(row.payload_json))
      .sort((a, b) => Date.parse(a.run_id_utc) - Date.parse(b.run_id_utc));
    if (!runs.some(run => run.run_id_utc === job.run_id_utc)) {
      await env.GFS_DB.prepare(
        "UPDATE gfs_report_dispatch_queue SET status = 'pending', attempts = MAX(0, attempts - 1), " +
        "dispatched_at_utc = NULL WHERE run_id_utc = ? AND status = 'processing'"
      ).bind(job.run_id_utc).run();
      console.log(JSON.stringify({
        event: "istanbul_report_waiting_for_archived_cycle",
        run_id_utc: job.run_id_utc,
        available_cycles: runs.length,
      }));
      return { queued: 1, published: 0, failed: 0, waiting_for_archive: true };
    }

    const target = runs[runs.length - 1];
    const chart = buildIstanbulInteractiveSvg(runs);
    let stationObservation = null;
    try {
      stationObservation = await fetchActiveEnkaStationObservation(env);
    } catch (stationError) {
      console.error(JSON.stringify({
        event: "istanbul_report_station_fetch_error",
        run_id_utc: target.run_id_utc,
        message: String(stationError?.message || stationError),
      }));
    }
    const reportText = buildIstanbulReportText(target, new Date(), stationObservation);
    if (!env.ECMWF_ARCHIVE) throw new Error("R2 image archive binding is unavailable");
    const pngAssetKey = "data/" + chart.key.replace(/^notifications\//, "notifications/").replace(/\.svg$/i, "-telegram-home-4panel-v3.png");
    const briefing = buildIstanbulBriefingSvg(target, new Date(), stationObservation);
    const briefingPngAssetKey = "data/" + briefing.key.replace(/^notifications\//, "notifications/").replace(/\.svg$/i, "-telegram-5day.png");
    const telegramFont = await loadIstanbulTelegramFont(env.ECMWF_ARCHIVE);
    const pngBytes = await renderIstanbulPhotoPng(chart.body, telegramFont);
    const briefingPngBytes = await renderIstanbulBriefingPhotoPng(briefing.body, telegramFont);
    await env.ECMWF_ARCHIVE.put(pngAssetKey, pngBytes, {
      httpMetadata: { contentType: "image/png", cacheControl: "public, max-age=3600" },
    });
    await env.ECMWF_ARCHIVE.put(briefingPngAssetKey, briefingPngBytes, {
      httpMetadata: { contentType: "image/png", cacheControl: "public, max-age=3600" },
    });
    const now = new Date().toISOString();
    const imagePath = chart.key.slice("notifications/".length);
    const briefingImagePath = briefing.key.slice("notifications/".length);
    const images = [
      {
        label: "5 günlük özet · yağış saatleri ve sıcaklık eğilimi",
        path: briefingImagePath,
        links: [
          { label: "Yağış saatleri kutusunu aç", url: SITE_HOME_URL + "#brief-rain" },
          { label: "5 günlük sıcaklık kutusunu aç", url: SITE_HOME_URL + "#brief-temperature-trend-row" },
        ],
      },
      {
        label: runs.length + " GFS döngüsü · aynı geçerlilik saatleri (TSİ)",
        path: imagePath,
        links: [
          { label: "GFS karşılaştırma kutusunu aç", url: SITE_HOME_URL + "#koy-gfs-comparison-container" },
        ],
      },
    ];

    await putPublicationAsset(env, {
      key: chart.key,
      run_id_utc: chart.run_id_utc,
      content_type: "image/svg+xml; charset=utf-8",
      encoding: "utf8",
      body: chart.body,
    });
    await putPublicationAsset(env, {
      key: briefing.key,
      run_id_utc: briefing.run_id_utc,
      content_type: "image/svg+xml; charset=utf-8",
      encoding: "utf8",
      body: briefing.body,
    });

    const existingLatest = await getPublicationAsset(env, "notifications/latest.json");
    let shouldUpdateLatest = true;
    let previousItems = [];
    if (existingLatest?.body) {
      try {
        const existing = JSON.parse(existingLatest.body);
        if (existing.run_id_utc && Date.parse(existing.run_id_utc) > Date.parse(target.run_id_utc)) {
          shouldUpdateLatest = false;
        }
        if (Array.isArray(existing.items)) previousItems = existing.items;
        else if (existing.run_id_utc && existing.report_text) {
          previousItems = [{
            id: existing.run_id_utc,
            run_id_utc: existing.run_id_utc,
            published_at_utc: existing.published_at_utc || existing.updated_at_utc || existing.run_id_utc,
            title: existing.title || "İstanbul GFS · F180 tamamlandı",
            cycle_label: existing.cycle_label || "MeteoPT GFS",
            report_text: existing.report_text,
            images: Array.isArray(existing.images) ? existing.images : [],
          }];
        }
      } catch (_) {
        // Replace a malformed legacy manifest with a validated native manifest.
      }
    }

    await env.GFS_DB.prepare(
      "INSERT OR IGNORE INTO gfs_report_publications " +
      "(run_id_utc, report_text, svg_asset_key, png_asset_key, briefing_svg_asset_key, briefing_png_asset_key, status, attempts, created_at_utc, updated_at_utc) " +
      "VALUES (?, ?, ?, ?, ?, ?, 'archived', 0, ?, ?) " +
      "ON CONFLICT(run_id_utc) DO UPDATE SET report_text=excluded.report_text, " +
      "svg_asset_key=excluded.svg_asset_key, png_asset_key=excluded.png_asset_key, " +
      "briefing_svg_asset_key=excluded.briefing_svg_asset_key, briefing_png_asset_key=excluded.briefing_png_asset_key, " +
      "status = 'archived', updated_at_utc=excluded.updated_at_utc WHERE gfs_report_publications.status <> 'sent'"
    ).bind(target.run_id_utc, reportText, chart.key, pngAssetKey, briefing.key, briefingPngAssetKey, now, now).run();

    const currentItem = {
      id: target.run_id_utc,
      run_id_utc: target.run_id_utc,
      published_at_utc: now,
      title: "İstanbul GFS · F180 tamamlandı",
      cycle_label: "MeteoPT GFS",
      report_text: reportText,
      images,
    };
    const uniqueItems = new Map();
    for (const item of previousItems) {
      const runId = String(item?.run_id_utc || item?.id || "");
      if (runId && Number.isFinite(Date.parse(runId))) uniqueItems.set(runId, item);
    }
    uniqueItems.set(target.run_id_utc, currentItem);
    const retainedItems = [...uniqueItems.values()]
      .sort((a, b) => Date.parse(b.run_id_utc || b.id) - Date.parse(a.run_id_utc || a.id))
      .slice(0, 4);

    const manifest = {
      schema: "gfs-watch.notifications.v1",
      updated_at_utc: now,
      run_id_utc: retainedItems[0]?.run_id_utc || target.run_id_utc,
      published_at_utc: retainedItems[0]?.published_at_utc || now,
      title: retainedItems[0]?.title || "İstanbul GFS · F180 tamamlandı",
      cycle_label: retainedItems[0]?.cycle_label || "MeteoPT GFS",
      report_text: retainedItems[0]?.report_text || reportText,
      images: retainedItems[0]?.images || images,
      items: retainedItems,
    };
    if (shouldUpdateLatest) {
      await putPublicationAsset(env, {
        key: "notifications/latest.json",
        run_id_utc: target.run_id_utc,
        content_type: "application/json; charset=utf-8",
        encoding: "utf8",
        body: JSON.stringify(manifest),
      });
    }

    await env.GFS_DB.prepare(
      "UPDATE gfs_report_dispatch_queue SET status = 'published', dispatched_at_utc = ?, " +
      "last_error = NULL WHERE run_id_utc = ? AND status = 'processing'"
    ).bind(now, job.run_id_utc).run();

    console.log(JSON.stringify({
      event: "istanbul_report_published_in_cloudflare",
      run_id_utc: target.run_id_utc,
      svg_asset_key: chart.key,
      common_valid_time_count: chart.common_valid_time_count,
      latest_manifest_updated: shouldUpdateLatest,
    }));
    return {
      queued: 1,
      published: 1,
      failed: 0,
      run_id_utc: target.run_id_utc,
      common_valid_time_count: chart.common_valid_time_count,
    };
  } catch (error) {
    const message = String(error?.message || error).slice(0, 500);
    await env.GFS_DB.prepare(
      "UPDATE gfs_report_dispatch_queue SET status = 'pending', dispatched_at_utc = NULL, last_error = ? " +
      "WHERE run_id_utc = ? AND status = 'processing'"
    ).bind(message, job.run_id_utc).run();
    console.error(JSON.stringify({
      event: "istanbul_native_report_retry",
      run_id_utc: job.run_id_utc,
      message,
    }));
    return { queued: 1, published: 0, failed: 1, error: message };
  }
}

async function telegramApi(env, method, body, isForm = false) {
  const token = env.TELEGRAM_TOKEN;
  const url = "https://api.telegram.org/bot" + token + "/" + method;
  const response = await fetch(url, {
    method: "POST",
    headers: isForm ? undefined : { "Content-Type": "application/json" },
    body: isForm ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.ok !== true) {
    throw new Error("Telegram " + method + " failed: HTTP " + response.status + " " +
      String(payload.description || "unknown error").slice(0, 300));
  }
  return payload.result || {};
}

async function queueAifsF180TelegramPublication(env) {
  if (!env.ECMWF_ARCHIVE) throw new Error("AIFS Telegram image archive binding is unavailable");
  const document = await readAiRuns(env);
  if (!document) return { queued: 0, waiting_for_aifs_archive: true };
  const aifsRuns = (document.models?.aifs?.runs || [])
    .filter(run => run?.run_id_utc && aiCycleReadyAtF180(run))
    .slice()
    .sort((a, b) => Date.parse(a.run_id_utc) - Date.parse(b.run_id_utc))
    .slice(-4);
  if (aifsRuns.length < 4) {
    return { queued: 0, waiting_for_four_f180_cycles: true, available_cycles: aifsRuns.length };
  }

  const target = aifsRuns[aifsRuns.length - 1];
  const existing = await env.GFS_DB.prepare(
    "SELECT status FROM ai_report_publications WHERE run_id_utc = ? LIMIT 1"
  ).bind(target.run_id_utc).first();
  if (existing) return { queued: 0, already_registered: true, status: existing.status, run_id_utc: target.run_id_utc };

  const chart = buildIstanbulAifsInteractiveSvg(aifsRuns);
  const pngAssetKey = "data/" + chart.key.replace(/^notifications\//, "notifications/")
    .replace(/\.svg$/i, "-telegram-aifs-4panel.png");
  const font = await loadIstanbulTelegramFont(env.ECMWF_ARCHIVE);
  const pngBytes = await renderIstanbulPhotoPng(chart.body, font);
  await putPublicationAsset(env, {
    key: chart.key,
    run_id_utc: chart.run_id_utc,
    content_type: "image/svg+xml; charset=utf-8",
    encoding: "utf8",
    body: chart.body,
  });
  await env.ECMWF_ARCHIVE.put(pngAssetKey, pngBytes, {
    httpMetadata: { contentType: "image/png", cacheControl: "public, max-age=3600" },
  });

  const now = new Date().toISOString();
  await env.GFS_DB.prepare(
    "INSERT OR IGNORE INTO ai_report_publications " +
    "(run_id_utc, svg_asset_key, png_asset_key, status, attempts, created_at_utc, updated_at_utc) " +
    "VALUES (?, ?, ?, 'pending', 0, ?, ?)"
  ).bind(target.run_id_utc, chart.key, pngAssetKey, now, now).run();

  const registered = await env.GFS_DB.prepare(
    "SELECT status FROM ai_report_publications WHERE run_id_utc = ? LIMIT 1"
  ).bind(target.run_id_utc).first();
  console.log(JSON.stringify({
    event: "istanbul_aifs_f180_telegram_queued",
    run_id_utc: target.run_id_utc,
    cycles: aifsRuns.length,
    common_valid_time_count: chart.common_valid_time_count,
    svg_asset_key: chart.key,
  }));
  return {
    queued: 1,
    run_id_utc: target.run_id_utc,
    status: registered?.status || "pending",
    common_valid_time_count: chart.common_valid_time_count,
  };
}

async function deliverPendingTelegram(env) {
  if (!env.TELEGRAM_TOKEN || !env.TELEGRAM_CHAT_ID) {
    return { configured: false, delivered: 0, waiting: true, model: "ECMWF AIFS" };
  }

  const now = new Date().toISOString();
  const leaseUntil = new Date(Date.now() + 5 * 60 * 1000).toISOString();
  const result = await env.GFS_DB.prepare(
    "SELECT run_id_utc, svg_asset_key, png_asset_key, status, attempts, telegram_message_id " +
    "FROM ai_report_publications WHERE attempts < 288 AND " +
    "(status IN ('pending', 'partial') OR (status = 'sending' AND lease_until_utc < ?)) " +
    "ORDER BY created_at_utc ASC LIMIT 1"
  ).bind(now).all();
  const publication = (result.results || [])[0];
  if (!publication) return { configured: true, delivered: 0, model: "ECMWF AIFS" };

  const claimed = await env.GFS_DB.prepare(
    "UPDATE ai_report_publications SET status = 'sending', attempts = attempts + 1, " +
    "lease_until_utc = ?, updated_at_utc = ? WHERE run_id_utc = ? AND attempts < 288 AND " +
    "(status IN ('pending', 'partial') OR (status = 'sending' AND lease_until_utc < ?))"
  ).bind(leaseUntil, now, publication.run_id_utc, now).run();
  if (Number(claimed.meta?.changes || 0) !== 1) {
    return { configured: true, delivered: 0, claimed: false, model: "ECMWF AIFS" };
  }

  try {
    let object = publication.png_asset_key
      ? await env.ECMWF_ARCHIVE.get(publication.png_asset_key)
      : null;
    let bytes;
    if (object) {
      bytes = new Uint8Array(await object.arrayBuffer());
    } else {
      const asset = await getPublicationAsset(env, publication.svg_asset_key);
      if (!asset || typeof asset.body !== "string") throw new Error("AIFS F180 comparison SVG is missing");
      const font = await loadIstanbulTelegramFont(env.ECMWF_ARCHIVE);
      bytes = await renderIstanbulPhotoPng(asset.body, font);
      const pngKey = "data/" + publication.svg_asset_key.replace(/^notifications\//, "notifications/")
        .replace(/\.svg$/i, "-telegram-aifs-4panel.png");
      await env.ECMWF_ARCHIVE.put(pngKey, bytes, {
        httpMetadata: { contentType: "image/png", cacheControl: "public, max-age=3600" },
      });
      await env.GFS_DB.prepare(
        "UPDATE ai_report_publications SET png_asset_key = ?, updated_at_utc = ? WHERE run_id_utc = ? AND status = 'sending'"
      ).bind(pngKey, new Date().toISOString(), publication.run_id_utc).run();
      publication.png_asset_key = pngKey;
    }

    const form = new FormData();
    form.set("chat_id", env.TELEGRAM_CHAT_ID);
    form.set("caption",
      "📊 İstanbul AIFS · son 4 döngü karşılaştırması · F180 tamamlandı\n\n" +
      '<a href="' + SITE_HOME_URL + '">AIFS karşılaştırmasını aç</a>'
    );
    form.set("parse_mode", "HTML");
    form.set("photo", new Blob([bytes], { type: "image/png" }),
      (publication.png_asset_key.split("/").pop() || "istanbul-aifs-f180-comparison.png"));
    const message = await telegramApi(env, "sendPhoto", form, true);
    const at = new Date().toISOString();
    await env.GFS_DB.prepare(
      "UPDATE ai_report_publications SET status = 'sent', telegram_message_id = ?, " +
      "lease_until_utc = NULL, updated_at_utc = ?, sent_at_utc = ?, last_error = NULL WHERE run_id_utc = ? AND status = 'sending'"
    ).bind(String(message.message_id), at, at, publication.run_id_utc).run();
    console.log(JSON.stringify({
      event: "istanbul_aifs_f180_telegram_delivered",
      run_id_utc: publication.run_id_utc,
      message_id: message.message_id,
    }));
    return {
      configured: true,
      delivered: 1,
      model: "ECMWF AIFS",
      run_id_utc: publication.run_id_utc,
      message_id: message.message_id,
    };
  } catch (error) {
    const at = new Date().toISOString();
    const message = String(error?.message || error).slice(0, 500);
    await env.GFS_DB.prepare(
      "UPDATE ai_report_publications SET status = 'partial', lease_until_utc = NULL, " +
      "updated_at_utc = ?, last_error = ? WHERE run_id_utc = ? AND status = 'sending'"
    ).bind(at, message, publication.run_id_utc).run();
    console.error(JSON.stringify({
      event: "istanbul_aifs_telegram_delivery_failed",
      run_id_utc: publication.run_id_utc,
      message,
    }));
    return { configured: true, delivered: 0, partial: true, model: "ECMWF AIFS", error: message };
  }
}

function ecmwfRunCandidates(now = new Date(), limit = 2) {
  const hour = now.getUTCHours() >= 12 ? 12 : 0;
  const latest = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour));
  return Array.from({ length: limit }, (_, index) => new Date(latest.getTime() - index * 12 * 3600000));
}

function ecmwfNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function ecmwfSeries(document, name) {
  const values = document?.data?.[name]?.values;
  return Array.isArray(values) ? values : [];
}

async function fetchEcmwfDocument(runDt, location = ECMWF_LOCATION) {
  const url = new URL(ECMWF_API_BASE);
  url.searchParams.set("lat", String(location.latitude));
  url.searchParams.set("lon", String(location.longitude));
  url.searchParams.set("date", runDt.toISOString().slice(0, 10).replaceAll("-", ""));
  url.searchParams.set("run", String(runDt.getUTCHours()).padStart(2, "0"));
  url.searchParams.set("lang", "en");
  const response = await fetch(url.toString(), {
    headers: { "User-Agent": "GFS-Watch-Istanbul-Cloudflare/1.0", "Cache-Control": "no-cache" },
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error("MeteoPT ECMWF HTTP " + response.status);
  const raw = await response.json();
  const expected = runDt.toISOString().slice(0, 13).replace(/[-:T]/g, "");
  if (String(raw?.run || "") !== expected) {
    throw new Error("MeteoPT ECMWF returned run " + String(raw?.run || "empty") + ", expected " + expected);
  }
  // Keep each source-array index beside its forecast hour. This preserves the
  // alignment when the provider includes an F0 value but the public series
  // intentionally starts at F3.
  const rawSteps = (raw?.steps?.values || [])
    .map((value, index) => ({ hour: Number(value), index }))
    .filter(item => Number.isInteger(item.hour) && item.hour >= 0 &&
      item.hour <= ECMWF_MAX_FORECAST_HOURS && item.hour % 3 === 0)
    .sort((a, b) => a.hour - b.hour);
  const steps = rawSteps.filter(item => item.hour > 0);
  const temperature = ecmwfSeries(raw, "tmp2m");
  const geopotential500 = ecmwfSeries(raw, "hgt500mb");
  const temperature500 = ecmwfSeries(raw, "tmp500mb");
  const temperature850 = ecmwfSeries(raw, "tmp850mb");
  const wind = ecmwfSeries(raw, "wind10m");
  const windDirection = ecmwfSeries(raw, "wind10mdir");
  const wind850 = ecmwfSeries(raw, "wind850");
  const rain = ecmwfSeries(raw, "apcp");
  const pressure = ecmwfSeries(raw, "prmsl");
  const humidity = ecmwfSeries(raw, "rh2m");
  const snowLevel = ecmwfSeries(raw, "snlevel");
  const windDirection850 = ecmwfSeries(raw, "wind850mdir").length ? ecmwfSeries(raw, "wind850mdir")
    : ecmwfSeries(raw, "wind850dir").length ? ecmwfSeries(raw, "wind850dir") : ecmwfSeries(raw, "winddir850");
  const upperAirForecast = rawSteps.map(item => {
    const valid = new Date(runDt.getTime() + item.hour * 3600000);
    return {
      forecast_hour: item.hour,
      valid_time_utc: valid.toISOString().replace(".000Z", "+00:00"),
      geopotential_height_500hpa_m: ecmwfNumber(geopotential500[item.index]),
      temperature_500hpa_c: ecmwfNumber(temperature500[item.index]),
      temperature_850hpa_c: ecmwfNumber(temperature850[item.index]),
    };
  }).filter(item =>
    item.geopotential_height_500hpa_m !== null || item.temperature_500hpa_c !== null || item.temperature_850hpa_c !== null
  );
  const forecasts = [];
  let previousHour = 0;
  for (let i = 0; i < steps.length; i += 1) {
    const sourceIndex = steps[i].index;
    const forecastHour = steps[i].hour;
    const values = {
      temperature: ecmwfNumber(temperature[sourceIndex]),
      temperature500: ecmwfNumber(temperature500[sourceIndex]),
      temperature850: ecmwfNumber(temperature850[sourceIndex]),
      wind: ecmwfNumber(wind[sourceIndex]),
      windDirection: ecmwfNumber(windDirection[sourceIndex]),
      wind850: ecmwfNumber(wind850[sourceIndex]),
      rain: ecmwfNumber(rain[sourceIndex]),
      pressure: ecmwfNumber(pressure[sourceIndex]),
    };
    if (Object.values(values).some(value => value === null)) continue;
    const valid = new Date(runDt.getTime() + forecastHour * 3600000);
    const local = new Date(valid.getTime() + UTC_OFFSET_MS);
    forecasts.push({
      forecast_hour: forecastHour,
      valid_time_utc: valid.toISOString().replace(".000Z", "+00:00"),
      valid_time_istanbul: local.toISOString().slice(0, 16) + "+03:00",
      temperature_2m_c: Math.round(values.temperature * 100) / 100,
      humidity_2m_percent: ecmwfNumber(humidity[sourceIndex]),
      snowln: ecmwfNumber(snowLevel[sourceIndex]),
      geopotential_height_500hpa_m: ecmwfNumber(geopotential500[sourceIndex]),
      temperature_500hpa_c: ecmwfNumber(temperature500[sourceIndex]),
      wind_direction_850hpa_deg: ecmwfNumber(windDirection850[sourceIndex]) === null ? null : Math.round(((ecmwfNumber(windDirection850[sourceIndex]) % 360) + 360) % 360),
      temperature_2m_stddev_c: null,
      wind_speed_10m_kmh: Math.round(Math.max(0, values.wind) * 100) / 100,
      wind_direction_10m_deg: Math.round(((values.windDirection % 360) + 360) % 360),
      wind_speed_10m_stddev_kmh: null,
      precipitation_interval_mm: Math.round(Math.max(0, values.rain) * 1000) / 1000,
      precipitation_interval_stddev_mm: null,
      precipitation_accumulated_mm: null,
      temperature_850hpa: { mean_c: Math.round(values.temperature850 * 100) / 100, stddev_c: null },
      wind_850hpa: { mean_kmh: Math.round(Math.max(0, values.wind850) * 100) / 100, stddev_kmh: null },
      mslp: { mean_hpa: Math.round(values.pressure * 10) / 10, stddev_hpa: null },
      precipitation_interval_hours: forecastHour - previousHour,
    });
    previousHour = forecastHour;
  }
  if (forecasts.length < 8) throw new Error("MeteoPT ECMWF usable forecast is too short: " + forecasts.length);
  const horizon = forecasts[forecasts.length - 1]?.forecast_hour || 0;
  const hasF360 = forecasts.some(item => Number(item.forecast_hour) === ECMWF_MAX_FORECAST_HOURS);
  if (horizon < ECMWF_MAX_FORECAST_HOURS || !hasF360) {
    throw new Error("MeteoPT ECMWF cycle is not complete yet: only +" + horizon + "h is usable; F360 is required");
  }
  const daily = {};
  for (const item of forecasts) {
    const date = item.valid_time_istanbul.slice(0, 10);
    daily[date] ||= { t: [], p: [], w: [], w850: [] };
    daily[date].t.push(item.temperature_2m_c);
    daily[date].p.push(item.precipitation_interval_mm);
    daily[date].w.push(item.wind_speed_10m_kmh);
    daily[date].w850.push(item.wind_850hpa.mean_kmh);
  }
  const dailySummary = Object.entries(daily).map(([date, d]) => ({
    date_istanbul: date,
    temperature_min_c: Math.round(Math.min(...d.t) * 10) / 10,
    temperature_max_c: Math.round(Math.max(...d.t) * 10) / 10,
    precipitation_total_mm: Math.round(d.p.reduce((a, b) => a + b, 0) * 10) / 10,
    wind_speed_max_10m_kmh: Math.round(Math.max(...d.w) * 10) / 10,
    wind_speed_max_850hpa_kmh: Math.round(Math.max(...d.w850) * 10) / 10,
  }));
  const timeline = forecasts.map(item => ({
    forecast_hour: item.forecast_hour,
    valid_time_utc: item.valid_time_utc,
    valid_time_istanbul: item.valid_time_istanbul,
    temperature_2m_c: item.temperature_2m_c,
    humidity_2m_percent: item.humidity_2m_percent,
    snowln: item.snowln,
    temperature_500hpa_c: item.temperature_500hpa_c,
    temperature_850hpa_c: item.temperature_850hpa.mean_c,
    geopotential_height_500hpa_m: item.geopotential_height_500hpa_m,
    wind_speed_10m_kmh: item.wind_speed_10m_kmh,
    wind_direction_10m_deg: item.wind_direction_10m_deg,
    wind_speed_850hpa_kmh: item.wind_850hpa.mean_kmh,
    wind_direction_850hpa_deg: item.wind_direction_850hpa_deg,
    precipitation_6h_mm: item.precipitation_interval_mm,
    precipitation_interval_hours: item.precipitation_interval_hours,
  }));
  const first = forecasts[0];
  return {
    schema: ECMWF_SCHEMA,
    status: "ready",
    forecast_source: "meteopt",
    model: "ECMWF via MeteoPT",
    product: "MeteoPT ECMWF 3-hour/6-hour point",
    surface_forecast_source: "MeteoPT ECMWF point",
    ensemble_forecast_source: "MeteoPT ECMWF point",
    surface_ensemble_spread_available: false,
    resolution: "MeteoPT nokta",
    forecast_horizon_hours: forecasts[forecasts.length - 1].forecast_hour,
    f360: { available: hasF360, forecast_hour: ECMWF_MAX_FORECAST_HOURS, source: "MeteoPT" },
    run_id_utc: runDt.toISOString().replace(".000Z", "+00:00"),
    updated_at_utc: new Date().toISOString(),
    forecast_valid_until_utc: forecasts[forecasts.length - 1].valid_time_utc,
    location: { name: raw?.geodata?.place || "İstanbul", latitude: location.latitude, longitude: location.longitude, nearest_grid_latitude: location.latitude, nearest_grid_longitude: location.longitude },
    units: { temperature_850hpa: "°C", wind_850hpa: "km/sa", mslp: "hPa", spread: "MeteoPT noktasında ensemble sapması yok" },
    attribution: "ECMWF nokta serisi MeteoPT üzerinden alınır.",
    license: "MeteoPT",
    license_url: "https://www.meteopt.com/modelos/ecmwf",
    source_url: METEOPT_ECMWF_WEB + "?lat=" + location.latitude + "&lon=" + location.longitude,
    notes: ["Sıcaklık, rüzgâr, yağış, 850 hPa ve basınç aynı MeteoPT ECMWF noktasından gelir.", "Seri F144’e kadar 3 saatte, sonrasında 6 saatte bir. Ensemble sapması ve bölgesel basınç merkezi bu kaynakta yok."],
    forecasts,
    daily_summary: dailySummary,
    forecast_6_hourly: timeline,
    upper_air_forecast_3hourly: upperAirForecast,
    current_conditions: {
      temperature_2m_c: first.temperature_2m_c,
      wind_speed_10m_kmh: first.wind_speed_10m_kmh,
      precipitation_mm: first.precipitation_interval_mm,
      mean_sea_level_pressure_hpa: first.mslp.mean_hpa,
    },
    regional_pressure_analysis: {
      valid_time_utc: first.valid_time_utc,
      diameter_km: null,
      findings: ["İstanbul deniz seviyesi basıncı " + first.mslp.mean_hpa.toFixed(1) + " hPa. MeteoPT ECMWF noktası; bölgesel basınç merkezi bu kaynakta yok."],
    },
  };
}

async function collectEcmwf(env) {
  const current = await env.GFS_DB.prepare("SELECT run_id_utc, payload_json FROM ecmwf_current WHERE key = 'latest'").first();
  const candidates = ecmwfRunCandidates();
  const errors = [];
  for (const runDt of candidates) {
    const runId = runDt.toISOString().replace(".000Z", "+00:00");
    if (current && current.run_id_utc === runId) {
      const cachedDocument = JSON.parse(current.payload_json);
      const currentHorizon = Number(cachedDocument?.forecast_horizon_hours || 0);
      const cachedFirst = cachedDocument?.forecasts?.[0];
      const cacheHasTableFields = cachedFirst && "humidity_2m_percent" in cachedFirst;
      const cacheHasVerificationFields = Array.isArray(cachedDocument?.forecasts) &&
        cachedDocument.forecasts.some(item =>
          item?.geopotential_height_500hpa_m !== null &&
          item?.geopotential_height_500hpa_m !== undefined &&
          Number.isFinite(Number(item.geopotential_height_500hpa_m))
        );
      const cacheHasRequestedPoint = sameModelPoint(cachedDocument?.location, ECMWF_LOCATION) &&
        sameModelPoint(cachedDocument?.radiosonde_location, RADIOSONDE_LOCATION);
      const cacheHasRadiosondeForecast = radiosondeForecastComplete(
        cachedDocument?.radiosonde_forecast_6_hourly, runId
      );
      const cacheHasF360 = Array.isArray(cachedDocument?.forecasts) &&
        cachedDocument.forecasts.some(item => Number(item?.forecast_hour) === ECMWF_MAX_FORECAST_HOURS);
      if (currentHorizon >= ECMWF_MAX_FORECAST_HOURS && cacheHasTableFields &&
          cacheHasVerificationFields && cacheHasF360 && cacheHasRequestedPoint &&
          cacheHasRadiosondeForecast) {
        return { updated: false, run_id_utc: runId, source: "meteopt", forecast_horizon_hours: currentHorizon };
      }
      errors.push(runId + ": cached cycle is incomplete or outdated (+" + currentHorizon + "h)");
    }
    try {
      const payload = await fetchEcmwfDocument(runDt);
      if ([0, 12].includes(runDt.getUTCHours())) {
        try {
          const radiosondeCycle = await fetchEcmwfDocument(runDt, RADIOSONDE_LOCATION);
          payload.radiosonde_forecast_6_hourly = radiosondeCycle.upper_air_forecast_3hourly;
          payload.radiosonde_location = RADIOSONDE_LOCATION;
          payload.radiosonde_forecast_source = "MeteoPT ECMWF at the shared Istanbul model point";
        } catch (error) {
          console.warn(JSON.stringify({
            event: "ecmwf_radiosonde_point_unavailable",
            run_id_utc: runId,
            message: String(error?.message || error),
          }));
        }
      }
      await env.GFS_DB.prepare(
    "INSERT INTO ecmwf_runs (run_id_utc, payload_json, published_at_utc, stored_at_utc) VALUES (?, ?, ?, ?) ON CONFLICT(run_id_utc) DO UPDATE SET payload_json=excluded.payload_json, published_at_utc=excluded.published_at_utc, stored_at_utc=excluded.stored_at_utc"
  ).bind(runId, JSON.stringify(payload), runId, new Date().toISOString()).run();
  await env.GFS_DB.prepare(
    "INSERT INTO ecmwf_current (key, run_id_utc, payload_json, updated_at_utc) VALUES ('latest', ?, ?, ?) ON CONFLICT(key) DO UPDATE SET run_id_utc=excluded.run_id_utc, payload_json=excluded.payload_json, updated_at_utc=excluded.updated_at_utc"
  ).bind(runId, JSON.stringify(payload), new Date().toISOString()).run();
  if (env.ECMWF_ARCHIVE) {
    await env.ECMWF_ARCHIVE.put("data/ecmwf/latest.json", JSON.stringify(payload));
    await env.ECMWF_ARCHIVE.put("data/ecmwf/" + runId.replaceAll(":", "").replaceAll("+", "") + ".json", JSON.stringify(payload));
  }
    return { updated: true, run_id_utc: runId, source: "meteopt", forecast_horizon_hours: payload.forecast_horizon_hours };
    } catch (error) {
      errors.push(runId + ": " + String(error?.message || error));
      console.warn(JSON.stringify({ event: "ecmwf_cycle_unavailable", run_id_utc: runId, message: String(error?.message || error) }));
    }
  }
  if (current) {
    return {
      updated: false,
      run_id_utc: current.run_id_utc,
      source: "meteopt",
      forecast_horizon_hours: JSON.parse(current.payload_json)?.forecast_horizon_hours || null,
      fallback: true,
      errors,
    };
  }
  throw new Error("No complete MeteoPT ECMWF cycle available: " + errors.join(" | "));
}

function extractUpperAirForecast(candidate) {
  const rawSteps = candidate.document?.steps?.values || [];
  const data = candidate.document?.data || {};
  const heights = valuesFromField(data.hgt500mb);
  const temperatures = valuesFromField(data.tmp850mb);
  const points = [];
  for (let index = 0; index < rawSteps.length; index += 1) {
    const lead = Number(rawSteps[index]);
    if (!Number.isInteger(lead) || lead < 0 || lead > 360 || lead % 3 !== 0) continue;
    const height = number(heights, index);
    const temperature = number(temperatures, index);
    if (height === null && temperature === null) continue;
    points.push({
      forecast_hour: lead,
      valid_time_utc: utcIso(new Date(candidate.cycle.getTime() + lead * 3600000)),
      geopotential_height_500hpa_m: height,
      temperature_850hpa_c: temperature,
    });
  }
  return points;
}

// The model-score report scores 500/850 hPa out to F+240.
const UPPER_AIR_REQUIRED_REACH_HOURS = 240;

// Highest lead that carries both 500 hPa height and 850 hPa temperature.
function upperAirForecastReach(points) {
  if (!Array.isArray(points)) return 0;
  let reach = 0;
  for (const point of points) {
    const lead = Number(point?.forecast_hour);
    if (!Number.isFinite(lead) || lead <= reach) continue;
    const height = point?.geopotential_height_500hpa_m;
    const temperature = point?.temperature_850hpa_c;
    if (height === null || height === undefined || height === "" || !Number.isFinite(Number(height))) continue;
    if (temperature === null || temperature === undefined || temperature === "" || !Number.isFinite(Number(temperature))) continue;
    reach = lead;
  }
  return reach;
}

// A cycle that is still the newest on MeteoPT can be refetched in full, so it
// must reach F+240. Older cycles cannot be refetched, so any paired data counts.
function sameModelPoint(actual, expected) {
  return Boolean(actual) &&
    Number.isFinite(Number(actual.latitude)) &&
    Number.isFinite(Number(actual.longitude)) &&
    Math.abs(Number(actual.latitude) - Number(expected.latitude)) < 1e-8 &&
    Math.abs(Number(actual.longitude) - Number(expected.longitude)) < 1e-8;
}

function radiosondeForecastComplete(points, runId) {
  if (!hasRadiosondeUpperAirForecast(points)) return false;
  const ageMs = Date.now() - Date.parse(runId || "");
  if (Number.isFinite(ageMs) && ageMs < 36 * 3600000) {
    return upperAirForecastReach(points) >= UPPER_AIR_REQUIRED_REACH_HOURS;
  }
  return true;
}

function hasRadiosondeUpperAirForecast(points) {
  if (!Array.isArray(points)) return false;
  const has500 = points.some(point =>
    point?.geopotential_height_500hpa_m !== null &&
    point?.geopotential_height_500hpa_m !== undefined &&
    point?.geopotential_height_500hpa_m !== "" &&
    Number.isFinite(Number(point.geopotential_height_500hpa_m))
  );
  const has850 = points.some(point =>
    point?.temperature_850hpa_c !== null &&
    point?.temperature_850hpa_c !== undefined &&
    point?.temperature_850hpa_c !== "" &&
    Number.isFinite(Number(point.temperature_850hpa_c))
  );
  return has500 && has850;
}

async function withGfsRadiosondeForecast(env, payload) {
  const runDate = new Date(payload.run_id_utc);
  if (![0, 12].includes(runDate.getUTCHours())) return payload;
  if (radiosondeForecastComplete(payload.radiosonde_forecast_6_hourly, payload.run_id_utc) &&
      sameModelPoint(payload.radiosonde_location, RADIOSONDE_LOCATION)) return payload;
  const existing = await env.GFS_DB.prepare(
    "SELECT payload_json FROM gfs_runs WHERE run_id_utc = ?"
  ).bind(payload.run_id_utc).first();
  if (existing) {
    const archived = JSON.parse(existing.payload_json);
    if (radiosondeForecastComplete(archived.radiosonde_forecast_6_hourly, payload.run_id_utc) &&
        sameModelPoint(archived.radiosonde_location, RADIOSONDE_LOCATION)) {
      return {
        ...payload,
        radiosonde_forecast_6_hourly: archived.radiosonde_forecast_6_hourly,
        radiosonde_location: archived.radiosonde_location || RADIOSONDE_LOCATION,
      };
    }
  }
  const candidate = await fetchCycleAt(runDate, RADIOSONDE_LOCATION);
  const points = extractUpperAirForecast(candidate);
  if (!hasRadiosondeUpperAirForecast(points)) {
    throw new Error("GFS shared-point cycle did not contain paired 500/850 hPa fields");
  }
  return {
    ...payload,
    radiosonde_forecast_6_hourly: points,
    radiosonde_location: RADIOSONDE_LOCATION,
    radiosonde_forecast_source: "MeteoPT GFS at the shared Istanbul model point",
  };
}

function hasUpperAirVerification(points) {
  return Array.isArray(points) && points.some(point =>
    point?.geopotential_height_500hpa_m !== null &&
    point?.geopotential_height_500hpa_m !== undefined &&
    Number.isFinite(Number(point.geopotential_height_500hpa_m))
  );
}

async function loadRequiredRadiosondeVerificationRunIds() {
  const response = await fetch(
    "https://istanbulunhavasi.com/data/radiosonde-observations.json",
    {
      headers: { "Cache-Control": "public, max-age=600" },
      cf: { cacheTtl: 600, cacheEverything: true },
      signal: AbortSignal.timeout(20000),
    }
  );
  if (!response.ok) {
    throw new Error("İstanbul radiosonde archive HTTP " + response.status);
  }
  const document = await response.json();
  const soundings = Array.isArray(document?.soundings) ? document.soundings : [];
  const now = Date.now();
  const windowDays = Math.min(45, Math.max(1, Number(document?.window_days) || 45));
  const cutoff = now - windowDays * 86400000;
  const required = new Set();

  for (const sounding of soundings) {
    const nominal = new Date(sounding?.nominal_time_utc || "");
    const nominalMs = nominal.getTime();
    if (!Number.isFinite(nominalMs) || nominalMs < cutoff || nominalMs > now + 2 * 3600000) continue;
    const hour = nominal.getUTCHours();
    if (![0, 12].includes(hour) || Number(sounding?.nominal_hour_utc) !== hour) continue;
    if (!sounding?.levels?.hgt500mb && !sounding?.levels?.tmp850mb) continue;

    // The verification page scores daily leads only. A 45-day observation
    // archive therefore needs model starts back to 55 days for F+240.
    for (let lead = 24; lead <= 240; lead += 24) {
      const runDate = new Date(nominalMs - lead * 3600000);
      if (runDate.getUTCHours() !== hour) continue;
      required.add(utcIso(runDate));
    }
  }
  return [...required].sort();
}

async function readVerificationBackfillCursor(env, table) {
  const row = await env.GFS_DB.prepare(
    "SELECT run_id_utc FROM " + table + " WHERE key = 'verification-backfill'"
  ).first();
  return row?.run_id_utc || null;
}

async function writeVerificationBackfillCursor(env, table, runId) {
  const now = new Date().toISOString();
  await env.GFS_DB.prepare(
    "INSERT INTO " + table + " (key, run_id_utc, payload_json, updated_at_utc) " +
    "VALUES ('verification-backfill', ?, ?, ?) " +
    "ON CONFLICT(key) DO UPDATE SET run_id_utc=excluded.run_id_utc, " +
    "payload_json=excluded.payload_json, updated_at_utc=excluded.updated_at_utc"
  ).bind(runId, JSON.stringify({ last_attempted_run_id_utc: runId }), now).run();
}

function nextBackfillCandidate(rows, cursor) {
  const sorted = [...rows].sort((a, b) =>
    String(a.run_id_utc).localeCompare(String(b.run_id_utc))
  );
  return sorted.find(row => !cursor || String(row.run_id_utc) > cursor) || sorted[0] || null;
}

async function listRequiredBackfillCandidates(env, table, requiredRunIds, fallbackLimit) {
  if (requiredRunIds?.length) {
    const placeholders = requiredRunIds.map(() => "?").join(",");
    const result = await env.GFS_DB.prepare(
      "SELECT run_id_utc, payload_json FROM " + table +
      " WHERE run_id_utc IN (" + placeholders + ")"
    ).bind(...requiredRunIds).all();
    const byRun = new Map((result.results || []).map(row => [
      row.run_id_utc,
      JSON.parse(row.payload_json),
    ]));
    return requiredRunIds.map(runId => ({
      run_id_utc: runId,
      payload: byRun.get(runId) || null,
    }));
  }

  // A temporary public-site outage must not stop repair of cycles already in D1.
  const result = await env.GFS_DB.prepare(
    "SELECT run_id_utc, payload_json FROM " + table +
    " ORDER BY run_id_utc DESC LIMIT ?"
  ).bind(fallbackLimit).all();
  return (result.results || []).map(row => ({
    run_id_utc: row.run_id_utc,
    payload: JSON.parse(row.payload_json),
  }));
}

async function backfillOneGfsVerificationRun(env, requiredRunIds) {
  const candidates = await listRequiredBackfillCandidates(
    env, "gfs_runs", requiredRunIds, GFS_RUN_RETENTION
  );
  const missing = candidates.filter(row =>
    !sameModelPoint(row.payload?.location, LOCATION) ||
    !sameModelPoint(row.payload?.radiosonde_location, RADIOSONDE_LOCATION) ||
    !radiosondeForecastComplete(row.payload?.radiosonde_forecast_6_hourly, row.run_id_utc)
  );
  // Also repair the latest four public table cycles, even when no sounding
  // observation currently references those initialisation times.
  const recentRows = await env.GFS_DB.prepare(
    "SELECT run_id_utc, payload_json FROM gfs_runs ORDER BY run_id_utc DESC LIMIT 4"
  ).all();
  const recentStale = (recentRows.results || []).map(row => ({
    run_id_utc: row.run_id_utc,
    payload: JSON.parse(row.payload_json),
  })).filter(row => !sameModelPoint(row.payload?.location, LOCATION));
  const byRun = new Map(missing.map(row => [row.run_id_utc, row]));
  recentStale.forEach(row => byRun.set(row.run_id_utc, row));
  const pending = [...byRun.values()];
  if (!pending.length) return {
    model: "gfs", pending: 0, updated: 0,
    required_runs: requiredRunIds?.length || 0,
  };

  const cursor = await readVerificationBackfillCursor(env, "gfs_current");
  const target = recentStale[0] || nextBackfillCandidate(pending, cursor);
  if (!target) return { model: "gfs", pending: pending.length, updated: 0 };

  try {
    const runDt = new Date(target.run_id_utc);
    if (!Number.isFinite(runDt.getTime())) throw new Error("Invalid archived GFS run id");

    let basePayload = target.payload;
    if (!sameModelPoint(basePayload?.location, LOCATION) ||
        !Array.isArray(basePayload?.forecast_6_hourly) || !basePayload.forecast_6_hourly.length) {
      const baseCandidate = await fetchCycleAt(runDt, LOCATION);
      try {
        basePayload = normalize(baseCandidate, new Date()).payload;
      } catch (error) {
        const basePoints = extractUpperAirForecast(baseCandidate);
        if (!hasRadiosondeUpperAirForecast(basePoints)) throw error;
        basePayload = {
          run_id_utc: utcIso(runDt),
          published_at_utc: utcIso(runDt),
          forecast_6_hourly: basePoints,
          forecast_source: "MeteoPT historical GFS upper-air fallback",
        };
      }
    }

    const stationCandidate = await fetchCycleAt(runDt, RADIOSONDE_LOCATION);
    const points = extractUpperAirForecast(stationCandidate);
    if (!hasRadiosondeUpperAirForecast(points)) {
      throw new Error("Historical GFS shared-point cycle has no paired 500/850 hPa values");
    }
    const archived = {
      ...basePayload,
      run_id_utc: basePayload.run_id_utc || utcIso(runDt),
      published_at_utc: basePayload.published_at_utc || utcIso(runDt),
      forecast_6_hourly: basePayload.forecast_6_hourly?.length ? basePayload.forecast_6_hourly : points,
      radiosonde_forecast_6_hourly: points,
      radiosonde_location: RADIOSONDE_LOCATION,
      radiosonde_forecast_source: "MeteoPT GFS at the shared Istanbul model point",
    };
    await archiveRun(env, archived);
    await writeVerificationBackfillCursor(env, "gfs_current", target.run_id_utc);
    return {
      model: "gfs", attempted_run_id_utc: target.run_id_utc,
      updated: 1, pending: pending.length - 1,
      required_runs: requiredRunIds?.length || 0,
    };
  } catch (error) {
    await writeVerificationBackfillCursor(env, "gfs_current", target.run_id_utc);
    return {
      model: "gfs", attempted_run_id_utc: target.run_id_utc, updated: 0,
      pending: pending.length,
      required_runs: requiredRunIds?.length || 0,
      error: String(error?.message || error).slice(0, 240),
    };
  }
}

async function backfillOneEcmwfVerificationRun(env, requiredRunIds) {
  const candidates = await listRequiredBackfillCandidates(
    env, "ecmwf_runs", requiredRunIds, ECMWF_VERIFICATION_RUN_RETENTION
  );
  const missing = candidates.filter(row =>
    !sameModelPoint(row.payload?.location, ECMWF_LOCATION) ||
    !sameModelPoint(row.payload?.radiosonde_location, RADIOSONDE_LOCATION) ||
    !radiosondeForecastComplete(row.payload?.radiosonde_forecast_6_hourly, row.run_id_utc)
  );
  // Rebuild the most recent public comparison cycles first; the sounding
  // verification index can lag these newest ECMWF model starts by a day.
  const recentRows = await env.GFS_DB.prepare(
    "SELECT run_id_utc, payload_json FROM ecmwf_runs ORDER BY run_id_utc DESC LIMIT 4"
  ).all();
  const recentStale = (recentRows.results || []).map(row => ({
    run_id_utc: row.run_id_utc,
    payload: JSON.parse(row.payload_json),
  })).filter(row => !sameModelPoint(row.payload?.location, ECMWF_LOCATION));
  const byRun = new Map(missing.map(row => [row.run_id_utc, row]));
  recentStale.forEach(row => byRun.set(row.run_id_utc, row));
  const pending = [...byRun.values()];
  if (!pending.length) return {
    model: "ecmwf", pending: 0, updated: 0,
    required_runs: requiredRunIds?.length || 0,
  };

  const cursor = await readVerificationBackfillCursor(env, "ecmwf_current");
  const target = recentStale[0] || nextBackfillCandidate(pending, cursor);
  if (!target) return { model: "ecmwf", pending: pending.length, updated: 0 };

  try {
    const runDt = new Date(target.run_id_utc);
    if (!Number.isFinite(runDt.getTime())) throw new Error("Invalid archived ECMWF run id");

    let basePayload = target.payload;
    if (!sameModelPoint(basePayload?.location, ECMWF_LOCATION) ||
        !Array.isArray(basePayload?.forecast_6_hourly) || !basePayload.forecast_6_hourly.length) {
      basePayload = await fetchEcmwfDocument(runDt);
    }
    const stationDocument = await fetchEcmwfDocument(runDt, RADIOSONDE_LOCATION);
    const points = stationDocument.upper_air_forecast_3hourly;
    if (!hasRadiosondeUpperAirForecast(points)) {
      throw new Error("Historical ECMWF shared-point cycle has no paired 500/850 hPa values");
    }
    const archived = {
      ...basePayload,
      run_id_utc: basePayload.run_id_utc || utcIso(runDt),
      forecast_6_hourly: basePayload.forecast_6_hourly?.length
        ? basePayload.forecast_6_hourly : points,
      radiosonde_forecast_6_hourly: points,
      radiosonde_location: RADIOSONDE_LOCATION,
      radiosonde_forecast_source: "MeteoPT ECMWF at the shared Istanbul model point",
    };
    const now = new Date().toISOString();
    await env.GFS_DB.prepare(
      "INSERT INTO ecmwf_runs (run_id_utc, payload_json, published_at_utc, stored_at_utc) " +
      "VALUES (?, ?, ?, ?) ON CONFLICT(run_id_utc) DO UPDATE SET " +
      "payload_json=excluded.payload_json, published_at_utc=excluded.published_at_utc, " +
      "stored_at_utc=excluded.stored_at_utc"
    ).bind(
      archived.run_id_utc,
      JSON.stringify(archived),
      archived.run_id_utc,
      now
    ).run();
    if (env.ECMWF_ARCHIVE) {
      await env.ECMWF_ARCHIVE.put(
        "data/ecmwf/" + archived.run_id_utc.replace(/[^0-9]/g, "") + ".json",
        JSON.stringify(archived),
        { httpMetadata: { contentType: "application/json", cacheControl: "public, max-age=3600" } }
      );
    }
    await writeVerificationBackfillCursor(env, "ecmwf_current", target.run_id_utc);
    return {
      model: "ecmwf", attempted_run_id_utc: target.run_id_utc,
      updated: 1, pending: pending.length - 1,
      required_runs: requiredRunIds?.length || 0,
    };
  } catch (error) {
    await writeVerificationBackfillCursor(env, "ecmwf_current", target.run_id_utc);
    return {
      model: "ecmwf", attempted_run_id_utc: target.run_id_utc, updated: 0,
      pending: pending.length,
      required_runs: requiredRunIds?.length || 0,
      error: String(error?.message || error).slice(0, 240),
    };
  }
}

async function backfillModelVerificationArchives(env) {
  let requiredRunIds = [];
  try {
    requiredRunIds = await loadRequiredRadiosondeVerificationRunIds();
  } catch (error) {
    console.warn(JSON.stringify({
      event: "radiosonde_history_index_unavailable",
      message: String(error?.message || error).slice(0, 220),
    }));
  }
  const outcomes = await Promise.allSettled([
    backfillOneGfsVerificationRun(env, requiredRunIds),
    backfillOneEcmwfVerificationRun(env, requiredRunIds),
  ]);
  return outcomes.map((outcome, index) => outcome.status === "fulfilled"
    ? outcome.value
    : {
        model: index === 0 ? "gfs" : "ecmwf",
        updated: 0,
        error: String(outcome.reason?.message || outcome.reason).slice(0, 240),
      });
}

async function archiveOneGfsRunToR2(env) {
  if (!env.ECMWF_ARCHIVE) return { archived: 0, pending: 0, skipped: "R2 binding unavailable" };
  const result = await env.GFS_DB.prepare(
    "SELECT run_id_utc, payload_json FROM gfs_runs ORDER BY run_id_utc ASC LIMIT ?"
  ).bind(GFS_RUN_RETENTION).all();
  const rows = (result.results || []).map(row => ({
    run_id_utc: row.run_id_utc,
    payload: JSON.parse(row.payload_json),
  }));
  if (!rows.length) return { archived: 0, pending: 0 };

  const cursorRow = await env.GFS_DB.prepare(
    "SELECT run_id_utc FROM gfs_current WHERE key = 'gfs-r2-archive-backfill'"
  ).first();
  const target = nextBackfillCandidate(rows, cursorRow?.run_id_utc || null);
  if (!target) return { archived: 0, pending: 0 };

  const archiveKey = "data/gfs/" +
    String(target.run_id_utc).replace(/[^0-9]/g, "") + ".json";
  try {
    const existing = await env.ECMWF_ARCHIVE.head(archiveKey);
    if (!existing) {
      await env.ECMWF_ARCHIVE.put(archiveKey, JSON.stringify(target.payload), {
        httpMetadata: { contentType: "application/json", cacheControl: "public, max-age=3600" },
      });
    }
    const now = new Date().toISOString();
    await env.GFS_DB.prepare(
      "INSERT INTO gfs_current (key, run_id_utc, payload_json, updated_at_utc) " +
      "VALUES ('gfs-r2-archive-backfill', ?, ?, ?) ON CONFLICT(key) DO UPDATE SET " +
      "run_id_utc=excluded.run_id_utc, payload_json=excluded.payload_json, updated_at_utc=excluded.updated_at_utc"
    ).bind(target.run_id_utc, JSON.stringify({ archived_to_r2: true }), now).run();
    return {
      archived: existing ? 0 : 1,
      already_present: existing ? 1 : 0,
      run_id_utc: target.run_id_utc,
      archive_key: archiveKey,
    };
  } catch (error) {
    return {
      archived: 0,
      run_id_utc: target.run_id_utc,
      error: String(error?.message || error).slice(0, 220),
    };
  }
}

async function collectData(env) {
  const started = new Date();
  let ecmwf = null;
  try { ecmwf = await collectEcmwf(env); } catch (error) { ecmwf = { updated: false, error: String(error?.message || error), source: "meteopt" }; console.error(JSON.stringify({ event: "ecmwf_collect_error", ...ecmwf })); }
  const settled = await Promise.allSettled(CYCLES.map(hour => fetchCycle(hour)));
  const candidates = [];
  const warnings = [];
  for (let index = 0; index < settled.length; index += 1) {
    const outcome = settled[index];
    if (outcome.status === "fulfilled") candidates.push(outcome.value);
    else warnings.push({
      requested_hour: CYCLES[index],
      message: String(outcome.reason?.message || outcome.reason),
    });
  }

  candidates.sort((a, b) => b.cycle.getTime() - a.cycle.getTime());
  const normalized = [];
  for (const candidate of candidates) {
    try {
      normalized.push({
        candidate,
        result: normalize(candidate, started),
      });
    } catch (error) {
      warnings.push({
        requested_hour: candidate.requestedHour,
        message: String(error?.message || error),
      });
    }
  }

  if (!normalized.length) throw new Error("No usable Istanbul GFS cycle from MeteoPT");

  let archived = 0;
  let f72Updated = false;
  for (const entry of normalized) {
    const { payload } = entry.result;
    if (entry.result.hasF72) {
      const currentF72 = await getCurrent(env, "f72");
      const sameRunNeedsTableFields = currentF72?.run_id_utc === payload.run_id_utc &&
        (!sameModelPoint(currentF72.payload?.location, LOCATION) ||
        (currentF72.payload?.forecast_6_hourly || []).some(point =>
          Number(point.forecast_hour) > 0 &&
          Number(point.forecast_hour) <= 72 &&
          Number(point.forecast_hour) % 3 === 0 &&
          (point.humidity_2m_percent === null || point.humidity_2m_percent === undefined ||
           point.snowln === null || point.snowln === undefined)
        )) ||
        currentF72?.run_id_utc === payload.run_id_utc &&
        (
          Number(currentF72.payload?.wind_direction_10m_numeric_points || 0) < 1 ||
          Number(currentF72.payload?.wind_direction_850hpa_numeric_points || 0) < 1
        );
      if (!currentF72 ||
          Date.parse(payload.run_id_utc) > Date.parse(currentF72.run_id_utc) ||
          sameRunNeedsTableFields) {
        const f72Points = payload.forecast_6_hourly.filter(point => point.forecast_hour > 0 && point.forecast_hour <= 72);
        const f72 = {
          ...payload,
          milestone: "F72",
          f72: { ...payload.f72, available: true, forecast_hour: 72 },
          forecast_horizon_hours: Math.min(72, payload.forecast_horizon_hours),
          forecast_6_hourly: f72Points,
          forecast_valid_until_utc: f72Points[f72Points.length - 1]?.valid_time_utc || payload.forecast_valid_until_utc,
        };
        await writeCurrent(env, "f72", f72);
        f72Updated = true;
      }
    }
    if (entry.result.hasF180) {
      let archivePayload = payload;
      if ([0, 12].includes(new Date(payload.run_id_utc).getUTCHours())) {
        try {
          archivePayload = await withGfsRadiosondeForecast(env, payload);
        } catch (error) {
          console.warn(JSON.stringify({
            event: "gfs_radiosonde_point_unavailable",
            run_id_utc: payload.run_id_utc,
            message: String(error?.message || error),
          }));
        }
      }
      if (await archiveRun(env, archivePayload)) {
        archived += 1;
        await enqueueReportDispatch(env, payload.run_id_utc, started.toISOString());
      }
    }
  }

  const latestRuns = await listRuns(env, 1);
  if (latestRuns[0]) {
    const current = await getCurrent(env, "latest");
    if (!current || Date.parse(latestRuns[0].run_id_utc) >= Date.parse(current.run_id_utc)) {
      await writeCurrent(env, "latest", latestRuns[0]);
    }
  }

  // Backfill historical upper-air fields in small batches so existing archive
  // cycles become usable without making the scheduled collector perform dozens
  // of upstream requests in one invocation.
  const verificationBackfill = await backfillModelVerificationArchives(env);
  const gfsR2Archive = await archiveOneGfsRunToR2(env);

  // Retain a 56-day D1 working window, matching the 45-day observations and
  // the additional 10 days needed to verify forecasts through F+240.
  await env.GFS_DB.prepare(
    "DELETE FROM gfs_runs WHERE run_id_utc NOT IN (" +
    "SELECT run_id_utc FROM gfs_runs ORDER BY run_id_utc DESC LIMIT ?" +
    ") OR run_id_utc < ?"
  ).bind(GFS_RUN_RETENTION, new Date(started.getTime() - RETENTION_DAYS * 86400000).toISOString()).run();

  await env.GFS_DB.prepare(
    "DELETE FROM gfs_report_dispatch_queue WHERE status IN ('dispatched', 'completed') AND dispatched_at_utc < ?"
  ).bind(new Date(started.getTime() - 30 * 86400000).toISOString()).run();
  await env.GFS_DB.prepare(
    "DELETE FROM gfs_report_publications WHERE run_id_utc < ? AND status = 'sent'"
  ).bind(new Date(started.getTime() - 90 * 86400000).toISOString()).run();

  const reportDispatch = await processQueuedReports(env);
  const telegramDelivery = await deliverPendingTelegram(env);
  const runs = await listRuns(env, 4);
  const latest = runs[0] || null;
  const result = {
    ok: Boolean(latest),
    run_id_utc: latest?.run_id_utc || null,
    fetched_cycles: candidates.length,
    archived_runs_changed: archived,
    archived_runs: runs.length,
    report_dispatch: reportDispatch,
    telegram_delivery: telegramDelivery,
    f72_updated: f72Updated,
    f180_ready: normalized.some(item => item.result.hasF180),
    ecmwf,
    verification_backfill: verificationBackfill,
    gfs_r2_archive: gfsR2Archive,
    warnings,
    checked_at_utc: started.toISOString(),
  };
  console.log(JSON.stringify({ event: "istanbul_gfs_collect", ...result }));
  return result;
}

async function collect(env, trigger = "unknown") {
  const startedAt = new Date().toISOString();
  await env.GFS_DB.prepare(
    "INSERT INTO gfs_worker_heartbeat (singleton, last_started_at_utc, updated_at_utc) VALUES (1, ?, ?) " +
    "ON CONFLICT(singleton) DO UPDATE SET last_started_at_utc=excluded.last_started_at_utc, updated_at_utc=excluded.updated_at_utc"
  ).bind(startedAt, startedAt).run();
  try {
    const result = await collectData(env);
    const successAt = new Date().toISOString();
    await env.GFS_DB.prepare(
      "UPDATE gfs_worker_heartbeat SET last_success_at_utc=?, last_error_at_utc=NULL, last_error=NULL, " +
      "last_run_id_utc=?, last_trigger=?, updated_at_utc=? WHERE singleton=1"
    ).bind(successAt, result.run_id_utc || null, trigger, successAt).run();
    return result;
  } catch (error) {
    const failedAt = new Date().toISOString();
    const message = String(error?.message || error).slice(0, 500);
    await env.GFS_DB.prepare(
      "UPDATE gfs_worker_heartbeat SET last_error_at_utc=?, last_error=?, last_trigger=?, updated_at_utc=? WHERE singleton=1"
    ).bind(failedAt, message, trigger, failedAt).run();
    throw error;
  }
}
async function latestPayload(env, bootstrap = true, runLimit = GFS_RUN_RETENTION) {
  let current = await getCurrent(env, "latest");
  // The homepage is a live data consumer. If the autonomous 10-minute Cron
  // has fallen behind, refresh on read instead of serving an hours-old model
  // run. This is intentionally Cloudflare-native and does not depend on GitHub.
  const staleAfterMs = 20 * 60 * 1000;
  const currentMatchesPoint = sameModelPoint(current?.payload?.location, LOCATION);
  const currentAgeMs = current?.updated_at_utc
    ? Date.now() - Date.parse(current.updated_at_utc)
    : Number.POSITIVE_INFINITY;
  if (bootstrap && (!current || !currentMatchesPoint || !Number.isFinite(currentAgeMs) || currentAgeMs > staleAfterMs)) {
    try {
      await collect(env, "live-read-refresh");
      current = await getCurrent(env, "latest");
    } catch (error) {
      // Keep a known-good current payload available if the upstream source is
      // temporarily unavailable during a page request.
      if (!current) throw error;
      console.error(JSON.stringify({
        event: "istanbul_live_read_refresh_error",
        message: String(error?.message || error),
      }));
    }
  }
  if (!current || !sameModelPoint(current.payload?.location, LOCATION)) return null;
  const runs = (await listRuns(env, runLimit))
    .filter(run => sameModelPoint(run?.location, LOCATION));
  return {
    ...current.payload,
    comparison_runs: runs,
  };
}

async function latestF72Payload(env, bootstrap = true) {
  let current = await getCurrent(env, "f72");
  const staleAfterMs = 20 * 60 * 1000;
  const currentMatchesPoint = sameModelPoint(current?.payload?.location, LOCATION);
  const currentAgeMs = current?.updated_at_utc
    ? Date.now() - Date.parse(current.updated_at_utc)
    : Number.POSITIVE_INFINITY;

  if (bootstrap && (!current || !currentMatchesPoint || !Number.isFinite(currentAgeMs) || currentAgeMs > staleAfterMs)) {
    try {
      await collect(env, "live-f72-read-refresh");
      current = await getCurrent(env, "f72");
    } catch (error) {
      if (!current) {
        console.error(JSON.stringify({
          event: "istanbul_live_f72_refresh_error",
          message: String(error?.message || error),
        }));
      } else {
        console.error(JSON.stringify({
          event: "istanbul_live_f72_refresh_error",
          message: String(error?.message || error),
        }));
      }
    }
  }

  // F72 is a presentation milestone, not a separate source of truth. If the
  // dedicated F72 D1 row is temporarily absent, fall back to the canonical
  // latest GFS payload and expose only its first 72 forecast hours. This keeps
  // the public MeteoPT table alive during a transient F72 refresh/queue race.
  if (!current) {
    const latest = await getCurrent(env, "latest");
    if (latest?.payload && sameModelPoint(latest.payload?.location, LOCATION)) {
      const sourcePoints = Array.isArray(latest.payload.forecast_6_hourly)
        ? latest.payload.forecast_6_hourly
        : [];
      const points = sourcePoints.filter(point => {
        const hour = Number(point?.forecast_hour);
        return Number.isFinite(hour) && hour > 0 && hour <= 72 && hour % 3 === 0;
      });
      if (points.length >= 24) {
        current = {
          run_id_utc: latest.run_id_utc,
          updated_at_utc: latest.updated_at_utc,
          payload: {
            ...latest.payload,
            milestone: "F72-fallback",
            f72: { ...(latest.payload.f72 || {}), available: true, forecast_hour: 72, source: "MeteoPT" },
            forecast_horizon_hours: 72,
            forecast_6_hourly: points,
            forecast_valid_until_utc: points[points.length - 1]?.valid_time_utc || latest.payload.forecast_valid_until_utc,
          },
        };
      }
    }
  }

  if (!current || !sameModelPoint(current.payload?.location, LOCATION)) return null;
  const runs = (await listRuns(env, GFS_RUN_RETENTION))
    .filter(run => sameModelPoint(run?.location, LOCATION));
  return {
    ...current.payload,
    comparison_runs: runs,
    f72_updated_at_utc: current.updated_at_utc,
  };
}

async function getPublicationAsset(env, key) {
  const row = await env.GFS_DB.prepare(
    "SELECT asset_key, run_id_utc, content_type, encoding, body, updated_at_utc " +
    "FROM gfs_publication_assets WHERE asset_key = ?"
  ).bind(key).first();
  return row || null;
}

async function putPublicationAsset(env, asset) {
  const now = new Date().toISOString();
  await env.GFS_DB.prepare(
    "INSERT INTO gfs_publication_assets " +
    "(asset_key, run_id_utc, content_type, encoding, body, updated_at_utc) " +
    "VALUES (?, ?, ?, ?, ?, ?) " +
    "ON CONFLICT(asset_key) DO UPDATE SET " +
    "run_id_utc=excluded.run_id_utc, content_type=excluded.content_type, " +
    "encoding=excluded.encoding, body=excluded.body, updated_at_utc=excluded.updated_at_utc"
  ).bind(
    asset.key,
    asset.run_id_utc || null,
    asset.content_type || "application/octet-stream",
    asset.encoding || "utf8",
    asset.body,
    now
  ).run();
}

function decodePublicationAsset(row) {
  let body = row.encoding === "base64"
    ? new TextDecoder().decode(Uint8Array.from(atob(row.body), character => character.charCodeAt(0)))
    : row.body;

  // Live D1 can contain an older SVG generated before the dark report palette.
  // Sanitize only white SVG shape fills at the publication boundary so stale
  // assets cannot reintroduce the two white report boxes.
  if (/\.svg$/i.test(row.asset_key)) {
    body = body
      .replace(/(<(?:rect|path|polygon)\\b[^>]*?)\\sfill=(["'])#(?:fff|ffffff)\\2/gi, "$1 fill=$2#153448$2")
      .replace(/(<(?:rect|path|polygon)\\b[^>]*?style=(["'])[^"']*?)fill\\s*:\\s*#(?:fff|ffffff)/gi, "$1fill: #153448");
  }

  const bytes = new TextEncoder().encode(body);
  const headers = new Headers({
    "Content-Type": row.content_type || "application/octet-stream",
    "Cache-Control": (row.asset_key === "latest.json" || row.asset_key.endsWith("/latest.json") || /\\.(svg|png)$/i.test(row.asset_key))
      ? "no-store, max-age=0, must-revalidate"
      : "public, max-age=3600, s-maxage=86400",
    "Access-Control-Allow-Origin": "*",
    "X-GFS-Publication-Source": "D1"
  });
  if (row.updated_at_utc) headers.set("Last-Modified", row.updated_at_utc);
  return new Response(bytes, { status: 200, headers });
}

async function handlePublicationUpload(request, env) {
  if (request.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405);
  const token = request.headers.get("Authorization") || "";
  if (!env.GFS_DISPATCH_TOKEN || token !== "Bearer " + env.GFS_DISPATCH_TOKEN) {
    return json({ ok: false, error: "Unauthorized" }, 401);
  }

  let payload;
  try {
    payload = await request.json();
  } catch (_) {
    return json({ ok: false, error: "Invalid JSON body" }, 400);
  }

  const key = String(payload?.key || "").replace(/^\/+/, "");
  const body = typeof payload?.body === "string" ? payload.body : null;
  const encoding = payload?.encoding === "base64" ? "base64" : "utf8";
  const contentType = String(payload?.content_type || "application/octet-stream");
  const runId = payload?.run_id_utc ? String(payload.run_id_utc) : null;
  if (!key || !body) return json({ ok: false, error: "key and body are required" }, 400);
  if (key.includes("..") || key.startsWith("/")) return json({ ok: false, error: "Invalid asset key" }, 400);
  if (!/^(notifications\/|data\/)[A-Za-z0-9._/-]+$/.test(key)) {
    return json({ ok: false, error: "Unsupported publication asset path" }, 400);
  }
  if (body.length > 1900000) return json({ ok: false, error: "Publication asset exceeds D1 row safety limit" }, 413);

  try {
    await putPublicationAsset(env, { key, body, encoding, content_type: contentType, run_id_utc: runId });
    return json({ ok: true, key, encoding, bytes: body.length });
  } catch (error) {
    return json({ ok: false, error: String(error?.message || error) }, 500);
  }
}

async function handleApi(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (request.method === "OPTIONS") return json({ ok: true });

  if ((path === "/ai/verification" || path === "/ai/koy-verification") && request.method === "GET") {
    try {
      const locationName = path === "/ai/koy-verification" ? "koy" : "istanbul";
      const params = new URL(request.url).searchParams;
      const now = Date.now();
      let doc = await readAiRuns(env, locationName);
      if (!doc) {
        // The AI archive schema is versioned by point. Bootstrap the new
        // Istanbul point immediately instead of waiting for the next cron tick.
        await refreshAiRuns(env, now, fetch, { location: locationName });
        doc = await readAiRuns(env, locationName);
      }
      if (!doc) return json({ ok: false, error: "AI cycles not collected yet", location: locationName }, 503);
      let repairError = null;
      if (params.get("force_table_enrich") === "1" && aiForceAllowed(doc, now)) {
        try {
          await refreshAiRuns(env, now, fetch, {
            forceTableEnrichment: true,
            location: locationName,
          });
          doc = await readAiRuns(env, locationName) || doc;
        } catch (error) {
          // The archive is still useful even when the model provider or R2
          // briefly fails during repair. Keep the page/API responsive and
          // let the next page refresh or scheduled Worker retry enrichment.
          repairError = String(error?.message || error).slice(0, 240);
          console.error(JSON.stringify({
            event: "ai_models_forced_repair_error",
            location: locationName,
            message: repairError,
          }));
          doc = await readAiRuns(env, locationName) || doc;
        }
      } else if (aiArchiveNeedsRefresh(doc, now) && aiForceAllowed(doc, now)) {
        // GFS already repairs stale data on read. Apply the same guarantee to
        // the AIFS archive so the homepage never depends solely on Cron uptime.
        try {
          await refreshAiRuns(env, now, fetch, { location: locationName });
          doc = await readAiRuns(env, locationName) || doc;
        } catch (error) {
          repairError = String(error?.message || error).slice(0, 240);
          console.error(JSON.stringify({
            event: "ai_models_read_refresh_error",
            location: locationName,
            message: repairError,
          }));
          doc = await readAiRuns(env, locationName) || doc;
        }
      } else if (aiTableNeedsEnrichment(doc, now) && aiForceAllowed(doc, now) && ctx?.waitUntil) {
        ctx.waitUntil(refreshAiRuns(env, now, fetch, { location: locationName }).catch(error => {
          console.error(JSON.stringify({
            event: "ai_models_repair_error",
            location: locationName,
            message: String(error?.message || error),
          }));
        }));
      }
      doc = viewAiRuns(doc, { runs: params.get("runs"), table: params.get("table") !== "0" });
      return json({
        ok: true,
        ...doc,
        ...(repairError ? { repair_error: repairError } : {}),
        ...(doc?.models?.aifs?.last_error ? { aifs_refresh_error: doc.models.aifs.last_error } : {}),
      });
    } catch (error) {
      return json({ ok: false, error: String(error?.message || error) }, 503);
    }
  }

  // The authenticated publisher is the only write route; keep it ahead of the GET-only API guard.
  if (path === "/gfs/publication-upload") {
    return handlePublicationUpload(request, env);
  }
  if (path === "/internal/reconcile") {
    if (request.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405);
    const token = request.headers.get("Authorization") || "";
    if (!env.GFS_DISPATCH_TOKEN || token !== "Bearer " + env.GFS_DISPATCH_TOKEN) {
      return json({ ok: false, error: "Unauthorized" }, 401);
    }
    try {
      const result = await collect(env, "authenticated-internal-reconcile");
      return json({ ok: true, result });
    } catch (error) {
      return json({ ok: false, error: String(error?.message || error) }, 503);
    }
  }
  if (path === "/internal/model-realization-score/reconcile") {
    if (request.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405);
    const token = request.headers.get("Authorization") || "";
    if (!env.GFS_DISPATCH_TOKEN || token !== "Bearer " + env.GFS_DISPATCH_TOKEN) {
      return json({ ok: false, error: "Unauthorized" }, 401);
    }
    const results = await refreshModelRealizationScoreArchives(env, Date.now(), fetch);
    return json({ ok: true, results });
  }
  if (request.method !== "GET") return json({ ok: false, error: "Method not allowed" }, 405);

  if (path === "/ai/comparison.svg") {
    try {
      const locationName = url.searchParams.get("location") === "koy" ? "koy" : "istanbul";
      const location = AI_LOCATIONS[locationName];
      let document = await readAiRuns(env, locationName);
      if (!document) {
        await refreshAiRuns(env, Date.now(), fetch, { location: locationName });
        document = await readAiRuns(env, locationName);
      }
      if (!document) {
        return json({ ok: false, error: "AIFS archive for " + location.name + " is not available yet" }, 503);
      }
      const runs = (document.models?.aifs?.runs || [])
        .filter(run => run?.run_id_utc && Array.isArray(run.forecast_3_hourly) && run.forecast_3_hourly.length)
        .slice(-4);
      if (runs.length < 4) {
        return json({
          ok: false,
          error: "Four complete AIFS three-hourly cycles are not available yet",
          location,
          available_runs: runs.length,
        }, 503);
      }
      const chart = buildIstanbulAifsInteractiveSvg(runs, {
        locationName: location.name,
        locationSlug: locationName,
        sourceLabel: "Open-Meteo Single Runs · ECMWF AIFS",
      });
      return new Response(chart.body, {
        headers: {
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Cache-Control": "no-store, max-age=0",
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, OPTIONS",
          "X-AIFS-Run": chart.run_id_utc,
          "X-AIFS-Location": locationName,
          "X-AIFS-Common-Valid-Times": String(chart.common_valid_time_count),
        },
      });
    } catch (error) {
      return json({ ok: false, error: String(error?.message || error) }, 503);
    }
  }
  if (path.startsWith("/gfs/publication-asset/")) {
    const key = decodeURIComponent(path.slice("/gfs/publication-asset/".length)).replace(/^\/+/, "");
    try {
      let row = await getPublicationAsset(env, key);
      // If the current run is archived but the publication asset was missed
      // by a transient dispatch race, rebuild the requested current comparison
      // directly from the archived GFS runs and persist it to D1.
      if (!row && key.startsWith("notifications/istanbul-gfs-") && key.endsWith("-comparison.svg")) {
        const runs = await listRuns(env, 4);
        const requestedStamp = key.slice("notifications/istanbul-gfs-".length, -"-comparison.svg".length);
        const matching = runs.find(run => runStamp(run.run_id_utc) === requestedStamp);
        if (matching) {
          const chart = buildIstanbulInteractiveSvg(runs);
          if (chart.key === key) {
            await putPublicationAsset(env, {
              key: chart.key,
              run_id_utc: chart.run_id_utc,
              content_type: "image/svg+xml; charset=utf-8",
              encoding: "utf8",
              body: chart.body,
            });
            row = await getPublicationAsset(env, key);
          }
        }
      }
      if (!row) return json({ ok: false, error: "Publication asset not found" }, 404);
      return decodePublicationAsset(row);
    } catch (error) {
      return json({ ok: false, error: String(error?.message || error) }, 503);
    }
  }

  if (path === "/api/health") {
    try {
      const current = await getCurrent(env, "latest");
      const heartbeat = await env.GFS_DB.prepare("SELECT last_started_at_utc, last_success_at_utc, last_error_at_utc, last_error, last_run_id_utc, last_trigger FROM gfs_worker_heartbeat WHERE singleton = 1").first();
      const ecmwfCurrent = await env.GFS_DB.prepare("SELECT run_id_utc, updated_at_utc FROM ecmwf_current WHERE key = 'latest'").first();
      const count = await env.GFS_DB.prepare("SELECT COUNT(*) AS count FROM gfs_runs").first();
      const pendingDispatch = await env.GFS_DB.prepare(
        "SELECT COUNT(*) AS count FROM gfs_report_dispatch_queue WHERE status IN ('pending', 'processing')"
      ).first();
      const publicationStats = await env.GFS_DB.prepare(
        "SELECT " +
        "SUM(CASE WHEN status IN ('pending', 'partial', 'sending') AND attempts < 288 THEN 1 ELSE 0 END) AS pending, " +
        "SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent, " +
        "SUM(CASE WHEN attempts >= 12 AND status <> 'sent' THEN 1 ELSE 0 END) AS exhausted " +
        "FROM gfs_report_publications"
      ).first();
      const latestPublication = await env.GFS_DB.prepare(
        "SELECT run_id_utc, status, updated_at_utc, last_error " +
        "FROM gfs_report_publications ORDER BY run_id_utc DESC LIMIT 1"
      ).first();
      const aifsPublicationStats = await env.GFS_DB.prepare(
        "SELECT " +
        "SUM(CASE WHEN status IN ('pending', 'partial', 'sending') AND attempts < 288 THEN 1 ELSE 0 END) AS pending, " +
        "SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent, " +
        "SUM(CASE WHEN attempts >= 288 AND status <> 'sent' THEN 1 ELSE 0 END) AS exhausted " +
        "FROM ai_report_publications"
      ).first();
      const latestAifsPublication = await env.GFS_DB.prepare(
        "SELECT run_id_utc, status, updated_at_utc, sent_at_utc, last_error " +
        "FROM ai_report_publications ORDER BY run_id_utc DESC LIMIT 1"
      ).first();
      return json({
        ok: true,
        service: "gfs-watch-istanbul-gfs",
        storage: "D1",
        cron: "* * * * *",
        gfs_collection_cron: "*/5 * * * *",
        aifs_refresh_timezone: "Europe/Istanbul",
        aifs_refresh_windows_tsi: ["02:00-05:00", "08:00-11:00", "14:00-17:00", "20:00-23:00"],
        aifs_refresh_interval_minutes: { high_frequency: 2, default: 15 },
        latest_run_id_utc: current?.run_id_utc || null,
        latest_updated_at_utc: current?.updated_at_utc || null,
        archived_runs: Number(count?.count || 0),
        report_dispatch_configured: Boolean(env.GFS_DISPATCH_TOKEN),
        native_report_generation: true,
        telegram_configured: Boolean(env.TELEGRAM_TOKEN && env.TELEGRAM_CHAT_ID),
        telegram_delivery_model: "ECMWF AIFS · F180",
        aifs_telegram_delivery_enabled: true,
        aifs_f180_trigger_hour: 180,
        aifs_pending_report_publications: Number(aifsPublicationStats?.pending || 0),
        aifs_sent_report_publications: Number(aifsPublicationStats?.sent || 0),
        aifs_exhausted_report_publications: Number(aifsPublicationStats?.exhausted || 0),
        latest_aifs_report_publication: latestAifsPublication || null,
        gfs_telegram_image_delivery_enabled: false,
        station_service_configured: Boolean(env.STATIONS?.fetch),
        photo_archive_configured: Boolean(env.ECMWF_ARCHIVE),
        telegram_photo_mode: "sendPhoto/png",
        internal_reconcile_configured: Boolean(env.GFS_DISPATCH_TOKEN),
        last_cron_started_at_utc: heartbeat?.last_started_at_utc || null,
        last_cron_success_at_utc: heartbeat?.last_success_at_utc || null,
        last_cron_error_at_utc: heartbeat?.last_error_at_utc || null,
        last_cron_error: heartbeat?.last_error || null,
        last_cron_run_id_utc: heartbeat?.last_run_id_utc || null,
        last_cron_trigger: heartbeat?.last_trigger || null,
        pending_report_dispatches: Number(pendingDispatch?.count || 0),
        pending_report_publications: Number(publicationStats?.pending || 0),
        sent_report_publications: Number(publicationStats?.sent || 0),
        exhausted_report_publications: Number(publicationStats?.exhausted || 0),
        latest_report_publication: latestPublication || null,
        publication_assets: Number((await env.GFS_DB.prepare("SELECT COUNT(*) AS count FROM gfs_publication_assets").first())?.count || 0),
        location: LOCATION,
        ecmwf_source: ECMWF_SOURCE_URL,
        ecmwf_latest_run_id_utc: ecmwfCurrent?.run_id_utc || null,
        ecmwf_latest_updated_at_utc: ecmwfCurrent?.updated_at_utc || null,
      });
    } catch (error) {
      return json({ ok: false, error: String(error?.message || error) }, 503);
    }
  }

  if (path === "/ecmwf/latest" || path === "/api/ecmwf/latest") {
    try {
      let row = await env.GFS_DB.prepare("SELECT run_id_utc, payload_json FROM ecmwf_current WHERE key = 'latest'").first();
      let current = row?.payload_json ? JSON.parse(row.payload_json) : null;
      // Refresh the active ECMWF run immediately when the stored payload belongs
      // to a previous point; never present cached coordinates as current.
      if (!current || !sameModelPoint(current.location, ECMWF_LOCATION)) {
        await collectEcmwf(env);
        row = await env.GFS_DB.prepare("SELECT run_id_utc, payload_json FROM ecmwf_current WHERE key = 'latest'").first();
        current = row?.payload_json ? JSON.parse(row.payload_json) : null;
      }
      if (!current || !sameModelPoint(current.location, ECMWF_LOCATION)) {
        return json({ ok: false, error: "No ECMWF run for the configured Istanbul model point is available yet" }, 503);
      }
      const rows = await env.GFS_DB.prepare("SELECT run_id_utc, payload_json FROM ecmwf_runs WHERE run_id_utc <> ? ORDER BY run_id_utc DESC LIMIT 16").bind(row?.run_id_utc || current.run_id_utc).all();
      const comparisonRuns = (rows.results || []).map(item => {
        const archived = JSON.parse(item.payload_json);
        return {
          run_id_utc: archived.run_id_utc,
          location: archived.location,
          forecast_6_hourly: Array.isArray(archived.forecast_6_hourly) ? archived.forecast_6_hourly : [],
          radiosonde_forecast_6_hourly: Array.isArray(archived.radiosonde_forecast_6_hourly)
            ? archived.radiosonde_forecast_6_hourly : [],
          radiosonde_location: archived.radiosonde_location || null,
        };
      }).filter(item => sameModelPoint(item.location, ECMWF_LOCATION) && item.forecast_6_hourly.length > 0)
        .slice(0, 3);
      return json({ ...current, comparison_runs: comparisonRuns });
    } catch (error) {
      return json({ ok: false, error: String(error?.message || error) }, 503);
    }
  }
  if (path === "/ecmwf/verification" || path === "/api/ecmwf/verification") {
    try {
      // Keep a matching historical window for forecast-vs-observation verification.
      // ECMWF runs are stored independently from the latest-four display endpoint.
      const rows = await env.GFS_DB.prepare(
        "SELECT run_id_utc, payload_json FROM ecmwf_runs ORDER BY run_id_utc DESC LIMIT ?"
      ).bind(ECMWF_VERIFICATION_RUN_RETENTION).all();
      const runs = (rows.results || []).map(row => {
        const archived = JSON.parse(row.payload_json);
        return {
          run_id_utc: row.run_id_utc || archived.run_id_utc,
          location: archived.location,
          radiosonde_location: archived.radiosonde_location,
          forecast_6_hourly: Array.isArray(archived.forecast_6_hourly) ? archived.forecast_6_hourly : [],
          radiosonde_forecast_6_hourly: Array.isArray(archived.radiosonde_forecast_6_hourly)
            ? archived.radiosonde_forecast_6_hourly : [],
        };
      }).filter(run => run.run_id_utc && run.forecast_6_hourly.length > 0 &&
        sameModelPoint(run.location, ECMWF_LOCATION) &&
        sameModelPoint(run.radiosonde_location, RADIOSONDE_LOCATION));
      return jsonEdgeCached({
        schema: "gfs-watch.ecmwf.forecast-verification.v1",
        source: "MeteoPT ECMWF · D1 ecmwf_runs archive",
        run_count: runs.length,
        radiosonde_station: RADIOSONDE_LOCATION,
        runs,
      }, 180);
    } catch (error) {
      return json({ ok: false, error: String(error?.message || error) }, 503);
    }
  }

  if (path === "/ecmwf/comparison" || path === "/api/ecmwf/comparison") {
    try {
      if (new URL(request.url).searchParams.get("location") === "koy") {
        const candidates = ecmwfRunCandidates(new Date(), 6);
        const settled = await Promise.allSettled(candidates.map(runDt => fetchEcmwfDocument(runDt, KOY_ECMWF_LOCATION)));
        const runs = settled
          .filter(item => item.status === "fulfilled")
          .map(item => item.value)
          .sort((a, b) => Date.parse(b.run_id_utc) - Date.parse(a.run_id_utc))
          .slice(0, 4)
          .map(document => ({
            run_id_utc: document.run_id_utc,
            published_at_utc: document.updated_at_utc,
            updated_at_utc: document.updated_at_utc,
            forecast_source: "meteopt",
            source_url: document.source_url,
            location: document.location,
            forecast_6_hourly: document.forecast_6_hourly,
            radiosonde_forecast_6_hourly: document.upper_air_forecast_3hourly || [],
          }));
        if (!runs.length) return json({ ok: false, error: "Köy ECMWF cycles are not available yet" }, 503);
        return jsonEdgeCached({
          schema: "gfs-watch.ecmwf.comparison.v1",
          source: METEOPT_ECMWF_WEB + "?lat=" + KOY_ECMWF_LOCATION.latitude + "&lon=" + KOY_ECMWF_LOCATION.longitude,
          location: KOY_ECMWF_LOCATION,
          runs,
        }, 180);
      }
      const rows = await env.GFS_DB.prepare("SELECT payload_json FROM ecmwf_runs ORDER BY run_id_utc DESC LIMIT 16").all();
      const runs = (rows.results || []).map(row => {
        const archived = JSON.parse(row.payload_json);
        const details = new Map((Array.isArray(archived.forecasts) ? archived.forecasts : [])
          .map(point => [Number(point.forecast_hour), point]));
        const forecast = (Array.isArray(archived.forecast_6_hourly) ? archived.forecast_6_hourly : [])
          .map(point => {
            const detail = details.get(Number(point.forecast_hour)) || {};
            return {
              ...point,
              humidity_2m_percent: point.humidity_2m_percent ?? detail.humidity_2m_percent ?? null,
              snowln: point.snowln ?? detail.snowln ?? null,
              wind_direction_850hpa_deg: point.wind_direction_850hpa_deg ?? detail.wind_direction_850hpa_deg ?? null,
            };
          });
        return {
          run_id_utc: archived.run_id_utc,
          updated_at_utc: archived.updated_at_utc,
          location: archived.location,
          forecast_6_hourly: forecast,
          radiosonde_forecast_6_hourly: Array.isArray(archived.radiosonde_forecast_6_hourly)
            ? archived.radiosonde_forecast_6_hourly : [],
        };
      }).filter(run => sameModelPoint(run.location, ECMWF_LOCATION)).slice(0, 4);
      return json({ schema: "gfs-watch.ecmwf.comparison.v1", source: ECMWF_SOURCE_URL, location: ECMWF_LOCATION, runs });
    } catch (error) {
      return json({ ok: false, error: String(error?.message || error) }, 503);
    }
  }

  // Link-preview image with the latest Eyüpsultan reading; one render per ten minutes and colo.
  if (path === "/gfs/share-card.png") {
    try {
      const cacheKey = new Request("https://gfs-watch-internal.invalid/share-card-v1.png");
      const cached = await caches.default.match(cacheKey);
      if (cached) return cached;
      const doc = await safeStationJson(env, "/api/stations/eyupsultan");
      const png = await renderShareCardPng(shareCardReading(doc?.station), await loadIstanbulTelegramFont(env.ECMWF_ARCHIVE));
      const response = new Response(png, { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=600" } });
      ctx?.waitUntil?.(caches.default.put(cacheKey, response.clone()));
      return response;
    } catch (error) {
      return json({ ok: false, error: String(error?.message || error) }, 503);
    }
  }

  if (path === "/gfs/f72" || path === "/api/f72") {
    try {
      const latest = await latestF72Payload(env);
      if (!latest) return json({ ok: false, error: "No F72-ready Istanbul GFS run is available yet" }, 503);
      return json(latest);
    } catch (error) {
      return json({ ok: false, error: String(error?.message || error) }, 503);
    }
  }

  if (path === "/gfs/latest" || path === "/api/latest") {
    try {
      // ?runs=N keeps only the newest N archived cycles; the homepage does not need the full archive.
      const wantedRuns = Math.trunc(Number(new URL(request.url).searchParams.get("runs")));
      const latest = await latestPayload(env, true,
        wantedRuns >= 1 ? Math.min(wantedRuns, GFS_RUN_RETENTION) : GFS_RUN_RETENTION);
      if (!latest) return json({ ok: false, error: "No F180-ready Istanbul GFS run is available yet" }, 503);
      return json(latest);
    } catch (error) {
      return json({ ok: false, error: String(error?.message || error) }, 503);
    }
  }

  if (path === "/gfs/verification" || path === "/api/verification") {
    try {
      // 56 days covers the 45-day sounding archive plus the 10-day F+240 lead,
      // with one additional day of safety margin.
      const runs = (await listRuns(env, GFS_RUN_RETENTION))
        .filter(run => sameModelPoint(run?.location, LOCATION) &&
          sameModelPoint(run?.radiosonde_location, RADIOSONDE_LOCATION));
      const latest = runs[0] || null;
      if (!latest) return json({ ok: false, error: "No archived Istanbul GFS runs are available yet" }, 503);
      return jsonEdgeCached({
        ...latest,
        comparison_runs: runs,
        verification_run_count: runs.length,
        verification_retention_days: RETENTION_DAYS,
        verification_max_lead_hours: 240,
      }, 180);
    } catch (error) {
      return json({ ok: false, error: String(error?.message || error) }, 503);
    }
  }

  if (path === "/gfs/comparison" || path === "/api/comparison") {
    try {
      let runs = (await listRuns(env, 16))
        .filter(run => sameModelPoint(run?.location, LOCATION)).slice(0, 4);
      if (runs.length < 4) {
        await collect(env, "point-migration-comparison-refresh");
        runs = (await listRuns(env, 16))
          .filter(run => sameModelPoint(run?.location, LOCATION)).slice(0, 4);
      }
      if (!runs.length) return json({ ok: false, error: "No GFS cycle for the configured Istanbul model point is available yet" }, 503);
      return json({
        schema: "istanbul-gfs.comparison.v1",
        location: { name: "Istanbul", latitude: LOCATION.latitude, longitude: LOCATION.longitude },
        updated_at_utc: runs[0]?.published_at_utc || null,
        runs,
      });
    } catch (error) {
      return json({ ok: false, error: String(error?.message || error) }, 503);
    }
  }

  // Sesli sabah bülteni (Sensör Köprüsü uygulaması okur). Yalnızca okuma yapar; hiçbir şey yazmaz,
  // model toplamayı tetiklemez. Her kaynak ayrı ayrı yalıtılır: biri yoksa bülten onsuz çıkar.
  if (path === "/bulletin" || path === "/api/bulletin") {
    try {
      const bulletin = await buildBulletinResponse(env);
      if (url.searchParams.get("format") === "text") {
        return new Response(bulletin.text, { headers: {
          "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store, max-age=0",
          "Access-Control-Allow-Origin": "*",
        } });
      }
      return json(bulletin);
    } catch (error) {
      return json({ ok: false, error: String(error?.message || error) }, 503);
    }
  }

  return json({ ok: false, error: "Not found" }, 404);
}

async function safeStationJson(env, path) {
  try {
    if (!env.STATIONS?.fetch) return null;
    const response = await env.STATIONS.fetch("https://internal" + path, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) return null;
    return await response.json();
  } catch (error) {
    console.warn(JSON.stringify({ event: "bulletin_station_unavailable", path, message: String(error?.message || error).slice(0, 180) }));
    return null;
  }
}

async function safeBulletinQuery(label, run) {
  try { return await run(); } catch (error) {
    console.warn(JSON.stringify({ event: "bulletin_source_unavailable", source: label, message: String(error?.message || error).slice(0, 180) }));
    return null;
  }
}

async function buildBulletinResponse(env) {
  const [balkonDoc, historyDoc, gfsRuns, ecmwfRows] = await Promise.all([
    safeStationJson(env, "/api/stations/balkon"),
    safeStationJson(env, "/api/history/balkon?hours=5"),
    safeBulletinQuery("gfs", async () => {
      const current = await getCurrent(env, "latest");
      const latest = current && sameModelPoint(current.payload?.location, LOCATION) ? current.payload : null;
      const older = (await listRuns(env, 6)).filter(run => sameModelPoint(run?.location, LOCATION) &&
        (!latest || run.run_id_utc < latest.run_id_utc));
      return { latest, previous: older[0] || null };
    }),
    safeBulletinQuery("ecmwf", async () => {
      const rows = await env.GFS_DB.prepare("SELECT run_id_utc, payload_json FROM ecmwf_runs ORDER BY run_id_utc DESC LIMIT 4").all();
      const runs = (rows.results || []).map(row => JSON.parse(row.payload_json))
        .filter(run => sameModelPoint(run?.location, ECMWF_LOCATION) && Array.isArray(run?.forecasts) && run.forecasts.length);
      return { latest: runs[0] || null, previous: runs[1] || null };
    }),
  ]);
  return buildMorningBulletin({
    now: new Date(),
    balkon: balkonDoc?.station || null,
    balkonHistory: Array.isArray(historyDoc?.samples) ? historyDoc.samples : [],
    gfs: gfsRuns?.latest || null,
    gfsPrevious: gfsRuns?.previous || null,
    ecmwf: ecmwfRows?.latest || null,
    ecmwfPrevious: ecmwfRows?.previous || null,
  });
}

export default {
  async fetch(request, env, ctx) {
    const koyReady = syncKoyCoordinates(env);
    if (!koyReady && isKoyRequest(request)) return koyNotConfiguredResponse();
    return redactKoyResponse(await handleApi(request, env, ctx), env);
  },

  async scheduled(controller, env, ctx) {
    const koyReady = syncKoyCoordinates(env);
    const scheduledAt = new Date(controller.scheduledTime);
    const utcMinute = scheduledAt.getUTCMinutes();
    const aifsDue = isAifsRefreshDue(controller.scheduledTime);
    const aigfsDue = utcMinute % 15 === 0;

    // The Worker wakes every minute, but only the selected model(s) are fetched
    // on each cadence. AIFS uses TSİ windows; AIGFS and Köy stay at 15 minutes.
    if (aifsDue || aigfsDue) {
      const selectedModels = [
        ...(aifsDue ? ["aifs"] : []),
        ...(aigfsDue ? ["aigfs"] : []),
      ];
      ctx.waitUntil((async () => {
        const refreshed = await Promise.allSettled([
          refreshAiRuns(env, controller.scheduledTime, fetch, { models: selectedModels }),
        ]);
        let publication = null;
        let delivery = null;
        if (aifsDue) {
          try {
            publication = await queueAifsF180TelegramPublication(env);
            delivery = await deliverPendingTelegram(env);
          } catch (error) {
            console.error(JSON.stringify({
              event: "aifs_telegram_cron_error",
              message: String(error?.message || error),
            }));
          }
        }
        console.log(JSON.stringify({
          event: aifsDue ? "aifs_f180_cron_check" : "aigfs_cron_check",
          schedule_timezone: "Europe/Istanbul",
          scheduled_time_utc: scheduledAt.toISOString(),
          scheduled_time_istanbul: new Date(scheduledAt.getTime() + UTC_OFFSET_MS).toISOString().slice(0, 19) + "+03:00",
          aifs_refresh_interval_minutes: aifsRefreshIntervalMinutes(controller.scheduledTime),
          refreshed_models: selectedModels,
          refreshed: refreshed.map(item => ({
            status: item.status,
            result: item.status === "fulfilled" ? item.value : String(item.reason?.message || item.reason),
          })),
          publication,
          telegram_delivery: delivery,
        }));
      })().catch(error => {
        console.error(JSON.stringify({
          event: "ai_models_cron_error",
          scheduled_time_utc: scheduledAt.toISOString(),
          message: String(error?.message || error),
        }));
      }));
    }

    // Keep the Köy archive on its existing 15-minute cadence.
    if (aigfsDue && koyReady) {
      ctx.waitUntil(refreshAiRuns(env, controller.scheduledTime, fetch, { location: "koy" })
        .then(refreshed => console.log(JSON.stringify({
          event: "koy_ai_models_cron_check",
          scheduled_time_utc: scheduledAt.toISOString(),
          refreshed,
        })))
        .catch(error => console.error(JSON.stringify({
          event: "koy_ai_models_cron_error",
          message: String(error?.message || error),
        }))));
    }

    // GFS / ECMWF, station collection and the rest of the existing collector
    // continue on the original five-minute cadence.
    if (utcMinute % 5 === 0) {
      ctx.waitUntil(
        collect(env).catch(error => {
          console.error(JSON.stringify({
            event: "istanbul_gfs_cron_error",
            message: String(error?.message || error),
            scheduled_time: scheduledAt.toISOString(),
          }));
        })
      );
    }

    // Preserve the legacy three-hour backup-score cadence on Cloudflare.
    if (utcMinute === 23 && scheduledAt.getUTCHours() % 3 === 0) {
      ctx.waitUntil(refreshModelRealizationScoreArchives(env, controller.scheduledTime, fetch)
        .then(results => console.log(JSON.stringify({
          event: "model_realization_scores_cron",
          scheduled_time_utc: scheduledAt.toISOString(),
          results,
        })))
        .catch(error => console.error(JSON.stringify({
          event: "model_realization_scores_cron_error",
          scheduled_time_utc: scheduledAt.toISOString(),
          message: String(error?.message || error),
        }))));
    }
  },
};
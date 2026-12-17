import { DurableObject } from "cloudflare:workers";

const PORT = 8080;
const LATEST_KEY = "data/gfs-pressure-centers.json";
const ATTEMPT_KEY = "data/gfs-pressure-centers-attempt.json";
const FORECAST_HOUR = 120;
const RETRY_DELAY_MS = 10 * 60 * 1000;
const DETECTOR_EXPECTED_RADIUS_KM = 1500;
const EXPECTED_DETECTOR_VERSION = "2026-12-08-v15-cyclone-pressure-ceiling";
const EXPECTED_TRACKING_VERSION = "2026-11-25-track-v3";
const REQUIRED_FORECAST_HOURS = Array.from({ length: 21 }, (_, index) => index * 6);

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

function cycleIso(date) {
  return date.toISOString().replace(".000Z", "Z");
}

function candidateCycles(now) {
  const hour = Math.floor(now.getUTCHours() / 6) * 6;
  const current = new Date(Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
    hour,
    0,
    0,
    0,
  ));
  return Array.from({ length: 5 }, (_, index) =>
    new Date(current.getTime() - index * 6 * 60 * 60 * 1000)
  );
}

function buildNomadsUrl(cycle, forecastHour = FORECAST_HOUR) {
  const date = cycle.toISOString().slice(0, 10).replaceAll("-", "");
  const hour = String(cycle.getUTCHours()).padStart(2, "0");
  const params = new URLSearchParams({
    file: "gfs.t" + hour + "z.pgrb2.0p25.f" + String(forecastHour).padStart(3, "0"),
    var_PRMSL: "on",
    var_UGRD: "on",
    var_VGRD: "on",
    lev_10_m_above_ground: "on",
    lev_mean_sea_level: "on",
    subregion: "",
    leftlon: "0",
    rightlon: "60",
    toplat: "66",
    bottomlat: "20",
    dir: "/gfs." + date + "/" + hour + "/atmos",
  });
  return "https://nomads.ncep.noaa.gov/cgi-bin/filter_gfs_0p25.pl?" + params.toString();
}

async function isCycleReady(cycle) {
  const response = await fetch(buildNomadsUrl(cycle), {
    method: "GET",
    headers: {
      "User-Agent": "IstanbulHavasi-GFS-Container-Readiness/1.0",
      "Accept": "application/octet-stream",
      "Range": "bytes=0-15",
      "Cache-Control": "no-cache",
    },
    signal: AbortSignal.timeout(20000),
    cf: { cacheTtl: 0, cacheEverything: false },
  }).catch(error => {
    console.warn("NOAA f120 readiness request failed:", String(error?.message || error));
    return null;
  });

  if (!response || !response.ok || !response.body) {
    if (response?.body) await response.body.cancel().catch(() => {});
    return false;
  }

  const reader = response.body.getReader();
  try {
    const first = await reader.read();
    if (first.done || !first.value || first.value.byteLength < 4) return false;
    return new TextDecoder().decode(first.value.subarray(0, 4)) === "GRIB";
  } catch (error) {
    console.warn("NOAA f120 readiness read failed:", String(error?.message || error));
    return false;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function readJsonObject(bucket, key) {
  if (!bucket) return null;
  try {
    const object = await bucket.get(key);
    return object ? await object.json() : null;
  } catch (error) {
    console.error("R2 JSON read failed for", key, String(error?.message || error));
    return null;
  }
}

function validatePressurePayload(payload, expectedCycle) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("container returned a non-object JSON payload");
  }
  if (payload.status !== "ok") throw new Error("container payload status is not ok");
  if (payload.cycle_utc !== expectedCycle) throw new Error("container returned a different GFS cycle");
  if (payload.detector_version !== EXPECTED_DETECTOR_VERSION) {
    throw new Error("detector version does not match the reviewed production version");
  }
  if (payload.tracking_version !== EXPECTED_TRACKING_VERSION) {
    throw new Error("tracking version does not match the reviewed production version");
  }
  if (payload.analysis?.center_latitude !== 41.014 ||
      payload.analysis?.center_longitude !== 28.95 ||
      payload.analysis?.radius_km !== DETECTOR_EXPECTED_RADIUS_KM ||
      payload.analysis?.diameter_km !== 3000 ||
      !Array.isArray(payload.analysis?.centers)) {
    throw new Error("pressure-analysis geometry or f000 centers do not match the production contract");
  }
  if (payload.analysis?.thresholds?.low_hpa !== 1013 ||
      payload.analysis?.thresholds?.high_hpa !== 1023) {
    throw new Error("pressure thresholds do not match the production contract");
  }
  if (payload.regional_audit?.wind_detection_10m?.method !==
      "relative_vorticity_plus_counter_clockwise_flow_and_mslp_depression") {
    throw new Error("10 m wind-vorticity audit is missing or incompatible");
  }
  if (!payload.diagnostic_windy_target?.nearest_grid ||
      !payload.regional_audit?.regional_minimum) {
    throw new Error("required regional diagnostics are missing");
  }
  if (!Array.isArray(payload.forecast_steps) ||
      payload.forecast_steps.length !== REQUIRED_FORECAST_HOURS.length) {
    throw new Error("forecast must contain exactly 21 six-hour steps from f000 to f120");
  }

  const cycleMs = Date.parse(expectedCycle);
  if (!Number.isFinite(cycleMs)) throw new Error("expected GFS cycle timestamp is invalid");

  for (let index = 0; index < REQUIRED_FORECAST_HOURS.length; index += 1) {
    const lead = REQUIRED_FORECAST_HOURS[index];
    const point = payload.forecast_steps[index];
    const expectedValidTime = new Date(cycleMs + lead * 60 * 60 * 1000)
      .toISOString()
      .replace(".000Z", "Z");

    if (Number(point?.forecast_hour) !== lead ||
        point?.valid_time_utc !== expectedValidTime) {
      throw new Error("forecast step sequence or valid time is incomplete/out of order");
    }
    if (!Array.isArray(point?.centers) ||
        !point?.diagnostic_windy_target?.nearest_grid ||
        !point?.regional_audit?.regional_minimum) {
      throw new Error("forecast step " + lead + " is missing required diagnostics");
    }
  }

  if (!Array.isArray(payload.tracks)) {
    throw new Error("cyclone tracks are missing");
  }
  const seenTrackIds = new Set();
  const seenCenters = new Set();
  for (const track of payload.tracks) {
    if (!track || !track.id || seenTrackIds.has(track.id) ||
        !Array.isArray(track.points) || track.points.length === 0) {
      throw new Error("cyclone track identity or points are invalid");
    }
    seenTrackIds.add(track.id);

    for (let index = 0; index < track.points.length; index += 1) {
      const point = track.points[index];
      const hour = Number(point?.forecast_hour);
      const latitude = Number(point?.latitude);
      const longitude = Number(point?.longitude);
      const pressure = Number(point?.pressure_hpa);
      if (!point?.lifecycle || !Number.isFinite(hour) ||
          !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
          !Number.isFinite(pressure)) {
        throw new Error("cyclone track contains an invalid point or missing lifecycle label");
      }
      if (index > 0 &&
          hour - Number(track.points[index - 1]?.forecast_hour) !== 6) {
        throw new Error("cyclone track contains a non-consecutive six-hour gap: " + track.id);
      }

      const centerKey = [
        String(track.type || "center"),
        hour,
        Math.round(latitude * 100) / 100,
        Math.round(longitude * 100) / 100,
      ].join("|");
      if (seenCenters.has(centerKey)) {
        throw new Error("one cyclone center is assigned to multiple tracks: " + centerKey);
      }
      seenCenters.add(centerKey);
    }
  }

  return payload;
}
async function callContainer(env, cycle) {
  const id = env.GRIB_CONTAINER.idFromName("istanbul-gfs-pressure-centers");
  const stub = env.GRIB_CONTAINER.get(id);
  const response = await stub.fetch(new Request("https://container/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "application/json" },
    body: JSON.stringify({ cycle_utc: cycleIso(cycle) }),
  }));

  const body = await response.text();
  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    throw new Error("container returned non-JSON HTTP " + response.status + ": " + body.slice(0, 300));
  }

  if (!response.ok) {
    throw new Error(
      "container HTTP " + response.status + ": " +
      String(payload.detail || payload.error || body).slice(0, 1000)
    );
  }
  return validatePressurePayload(payload, cycleIso(cycle));
}

async function reconcile(env, now = new Date()) {
  if (!env.PRESSURE_ARCHIVE || !env.GRIB_CONTAINER) {
    return { ok: false, status: "configuration_error", error: "required_binding_missing" };
  }

  const latest = await readJsonObject(env.PRESSURE_ARCHIVE, LATEST_KEY);
  const latestCycleMs = Date.parse(latest?.cycle_utc || "");
  const knownCycleMs = Number.isFinite(latestCycleMs) ? latestCycleMs : null;
  const previousAttempt = await readJsonObject(env.PRESSURE_ARCHIVE, ATTEMPT_KEY);

  let selectedCycle = null;
  let cooledCycle = null;

  for (const cycle of candidateCycles(now)) {
    const stamp = cycleIso(cycle);
    if (knownCycleMs !== null && cycle.getTime() <= knownCycleMs) continue;

    if (previousAttempt?.cycle_utc === stamp) {
      const retryAfter = Date.parse(previousAttempt.retry_after_utc || "");
      if (Number.isFinite(retryAfter) && retryAfter > now.getTime()) {
        cooledCycle = stamp;
        continue;
      }
    }

    if (await isCycleReady(cycle)) {
      selectedCycle = cycle;
      break;
    }
  }

  if (!selectedCycle) {
    return {
      ok: true,
      status: cooledCycle ? "retry_cooldown" : "no_new_complete_cycle",
      last_cycle_utc: latest?.cycle_utc || null,
      retry_cycle_utc: cooledCycle,
      checked_at_utc: now.toISOString(),
    };
  }

  const selectedStamp = cycleIso(selectedCycle);
  console.log("New complete NOAA GFS f120 detected:", selectedStamp);

  try {
    const payload = await callContainer(env, selectedCycle);
    const serialized = JSON.stringify(payload);
    await env.PRESSURE_ARCHIVE.put(LATEST_KEY, serialized, {
      httpMetadata: {
        contentType: "application/json; charset=utf-8",
        cacheControl: "no-store, max-age=0",
      },
      customMetadata: {
        cycle_utc: payload.cycle_utc,
        detector_version: payload.detector_version,
        tracking_version: payload.tracking_version,
        source: "NOAA-NOMADS-GRIB2",
      },
    });
    await env.PRESSURE_ARCHIVE.put(ATTEMPT_KEY, JSON.stringify({
      cycle_utc: selectedStamp,
      status: "published",
      completed_at_utc: new Date().toISOString(),
      retry_after_utc: null,
    }), {
      httpMetadata: { contentType: "application/json; charset=utf-8", cacheControl: "no-store" },
    });

    console.log(
      "Published pressure-center cycle",
      payload.cycle_utc,
      "steps",
      payload.forecast_steps.length,
      "bytes",
      serialized.length,
    );
    return {
      ok: true,
      status: "published",
      cycle_utc: payload.cycle_utc,
      detector_version: payload.detector_version,
      forecast_steps: payload.forecast_steps.length,
      centers_f000: payload.analysis.centers.length,
      tracks: payload.tracks.length,
      json_bytes: new TextEncoder().encode(serialized).byteLength,
      published_at_utc: new Date().toISOString(),
    };
  } catch (error) {
    const message = String(error?.message || error).slice(0, 1200);
    console.error("Pressure-center Container analysis failed:", selectedStamp, message);

    await env.PRESSURE_ARCHIVE.put(ATTEMPT_KEY, JSON.stringify({
      cycle_utc: selectedStamp,
      status: "failed",
      failed_at_utc: new Date().toISOString(),
      retry_after_utc: new Date(Date.now() + RETRY_DELAY_MS).toISOString(),
      error: message,
    }), {
      httpMetadata: { contentType: "application/json; charset=utf-8", cacheControl: "no-store" },
    });

    return {
      ok: false,
      status: "analysis_failed",
      cycle_utc: selectedStamp,
      retry_after_utc: new Date(Date.now() + RETRY_DELAY_MS).toISOString(),
      error: message,
    };
  }
}

function bearerAuthorized(request, env) {
  const expected = String(env.GRIB_DISPATCH_TOKEN || "");
  const supplied = String(request.headers.get("Authorization") || "");
  if (!expected || !supplied.startsWith("Bearer ")) return false;
  const token = supplied.slice(7);
  if (token.length !== expected.length) return false;
  let mismatch = 0;
  for (let index = 0; index < expected.length; index += 1) {
    mismatch |= expected.charCodeAt(index) ^ token.charCodeAt(index);
  }
  return mismatch === 0;
}

async function serveLatest(request, env) {
  if (!env.PRESSURE_ARCHIVE) return json({ ok: false, error: "r2_binding_missing" }, 503);
  const object = await env.PRESSURE_ARCHIVE.get(LATEST_KEY);
  if (!object) return json({ ok: false, error: "pressure_centers_not_published" }, 404);
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store, max-age=0");
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("X-GFS-Pressure-Source", "Cloudflare-R2");
  return new Response(request.method === "HEAD" ? null : object.body, {
    status: 200,
    headers,
  });
}

export class PressureGribContainer extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.starting = null;
    this.monitoring = null;
    this.jobPromise = null;

    const container = ctx.container;
    if (container?.running) {
      void ctx.blockConcurrencyWhile(async () => {
        await container.setInactivityTimeout(30_000);
      });
      this.observeExit();
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method !== "POST" || url.pathname !== "/analyze") {
      return json({ ok: false, error: "not_found" }, 404);
    }

    if (this.jobPromise) {
      return json({ ok: false, error: "analysis_in_progress" }, 409);
    }

    this.jobPromise = this.forwardToContainer(request);
    try {
      return await this.jobPromise;
    } finally {
      this.jobPromise = null;
    }
  }

  async forwardToContainer(request) {
    this.starting ??= this.startAndWaitForPort().finally(() => {
      this.starting = null;
    });
    await this.starting;

    const url = new URL(request.url);
    url.protocol = "http:";
    url.host = "container";
    const forwarded = new Request(url, request);
    forwarded.headers.delete("host");
    return this.ctx.container.getTcpPort(PORT).fetch(forwarded);
  }

  async startAndWaitForPort() {
    const container = this.ctx.container;
    if (!container) throw new Error("GRIB Container binding is unavailable");

    if (!container.running) {
      container.start({
        image: container.images.base,
        instance: "standard-1",
        enableInternet: true,
      });
    }

    this.observeExit();
    await container.setInactivityTimeout(30_000);

    const port = container.getTcpPort(PORT);
    for (let attempt = 0; attempt < 180; attempt += 1) {
      try {
        const response = await port.fetch("http://container/health", {
          signal: AbortSignal.timeout(2000),
        });
        await response.body?.cancel();
        if (response.ok) return;
      } catch {
        // The Linux VM may still be booting. Only retry readiness probes.
      }
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    throw new Error("GRIB Container did not become ready on port " + PORT);
  }

  observeExit() {
    if (this.monitoring || !this.ctx.container) return;
    const monitor = this.ctx.container.monitor()
      .then(() => console.log("GRIB Container exited"))
      .catch(error => console.error("GRIB Container failed:", String(error?.message || error)))
      .finally(() => {
        if (this.monitoring === monitor) this.monitoring = null;
      });
    this.monitoring = monitor;
    this.ctx.waitUntil(monitor);
  }
}

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(reconcile(env, new Date(controller.scheduledTime || Date.now())));
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "OPTIONS") return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Access-Control-Max-Age": "86400",
      },
    });

    if ((request.method === "GET" || request.method === "HEAD") &&
        (path === "/health" || path === "/api/health")) {
      const latest = await readJsonObject(env.PRESSURE_ARCHIVE, LATEST_KEY);
      return json({
        ok: Boolean(env.PRESSURE_ARCHIVE && env.GRIB_CONTAINER),
        service: "gfs-watch-grib2",
        runtime: "Cloudflare Worker + Linux Container + ecCodes",
        cron: "*/10 * * * *",
        latest_cycle_utc: latest?.cycle_utc || null,
        detector_version: latest?.detector_version || null,
        tracking_version: latest?.tracking_version || null,
        forecast_steps: Array.isArray(latest?.forecast_steps) ? latest.forecast_steps.length : 0,
        checked_at_utc: new Date().toISOString(),
      });
    }

    if ((request.method === "GET" || request.method === "HEAD") &&
        (path === "/latest.json" || path === "/data/gfs-pressure-centers.json")) {
      return serveLatest(request, env);
    }

    if (request.method === "POST" && path === "/internal/reconcile") {
      if (!bearerAuthorized(request, env)) return json({ ok: false, error: "unauthorized" }, 401);
      const result = await reconcile(env, new Date());
      return json(result, result.ok ? 200 : 502);
    }

    return json({ ok: false, error: "not_found" }, 404);
  },
};

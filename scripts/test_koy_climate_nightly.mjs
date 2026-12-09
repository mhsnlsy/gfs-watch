import assert from "node:assert/strict";
import { refreshClimateAll, climateTick, refreshClimateModel } from "../koy-gfs-worker/src/climate-nightly.js";
import { LOCATIONS } from "../shared/koy-climate-core.js";
import { applyKoyCoordinates } from "../shared/koy-config.js";

// Köy koordinatı depoda yoktur; sahte test değerleri secret'ların yerini tutar.
const TEST_KOY = [40.123456, 39.654321];
assert.equal(applyKoyCoordinates({ KOY_LATITUDE: String(TEST_KOY[0]), KOY_LONGITUDE: String(TEST_KOY[1]) }, LOCATIONS.koy), true);

const realSetTimeout = globalThis.setTimeout;
const realFetch = globalThis.fetch;
globalThis.setTimeout = (fn, ms, ...args) => realSetTimeout(fn, 0, ...args);

const calls = [];
let failModel = null;
let limitOnce = null;
globalThis.fetch = async url => {
  const u = new URL(url);
  const model = u.searchParams.get("models");
  const latitude = Number(u.searchParams.get("latitude"));
  const longitude = Number(u.searchParams.get("longitude"));
  calls.push({ model, latitude, longitude, start: u.searchParams.get("start_date") });
  if (model === failModel) return new Response("upstream down", { status: 503 });
  if (model === limitOnce) {
    limitOnce = null;
    return new Response("slow down", { status: 429, headers: { "retry-after": "0" } });
  }
  const vars = u.searchParams.get("daily").split(",");
  const time = [];
  for (let t = Date.parse(u.searchParams.get("start_date") + "T00:00:00Z");
       t <= Date.parse(u.searchParams.get("end_date") + "T00:00:00Z"); t += 86400000) {
    time.push(new Date(t).toISOString().slice(0, 10));
  }
  const daily = { time };
  for (const v of vars) {
    daily[v] = time.map(d => {
      const y = Number(d.slice(0, 4)), day = Number(d.slice(8, 10));
      if (v === "temperature_2m_mean") return 8 + (y % 7) * 0.5 + (day % 5) * 0.2;
      if (v === "temperature_2m_max") return 12 + (y % 7) * 0.5;
      if (v === "temperature_2m_min") return 4 + (y % 7) * 0.5;
      if (v === "precipitation_sum") return (y + day) % 4 === 0 ? 3.5 : 0;
      return 5 + (day % 4);
    });
  }
  return new Response(JSON.stringify({ daily }), { status: 200 });
};

function fakeD1() {
  const rows = new Map();
  return {
    rows,
    GFS_DB: {
      prepare: sql => ({
        bind: (...args) => ({
          async run() {
            if (sql.startsWith("INSERT INTO climate_cache")) {
              rows.set(args[0], {
                cache_key: args[0], model: args[1], period_date: args[2],
                payload_json: args[3], updated_at_utc: args[4]
              });
            } else if (sql.startsWith("DELETE FROM climate_cache")) {
              for (const [key, row] of rows) if (row.period_date < args[0]) rows.delete(key);
            } else throw new Error("unexpected run: " + sql);
            return {};
          },
          async all() {
            assert.ok(sql.includes("SELECT cache_key, model FROM climate_cache WHERE period_date = ?"));
            return {
              results: [...rows.values()]
                .filter(row => row.period_date === args[0])
                .map(row => ({ cache_key: row.cache_key, model: row.model }))
            };
          },
        }),
      }),
    },
  };
}

const NIGHT = new Date("2026-11-20T01:30:00Z");
const EARLY = new Date("2026-11-20T01:40:00Z");
const LATE = new Date("2026-11-20T01:50:00Z");
const date = "2026-11-20";
const expectedKeys = [
  "cerra:" + date, "era5:" + date, "era5_land:" + date,
  "istanbul:cerra:" + date, "istanbul:era5:" + date, "istanbul:era5_land:" + date
].sort();

// Both locations receive all three models and keep distinct cache keys.
{
  const env = fakeD1();
  const result = await refreshClimateAll(env, NIGHT);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.results.length, 6);
  assert.deepEqual([...env.rows.keys()].sort(), expectedKeys);
  for (const row of env.rows.values()) {
    const payload = JSON.parse(row.payload_json);
    assert.equal(payload.schema, "koy-climate.v2");
    assert.equal(payload.refreshed_by, "cloudflare-worker");
    assert.equal(payload.period_date, date);
    assert.equal(payload.location_key, payload.location.key);
    assert.ok(row.payload_json.length < 90000);
    assert.ok(payload.long_term.min_c <= payload.long_term.avg_c && payload.long_term.avg_c <= payload.long_term.max_c);
    assert.ok(payload.same_day_history.length >= 20);
  }
  const expectedCoordinates = {
    koy: TEST_KOY,
    istanbul: [41.090884, 28.943407],
  };
  for (const [key, [latitude, longitude]] of Object.entries(expectedCoordinates)) {
    const cacheKey = (key === "koy" ? "" : key + ":") + "cerra:" + date;
    const payload = JSON.parse(env.rows.get(cacheKey).payload_json);
    assert.equal(payload.location.key, key);
    assert.equal(payload.location.latitude, latitude);
    assert.equal(payload.location.longitude, longitude);
    assert.ok(calls.some(call => call.latitude === latitude && call.longitude === longitude),
      "archive requests must use " + key + " coordinates");
  }
  const cerra = JSON.parse(env.rows.get("cerra:" + date).payload_json);
  assert.ok(cerra.historical_end_year <= 2021 && cerra.historical_start_year >= 1985);
  const land = JSON.parse(env.rows.get("era5_land:" + date).payload_json);
  assert.deepEqual(land.supported, { temperature: true, precipitation: false, wind: false });
  assert.equal(land.long_term.record_daily_precipitation_mm, null);
  const count = calls.length;
  assert.deepEqual(await climateTick(env, LATE), { idle: true, reason: "cache-current" });
  assert.equal(calls.length, count);
}

// A failed model is isolated per location and the ten-minute tick repairs missing rows one by one.
{
  const env = fakeD1();
  failModel = "era5";
  const result = await refreshClimateAll(env, NIGHT);
  assert.equal(result.ok, false);
  assert.deepEqual(result.results.map(item => item.ok), [true, false, true, true, false, true]);
  assert.deepEqual([...env.rows.keys()].sort(),
    expectedKeys.filter(key => !key.startsWith("era5:") && !key.startsWith("istanbul:era5:")));
  assert.deepEqual(await climateTick(env, EARLY), { idle: true, reason: "before-nightly-window" });
  const failed = await climateTick(env, LATE);
  assert.equal(failed.ok, false);
  assert.equal(failed.location_key, "koy");
  assert.equal(failed.model, "era5");
  assert.equal(env.rows.size, 4);
  failModel = null;
  const repairedKoy = await climateTick(env, LATE);
  assert.equal(repairedKoy.ok, true);
  assert.equal(repairedKoy.location_key, "koy");
  const repairedIstanbul = await climateTick(env, LATE);
  assert.equal(repairedIstanbul.ok, true);
  assert.equal(repairedIstanbul.location_key, "istanbul");
  assert.equal(env.rows.size, 6);
  assert.deepEqual(await climateTick(env, LATE), { idle: true, reason: "cache-current" });
}

// A 429 retry is successful and only writes the requested location namespace.
{
  const env = fakeD1();
  limitOnce = "cerra";
  const result = await refreshClimateModel(env, "cerra", NIGHT, "istanbul");
  assert.equal(result.model, "cerra");
  assert.equal(result.location_key, "istanbul");
  assert.ok(env.rows.has("istanbul:cerra:" + date));
}

// Pruning keeps recent history for both cache namespaces.
{
  const env = fakeD1();
  env.rows.set("era5:2026-10-01", { cache_key: "era5:2026-10-01", model: "era5", period_date: "2026-10-01", payload_json: "{}", updated_at_utc: "x" });
  env.rows.set("istanbul:era5:2026-10-01", { cache_key: "istanbul:era5:2026-10-01", model: "era5", period_date: "2026-10-01", payload_json: "{}", updated_at_utc: "x" });
  env.rows.set("era5:2026-11-19", { cache_key: "era5:2026-11-19", model: "era5", period_date: "2026-11-19", payload_json: "{}", updated_at_utc: "x" });
  env.rows.set("istanbul:era5:2026-11-19", { cache_key: "istanbul:era5:2026-11-19", model: "era5", period_date: "2026-11-19", payload_json: "{}", updated_at_utc: "x" });
  await refreshClimateAll(env, NIGHT);
  assert.ok(!env.rows.has("era5:2026-10-01"));
  assert.ok(!env.rows.has("istanbul:era5:2026-10-01"));
  assert.ok(env.rows.has("era5:2026-11-19"));
  assert.ok(env.rows.has("istanbul:era5:2026-11-19"));
}

globalThis.setTimeout = realSetTimeout;
globalThis.fetch = realFetch;
console.log("Multi-location climate nightly tests passed: six caches, coordinates, retries and self-healing.");

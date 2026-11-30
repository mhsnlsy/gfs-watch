import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AI_RUNS_KEY, candidateCycles, refreshAiRuns, surfacePoints, upperPoints } from "../istanbul-gfs-worker/src/ai-models.js";

const HOUR = 3600000;
const NOW = Date.parse("2026-11-30T09:15:00Z");
function doc(runMs, hours = 240) {
  const time = Array.from({ length: hours + 1 }, (_, h) => new Date(runMs + h * HOUR).toISOString().slice(0, 16));
  const series = value => time.map((_, h) => (h < 6 ? null : value));
  return { hourly: { time, temperature_2m: series(10), wind_speed_10m: series(12), precipitation: series(0.5),
    geopotential_height_500hPa: series(5600), temperature_850hPa: series(3) } };
}
function bucket() {
  const store = new Map();
  return { store,
    async get(key) { return store.has(key) ? { json: async () => JSON.parse(store.get(key)) } : null; },
    async put(key, value) { store.set(key, value); } };
}
let calls = 0;
const published = Date.parse("2026-11-30T00:00:00Z"); // 06Z is not out yet
const fetcher = async url => {
  calls += 1;
  const run = Date.parse(new URL(url).searchParams.get("run") + "Z");
  if (run > published) return { ok: false, status: 400 };
  return { ok: true, status: 200, json: async () => doc(run) };
};

assert.equal(new Date(candidateCycles(NOW)[0]).toISOString(), "2026-11-30T06:00:00.000Z");
assert.equal(upperPoints(doc(published), published).length, 40);
assert.equal(surfacePoints(doc(published), published).find(p => p.forecast_hour === 24).precipitation_6h_mm, 3);
assert.equal(upperPoints(doc(published), published + 12 * HOUR).length, 0, "mislabelled cycle rejected");

const env = { ECMWF_ARCHIVE: bucket() };
for (let tick = 0; tick < 20; tick += 1) {
  const before = calls;
  await refreshAiRuns(env, NOW, fetcher);
  assert.ok(calls - before <= 12, "subrequests per tick stay bounded");
}
const stored = JSON.parse(env.ECMWF_ARCHIVE.store.get(AI_RUNS_KEY));
for (const model of ["aifs", "aigfs"]) {
  const runs = stored.models[model].runs;
  assert.equal(runs.length, 11, "backfills the 72 h window");
  assert.equal(runs.at(-1).run_id_utc, "2026-11-30T00:00:00Z");
  assert.equal(stored.models[model].last_error, null);
}
// A provider error is recorded and keeps the stored cycles.
await refreshAiRuns(env, NOW, async () => ({ ok: false, status: 429 }));
const after = JSON.parse(env.ECMWF_ARCHIVE.store.get(AI_RUNS_KEY));
assert.equal(after.models.aifs.runs.length, 11);
assert.match(after.models.aifs.last_error, /429/);

// The two collectors must use the same points and provider model ids.
const python = readFileSync(new URL("./update_ai_models.py", import.meta.url), "utf8");
const station = readFileSync(new URL("./update_igra_observations.py", import.meta.url), "utf8");
const worker = readFileSync(new URL("../istanbul-gfs-worker/src/ai-models.js", import.meta.url), "utf8");
for (const id of ["ecmwf_aifs025_single", "ncep_aigfs025"]) assert.ok(python.includes(id) && worker.includes(id));
assert.ok(python.includes("(41.0901, 28.9436)") && worker.includes("[41.0901, 28.9436]"));
assert.ok(station.includes("STATION_LATITUDE = 40.9113") && station.includes("STATION_LONGITUDE = 29.1558"));
assert.ok(worker.includes("[40.9113, 29.1558]"));
console.log("AI model worker contract: OK");

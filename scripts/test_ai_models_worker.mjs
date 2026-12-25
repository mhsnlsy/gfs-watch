import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applyKoyCoordinates } from "../shared/koy-config.js";
import { aifsRefreshIntervalMinutes, isAifsRefreshDue, aiArchiveNeedsRefresh, aiCycleReadyAtF180, aiForceAllowed, viewAiRuns, readAiRuns, AI_RUNS_SCHEMA, AI_RUNS_KEY, AI_KOY_RUNS_KEY, AI_LOCATIONS, aiTableNeedsEnrichment, candidateCycles, refreshAiRuns, surfacePoints, tablePoints, upperPoints } from "../istanbul-gfs-worker/src/ai-models.js";

const HOUR = 3600000;
const NOW = Date.parse("2026-11-30T09:15:00Z");

const scheduleCases = [
  ["2026-11-30T01:45:00+03:00", 15, true],
  ["2026-11-30T01:46:00+03:00", 15, false],
  ["2026-11-30T02:00:00+03:00", 2, true],
  ["2026-11-30T02:01:00+03:00", 2, false],
  ["2026-11-30T04:58:00+03:00", 2, true],
  ["2026-11-30T04:59:00+03:00", 2, false],
  ["2026-11-30T05:00:00+03:00", 15, true],
  ["2026-11-30T07:45:00+03:00", 15, true],
  ["2026-11-30T08:00:00+03:00", 2, true],
  ["2026-11-30T10:58:00+03:00", 2, true],
  ["2026-11-30T11:00:00+03:00", 15, true],
  ["2026-11-30T13:45:00+03:00", 15, true],
  ["2026-11-30T14:00:00+03:00", 2, true],
  ["2026-11-30T16:58:00+03:00", 2, true],
  ["2026-11-30T17:00:00+03:00", 15, true],
  ["2026-11-30T19:45:00+03:00", 15, true],
  ["2026-11-30T20:00:00+03:00", 2, true],
  ["2026-11-30T22:58:00+03:00", 2, true],
  ["2026-11-30T23:00:00+03:00", 15, true],
];
for (const [localTime, interval, due] of scheduleCases) {
  const timeMs = Date.parse(localTime);
  assert.equal(aifsRefreshIntervalMinutes(timeMs), interval, localTime + " interval");
  assert.equal(isAifsRefreshDue(timeMs), due, localTime + " trigger");
}

// A delayed/missed Cron must not leave the homepage on an old AIFS archive.
// Fast windows refresh every 2 min (5 min tolerance); other windows refresh
// every 15 min (30 min tolerance).
const fastNow = Date.parse("2026-11-30T00:00:00Z"); // 03:00 TSİ · fast window
assert.equal(aiArchiveNeedsRefresh({
  checked_at_utc: new Date(fastNow - 4 * 60 * 1000).toISOString()
}, fastNow), false, "a recent fast-window check stays fresh");
assert.equal(aiArchiveNeedsRefresh({
  checked_at_utc: new Date(fastNow - 6 * 60 * 1000).toISOString()
}, fastNow), true, "a stale fast-window archive triggers read-through refresh");
const normalNow = Date.parse("2026-11-30T09:15:00Z"); // 12:15 TSİ · normal window
assert.equal(aiArchiveNeedsRefresh({
  checked_at_utc: new Date(normalNow - 29 * 60 * 1000).toISOString()
}, normalNow), false, "normal-window cadence allows a 30-minute tolerance");
assert.equal(aiArchiveNeedsRefresh({
  checked_at_utc: new Date(normalNow - 31 * 60 * 1000).toISOString()
}, normalNow), true, "a missed normal-window refresh is repaired on read");
assert.equal(aiArchiveNeedsRefresh({}, normalNow), true, "an archive without a check timestamp is refreshed");
assert.equal(aiArchiveNeedsRefresh({
  checked_at_utc: new Date(normalNow + 2 * 60 * 1000).toISOString()
}, normalNow), true, "a materially future-dated check is invalid");

const legacyArchive = {
  schema: "istanbul-ai-model-runs.v1",
  checked_at_utc: "2026-11-30T08:00:00Z",
  generated_at_utc: "2026-11-30T07:00:00Z",
  location: { name: "İstanbul / eski model noktası", latitude: 41.0901, longitude: 28.9436 },
  models: {
    aifs: { label: "AIFS", runs: [{ run_id_utc: "2026-11-29T06:00:00Z" }, { run_id_utc: "2026-11-29T12:00:00Z" }] },
    aigfs: { label: "AIGFS", runs: [{ run_id_utc: "2026-11-29T06:00:00Z" }, { run_id_utc: "2026-11-29T12:00:00Z" }, { run_id_utc: "2026-11-29T18:00:00Z" }, { run_id_utc: "2026-11-30T00:00:00Z" }] }
  }
};
const legacyRead = await readAiRuns({
  ECMWF_ARCHIVE: {
    get: async key => key === AI_RUNS_KEY ? { json: async () => legacyArchive } : null
  }
});
assert.equal(legacyRead, null,
  "the old Istanbul archive is rejected because its forecast values belong to the previous coordinate");
function doc(runMs, hours = 240, firstMissing = 6) {
  const time = Array.from({ length: hours + 1 }, (_, h) => new Date(runMs + h * HOUR).toISOString().slice(0, 16));
  const series = value => time.map((_, h) => (h < firstMissing ? null : value));
  return { elevation: 40, hourly: {
    time,
    temperature_2m: series(10),
    relative_humidity_2m: series(80),
    wind_speed_10m: series(12),
    wind_direction_10m: series(240),
    precipitation: series(0.5),
    rain: series(0.4),
    showers: series(0.05),
    snowfall_water_equivalent: series(0.05),
    snowfall_height: series(1450),
    freezing_level_height: series(1650),
    temperature_1000hPa: series(7),
    relative_humidity_1000hPa: series(80),
    geopotential_height_1000hPa: series(100),
    temperature_925hPa: series(1),
    relative_humidity_925hPa: series(80),
    geopotential_height_925hPa: series(800),
    temperature_850hPa: series(-4),
    relative_humidity_850hPa: series(80),
    geopotential_height_850hPa: series(1500),
    temperature_700hPa: series(-12),
    relative_humidity_700hPa: series(80),
    geopotential_height_700hPa: series(3000),
    temperature_600hPa: series(-20),
    relative_humidity_600hPa: series(75),
    geopotential_height_600hPa: series(4200),
    temperature_500hPa: series(-28),
    relative_humidity_500hPa: series(70),
    geopotential_height_500hPa: series(5600),
    wind_speed_850hPa: series(45),
    wind_direction_850hPa: series(260),
  } };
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
  return { ok: true, status: 200, json: async () => doc(run, 180, 0) };
};

assert.equal(new Date(candidateCycles(NOW)[0]).toISOString(), "2026-11-30T06:00:00.000Z");
assert.equal(upperPoints(doc(published), published).length, 40);
assert.equal(surfacePoints(doc(published), published).find(p => p.forecast_hour === 24).precipitation_6h_mm, 3);
assert.equal(upperPoints(doc(published), published + 12 * HOUR).length, 0, "mislabelled cycle rejected");
const table = tablePoints(doc(published, 240, 0), doc(published, 240, 0), published);
const sparseDoc = doc(published, 240, 0);
for (const field of ["temperature_2m", "wind_speed_10m", "precipitation",
  "rain", "showers", "snowfall_water_equivalent", "snowfall_height", "freezing_level_height"]) {
  sparseDoc.hourly[field][3] = null;
}
const sparseTable = tablePoints(sparseDoc, sparseDoc, published);
assert.equal(sparseTable.length, 60, "missing provider values remain as an empty row; no 3-hour step is dropped");
assert.equal(sparseTable[0].forecast_hour, 3, "first step remains F003");
assert.equal(sparseTable.at(-1).forecast_hour, 180, "last step remains F180");
assert.equal(table.length, 60, "table contains every 3-hour step through F180");
assert.equal(table[0].forecast_hour, 3);
assert.equal(table[0].precipitation_6h_mm, null, "F003 is not a native AIFS/AIGFS precipitation endpoint");
assert.equal(table[1].forecast_hour, 6);
assert.equal(table[1].precipitation_6h_mm, 3, "six preceding hourly accumulations are kept together at F006");
assert.equal(table[1].precipitation_interval_hours, 6);
assert.equal(table[2].forecast_hour, 9);
assert.equal(table[2].precipitation_6h_mm, null, "F009 must not receive a fabricated half of the F006 total");
assert.equal(table[3].precipitation_6h_mm, 3, "the next complete native six-hour accumulation is shown at F012");
assert.equal(table[0].humidity_2m_source, "direct_2m", "direct model RH2m is preserved when available");
assert.equal(table[0].snowln_m, 1450, "Snowln uses the model's direct snowfall-height field");
const aigfsHumidityDoc = doc(published, 240, 0);
aigfsHumidityDoc.hourly.relative_humidity_2m = aigfsHumidityDoc.hourly.time.map(() => null);
const aigfsHumidityTable = tablePoints(aigfsHumidityDoc, aigfsHumidityDoc, published);
assert.ok(aigfsHumidityTable[0].humidity_2m_percent >= 1 &&
  aigfsHumidityTable[0].humidity_2m_percent <= 100,
  "AIGFS without a direct 2 m RH field gets a bounded near-surface estimate from 1000 hPa humidity");
assert.equal(aigfsHumidityTable[0].humidity_2m_source, "1000hPa_near_surface_estimate");
assert.ok(aigfsHumidityTable[0].humidity_2m_percent !== null,
  "AIGFS RH2m proxy keeps the dependent wet-bulb calculation populated");
const aigfsHumidity925Doc = doc(published, 240, 0);
aigfsHumidity925Doc.hourly.relative_humidity_2m = aigfsHumidity925Doc.hourly.time.map(() => null);
aigfsHumidity925Doc.hourly.relative_humidity_1000hPa = aigfsHumidity925Doc.hourly.time.map(() => null);
const aigfsHumidity925Table = tablePoints(aigfsHumidity925Doc, aigfsHumidity925Doc, published);
assert.equal(aigfsHumidity925Table.length, 60);
assert.equal(aigfsHumidity925Table[0].humidity_2m_source, "925hPa_near_surface_estimate",
  "AIGFS falls back to 925 hPa when the closer 1000 hPa moisture field is missing");
assert.equal(aigfsHumidity925Table.filter(point => point.humidity_2m_percent !== null).length, 60,
  "the 925 hPa fallback keeps all 60 RH.2m table rows populated");
const aigfsF3GapDoc = doc(published, 240, 0);
aigfsF3GapDoc.hourly.relative_humidity_2m = aigfsF3GapDoc.hourly.time.map(() => null);
aigfsF3GapDoc.hourly.temperature_2m[3] = null;
const aigfsF3GapTable = tablePoints(aigfsF3GapDoc, aigfsF3GapDoc, published);
assert.equal(aigfsF3GapTable[0].forecast_hour, 3);
assert.equal(aigfsF3GapTable[0].temperature_2m_source, "adjacent_hour_estimate",
  "an isolated missing F003 surface temperature is interpolated from the adjacent hourly forecast values");
assert.ok(Number.isFinite(aigfsF3GapTable[0].temperature_2m_c));
assert.ok(Number.isFinite(aigfsF3GapTable[0].humidity_2m_percent),
  "interpolated F003 surface temperature permits the RH2m and dependent wet-bulb value to be computed");
const aigfsF3PressureTempDoc = doc(published, 240, 0);
aigfsF3PressureTempDoc.hourly.relative_humidity_2m = aigfsF3PressureTempDoc.hourly.time.map(() => null);
// Simulate a feed where T2m is absent across F000..F006, while
// pressure-level temperature, humidity and height exist only at the
// six-hour endpoints and must be interpolated to the F003 midpoint.
for (let hour = 0; hour <= 6; hour += 1) {
  aigfsF3PressureTempDoc.hourly.temperature_2m[hour] = null;
}
for (let hour = 1; hour <= 5; hour += 1) {
  for (const level of [1000, 925]) {
    aigfsF3PressureTempDoc.hourly["temperature_" + level + "hPa"][hour] = null;
    aigfsF3PressureTempDoc.hourly["relative_humidity_" + level + "hPa"][hour] = null;
    aigfsF3PressureTempDoc.hourly["geopotential_height_" + level + "hPa"][hour] = null;
  }
}
const aigfsF3PressureTempTable = tablePoints(aigfsF3PressureTempDoc, aigfsF3PressureTempDoc, published);
assert.equal(aigfsF3PressureTempTable[0].temperature_2m_source, "1000hPa_near_surface_estimate",
  "when F003 surface values are absent between native six-hour AIGFS outputs, estimate surface temperature from interpolated 1000 hPa data");
assert.ok(Number.isFinite(aigfsF3PressureTempTable[0].temperature_2m_c));
assert.ok(Number.isFinite(aigfsF3PressureTempTable[0].humidity_2m_percent),
  "the pressure-level temperature estimate allows RH2m to be estimated for F003");
const aigfsF3OneSidedDoc = doc(published, 240, 0);
aigfsF3OneSidedDoc.hourly.relative_humidity_2m = aigfsF3OneSidedDoc.hourly.time.map(() => null);
for (let hour = 0; hour <= 3; hour += 1) {
  aigfsF3OneSidedDoc.hourly.temperature_2m[hour] = null;
}
const aigfsF3OneSidedTable = tablePoints(aigfsF3OneSidedDoc, aigfsF3OneSidedDoc, published);
assert.equal(aigfsF3OneSidedTable[0].temperature_2m_source, "adjacent_hour_estimate",
  "when only the next valid hourly temperature exists within three hours, use the nearest valid model value");
assert.ok(Number.isFinite(aigfsF3OneSidedTable[0].temperature_2m_c));
assert.ok(Number.isFinite(aigfsF3OneSidedTable[0].humidity_2m_percent),
  "one-sided adjacent temperature estimate also allows the dependent humidity and wet-bulb calculation");
assert.equal(table[0].snowln_source, "snowfall_height");
assert.equal(aiCycleReadyAtF180({ forecast_3_hourly: table }), true,
  "a complete 60-row forecast through F180 is ready for the Telegram report");
assert.equal(aiCycleReadyAtF180({ forecast_3_hourly: table.slice(0, 59) }), false,
  "the Telegram report must wait until the 60th three-hour row exists");
const missingF180Field = table.map(point => ({ ...point }));
missingF180Field.at(-1).precipitation_6h_mm = null;
assert.equal(aiCycleReadyAtF180({ forecast_3_hourly: missingF180Field }), false,
  "the last F180 point must include the four plotted numeric fields");
assert.equal(aiTableNeedsEnrichment({ models: { aifs: { runs: [{
  run_id_utc: "2026-11-29T06:00:00Z",
  forecast_3_hourly: missingF180Field,
  table_enrichment_checked_at_utc: new Date(NOW - 16 * 60 * 1000).toISOString(),
}] } } }, NOW), true,
  "table enrichment keeps retrying while F180 chart fields are missing");
assert.equal(aiTableNeedsEnrichment({ models: { aifs: { runs: [{
  run_id_utc: "2026-11-29T06:00:00Z",
  forecast_3_hourly: table,
  table_enrichment_checked_at_utc: new Date(NOW).toISOString(),
}] } } }, NOW), false,
  "a complete table with all F180 chart fields stops re-enrichment");
const legacySplitRows = table.map(point => ({
  ...point,
  precipitation_3h_mm: 1.5,
  // Simulate the actual legacy shape: fabricated 3h values at all 60 rows,
  // while the correct six-hour total exists only on the native 6h endpoints.
  precipitation_6h_mm: point.forecast_hour % 6 === 0 ? 3 : null,
}));
assert.equal(aiTableNeedsEnrichment({ models: { aifs: { runs: [{
  run_id_utc: "2026-11-29T06:00:00Z",
  forecast_3_hourly: legacySplitRows,
  table_enrichment_checked_at_utc: new Date(NOW).toISOString(),
}] } } }, NOW), true,
  "legacy cycles with fabricated 3-hour rainfall are rebuilt immediately despite the enrichment cooldown");
const fallbackDoc = doc(published, 240, 0);
fallbackDoc.hourly.precipitation = fallbackDoc.hourly.time.map(() => null);
const fallbackTable = tablePoints(fallbackDoc, fallbackDoc, published);
assert.equal(fallbackTable[0].precipitation_6h_mm, null);
assert.equal(fallbackTable[1].precipitation_6h_mm, 3,
  "rain, showers and snowfall water equivalent restore the full native six-hour total");
const profileDoc = doc(published, 240, 0);
profileDoc.hourly.snowfall_height = profileDoc.hourly.time.map(() => null);
profileDoc.hourly.freezing_level_height = profileDoc.hourly.time.map(() => null);
for (const level of [1000, 925, 850, 700, 600, 500]) {
  profileDoc.hourly["temperature_" + level + "hPa"] = profileDoc.hourly.time.map(() => null);
  profileDoc.hourly["relative_humidity_" + level + "hPa"] = profileDoc.hourly.time.map(() => null);
  profileDoc.hourly["geopotential_height_" + level + "hPa"] = profileDoc.hourly.time.map(() => null);
}
const upperProfile = doc(published, 240, 0);
const profileTable = tablePoints(profileDoc, upperProfile, published);
assert.equal(profileTable[0].snowln_source, "wet_bulb_profile");
assert.ok(profileTable[0].snowln_m > 100 && profileTable[0].snowln_m < 1500,
  "surface wet-bulb temperature and upper-air profile interpolate snowfall-limit height");
assert.equal(aiTableNeedsEnrichment({ models: { aifs: { runs: [{ forecast_3_hourly: [] }] } } }, NOW), true,
  "legacy cycles without table fields are scheduled for repair");
const almostComplete = Array.from({ length: 59 }, (_, i) => ({
  forecast_hour: (i + 1) * 3,
  precipitation_6h_mm: 0.2,
  snowln_m: 900,
}));
assert.equal(aiTableNeedsEnrichment({ models: { aifs: { runs: [{
  run_id_utc: "2026-11-29T06:00:00Z", forecast_3_hourly: almostComplete,
}] } } }, NOW), true, "59-row archived cycles are rebuilt to exactly 60 steps");

const throttledEnv = { ECMWF_ARCHIVE: bucket() };
const throttledSeed = {
  schema: AI_RUNS_SCHEMA,
  location: {
    name: AI_LOCATIONS.istanbul.name,
    latitude: AI_LOCATIONS.istanbul.latitude,
    longitude: AI_LOCATIONS.istanbul.longitude,
  },
  models: {
    aifs: { runs: [{
      run_id_utc: "2026-11-29T06:00:00Z",
      table_enrichment_checked_at_utc: new Date(NOW).toISOString(),
      forecast_3_hourly: [],
    }] },
    aigfs: { runs: [] },
  },
};
await throttledEnv.ECMWF_ARCHIVE.put(AI_RUNS_KEY, JSON.stringify(throttledSeed));
let forcedCalls = 0;
await refreshAiRuns(throttledEnv, NOW, async url => {
  forcedCalls += 1;
  const run = Date.parse(new URL(url).searchParams.get("run") + "Z");
  if (run !== Date.parse("2026-11-29T06:00:00Z")) return { ok: false, status: 400 };
  return { ok: true, status: 200, json: async () => doc(run, 240, 0) };
}, { forceTableEnrichment: true });
assert.ok(forcedCalls > 0, "force option bypasses the normal 15-minute enrichment throttle");


const modelScopedEnv = { ECMWF_ARCHIVE: bucket() };
const scopedRun = "2026-11-30T06:00:00Z";
const modelScopedSeed = {
  schema: AI_RUNS_SCHEMA,
  location: {
    name: AI_LOCATIONS.istanbul.name,
    latitude: AI_LOCATIONS.istanbul.latitude,
    longitude: AI_LOCATIONS.istanbul.longitude,
  },
  checked_at_utc: new Date(NOW).toISOString(),
  generated_at_utc: new Date(NOW).toISOString(),
  models: {
    aifs: { runs: [{
      run_id_utc: scopedRun,
      forecast_3_hourly: [],
      table_enrichment_checked_at_utc: new Date(NOW).toISOString(),
    }] },
    aigfs: { label: "AIGFS", provider_model_id: "ncep_aigfs025", runs: [{
      run_id_utc: "2026-11-30T00:00:00Z",
      sentinel: "preserve-aigfs",
    }] },
  },
};
await modelScopedEnv.ECMWF_ARCHIVE.put(AI_RUNS_KEY, JSON.stringify(modelScopedSeed));
await refreshAiRuns(modelScopedEnv, NOW, async () => ({ ok: false, status: 400 }), { models: ["aifs"] });
const modelScopedStored = JSON.parse(modelScopedEnv.ECMWF_ARCHIVE.store.get(AI_RUNS_KEY));
assert.equal(modelScopedStored.models.aigfs.runs[0].sentinel, "preserve-aigfs",
  "an AIFS-only refresh must preserve the separately scheduled AIGFS archive");

const env = { ECMWF_ARCHIVE: bucket() };
for (let tick = 0; tick < 20; tick += 1) {
  const before = calls;
  await refreshAiRuns(env, NOW, fetcher);
  assert.ok(calls - before <= (tick === 0 ? 20 : 12),
    "the first point-migration bootstrap may fetch four cycles; later cron ticks stay bounded");
}
const stored = JSON.parse(env.ECMWF_ARCHIVE.store.get(AI_RUNS_KEY));
for (const model of ["aifs", "aigfs"]) {
  const runs = stored.models[model].runs;
  assert.equal(runs.length, 11, "backfills the 72 h window");
  assert.equal(runs.at(-1).run_id_utc, "2026-11-30T00:00:00Z");
  assert.equal(stored.models[model].last_error, null);
  assert.equal(runs.at(-1).forecast_3_hourly.length, 60);
  assert.equal(runs.at(-1).forecast_3_hourly[1].precipitation_6h_mm, 3);
  assert.equal(runs.at(-1).forecast_3_hourly[0].snowln_m, 1450);
  assert.equal(aiTableNeedsEnrichment(stored), false, "new AI runs carry precipitation and Snowln data");
}
// Pages download only what they draw.
const full = JSON.parse(env.ECMWF_ARCHIVE.store.get(AI_RUNS_KEY));
assert.equal(viewAiRuns(full), full);
const four = viewAiRuns(full, { runs: "4" }).models.aifs.runs;
assert.equal(four.length, 4);
assert.equal(four.at(-1).run_id_utc, "2026-11-30T00:00:00Z", "keeps the newest cycles");
assert.ok(four.at(-1).forecast_3_hourly.length);
assert.ok(viewAiRuns(full, { table: false }).models.aigfs.runs.every(run => !("forecast_3_hourly" in run)));
assert.ok(full.models.aifs.runs.at(-1).forecast_3_hourly.length, "the stored document is not modified");
assert.equal(viewAiRuns(full, { runs: "-1" }).models.aifs.runs.length, full.models.aifs.runs.length);
assert.equal(aiForceAllowed({ checked_at_utc: "2026-11-30T09:15:00Z" }, NOW + 60000), false);
assert.equal(aiForceAllowed({ checked_at_utc: "2026-11-30T09:15:00Z" }, NOW + 180000), true);
// A provider error is recorded and keeps the stored cycles.
await refreshAiRuns(env, NOW, async () => ({ ok: false, status: 429 }));
const after = JSON.parse(env.ECMWF_ARCHIVE.store.get(AI_RUNS_KEY));
assert.equal(after.models.aifs.runs.length, 11);
assert.match(after.models.aifs.last_error, /429/);

// The Köy must have its own archive and provider coordinates; never reuse Istanbul rows.
assert.equal(AI_LOCATIONS.koy.key, AI_KOY_RUNS_KEY);
// Köy koordinatı depoda yoktur; sahte test değerleri secret'ların yerini tutar.
const TEST_KOY_LAT = 40.123456, TEST_KOY_LON = 39.654321;
assert.equal(AI_LOCATIONS.koy.latitude, null, "Köy koordinatı secret gelmeden tanımsız olmalı");
assert.equal(applyKoyCoordinates({ KOY_LATITUDE: String(TEST_KOY_LAT), KOY_LONGITUDE: String(TEST_KOY_LON) }, AI_LOCATIONS.koy), true);
assert.equal(AI_LOCATIONS.koy.latitude, TEST_KOY_LAT);
assert.equal(AI_LOCATIONS.koy.longitude, TEST_KOY_LON);
assert.deepEqual(AI_LOCATIONS.koy.surfacePoint, [TEST_KOY_LAT, TEST_KOY_LON]);
const koyEnv = { ECMWF_ARCHIVE: bucket() };
const koyRequests = [];
await refreshAiRuns(koyEnv, NOW, async url => {
  koyRequests.push(new URL(url));
  const run = Date.parse(new URL(url).searchParams.get("run") + "Z");
  return { ok: true, status: 200, json: async () => doc(run, 240, 0) };
}, { location: "koy" });
const koyStored = JSON.parse(koyEnv.ECMWF_ARCHIVE.store.get(AI_KOY_RUNS_KEY));
assert.equal(koyStored.location.name, "Giresun / Çanakçı");
assert.equal(koyStored.location.latitude, TEST_KOY_LAT);
assert.equal(koyStored.location.longitude, TEST_KOY_LON);
assert.ok(!koyEnv.ECMWF_ARCHIVE.store.has(AI_RUNS_KEY),
  "the Köy collector must not write into the Istanbul AIFS archive");
assert.ok(koyRequests.length > 0);
assert.ok(koyRequests.every(url =>
  url.searchParams.get("latitude") === String(TEST_KOY_LAT) &&
  url.searchParams.get("longitude") === String(TEST_KOY_LON)
), "all Köy AIFS/AIGFS requests use the Çanakçı coordinates");

// The two collectors must use the same points and provider model ids.
const python = readFileSync(new URL("./update_ai_models.py", import.meta.url), "utf8");
const station = readFileSync(new URL("./update_igra_observations.py", import.meta.url), "utf8");
const worker = readFileSync(new URL("../istanbul-gfs-worker/src/ai-models.js", import.meta.url), "utf8");
for (const id of ["ecmwf_aifs025_single", "ncep_aigfs025"]) assert.ok(python.includes(id) && worker.includes(id));
assert.ok(python.includes("(41.09068801924453, 28.94343618192323)") && worker.includes("[41.09068801924453, 28.94343618192323]"));
assert.ok(station.includes("STATION_LATITUDE = 40.9113") && station.includes("STATION_LONGITUDE = 29.1558"));
assert.ok(worker.includes("upperPoint: SURFACE_POINT"));
assert.ok(python.includes("RADIOSONDE_POINT = SURFACE_POINT"));
assert.ok(worker.includes("latitude: String(point[0])") && worker.includes("longitude: String(point[1])"));
console.log("AI model worker contract: OK (F180-ready without F240)");

// A stored F240 cycle gets its tail filled up to its model's last hour (AIFS F360, AIGFS F384), including 850 hPa wind.
const tailEnv = { ECMWF_ARCHIVE: bucket() };
await refreshAiRuns(tailEnv, NOW, async url => {
  const run = Date.parse(new URL(url).searchParams.get("run") + "Z");
  return { ok: true, status: 200, json: async () => doc(run, 240, 0) };
});
await refreshAiRuns(tailEnv, NOW + 16 * 60000, async url => {
  const params = new URL(url).searchParams;
  const last = params.get("models") === "ncep_aigfs025" ? 384 : 360;
  assert.equal(params.get("forecast_hours"), String(last + 1));
  const run = Date.parse(params.get("run") + "Z");
  return { ok: true, status: 200, json: async () => doc(run, last, 0) };
});
const tail = JSON.parse(tailEnv.ECMWF_ARCHIVE.store.get(AI_RUNS_KEY));
for (const [model, last] of [["aifs", 360], ["aigfs", 384]]) {
  assert.ok(tail.models[model].runs.some(run => run.forecast_6_hourly.at(-1).forecast_hour === last),
    "a short cycle is extended to F" + last);
}
console.log("AI model last-hour tail: OK");

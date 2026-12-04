import fs from "node:fs";
import assert from "node:assert/strict";
const read = path => fs.readFileSync(path, "utf8");
const core = read("shared/koy-climate-core.js");
const nightly = read("koy-gfs-worker/src/climate-nightly.js");
const worker = read("koy-gfs-worker/src/index.js");
const stationWorker = read("station-worker/src/index.js");
const climateUi = read("site/koy-climate.js");
const climateWorkflow = read(".github/workflows/koy-climate-refresh.yml");
const refreshScript = read("scripts/refresh_koy_climate.mjs");
const stationWorkflow = read(".github/workflows/deploy-stations-worker.yml");
const home = read("site/index.html");
const koy = read("site/koy.html");

for (const text of [
  "export const LOCATIONS", "latitude: 41.090884", "longitude: 28.943407",
  "archiveUrl(model, startDate, endDate, location = LOCATION)",
  "downloadHistoricalMonth(model, month, currentYear, location = LOCATION)",
  'buildPayload(model, parts, downloaded, refreshedBy = "unknown", location = LOCATION)',
  "location_key: location.key"
]) assert.ok(core.includes(text), "missing shared core contract: " + text);

for (const text of [
  "Object.keys(LOCATIONS)", "climateCacheKey(locationKey, model, today)",
  "SELECT cache_key, model FROM climate_cache WHERE period_date = ?",
  'NIGHTLY_CRON = "30 1 * * *"', '"cloudflare-worker"'
]) assert.ok(nightly.includes(text), "missing nightly contract: " + text);

for (const text of [
  'import { LOCATIONS } from "../../shared/koy-climate-core.js"',
  'params.get("location") || "koy"', "getClimateCache(env, model, location, requestedDate)", "date needs a model and YYYY-MM-DD",
  "climateLocationMatches", "Unknown climate location"
]) assert.ok(worker.includes(text), "missing Worker API contract: " + text);

for (const text of [
  '["canakci", "eyupsultan"]', 'stationKey === "eyupsultan"',
  "stationDef.station_id", "canakci|eyupsultan", "stationDef.source_url"
]) assert.ok(stationWorker.includes(text), "missing station Worker contract: " + text);

for (const text of [
  '[data-climate-panel]', "LOCATION_KEY", "STATION_ID",
  "encodeURIComponent(LOCATION_KEY)", "encodeURIComponent(STATION_KEY)",
  "payloadLocationKey !== LOCATION_KEY", "monthData.station?.key !== STATION_KEY"
]) assert.ok(climateUi.includes(text), "missing shared UI contract: " + text);
assert.ok(!climateUi.includes("api.open-meteo.com/v1/forecast"));

assert.ok(home.includes('id="istanbul-climate" data-climate-panel'));
assert.ok(home.includes('data-station-key="eyupsultan" data-station-id="18101"'));
assert.ok(home.includes("41.090884°N, 28.943407°E"));
assert.ok(home.indexOf('id="ecmwf-tahmin"') < home.indexOf('id="istanbul-climate"'));
assert.ok(home.indexOf('id="istanbul-climate"') < home.indexOf('id="enka-kamera"'));
const climateScriptVersion = html => html.match(/koy-climate\.js\?v=([^"&]+)/)?.[1] || null;
assert.ok(climateScriptVersion(home), "homepage climate script version is missing");
assert.equal(climateScriptVersion(home), climateScriptVersion(koy),
  "homepage and village page must load the same climate script version");
assert.ok(home.includes('id="climate-today-count"'));
assert.ok(home.includes('id="climate-today-updated"'));
assert.ok(koy.includes('id="climate-today-count"'));
assert.ok(koy.includes('id="climate-today-updated"'));
assert.ok(climateUi.includes("fmt(todayMean, 2)"), "daily mean must display two decimal places");
assert.ok(!climateUi.includes("fmt(todayMean, 0)"), "daily mean must not be rounded to whole degrees");
assert.ok(climateUi.includes("setInterval(refreshWhenVisible, 60000)"));
assert.ok(!climateUi.includes('"Cache-Control"'),
  "browser climate fetch must not send a non-safelisted CORS request header");
assert.ok(koy.includes('id="koy-climate" data-climate-panel data-location-key="koy"'));

for (const text of ['["koy", "istanbul"]', "41.090884"]) {
  assert.ok(climateWorkflow.includes(text), "missing dual-location fallback workflow contract: " + text);
}
assert.ok(refreshScript.includes('locationKey + ":" + model + ":" + periodDate'));
assert.ok(refreshScript.includes("Object.entries(LOCATIONS)"));
assert.ok(stationWorkflow.includes("climate/month/eyupsultan"));
assert.ok(stationWorkflow.includes("18101"));
console.log("Multi-location climate contracts passed: shared core, six caches, MGM 18101 and homepage panel.");

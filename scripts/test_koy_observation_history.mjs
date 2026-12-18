import fs from "node:fs";
import assert from "node:assert/strict";

const html = fs.readFileSync("site/koy.html", "utf8");
const js = fs.readFileSync("site/koy-observation-history.js", "utf8");
const workflow = fs.readFileSync(".github/workflows/canakci-history-10m.yml", "utf8");
const testWorkflow = fs.readFileSync(".github/workflows/test-koy-observation-history.yml", "utf8");
const worker = fs.readFileSync("station-worker/src/index.js", "utf8");
const stationWrangler = JSON.parse(fs.readFileSync("station-worker/wrangler.jsonc", "utf8"));

assert.match(html, /<script src="\.\/koy-observation-history\.js\?v=[^"]+" defer><\/script>/);
assert.ok(html.includes('<div class="koy-climate-panel">'), "History anchor must exist in the Köy climate panel");
assert.match(js, /querySelector\("\.koy-climate-panel"\)/);
assert.match(js, /Geçmiş/);
assert.match(js, /aria-expanded/);
for (const token of ["24h", "48h", "7d", "30d", "Local", "UTC", "Add variable",
  "Feels Like", "Relative Humidity", "Wind Direction", "Pressure",
  "Precipitation 10m", "Precipitation 6h", "Precipitation 12h", "Precipitation 24h"]) {
  assert.ok(js.includes(token), "Missing UI feature: " + token);
}

// Cloudflare is the production scheduler: the station Worker polls all stations
// every two minutes and archives successful Çanakçı samples in D1.
assert.ok(Array.isArray(stationWrangler.triggers?.crons));
assert.ok(stationWrangler.triggers.crons.includes("*/2 * * * *"),
  "Station Worker must keep its two-minute production collection Cron");
assert.match(worker, /collectAll\(env, "cron"\)/);
assert.match(worker, /collectOne\(env, key, triggerSource, \{ archiveHistory: true \}\)/);
assert.match(worker, /history-graph/);
assert.match(worker, /MAX_HISTORY_HOURS = 8760/);
assert.doesNotMatch(worker, /canakciArchiveDue|archiveWindow/);

// GitHub Actions is retained only as an on-demand diagnostic fallback.
assert.ok(workflow.includes("workflow_dispatch:"));
assert.doesNotMatch(workflow, /^\s*(?:schedule|push):/m,
  "The legacy collector must not have scheduled or push triggers");
assert.doesNotMatch(workflow, /cron:/);
assert.ok(workflow.includes("/api/collect/canakci"));
assert.ok(workflow.includes("/api/history-graph/canakci?hours=24&bucket=10"));
assert.ok(workflow.includes("PUBLIC_WEB: https://istanbulunhavasi.com"));
assert.ok(workflow.includes('"$PUBLIC_WEB/koy.html?history-verify='));
assert.ok(workflow.includes('"$PUBLIC_WEB/koy-observation-history.js?history-verify='));
assert.ok(testWorkflow.includes(".github/workflows/canakci-history-10m.yml"));
assert.ok(testWorkflow.includes("station-worker/wrangler.jsonc"));
assert.ok(!testWorkflow.includes(".github/workflows/village-history.yml"));

console.log("Köy Observation History / Cloudflare Cron contract OK");

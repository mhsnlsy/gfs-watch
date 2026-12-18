import fs from "node:fs";
import assert from "node:assert/strict";

const read = path => fs.readFileSync(new URL("../" + path, import.meta.url), "utf8");
const sourceCore = read("scripts/model_realization_score_core.mjs");
const workerCore = read("istanbul-gfs-worker/src/model-realization-score-core.js");
const worker = read("istanbul-gfs-worker/src/index.js");
const scoreWorker = read("istanbul-gfs-worker/src/model-realization-scores.js");
const stationConfig = JSON.parse(read("istanbul-gfs-worker/wrangler.jsonc"));
const web = read("web-worker/src/index.js");
const webConfig = JSON.parse(read("web-worker/wrangler.jsonc"));
const legacy = read(".github/workflows/model-realization-scoring.yml");
const deploy = read(".github/workflows/deploy-istanbul-gfs-worker.yml");
const readme = read("README.md");

assert.equal(workerCore, sourceCore,
  "Cloudflare Worker must run the exact same scoring core as the existing Node script");
assert.ok(worker.includes('import { refreshModelRealizationScoreArchives } from "./model-realization-scores.js"'));
assert.ok(worker.includes('/internal/model-realization-score/reconcile'));
assert.ok(worker.includes("utcMinute === 23 && scheduledAt.getUTCHours() % 3 === 0"),
  "Cloudflare Cron must preserve the existing 23 */3 * * * UTC cadence");
assert.ok(worker.includes("refreshModelRealizationScoreArchives(env, controller.scheduledTime, fetch)"));
assert.ok(scoreWorker.includes('history.station_key !== "eyupsultan"'));
assert.ok(scoreWorker.includes('id !== "18101"'));
assert.ok(scoreWorker.includes("matched_times_by_model"));
assert.ok(scoreWorker.includes('every(model => Number(matchedCounts[model]) > 0)'));
assert.ok(scoreWorker.includes('env.ECMWF_ARCHIVE.put("data/" + contest.scores'));
assert.ok(scoreWorker.includes("stored?.final === true"),
  "Completed contests must not be recalculated");
assert.ok(scoreWorker.includes("preserving the previous score"),
  "Incomplete observations must preserve the last published score");
assert.ok(stationConfig.triggers.crons.includes("* * * * *"));
assert.ok(stationConfig.r2_buckets.some(item => item.binding === "ECMWF_ARCHIVE" &&
  item.bucket_name === "gfs-watch-live-archive"));
assert.ok(stationConfig.services.some(item => item.binding === "STATIONS" &&
  item.service === "gfs-watch-stations"));
assert.ok(web.includes('model-realization-(?:\\d{4}-\\d{2}-\\d{2}-)?scores\\.json$'));
assert.ok(web.includes('no-store, max-age=0'));
assert.ok(webConfig.assets.run_worker_first.includes("/data/model-realization-scores.json"));
assert.ok(webConfig.assets.run_worker_first.includes("/data/model-realization-*-scores.json"));
assert.ok(legacy.includes("workflow_dispatch:"));
assert.doesNotMatch(legacy, /^  (?:schedule|push):/m,
  "GitHub score backup must be manual-only after Cloudflare cutover");
assert.ok(deploy.includes("/internal/model-realization-score/reconcile"));
assert.ok(readme.includes("Cloudflare Istanbul GFS Worker Cron") &&
  readme.includes("R2'ye yazılır"));
console.log("Cloudflare model-realization score archive contract OK");

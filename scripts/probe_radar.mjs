// Runs the real radar cron once against the live RainViewer service, with an
// in-memory database and no Telegram credentials (nothing can be sent).
import path from "node:path";
import { pathToFileURL } from "node:url";

const worker = (await import(pathToFileURL(path.resolve(process.argv[2] || "radar-worker/src/index.js")))).default;
const realFetch = globalThis.fetch;
const calls = [];
globalThis.fetch = async (url, init) => {
  if (String(url).includes("api.telegram.org")) throw new Error("probe must not contact Telegram");
  const response = await realFetch(url, init);
  const body = await response.clone().arrayBuffer();
  calls.push(`${response.status} ${response.headers.get("content-type")} ${body.byteLength}B ${url}`);
  return response;
};
let row = null;
const db = { prepare: sql => ({
  first: async () => row,
  bind: (...v) => ({ run: async () => {
    if (/INSERT INTO radar_state/.test(sql)) row = { history_json: v[0], last_frame_ts: v[1], last_alert_ts: v[2] };
  } }),
}) };
let job, outcome = {};
const log = console.log;
console.log = line => { try { outcome = JSON.parse(line); } catch { log(line); } };
const error = console.error;
console.error = line => { outcome = { status: "threw", error: String(line).slice(0, 400) }; };
await worker.scheduled({ cron: "*/6 * * * *" }, { RADAR_DB: db }, { waitUntil: p => { job = p; } });
await job;
console.log = log; console.error = error;
for (const call of calls.slice(0, 4)) log(call);
log("requests:", calls.length);
log("RESULT " + JSON.stringify(outcome));
const fresh = row && Date.now() / 1000 - row.last_frame_ts < 3600;
log(fresh ? "A fresh radar frame was analysed and saved." : "NO fresh radar frame was saved.");
process.exit(fresh && outcome.status === "ok" ? 0 : 1);

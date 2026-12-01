// Forces the alert path with live radar and live map tiles. Telegram is stubbed.
import worker from "../radar-worker/src/index.js";
const realFetch = globalThis.fetch;
const sent = [];
globalThis.fetch = async (url, init) => {
  if (String(url).includes("api.telegram.org")) {
    const method = String(url).split("/").pop();
    const photo = init.body && typeof init.body.get === "function" ? init.body.get("photo") : null;
    sent.push(method + (photo ? " " + photo.size + " bytes" : ""));
    return Response.json({ ok: true });
  }
  const r = await realFetch(url, init);
  if (String(url).includes("openstreetmap")) console.info("PROBE map tile", r.status, String(url).split("org/")[1]);
  return r;
};
// Run at a fixed daytime hour so quiet hours cannot hide the result.
const RealDate = Date, noon = RealDate.parse("2026-12-01T12:00:00Z");
globalThis.Date = class extends RealDate {
  constructor(...a) { super(...(a.length ? a : [noon])); }
  static now() { return noon; }
};
let row = null;
const db = { prepare: () => ({ first: async () => row, run: async () => {}, bind: (...v) => ({ run: async () => {
  row = { history_json: v[0], last_frame_ts: v[1], last_alert_ts: v[2], last_telegram_error: v[5] };
} }) }) };
const scan = async () => { let job; await worker.scheduled({ cron: "*/6 * * * *" }, { RADAR_DB: db, TELEGRAM_TOKEN: "stub", CHAT_ID: "stub" }, { waitUntil: p => { job = p; } }); await job; };
await scan();
const [sample] = JSON.parse(row.history_json);
console.info("PROBE first scan sample", JSON.stringify(sample));
if (sample.avg_dx == null) { console.info("PROBE no rain in the analysed circle right now"); process.exit(0); }
// Pretend the same rain was twice as far away ten minutes earlier.
row = { history_json: JSON.stringify([{ ...sample, ts: sample.ts - 600, avg_dx: sample.avg_dx * 2, avg_dy: sample.avg_dy * 2 }]), last_alert_ts: 0 };
await scan();
console.info("PROBE sent:", JSON.stringify(sent), "| error:", row.last_telegram_error || "none");

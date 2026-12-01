// Runs the radar cron end to end against synthetic RainViewer, map and Telegram
// answers: rain moving towards the monitored point must produce one alert.
import assert from "node:assert/strict";
import fs from "node:fs";
import zlib from "node:zlib";
import worker from "../radar-worker/src/index.js";

const source = fs.readFileSync("radar-worker/src/index.js", "utf8");
const zoom = Number(source.match(/^const ZOOM = (\d+);/m)[1]);
assert.ok(zoom <= 7, "RainViewer serves no radar above zoom 7");

function crc(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); }
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4);
  const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
}
function png(paint, bitDepth = 8, colourType = 6) {
  const header = Buffer.alloc(13); header.writeUInt32BE(256, 0); header.writeUInt32BE(256, 4);
  header[8] = bitDepth; header[9] = colourType;
  const stride = colourType === 6 ? 1024 : 128;
  const raw = Buffer.alloc(256 * (stride + 1));
  if (colourType === 6) for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const rgba = paint(x, y);
    if (rgba) raw.set(rgba, y * (stride + 1) + 1 + x * 4);
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

// Pixel position of the monitored point inside its own tile.
const lat = 41.015, lon = 28.95, n = 2 ** zoom * 256;
const px = Math.floor((lon + 180) / 360 * n);
const py = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n);
const tx = Math.floor(px / 256), ty = Math.floor(py / 256);

let frame, rainOffset, placeholder = false, sent = [];
globalThis.fetch = async (url, init) => {
  url = String(url);
  if (url.includes("weather-maps.json")) {
    return Response.json({ host: "https://tiles.test", radar: { past: [{ time: frame, path: "/v2/radar/x" }] } });
  }
  if (url.startsWith("https://tiles.test")) {
    if (placeholder) return new Response(png(() => null, 4, 3));
    const [z, x, y] = url.split("/256/")[1].split("/").map(Number);
    assert.equal(z, zoom);
    // A blue rain cell west of the point, closer in every later frame.
    const cx = px % 256 - rainOffset, cy = py % 256;
    return new Response(png((ix, iy) => x === tx && y === ty && Math.hypot(ix - cx, iy - cy) <= 3 ? [0, 163, 224, 255] : null));
  }
  if (url.includes("tile.openstreetmap.org")) return new Response(png(() => [200, 200, 200, 255]));
  if (url.includes("api.telegram.org")) { sent.push(url.split("/").pop()); return Response.json({ ok: true }); }
  throw new Error("unexpected request " + url);
};

let row = null;
const db = { prepare: sql => ({
  first: async () => (/radar_state/.test(sql) ? row : null),
  run: async () => {},
  bind: (...v) => ({ run: async () => {
    if (/INSERT INTO radar_state/.test(sql)) row = { history_json: v[0], last_frame_ts: v[1], last_alert_ts: v[2],
      last_intensity: v[3], last_telegram_status: v[4], last_telegram_error: v[5], updated_at: v[6] };
  } }),
}) };
const env = { RADAR_DB: db, TELEGRAM_TOKEN: "test", CHAT_ID: "test" };

// Quiet hours depend on the clock, so run at a fixed daytime instant.
const RealDate = Date, start = RealDate.parse("2026-12-01T12:00:00Z");
let now = start;
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return now; }
};

async function scan(minute, offset) {
  now = start + minute * 60000; frame = now / 1000; rainOffset = offset;
  let job; const lines = [];
  const original = [console.log, console.error];
  console.log = console.error = line => lines.push(String(line));
  await worker.scheduled({ cron: "*/6 * * * *" }, env, { waitUntil: p => { job = p; } });
  await job;
  [console.log, console.error] = original;
  return lines;
}
const health = async () => (await worker.fetch(new Request("https://radar.test/health"), env, {})).json();

await scan(0, 18);
assert.deepEqual(sent, [], "one frame cannot show movement");
assert.equal(row.last_frame_ts, start / 1000);
await scan(10, 12);
assert.deepEqual(sent, ["sendPhoto"], "approaching rain sends one photo alert");
await scan(20, 6);
assert.deepEqual(sent, ["sendPhoto"], "the 60 minute cooldown holds");

let status = await health();
assert.equal(status.radar_stale, false);
assert.equal(status.state_saved_at, row.updated_at);
assert.match(status.alert_rule, /25 km/);

// If the provider answers with an unreadable placeholder, health must show it.
placeholder = true;
const saved = row.last_frame_ts;
const lines = await scan(90, 6);
assert.ok(lines.some(line => /Unsupported PNG/.test(line)));
assert.equal(row.last_frame_ts, saved);
status = await health();
assert.equal(status.radar_stale, true, "no frame for an hour is reported as stale");

console.log("Radar monitor: zoom limit, alert, cooldown and stale reporting passed.");

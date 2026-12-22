// Runs the radar cron end to end against synthetic RainViewer, map and Telegram
// answers: rain moving towards the monitored point must produce one alert.
import assert from "node:assert/strict";
import fs from "node:fs";
import zlib from "node:zlib";
import worker, { approachMetrics, classifyDbz, formatIntensityLine } from "../radar-worker/src/index.js";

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
const lat = Number(source.match(/^const LAT = ([\d.]+);/m)[1]);
const lon = Number(source.match(/^const LON = ([\d.]+);/m)[1]);
const n = 2 ** zoom * 256;
const px = Math.floor((lon + 180) / 360 * n);
const py = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n);
const tx = Math.floor(px / 256), ty = Math.floor(py / 256);

let frame, rainOffset, placeholder = false, telegramDown = false, drizzle = false, sent = [], texts = [], captions = [];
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
    // drizzle: a weak (~5 dBZ) echo over the whole tile, the cell is a stronger band in it.
    return new Response(png((ix, iy) => x === tx && y === ty && Math.hypot(ix - cx, iy - cy) <= 3 ? [0, 163, 224, 255]
      : drizzle && x === tx && y === ty ? [146, 136, 113, 255] : null));
  }
  if (url.includes("tile.openstreetmap.org")) return new Response(png(() => [200, 200, 200, 255]));
  if (url.includes("api.telegram.org")) {
    const method = url.split("/").pop();
    if (telegramDown) return new Response("{\"ok\":false}", { status: 401 });
    if (method === "sendPhoto") captions.push(init.body.get("caption"));
    sent.push(method); if (method === "sendMessage") texts.push(JSON.parse(init.body).text);
    return Response.json({ ok: true });
  }
  throw new Error("unexpected request " + url);
};

let row = null, wd = null;
const db = { prepare: sql => ({
  first: async () => (/FROM radar_state/.test(sql) ? row : /FROM radar_watchdog/.test(sql) ? wd : null),
  run: async () => {},
  bind: (...v) => ({ run: async () => {
    if (/INSERT INTO radar_state/.test(sql)) row = { history_json: v[0], last_frame_ts: v[1], last_alert_ts: v[2],
      last_intensity: v[3], last_telegram_status: v[4], last_telegram_error: v[5], updated_at: v[6] };
    if (/INSERT INTO radar_watchdog/.test(sql)) wd = { fail_count: v[0], last_error: v[1], open_keys: v[2],
      notified_keys: v[3], since_ts: v[4], last_notify_ts: v[5], last_send_status: v[6], last_send_error: v[7], checked_at: v[8] };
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
assert.deepEqual(sent, ["sendPhoto"], "the 120 minute cooldown holds");

let status = await health();
assert.equal(status.radar_stale, false);
assert.equal(status.state_saved_at, row.updated_at);
assert.match(status.alert_rule, /40 km/);

// If the provider answers with an unreadable placeholder, health must show it.
placeholder = true;
const saved = row.last_frame_ts;
const lines = await scan(90, 6);
assert.ok(lines.some(line => /Unsupported PNG/.test(line)));
assert.equal(row.last_frame_ts, saved);
status = await health();
assert.equal(status.radar_stale, true, "no frame for an hour is reported as stale");

// Watchdog: the stale frame above is a broken chain and is reported once on Telegram.
assert.equal(sent.at(-1), "sendMessage");
assert.match(texts.at(-1), /Radar uyarı sistemi arızalı/);
assert.match(texts.at(-1), /güncellenmiyor/);
assert.equal(status.watchdog.notified_problems, "stale");
const before = sent.length;
await scan(96, 6);
assert.equal(sent.length, before, "an already reported problem is not repeated every scan");
await scan(102, 6);
assert.equal(wd.fail_count, 3);
assert.match(texts.at(-1), /art arda 3 kez/, "a newly broken part is reported");
await scan(108, 6);
assert.equal(sent.length, before + 1);
await scan(108 + 360, 6);
assert.match(texts.at(-1), /hâlâ arızalı/, "a reminder follows after 6 hours");

// Provider back: one recovery message, then silence.
placeholder = false;
await scan(480, 30);
assert.match(texts.at(-1), /yeniden çalışıyor/);
assert.equal(wd.open_keys, ""); assert.equal(wd.notified_keys, "");
const quietCount = sent.length;
await scan(490, 30);
assert.equal(sent.length, quietCount, "a healthy chain sends nothing");

// A failed rain alert is a watchdog problem; Telegram down means the watchdog send fails too
// and health exposes that for the outside GitHub check.
telegramDown = true;
row.last_alert_ts = 0;
await scan(500, 24); await scan(510, 18);
assert.notEqual(row.last_telegram_error, "");
assert.equal(wd.open_keys, "telegram");
assert.equal(wd.last_send_status, 401);
status = await health();
assert.equal(status.watchdog.open_problems, "telegram");
assert.equal(status.watchdog.notified_problems, "");
telegramDown = false;
await scan(520, 12);
assert.match(texts.at(-1), /yeniden çalışıyor|arızalı/);

// Quiet hours (01:00–06:59 Istanbul) hold watchdog messages back.
placeholder = true;
const night = RealDate.parse("2026-12-02T00:30:00Z"); // 03:30 Istanbul
const nightCount = sent.length;
for (let i = 0; i < 4; i++) await scan((night - start) / 60000 + i * 6, 6);
assert.equal(sent.length, nightCount, "no watchdog message in quiet hours");
assert.ok(wd.open_keys.includes("scan"));
await scan((RealDate.parse("2026-12-02T04:05:00Z") - start) / 60000, 6); // 07:05
assert.match(texts.at(-1), /arızalı/, "held message goes out at 07:00");

// dBZ scale with rain rate.
assert.equal(classifyDbz(10).label, "Çok hafif / çisenti");
assert.equal(classifyDbz(31).label, "Orta yağmur");
assert.equal(classifyDbz(40).label, "Kuvvetli yağmur");
assert.equal(classifyDbz(52).label, "Şiddetli sağanak");
assert.equal(classifyDbz(58).label, "Çok şiddetli, dolu olabilir");
assert.match(formatIntensityLine(30), /≈30 dBZ, ~2,7 mm\/sa/);

// Approach rule (point + 250 m).
const radiusKm = Number(source.match(/^const ANALYSIS_RADIUS_KM = (\d+);/m)[1]);
const cfg = `${lat},${lon},${radiusKm},${zoom}`;
const hist = (...d) => d.map((km, i) => ({ ts: 600 * i, cfg, min_dist_km: km }));
const curr = (km) => ({ min_dist_km: km, near_dx: -5, near_dy: 0 });
let m = approachMetrics(curr(5), hist(9, 7), 1200);
assert.equal(m.approaching, true); assert.equal(m.from_dir, "B");
assert.equal(m.eta_min, 24, "4.75 km at 0.2 km/min");
assert.equal(approachMetrics(curr(4.1), hist(5, 4.1), 1200).approaching, false, "one-pixel jitter is not movement");
assert.equal(approachMetrics(curr(20), hist(24, 22), 1200).approaching, false, "arrival beyond 90 min does not alert");
m = approachMetrics(curr(12), hist(15, 13.5), 1200);
assert.equal(m.approaching, true, "78-min arrival now alerts"); assert.equal(m.eta_min, 78);
assert.equal(approachMetrics(curr(3), hist(4.1, 3.5), 1200).approaching, true, "1.1 km closure counts");
assert.equal(approachMetrics(curr(9), hist(5, 7), 1200).approaching, false, "receding rain does not alert");
m = approachMetrics(curr(0), hist(3, 1.8), 1200);
assert.equal(m.reached, true); assert.equal(m.approaching, false);
assert.equal(approachMetrics(curr(0), hist(1, 0), 1200).reached, false, "already over the point: no repeat");

// 2026-12-07: direction rule. Rain must move along a path that crosses the 250 m circle.
// Positions are in pixels (+x east, +y south); 1 px ≈ 0.92 km.
const histPos = (...pos) => pos.map(([dx, dy], i) => ({ ts: 600 * i, cfg, min_dist_km: Math.hypot(dx, dy) * 0.92, lvp: { 1: [dx, dy] } }));
const at = (dx, dy) => ({ min_dist_km: Math.hypot(dx, dy) * 0.92, near_dx: dx, near_dy: dy });
m = approachMetrics(at(-6, 0), histPos([-12, 0], [-9, 0]), 1200);
assert.equal(m.approaching, true, "moving straight at the point alerts"); assert.ok(m.track_miss_km <= 0.01);
m = approachMetrics(at(-6, 4), histPos([-12, 4], [-9, 4]), 1200);
assert.equal(m.approaching, false, "moving east 3.7 km north of the point misses the circle"); assert.ok(m.track_miss_km > 3);
m = approachMetrics(at(-6, 1), histPos([-12, 1], [-9, 1]), 1200);
assert.equal(m.approaching, false, "0.9 km off track is outside 250 m plus the half-pixel square");
m = approachMetrics(at(-6, -2), histPos([-12, -4], [-9, -3]), 1200);
assert.equal(m.approaching, true, "diagonal approach that ends on the point alerts");
m = approachMetrics(at(-6, 0), histPos([-6, -6], [-6, -3]), 1200);
assert.equal(m.approaching, false, "echo west of the point heading south passes by, not over");

// A stronger band behind a weak echo must not bypass the 120-minute cooldown.
row = null; placeholder = false; drizzle = true;
const eve = (RealDate.parse("2026-12-05T17:00:00Z") - start) / 60000; // 20:00 Istanbul
await scan(eve, 40);                 // first frame: history only
await scan(eve + 10, 40);            // band far away, drizzle steady over the point
const beforeBand = captions.length;
await scan(eve + 20, 30); await scan(eve + 30, 22);
assert.equal(captions.length, beforeBand + 1, "the first approaching-rain alert is sent");
assert.match(captions.at(-1), /YAĞIŞ YAKLAŞIYOR/);
assert.ok(!captions.at(-1).includes("ŞİDDETLENDİ"), "first alert is not an intensification alert");
await scan(eve + 40, 14);
assert.equal(captions.length, beforeBand + 1, "stronger rain does not bypass the 120-minute cooldown");
assert.ok(!captions.some(c => /ŞİDDETLENDİ|DAHA KUVVETLİ/.test(c)), "intensification alerts are disabled");
drizzle = false;

console.log("Radar monitor: zoom limit, alert, cooldown, stale reporting, watchdog, dBZ scale, 250 m rule and stronger-band-behind-drizzle passed.");

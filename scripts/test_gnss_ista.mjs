import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import {
  parseGnssIstaPayload, ingestGnssIsta, getGnssIsta, precipitableWater, stationPressure,
  zenithHydrostaticDelay, nearestWeather, buildGnssIstaSeries, GNSS_ISTA_MAX_POINTS
} from "../station-worker/src/gnss-ista.js";

// ---- Fizik ----
// Deniz seviyesinde 1013,25 hPa ve 15 °C → 110 m'de ~1000 hPa.
const p = stationPressure(1013.25, 15);
assert.ok(p > 999 && p < 1001, "station pressure " + p);
// Saastamoinen: 1000 hPa, 41° enlem → ~2,28 m.
const zhd = zenithHydrostaticDelay(1000);
assert.ok(zhd > 2.27 && zhd < 2.29, "zhd " + zhd);
// ZTD 2,43 m, 1015 hPa, 10 °C → ZWD ~0,16 m, PWV ~24 mm (dönüşüm ~0,15–0,16).
const pw = precipitableWater(2.43, 1015, 10);
assert.ok(pw.zwd_m > 0.13 && pw.zwd_m < 0.18, "zwd " + pw.zwd_m);
assert.ok(pw.conversion > 0.14 && pw.conversion < 0.17, "pi " + pw.conversion);
assert.ok(pw.pwv_mm > 20 && pw.pwv_mm < 28, "pwv " + pw.pwv_mm);
assert.equal(precipitableWater(2.43, NaN, 10), null);

// ---- En yakın hava gözlemi ----
const wx = [0, 10, 20].map(m => ({ ms: m * 60000, pressure_hpa: 1010 + m, temperature_c: 5 }));
assert.equal(nearestWeather(12 * 60000, wx).pressure_hpa, 1020);
assert.equal(nearestWeather(4 * 60000, wx).pressure_hpa, 1010);
assert.equal(nearestWeather(5 * 3600000, wx), null);
assert.equal(nearestWeather(0, []), null);

// ---- Gövde doğrulama ----
const good = {
  quality: "on", orbit_source: "IGS ultra-hızlı", hours_used: 23,
  points: [
    { t: "2026-12-12T06:00:00Z", ztd_m: 2.40, ztd_sigma_m: 0.006, vtec_tecu: 12.5 },
    { t: "2026-12-12T06:15:00Z", ztd_m: null, vtec_tecu: 13.1 },
    { t: "2026-12-12T06:30:00Z", ztd_m: 9, vtec_tecu: null }
  ]
};
let r = parseGnssIstaPayload(JSON.stringify(good));
assert.equal(r.record.quality, "on");
assert.equal(r.record.points.length, 2, "out-of-range-only point is dropped");
assert.equal(r.record.points[1].ztd_m, null);
for (const bad of ["", "x", "[]", JSON.stringify({ ...good, quality: "x" }), JSON.stringify({ ...good, points: [] }),
  JSON.stringify({ ...good, points: [{ t: "2026-12-12T06:07:00Z", ztd_m: 2.4 }] }),
  JSON.stringify({ ...good, points: Array.from({ length: GNSS_ISTA_MAX_POINTS + 1 }, () => good.points[0]) })]) {
  assert.ok(parseGnssIstaPayload(bad).error, "should reject " + bad.slice(0, 60));
}

// ---- Gerçek SQL ile kayıt (node:sqlite, D1 arayüzü taklidi) ----
const sqlite = new DatabaseSync(":memory:");
for (const f of ["0007_station_poll_history.sql", "0016_gnss_ista.sql"]) {
  // Yalnızca CREATE TABLE/INDEX deyimleri (0007'deki eski tablodan veri taşıma burada gerekmez).
  const sql = readFileSync(new URL("../station-worker/migrations/" + f, import.meta.url), "utf8");
  for (const stmt of sql.split(";").map(x => x.replace(/^\s*--.*$/gm, "").trim()).filter(x => /^CREATE /.test(x))) sqlite.exec(stmt);
}
const db = {
  prepare(sql) {
    const make = args => ({
      _run() { return sqlite.prepare(sql).run(...args); },
      async run() { return this._run(); },
      async all() { return { results: sqlite.prepare(sql).all(...args) }; }
    });
    return { bind: (...args) => make(args), ...make([]) };
  },
  async batch(stmts) { for (const s of stmts) s._run(); return []; }
};
const env = { INDOOR_INGEST_TOKEN: "sir", STATIONS_DB: db };
const post = (body, token = "sir") => new Request("https://x/api/gnss/ista", {
  method: "POST", headers: { Authorization: "Bearer " + token }, body: JSON.stringify(body)
});

assert.equal((await ingestGnssIsta(env, post(good, "yanlis"))).status, 401);
assert.equal((await ingestGnssIsta({}, post(good))).status, 503);
const slot = new Date(Math.floor(Date.now() / 900000) * 900000 - 3600000).toISOString().replace(".000Z", "Z");
const res1 = await ingestGnssIsta(env, post({ quality: "on", points: [{ t: slot, ztd_m: 2.40, ztd_sigma_m: 0.01, vtec_tecu: 10 }] }));
assert.equal(res1.status, 200);
// Kesin değer ön değerin üstüne yazılır.
await ingestGnssIsta(env, post({ quality: "kesin", points: [{ t: slot, ztd_m: 2.42, ztd_sigma_m: 0.004, vtec_tecu: 11 }] }));
// Ön değer kesinin üstüne yazılmaz.
await ingestGnssIsta(env, post({ quality: "on", points: [{ t: slot, ztd_m: 2.30, ztd_sigma_m: 0.01, vtec_tecu: 30 }] }));
let row = sqlite.prepare("SELECT * FROM gnss_ista WHERE slot_utc = ?").get(slot);
assert.equal(row.ztd_m, 2.42);
assert.equal(row.ztd_quality, "kesin");
assert.equal(row.vtec_tecu, 11);
// Yalnızca VTEC gelen kesin olmayan bir nokta ZTD'yi silmez.
const slot2 = new Date(Date.parse(slot) + 900000).toISOString().replace(".000Z", "Z");
await ingestGnssIsta(env, post({ quality: "on", points: [{ t: slot2, ztd_m: 2.41, vtec_tecu: 9 }] }));
await ingestGnssIsta(env, post({ quality: "on", points: [{ t: slot2, vtec_tecu: 9.5 }] }));
row = sqlite.prepare("SELECT * FROM gnss_ista WHERE slot_utc = ?").get(slot2);
assert.equal(row.ztd_m, 2.41);
assert.equal(row.vtec_tecu, 9.5);

// ---- Okuma: Eyüpsultan basıncıyla su buharı ----
sqlite.prepare(
  "INSERT INTO station_poll_history (station_key, station_id, station_name, observed_at_utc, fetched_at_utc, temperature_c, pressure_hpa, is_stale) VALUES ('eyupsultan','x','Eyüpsultan',?,?,8,1016,0)"
).run(slot, slot);
const out = await getGnssIsta(env, "24");
assert.equal(out.points.length, 2);
assert.ok(out.points[0].pwv_mm > 15 && out.points[0].pwv_mm < 35, "pwv " + out.points[0].pwv_mm);
assert.equal(out.points[0].ztd_quality, "kesin");
assert.equal(out.latest.t, slot2);
assert.ok(out.runs.length >= 4);
assert.deepEqual(buildGnssIstaSeries([], []), []);
console.log("gnss ista ok");

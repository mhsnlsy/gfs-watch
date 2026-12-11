import assert from "node:assert/strict";
import {
  parseIndoorPayload, indoorStatusFromAge, tokenMatches, bearerToken, ingestIndoor, getIndoorCurrent,
  bucketStartUtc, isIndoorBucket
} from "../station-worker/src/indoor-sensor.js";

const now = Date.parse("2026-12-11T14:00:00.000Z");

// Geçerli kayıt, yuvarlama ve eksik opsiyonel alanlar
let r = parseIndoorPayload({ temperature_c: 21.34, humidity_percent: 48.66, battery_percent: 87, battery_mv: 2950 }, now);
assert.deepEqual(r.record, {
  observed_at_utc: "2026-12-11T14:00:00.000Z", received_at_utc: "2026-12-11T14:00:00.000Z",
  temperature_c: 21.3, humidity_percent: 48.7, battery_percent: 87, battery_mv: 2950
});
r = parseIndoorPayload({ temperature_c: "19.5", humidity_percent: "40" }, now);
assert.equal(r.record.battery_percent, null);
assert.equal(r.record.battery_mv, null);

// Geçersiz değerler reddedilir
for (const bad of [
  null, [], "x", {}, { temperature_c: 80, humidity_percent: 50 }, { temperature_c: 20, humidity_percent: 101 },
  { temperature_c: "abc", humidity_percent: 50 }, { temperature_c: 20 }, { temperature_c: 20, humidity_percent: null }
]) assert.ok(parseIndoorPayload(bad, now).error, "should reject " + JSON.stringify(bad));
// Bozuk pil değeri kaydı düşürmez, yalnızca pil alanını atar
r = parseIndoorPayload({ temperature_c: 20, humidity_percent: 50, battery_percent: 500, battery_mv: 12 }, now);
assert.equal(r.record.battery_percent, null);
assert.equal(r.record.battery_mv, null);

// Gözlem zamanı: makul aralıkta kabul, geleceğe/çok eskiye sunucu saati
const ts = ms => new Date(now + ms).toISOString();
assert.equal(parseIndoorPayload({ temperature_c: 20, humidity_percent: 50, observed_at_utc: ts(-20 * 60000) }, now).record.observed_at_utc, ts(-20 * 60000));
assert.equal(parseIndoorPayload({ temperature_c: 20, humidity_percent: 50, observed_at_utc: ts(60000) }, now).record.observed_at_utc, ts(0));
assert.equal(parseIndoorPayload({ temperature_c: 20, humidity_percent: 50, observed_at_utc: ts(3600000) }, now).record.observed_at_utc, ts(0));
assert.equal(parseIndoorPayload({ temperature_c: 20, humidity_percent: 50, observed_at_utc: ts(-7 * 3600000) }, now).record.observed_at_utc, ts(0));
assert.equal(parseIndoorPayload({ temperature_c: 20, humidity_percent: 50, observed_at_utc: "saçma" }, now).record.observed_at_utc, ts(0));

// Durum eşiği
assert.equal(indoorStatusFromAge(0), "live");
assert.equal(indoorStatusFromAge(75), "live");
assert.equal(indoorStatusFromAge(75.1), "stale");
assert.equal(indoorStatusFromAge(null), "unknown");

// Token
assert.equal(await tokenMatches("abc", "abc"), true);
assert.equal(await tokenMatches("abd", "abc"), false);
assert.equal(await tokenMatches("", "abc"), false);
assert.equal(await tokenMatches("abc", ""), false);
assert.equal(bearerToken(new Request("https://x", { headers: { Authorization: "Bearer  tok " } })), "tok");
assert.equal(bearerToken(new Request("https://x")), "");

// Uçtan uca: sahte D1 ile ingest + current
const rows = [];
const db = {
  prepare(sql) {
    return {
      bind(...args) {
        return {
          async run() { if (/INSERT OR IGNORE/.test(sql)) rows.push(args); },
          async first() {
            if (!rows.length) return null;
            const a = rows[rows.length - 1];
            return { observed_at_utc: a[0], received_at_utc: a[1], temperature_c: a[2], humidity_percent: a[3], battery_percent: a[4], battery_mv: a[5] };
          }
        };
      },
      async first() {
        if (!rows.length) return null;
        const a = rows[rows.length - 1];
        return { observed_at_utc: a[0], received_at_utc: a[1], temperature_c: a[2], humidity_percent: a[3], battery_percent: a[4], battery_mv: a[5] };
      }
    };
  }
};
const post = (token, body) => new Request("https://x/api/indoor/ingest", {
  method: "POST",
  headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
  body: typeof body === "string" ? body : JSON.stringify(body)
});
const env = { INDOOR_INGEST_TOKEN: "secret-token", STATIONS_DB: db };
assert.equal((await ingestIndoor({ STATIONS_DB: db }, post("x", {}))).status, 404, "token tanımlı değilse kapalı");
assert.equal((await ingestIndoor(env, post("wrong", { temperature_c: 20, humidity_percent: 50 }))).status, 401);
assert.equal((await ingestIndoor(env, post("secret-token", "{bozuk"))).status, 400);
assert.equal((await ingestIndoor(env, post("secret-token", { temperature_c: 99, humidity_percent: 50 }))).status, 400);
assert.equal(rows.length, 0, "reddedilen istekler yazılmamalı");
const ok = await ingestIndoor(env, post("secret-token", { temperature_c: 21.5, humidity_percent: 45, battery_percent: 90 }));
assert.equal(ok.status, 200);
assert.equal(rows.length, 1);
const cur = await getIndoorCurrent(env);
assert.equal(cur.has_data, true);
assert.equal(cur.temperature_c, 21.5);
assert.equal(cur.status, "live");

// Kova başlangıçları TSİ (UTC+3) yerel gece yarısına göre UTC'ye çevrilir
assert.equal(bucketStartUtc("day", "2026-12-11"), "2026-12-10T21:00:00.000Z");
assert.equal(bucketStartUtc("week", "2026-12-07"), "2026-12-06T21:00:00.000Z");
assert.equal(bucketStartUtc("month", "2026-12"), "2026-11-30T21:00:00.000Z");
assert.equal(bucketStartUtc("hour", "2026-12-11 14:00"), "2026-12-11T11:00:00.000Z");
assert.equal(isIndoorBucket("day"), true);
assert.equal(isIndoorBucket("year"), false);
assert.equal(isIndoorBucket("constructor"), false);
console.log("indoor sensor tests passed");

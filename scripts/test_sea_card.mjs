import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const sandbox = { Intl, Math, Date, JSON, Array, Number, Object, Map, Set, console };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync("site/sea-card.js", "utf8"), sandbox);
const S = sandbox.IstanbulHavasiSeaCard;
assert.ok(S);

// Eşikler
assert.equal(S.levelOfGust(49), 0); assert.equal(S.levelOfGust(50), 1); assert.equal(S.levelOfGust(70), 2); assert.equal(S.levelOfGust(95), 3);
assert.equal(S.levelOfWave(1.4), 0); assert.equal(S.levelOfWave(1.5), 1); assert.equal(S.levelOfWave(2.5), 2); assert.equal(S.levelOfWave(4), 3);
assert.equal(S.levelOfVisibility(5000), 0); assert.equal(S.levelOfVisibility(1500), 1); assert.equal(S.levelOfVisibility(800), 2); assert.equal(S.levelOfVisibility(300), 3);
assert.equal(S.levelOfGust(null), 0);
assert.deepEqual({ ...S.hourRisk({ gust: 10, wave: 0.5, vis: 10000 }) }, { level: 0, why: "", text: "" });
assert.equal(S.hourRisk({ gust: 75, wave: 0.5, vis: 10000 }).why, "rüzgâr hamlesi");
assert.equal(S.hourRisk({ gust: 20, wave: 3, vis: 10000 }).why, "dalga");
assert.equal(S.hourRisk({ gust: 20, wave: 0.5, vis: 400 }).why, "sis / düşük görüş");

// Şimdi (tablo saati): 2026-12-06 09:30. Saatler model tablolarındaki gibi UTC saatiyle yazılır.
const now = Date.UTC(2026, 11, 6, 9, 30);
const start = Date.UTC(2026, 11, 5, 21, 0) / 1000;
const time = Array.from({ length: 96 }, (_, i) => start - 86400 + i * 3600);
const idx = t => Math.round((t - start) / 3600);
const forecast = { hourly: { time,
  wind_gusts_10m: time.map(t => (idx(t) >= 30 && idx(t) <= 33 ? 72 : 25)),
  wind_speed_10m: time.map(() => 20), wind_direction_10m: time.map(() => 225),
  visibility: time.map(() => 12000) } };
const marine = { hourly: { time, wave_height: time.map(t => (idx(t) >= 31 && idx(t) <= 32 ? 2.8 : 0.9)), wave_period: time.map(() => 6), wave_direction: time.map(() => 20) } };
const r = S.analyze(forecast, marine, now);
assert.equal(r.ahead.length, 48);
assert.equal(r.now.risk.level, 0);
assert.equal(r.peakLevel, 2);
assert.equal(r.window.level, 2);
assert.equal(r.window.startMs, (start + 30 * 3600) * 1000);
assert.equal(r.window.endMs, (start + 34 * 3600) * 1000);
assert.match(S.headline(r, now), /^Sefer aksama riski: yarın 03:00–07:00 arası/);

// Dalga verisi yok: yalnızca rüzgâr ve görüşle çalışır.
const noMarine = S.analyze(forecast, null, now);
assert.equal(noMarine.hasWaves, false);
assert.equal(noMarine.peakLevel, 2);
// Rüzgâr verisi yok: yalnızca dalga.
const noWind = S.analyze(null, marine, now);
assert.equal(noWind.hasWind, false);
assert.equal(noWind.peakLevel, 2);
// Sakin gün.
const calm = S.analyze({ hourly: { time, wind_gusts_10m: time.map(() => 20), visibility: time.map(() => 20000) } }, null, now);
assert.equal(calm.window, null);
assert.match(S.headline(calm, now), /belirgin bir risk görünmüyor/);
// Boş girdi.
assert.equal(S.analyze(null, null, now), null);
assert.equal(S.analyze({ hourly: { time: [1] } }, null, now), null);
const empty = S.analyze({ hourly: { time } }, null, now);
assert.match(S.headline(empty, now), /alınamadı/);
console.log("Sea card tests passed: thresholds, risk window, missing marine/wind data, calm day.");

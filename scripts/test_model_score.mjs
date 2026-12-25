// Kalıcı arşiv ve Model Başarısı puanlaması için çevrimdışı denetim.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import * as core from "./forecast_archive_core.mjs";

const window = {};
vm.runInNewContext(readFileSync("site/model-score.js", "utf8"),
  { window, document: { getElementById: () => null }, Map, Set, Date, Math, Number, Array, Object });
const api = window.__modelScore;
const HOUR = 3600000, start = Date.parse("2026-11-20T00:00:00Z"), now = start + 40 * 24 * HOUR;
const iso = ms => new Date(ms).toISOString();

// GFS 3 saatlik toplam verir: iki dilim toplanmalı; eksik dilim yarım toplam üretmemeli.
const points = list => core.leadPoints(list.map(([h, mm, i]) => ({ forecast_hour: h, precipitation_6h_mm: mm, precipitation_interval_hours: i })));
assert.equal(core.rainSixHours(points([[3, 1], [6, 2], [9, 4], [12, 8]]), 12), 12);
assert.equal(core.rainSixHours(points([[6, 5], [12, 7]]), 12), 7);
assert.equal(core.rainSixHours(points([[144, 1, 3], [150, 6, 6]]), 150), 6);
assert.equal(core.rainSixHours(points([[3, 1], [12, 8]]), 12), null);
assert.equal(core.rainSixHours(points([[3, null], [6, 2]]), 6), null);

// Gerçekleşen: en yakın sıcaklık, ±30 dk ortalama rüzgâr; penceresi kapanmamış saat yazılmaz.
const T = Date.parse("2026-12-01T06:00:00Z");
const sample = (minutes, temperature_c, wind_speed_kmh) => ({ observed_at_utc: iso(T + minutes * 60000), temperature_c, wind_speed_kmh, rain_6h_mm: 0.4 });
const slot = core.stationObservations([sample(-25, 1, 10), sample(-3, 7.5, 20), sample(12, 9, 30), sample(50, 99, 99)], T + 2 * HOUR);
assert.deepEqual(slot, { "2026-12-01T06": { tmp2m: 7.5, rain6h: 0.4, wind10m: 20 } });
assert.deepEqual(core.stationObservations([sample(-3, 7.5, 20)], T + 10 * 60000), {});

// Model kendi son saatinde biter; arşiv dizisi de orada biter.
const run = (error, hours) => ({ forecast_6_hourly: Array.from({ length: hours / 6 }, (_, k) => ({
  forecast_hour: (k + 1) * 6, temperature_2m_c: 10 + error, temperature_850hpa_c: 1, geopotential_height_500hpa_m: 5500 })) });
assert.equal(core.compactRun(run(0, 360)).tmp2m.length, 60);
assert.equal(core.compactRun(run(0, 384)).tmp850mb.length, 16);

// Yazılan değer değişmez, silinmez; yalnızca boşluk dolar.
const archive = {};
core.addForecast(archive, "gfs", "2026-12-01T00", { tmp2m: [1, null, 3] });
assert.equal(core.addForecast(archive, "gfs", "2026-12-01T00", { tmp2m: [9, 2] }), 1);
assert.deepEqual(archive["2026-12"].forecasts.gfs["2026-12-01T00"].tmp2m, [1, 2, 3]);
core.addObservations(archive, { "2026-12-01T06": { tmp2m: 5 } });
assert.equal(core.addObservations(archive, { "2026-12-01T06": { tmp2m: 8, wind10m: 4 } }), 1);
assert.deepEqual(archive["2026-12"].observations["2026-12-01T06"], { tmp2m: 5, wind10m: 4 });
assert.deepEqual(JSON.parse(core.serialize(archive["2026-12"])), archive["2026-12"]);

// Eski eşleşmeler: ölçüm zamanı ve çalışma zamanı doğru yere yazılır.
const old = core.fromPairs({ aifs: { tmp850mb: { 48: [{ referenceRun: "TUM00017064-2026050112", forecast: 3.14, reference: 2 }] } } });
assert.deepEqual(old.observations, { "2026-05-01T12": { tmp850mb: 2 } });
assert.deepEqual(old.forecasts.aifs["2026-04-29T12"].tmp850mb, [null, 3.1]);

// Uçtan uca: ölçüm hep 10°. GFS +1 (tutar), ECMWF +3 (tutmaz, yalnızca 00Z ve F360'a kadar).
const full = {};
core.addObservations(full, core.stationObservations(Array.from({ length: 24 * 40 }, (_, i) => ({ observed_at_utc: iso(start + i * HOUR), temperature_c: 10, wind_speed_kmh: 5, rain_6h_mm: 0 })), now));
for (let h = 0; h < 40 * 24; h += 6) {
  core.addForecast(full, "gfs", core.stamp(start + h * HOUR), core.compactRun(run(1, 384)));
  core.addForecast(full, "aigfs", core.stamp(start + h * HOUR), core.compactRun(run(1, 384)));
  if (h % 24 === 0) core.addForecast(full, "ecmwf", core.stamp(start + h * HOUR), core.compactRun(run(3, 360)));
}
assert.ok(Object.keys(full).length > 1, "ay sınırını aşar");
const merged = api.mergeMonths(Object.values(full).map(doc => JSON.parse(core.serialize(doc))));
const result = api.score("tmp2m", Object.fromEntries(core.MODELS.map(model => [model, api.archivePairs(merged, model, "tmp2m")])));
assert.equal(result.cells.gfs[1].pct, 100);
assert.equal(result.cells.ecmwf[1].pct, 0);
for (const day of [1, 5, 10, 15]) assert.equal(result.cells.gfs[day].n, result.cells.ecmwf[day].n);
assert.equal(result.cells.ecmwf[16], undefined);
assert.ok(result.cells.gfs[16].n > 0);
assert.equal(result.cells.aifs[1], undefined);
assert.ok(result.to <= now, "gelecek saat puanlanmaz");

assert.deepEqual([...api.leaders({ gfs: 80, ecmwf: 78, aifs: 60 }).best], ["gfs", "ecmwf"]);
assert.equal(api.leaders({ gfs: 80, ecmwf: 79 }).equal, true);
assert.equal(api.leaders({ gfs: 80 }).best.length, 0);

// Servis adresleri Worker'a gitmeli; yoksa Cloudflare 404 sayfası döner.
const routes = JSON.parse(readFileSync("web-worker/wrangler.jsonc", "utf8")).assets.run_worker_first;
for (const path of ["/gfs/verification", "/ecmwf/verification", "/ai/verification", "/api/history/eyupsultan"]) {
  assert.ok(routes.some(route => route === path || (route.endsWith("*") && path.startsWith(route.slice(0, -1)))), path + " run_worker_first içinde değil");
}
console.log("Arşiv ve model başarısı denetimi geçti.");

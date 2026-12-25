// Model Başarısı sayfasının puanlaması ve veri adresleri için çevrimdışı denetim.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync("site/model-score.js", "utf8");
const window = {};
vm.runInNewContext(source, { window, document: { getElementById: () => null }, Map, Set, Date, Math, Number, Array, Object });
const api = window.__modelScore;
const HOUR = 3600000, start = Date.parse("2026-12-01T00:00:00Z"), now = start + 40 * 24 * HOUR;
const iso = ms => new Date(ms).toISOString();

// GFS 3 saatlik toplam verir: iki dilim toplanmalı. 6 saatlik veri olduğu gibi kalmalı, eksik dilim puanlanmamalı.
const points = list => api.leadPoints({ forecast_6_hourly: list.map(([h, mm, i]) => ({ forecast_hour: h, precipitation_6h_mm: mm, precipitation_interval_hours: i })) });
assert.equal(api.rainSixHours(points([[3, 1], [6, 2], [9, 4], [12, 8]]), 12), 12);
assert.equal(api.rainSixHours(points([[6, 5], [12, 7]]), 12), 7);
assert.equal(api.rainSixHours(points([[144, 1, 3], [150, 6, 6]]), 150), 6);
assert.equal(api.rainSixHours(points([[3, 1], [12, 8]]), 12), null);
assert.equal(api.rainSixHours(points([[3, null], [6, 2]]), 6), null);

// Ölçüm hep 10°. A +1 (tutar), B +3 (tutmaz); B yalnızca 00Z çalışır, puan ortak çalışmalarla verilir.
const station = api.prepareStation(Array.from({ length: 24 * 40 }, (_, i) => ({ observed_at_utc: iso(start + i * HOUR), temperature_c: 10, wind_speed_kmh: 5 + (i % 2), rain_6h_mm: 0 })), now);
const runs = (error, step) => api.mergeRuns(Array.from({ length: Math.floor(40 * 24 / step) }, (_, i) => ({
  run_id_utc: iso(start + i * step * HOUR),
  forecast_6_hourly: Array.from({ length: 64 }, (_, k) => ({ forecast_hour: (k + 1) * 6, temperature_2m_c: 10 + error })),
})));
const pairs = { gfs: api.stationPairs(runs(1, 6), station, "tmp2m", now), ecmwf: api.stationPairs(runs(3, 24), station, "tmp2m", now) };
const result = api.score("tmp2m", pairs);
assert.equal(result.cells.gfs[1].pct, 100);
assert.equal(result.cells.ecmwf[1].pct, 0);
for (const day of [1, 5, 10, 16]) assert.equal(result.cells.gfs[day].n, result.cells.ecmwf[day].n);
assert.equal(result.cells.aifs[1], undefined);
assert.ok(result.to <= now);
assert.deepEqual([...api.leaders({ gfs: 80, ecmwf: 78, aifs: 60 }).best], ["gfs", "ecmwf"]);
assert.equal(api.leaders({ gfs: 80, ecmwf: 79 }).equal, true);
assert.equal(api.leaders({ gfs: 80 }).best.length, 0);

// Kendi son saatinde biten model (F360) sonraki günde puan almaz, diğerlerini de eksiltmez.
const short = api.mergeRuns(runs(1, 24).map(item => ({ ...item.run, forecast_6_hourly: item.run.forecast_6_hourly.slice(0, 60) })));
const ends = api.score("tmp2m", { ...pairs, aifs: api.stationPairs(short, station, "tmp2m", now) });
assert.ok(ends.cells.aifs[15].n > 0);
assert.equal(ends.cells.aifs[16], undefined);
assert.equal(ends.cells.gfs[16].n, result.cells.gfs[16].n);

// Sayfanın çağırdığı servis adresleri Worker'a gitmeli; yoksa Cloudflare 404 sayfası döner.
const routes = JSON.parse(readFileSync("web-worker/wrangler.jsonc", "utf8")).assets.run_worker_first;
for (const path of ["/gfs/verification", "/ecmwf/verification", "/ai/verification", "/api/history/eyupsultan"]) {
  assert.ok(source.includes('"' + path), path + " sayfada yok");
  assert.ok(routes.some(route => route === path || (route.endsWith("*") && path.startsWith(route.slice(0, -1)))), path + " run_worker_first içinde değil");
}
console.log("Model başarısı denetimi geçti.");

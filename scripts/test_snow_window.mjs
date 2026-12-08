import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const sandbox = { Intl, Math, Date, JSON, Array, Number, Object, console };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync("site/precipitation-type.js", "utf8"), sandbox);
vm.runInContext(fs.readFileSync("site/snow-window.js", "utf8"), sandbox);
const SW = sandbox.IstanbulHavasiSnowWindow;
assert.ok(SW, "snow-window.js IstanbulHavasiSnowWindow dışa aktarmalı");

// Islak termometre: doygun havada hava sıcaklığına eşit, kuru havada düşük.
assert.equal(SW.wetBulb(2, 100), 2);
assert.ok(SW.wetBulb(4, 60) < 4);
assert.equal(SW.wetBulb(null, 60), null);

// Faz kuralı: sitedeki ortak kuralla aynı eşikler.
assert.equal(SW.phaseOf(0, 0, 90), "dry");
assert.equal(SW.phaseOf(0.04, 0, 90), "dry");
assert.equal(SW.phaseOf(0.5, -2, 90), "snow");
assert.equal(SW.phaseOf(0.5, 2.5, 95), "mixed");
assert.equal(SW.phaseOf(0.5, 9, 80), "rain");
assert.equal(SW.phaseOf(null, 1, 80), null);

// Sabit "şimdi": 2026-12-06 12:00 İstanbul (09:00 UTC).
const now = Date.UTC(2026, 11, 6, 9, 0, 0);
// now is the table clock (UTC forecast clock shown as TSİ); the table day starts at UTC midnight.
const startMs = Math.floor(now / 86400000) * 86400000;
const times = [];
for (let i = -24; i < 240; i += 1) times.push((startMs + i * 3600000) / 1000);
function series(fn) { return times.map((t, k) => fn(Math.round((t * 1000 - startMs) / 3600000), k)); }
const doc = { hourly: { time: times } };
const dayHour = d => d * 24;
// Model başına: 3. gün (d=3) 03–08 arası kar; ECMWF ve AIFS kar, GFS karla karışık. 6. gün yağmur.
for (const [id, temp] of [["ecmwf_ifs025", -1], ["ecmwf_aifs025_single", -0.5], ["gfs_seamless", 2.6]]) {
  doc.hourly["temperature_2m_" + id] = series(i => (i >= dayHour(3) + 3 && i <= dayHour(3) + 8) ? temp : (i >= dayHour(6) + 2 && i <= dayHour(6) + 5 ? 9 : 6));
  doc.hourly["relative_humidity_2m_" + id] = series(() => 92);
  doc.hourly["precipitation_" + id] = series(i => (i >= dayHour(3) + 3 && i <= dayHour(3) + 8) || (i >= dayHour(6) + 2 && i <= dayHour(6) + 5) ? 0.6 : 0);
}
const analysis = SW.analyze(doc, now);
assert.equal(analysis.models.length, 3);
assert.equal(analysis.windows.length, 1, "yalnızca kar penceresi sayılmalı, yağmur sayılmamalı");
const w = analysis.windows[0];
assert.equal(w.type, "snow");
assert.equal(w.agree, 3);
assert.equal(w.possible, 3);
assert.equal(w.confidence, "high");
assert.equal(w.startMs, startMs + (dayHour(3) + 3) * 3600000);
assert.equal(w.endMs, startMs + (dayHour(3) + 9) * 3600000);
assert.ok(w.mm > 2 && w.mm < 5, "ortalama toplam yağış makul olmalı: " + w.mm);
assert.match(SW.summarize(analysis), /3\/3 model uyumlu/);

// Geçmiş saatlerdeki kar sıradaki pencereye girmemeli.
const pastDoc = JSON.parse(JSON.stringify(doc));
for (const id of ["ecmwf_ifs025"]) {
  pastDoc.hourly["temperature_2m_" + id] = series(i => i === 2 ? -1 : 6);
  pastDoc.hourly["precipitation_" + id] = series(i => i === 2 ? 1 : 0);
}
for (const id of ["ecmwf_aifs025_single", "gfs_seamless"]) {
  pastDoc.hourly["precipitation_" + id] = series(() => 0);
}
assert.equal(SW.analyze(pastDoc, now).windows.length, 0, "saat 02:00 (şimdiden önce) pencere olmamalı");
assert.match(SW.summarize(SW.analyze(pastDoc, now)), /görünmüyor/);

// Tek model eksik: kalan modellerle çalışır.
const partial = JSON.parse(JSON.stringify(doc));
delete partial.hourly.precipitation_gfs_seamless;
delete partial.hourly.temperature_2m_gfs_seamless;
const partialResult = SW.analyze(partial, now);
assert.equal(partialResult.models.length, 2);
assert.equal(partialResult.windows[0].possible, 2);
assert.equal(SW.analyze({}, now).models.length, 0);
assert.match(SW.summarize(SW.analyze({}, now)), /alınamadı/);
console.log("Snow window tests passed: wet-bulb phase rule, window merge, model agreement, past hours, missing model.");

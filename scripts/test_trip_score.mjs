import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const sandbox = { Math, Number, Array, Object };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync("site/basit-hava/trip-score.js", "utf8"), sandbox);
const T = sandbox.IstanbulHavasiTripScore;
assert.ok(T);

const ideal = { rain: 0, feels: 20, wind: 8, cloud: 30 };
assert.equal(T.score(ideal).value, 100);
assert.equal(T.score({ ...ideal, rain: 0.2 }).reason, "yağış");
assert.equal(T.score({ ...ideal, rain: 0.2 }).key, "rain");
assert.equal(T.score({ ...ideal, feels: 35 }).key, "heat");
assert.equal(T.labelKey(85), "great");
assert.equal(T.labelKey(10), "poor");
assert.equal(T.score({ ...ideal, rain: 3 }).value, 25);
assert.equal(T.score({ ...ideal, feels: 0 }).reason, "soğuk");
assert.equal(T.score({ ...ideal, feels: 0 }).value, 55);
assert.equal(T.score({ ...ideal, feels: 35 }).reason, "sıcak");
assert.equal(T.score({ ...ideal, wind: 50 }).reason, "rüzgâr");
assert.equal(T.score({ rain: null, feels: null, temp: 18, wind: null, cloud: null }).value, 100, "eksik veri ceza yazmaz");
assert.equal(T.score({ rain: 5, feels: -20, wind: 90, cloud: 100 }).value, 0, "skor 0'ın altına inmez");
assert.equal(T.label(85), "Çok uygun");
assert.equal(T.label(60), "Uygun");
assert.equal(T.label(45), "İdare eder");
assert.equal(T.label(10), "Pek uygun değil");

// Gün özeti: yalnızca gündüz ve 08–20 arası.
const base = Date.UTC(2026, 11, 7, 0, 0) - 3 * 3600000; // 00:00 İstanbul
const hours = Array.from({ length: 24 }, (_, i) => ({ ms: base + i * 3600000, isDay: i >= 7 && i <= 17, rain: i >= 14 && i <= 16 ? 1 : 0, feels: 18, wind: 10, cloud: 40 }));
const hourOf = h => Math.floor(((h.ms - base) / 3600000) % 24);
const summary = T.daySummary(hours, hourOf);
assert.ok(summary.value < 100 && summary.value > 60, "yağışlı saatler ortalamayı düşürür: " + summary.value);
assert.equal(summary.reason, "yağış");
assert.equal(T.daySummary(hours.map(h => ({ ...h, isDay: false })), hourOf), null);

// En iyi pencere: yağışlı saatleri atlar, gece saatlerini seçmez.
const best = T.bestWindow(hours);
assert.equal(best.value, 100);
assert.ok(best.startMs >= base + 7 * 3600000 && best.endMs <= base + 18 * 3600000);
assert.equal(T.bestWindow(hours.slice(0, 5)), null, "gündüz penceresi yoksa null");
// Boşluklu (kopuk) saatler pencere oluşturmaz.
const gap = [hours[8], hours[9], hours[11]];
assert.equal(T.bestWindow(gap), null);
console.log("Trip score tests passed: penalties, clamping, labels, day summary, best window.");

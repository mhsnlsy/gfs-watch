import assert from "node:assert/strict";
import { classifyDbz, estimateDbz, formatIntensityLine } from "../radar-worker/src/index.js";

function label(dbz) {
  return classifyDbz(dbz).label;
}

assert.equal(label(0.9), "");
assert.equal(label(1), "Çok hafif / çisenti");
assert.equal(label(14.9), "Çok hafif / çisenti");
assert.equal(label(15), "Hafif yağmur");
assert.equal(label(24.9), "Hafif yağmur");
assert.equal(label(25), "Orta yağmur");
assert.equal(label(34.9), "Orta yağmur");
assert.equal(label(35), "Kuvvetli yağmur");
assert.equal(label(44.9), "Kuvvetli yağmur");
assert.equal(label(45), "Şiddetli sağanak");
assert.equal(label(54.9), "Şiddetli sağanak");
assert.equal(label(55), "Çok şiddetli, dolu olabilir");
assert.equal(label(62), "Çok şiddetli, dolu olabilir");

assert.equal(formatIntensityLine(18), "Yağış şiddeti: Hafif yağmur (≈18 dBZ, ~0,5 mm/sa)");
assert.equal(formatIntensityLine(4), "Yağış şiddeti: Çok hafif / çisenti (≈4 dBZ, <0,1 mm/sa)");
assert.equal(formatIntensityLine(50), "Yağış şiddeti: Şiddetli sağanak (≈50 dBZ, ~49 mm/sa)");

// Universal Blue rain colors below 10 dBZ (alpha 78–140, above the alpha > 40 gate).
assert.equal(estimateDbz(133, 125, 106), 1);
assert.equal(estimateDbz(146, 136, 113), 5);
assert.equal(estimateDbz(194, 180, 130), 9);
assert.equal(estimateDbz(0, 163, 224), 20);
assert.equal(estimateDbz(193, 0, 0), 50);

console.log(JSON.stringify({ ok: true, below_10_dbz: estimateDbz(194, 180, 130) }));

import assert from "node:assert/strict";
import { heatIndexC } from "../station-worker/src/heat-index.js";

// Winter conditions must still produce a value (the chart used to be empty all winter).
for (const [t, rh] of [[3, 80], [8, 60], [15, 50], [20, 50], [26, 30]]) {
  const hi = heatIndexC(t, rh);
  assert.ok(Number.isFinite(hi), `heat index missing for ${t} C / ${rh}%`);
  assert.ok(Math.abs(hi - t) < 4, `heat index ${hi} too far from ${t} C`);
}
const hot = heatIndexC(35, 60);
assert.ok(hot > 44 && hot < 46.5, `35 C / 60% should be about 45 C, got ${hot}`);
assert.ok(heatIndexC(32, 40) > 31 && heatIndexC(32, 40) < 35);
assert.equal(heatIndexC(null, 50), null);
assert.equal(heatIndexC(20, undefined), null);
console.log("Heat index tests passed.");

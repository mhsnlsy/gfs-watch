import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync("site/precipitation-type.js", "utf8"), sandbox);
const classify = sandbox.window.IstanbulHavasiPrecipitationRules.classify;

// Precipitation is mandatory.
assert.equal(classify(0, 0, 0).category, "none");
assert.equal(classify(null, -1, -1).category, "unknown");

// Wet-bulb alone determines the type: below 1.0 °C is snow; 1.0–3.5 °C
// inclusive is sleet; above 3.5 °C is rain.
assert.equal(classify(0.1, 0.4, 0.99).category, "snow");
assert.equal(classify(0.1, 3.0, 0.99).category, "snow");
assert.equal(classify(0.1, 1.0, 1.0).category, "mixed");
assert.equal(classify(0.1, 3.0, 2.0).category, "mixed");
assert.equal(classify(0.1, 3.5, 3.5).category, "mixed");
assert.equal(classify(0.1, 3.5, 3.51).category, "rain");

// Ground settling is a separate 2 m temperature threshold: 1.5 °C inclusive, with a cooling allowance.
assert.equal(sandbox.window.IstanbulHavasiPrecipitationRules.settlingSurfaceMaxC, 1.5);
const atSettlingLimit = classify(0.5, 1.5, 0.4);
assert.equal(atSettlingLimit.category, "snow");
assert.equal(atSettlingLimit.sticks, true);
const aboveSettlingLimit = classify(0.5, 1.5001, 0.4);
assert.equal(aboveSettlingLimit.category, "snow");
assert.equal(aboveSettlingLimit.sticks, false);
const warmSurfaceSnow = classify(0.5, 3.0, 0.8);
assert.equal(warmSurfaceSnow.category, "snow");
assert.equal(warmSurfaceSnow.sticks, false);

// Missing wet-bulb prevents phase classification; missing surface temp only
// prevents the separate settling assessment.
assert.equal(classify(0.1, 0.5, null).category, "unknown");
assert.equal(classify(0.1, null, 0.5).category, "snow");
assert.equal(classify(0.1, null, 0.5).sticks, false);

console.log("Shared precipitation rules: precipitation gate, 1.0–3.5 °C sleet band and 1.5 °C settling limit passed.");

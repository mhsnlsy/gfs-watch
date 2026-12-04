import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync("site/precipitation-type.js", "utf8"), sandbox);
const classify = sandbox.window.IstanbulHavasiPrecipitationRules.classify;

assert.equal(classify(0, 0, 0).category, "none", "no precipitation means no snow/sleet alert");
assert.equal(classify(null, -1, -1).category, "unknown", "missing precipitation is not dry/snow");
assert.equal(classify(0.1, 0.49, 0.49).category, "snow", "below 0.5 °C is snow");
assert.equal(classify(0.1, 0.5, 0.2).category, "mixed", "0.5 °C surface temperature is sleet");
assert.equal(classify(0.1, 3.0, 2.2).category, "mixed", "3.0 °C is still sleet");
assert.equal(classify(0.1, 3.01, 2.2).category, "rain", "above 3.0 °C surface temperature is rain");
assert.equal(classify(0.1, 2.0, 0.5).category, "mixed", "0.5 °C wet-bulb is sleet");
assert.equal(classify(0.1, 2.0, 3.0).category, "mixed", "3.0 °C wet-bulb is sleet");
assert.equal(classify(0.1, 2.0, 3.01).category, "rain", "above 3.0 °C wet-bulb is rain");
assert.equal(classify(0.1, 0.49, null).category, "unknown", "missing wet-bulb is not guessed");
assert.equal(classify(0.1, null, 0.1).category, "unknown", "missing 2 m temperature is not guessed");

const settling = classify(0.5, -0.1, -0.2);
assert.equal(settling.category, "snow");
assert.equal(settling.sticks, true, "snow can settle below 0 °C");
const noSettling = classify(0.5, 0.1, 0.0);
assert.equal(noSettling.category, "snow");
assert.equal(noSettling.sticks, false, "at or above 0 °C no accumulation is asserted");

console.log("Shared precipitation rules: precipitation gate, wet-bulb/surface thresholds and snow settling passed.");

import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync("site/precipitation-type.js", "utf8"), sandbox);
const classify = sandbox.window.IstanbulHavasiPrecipitationRules.classify;

// Precipitation is mandatory.
assert.equal(classify(0, 0, 0).category, "none");
assert.equal(classify(null, -1, -1).category, "unknown");

// Wet-bulb alone determines the type: 0.9 °C and below is snow; above 0.9 up to
// 3.5 °C inclusive is sleet; above 3.5 °C is rain.
assert.equal(classify(0.1, 0.4, 0.9).category, "snow");
assert.equal(classify(0.1, 3.0, 0.9).category, "snow");
assert.equal(classify(0.1, 0.4, -2).category, "snow");
assert.equal(classify(0.1, 1.0, 1.0).category, "mixed");
assert.equal(classify(0.1, 3.0, 2.0).category, "mixed");
assert.equal(classify(0.1, 3.5, 3.5).category, "mixed");
assert.equal(classify(0.1, 3.5, 3.51).category, "rain");

// Ground settling is a separate 2 m temperature rule: below 1.0 °C snow settles
// a little, below 0.5 °C it starts to stick; 1.0 °C and above it does not.
const rules = sandbox.window.IstanbulHavasiPrecipitationRules;
assert.equal(rules.snowWetBulbMaxC, 0.9);
assert.equal(rules.settlingSurfaceMaxC, 1.0);
assert.equal(rules.settlingStartSurfaceC, 0.5);
assert.equal(classify(0.5, 0.4, 0.4).settling, "sticks");
assert.equal(classify(0.5, 0.4, 0.4).sticks, true);
assert.equal(classify(0.5, -2, 0.4).settling, "sticks");
assert.equal(classify(0.5, 0.5, 0.4).settling, "light");
assert.equal(classify(0.5, 0.9, 0.4).settling, "light");
assert.equal(classify(0.5, 0.9, 0.4).sticks, true);
assert.equal(classify(0.5, 1.0, 0.4).settling, "none");
assert.equal(classify(0.5, 1.0, 0.4).sticks, false);
assert.equal(classify(0.5, 3.0, 0.8).category, "snow");
assert.equal(classify(0.5, 3.0, 0.8).sticks, false);
// Sleet and rain never settle, whatever the 2 m temperature.
assert.equal(classify(0.5, 0.2, 1.5).sticks, false);

// Missing wet-bulb prevents phase classification; missing surface temp only
// prevents the separate settling assessment.
assert.equal(classify(0.1, 0.5, null).category, "unknown");
assert.equal(classify(0.1, null, 0.5).category, "snow");
assert.equal(classify(0.1, null, 0.5).sticks, false);

console.log("Shared precipitation rules: precipitation gate, 0.9 °C snow limit, 0.9–3.5 °C sleet band and 1.0/0.5 °C settling rule passed.");

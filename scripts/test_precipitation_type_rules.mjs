import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync("site/precipitation-type.js", "utf8"), sandbox);
const classify = sandbox.window.IstanbulHavasiPrecipitationRules.classify;

// Precipitation is mandatory.
assert.equal(classify(0, 0, 0).category, "none");
assert.equal(classify(null, -1, -1).category, "unknown");

// 2 m temperature 3.2 °C or above is always rain (user rule, 2026-12-11). Below it,
// wet-bulb 0.9 °C and below is snow, above 0.9 °C is sleet.
assert.equal(classify(0.1, 0.4, 0.9).category, "snow");
assert.equal(classify(0.1, 3.0, 0.9).category, "snow");
assert.equal(classify(0.1, 0.4, -2).category, "snow");
assert.equal(classify(0.1, 1.0, 1.0).category, "mixed");
assert.equal(classify(0.1, 3.0, 2.0).category, "mixed");
assert.equal(classify(0.1, 3.1, 2.9).category, "mixed");
assert.equal(classify(0.1, 3.2, 2.9).category, "rain", "3.2 °C is not below 3.2");
assert.equal(classify(0.1, 3.15, 0.5).category, "rain", "compared at 0.1 °C precision");
assert.equal(classify(0.1, 3.5, 3.5).category, "rain");
assert.equal(classify(0.1, 5.4, 2.9).category, "rain", "ECMWF 13 Dec 03 row: T2m 5.4, wet-bulb 2.9");
assert.equal(classify(0.1, 4.0, 0.5).category, "rain", "dry air: T2m rule wins over the wet-bulb snow rule");
assert.equal(classify(0.1, 4.0, null).category, "rain", "warm surface needs no wet-bulb");
assert.equal(classify(0.1, null, 2.0).category, "mixed", "no 2 m temperature: legacy wet-bulb band");
assert.equal(classify(0.1, null, 3.6).category, "rain");
assert.equal(sandbox.window.IstanbulHavasiPrecipitationRules.rainSurfaceMinC, 3.2);

// Ground settling is a separate 2 m temperature rule: snow sticks at 0.7 °C and below,
// and does not above 0.7 °C.
const rules = sandbox.window.IstanbulHavasiPrecipitationRules;
assert.equal(rules.snowWetBulbMaxC, 0.9);
assert.equal(rules.settlingSurfaceMaxC, 0.7);
assert.equal(classify(0.5, 0.4, 0.4).settling, "sticks");
assert.equal(classify(0.5, 0.4, 0.4).sticks, true);
assert.equal(classify(0.5, -2, 0.4).settling, "sticks");
assert.equal(classify(0.5, 0.5, 0.4).settling, "sticks");
assert.equal(classify(0.5, 0.7, 0.4).settling, "sticks");
assert.equal(classify(0.5, 0.7, 0.4).sticks, true);
assert.equal(classify(0.5, 0.8, 0.4).settling, "none");
assert.equal(classify(0.5, 0.8, 0.4).sticks, false);
assert.equal(classify(0.5, 1.0, 0.4).sticks, false);
assert.equal(classify(0.5, 3.0, 0.8).category, "snow");
assert.equal(classify(0.5, 3.0, 0.8).sticks, false);
// Light settling: 2 m temperature 3.0 °C or below AND 10 m wind 10 km/h or more.
assert.equal(rules.settlingLightSurfaceMaxC, 3.0);
assert.equal(rules.settlingLightWindMinKmh, 10);
assert.equal(classify(0.5, 2.5, -0.7, 24).category, "snow");
assert.equal(classify(0.5, 2.5, -0.7, 24).settling, "light");
assert.equal(classify(0.5, 2.5, -0.7, 24).sticks, true);
assert.equal(classify(0.5, 3.0, -0.9, 10).settling, "light", "10 km/h counts");
assert.equal(classify(0.5, 2.7, -0.9, 18).settling, "light");
assert.equal(classify(0.5, 3.0, -0.9, 9.9).settling, "none", "wind must be 10 km/h or more");
assert.equal(classify(0.5, 3.1, -0.9, 30).settling, "none", "above 3.0 °C no settling");
assert.equal(classify(0.5, 2.5, -0.7, null).settling, "none", "no wind data means no light settling");
assert.equal(classify(0.5, 2.5, -0.7).settling, "none");
assert.equal(classify(0.5, 0.7, 0.4, 5).settling, "sticks", "0.7 °C and below sticks regardless of wind");
assert.equal(classify(0.5, 0.8, 0.4, 20).settling, "light");
assert.equal(classify(0.5, 2.5, 1.5, 30).sticks, false, "sleet never settles, even with wind");
// Sleet and rain never settle, whatever the 2 m temperature.
assert.equal(classify(0.5, 0.2, 1.5).sticks, false);

// Missing wet-bulb prevents phase classification; missing surface temp only
// prevents the separate settling assessment.
assert.equal(classify(0.1, 0.5, null).category, "unknown");
assert.equal(classify(0.1, null, 0.5).category, "snow");
assert.equal(classify(0.1, null, 0.5).sticks, false);

console.log("Shared precipitation rules: precipitation gate, 0.9 °C snow limit, 3.2 °C rain rule, sleet below it and 0.7 °C settling rule passed.");

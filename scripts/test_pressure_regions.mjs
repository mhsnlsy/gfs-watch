// Cyclone region labels must match the sea the centre is really on, and lows over land are never named.
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const sandbox = { window: {}, atob: s => Buffer.from(s, "base64").toString("binary"), Number, Math, Uint8Array };
vm.createContext(sandbox);
for (const f of ["land-mask.js", "pressure-regions.js"]) {
  vm.runInContext(fs.readFileSync(new URL("../site/" + f, import.meta.url), "utf8"), sandbox);
}
const sea = (lat, lon) => sandbox.window.GFSPressureRegions.sea(lat, lon);
const label = (lat, lon) => (sea(lat, lon) || {}).label || null;

// Land: no sea name (the pages hide these lows).
assert.equal(sea(39.0, 33.0), null, "Anatolia");
assert.equal(sea(47.0, 12.5), null, "Alps");
assert.equal(sea(28.5, 34.0), null, "Sinai");
assert.equal(sea(52.25, 34.0), null, "Russia");
// Seas that used to be mislabelled.
assert.equal(label(58.25, 21.0), "Baltık Denizi", "Baltic was 'Orta Avrupa'");
assert.match(label(33.75, 18.75), /Orta Akdeniz/, "south of Italy was 'Adriyatik'");
assert.match(label(34.75, 23.0), /Doğu Akdeniz/, "south of Crete was 'Doğu Avrupa ve Balkanlar'");
assert.equal(label(41.25, 19.0), "Adriyatik Denizi");
assert.equal(label(39.75, 12.25), "Tiren Denizi");
assert.equal(label(36.0, 15.75), "İyon Denizi");
assert.equal(label(39.5, 25.5), "Ege Denizi");
assert.equal(label(37.5, 22.75), "Ege Denizi", "Argolic Gulf");
assert.equal(label(44.75, 33.25), "Orta Karadeniz", "off western Crimea (33E split)");
assert.equal(label(45.5, 36.25), "Azak Denizi");
assert.equal(label(42.0, 35.75), "Orta Karadeniz");
assert.equal(label(41.0, 29.0), "Marmara Denizi");
assert.equal(sea(39.75, 12.25).med, true);
assert.equal(sea(58.25, 21.0).med, false);

// Every sea-borne low in the current data gets a specific name, never the generic fallback.
const data = JSON.parse(fs.readFileSync(new URL("../site/data/gfs-pressure-centers.json", import.meta.url), "utf8"));
let checked = 0;
for (const step of data.forecast_steps || []) {
  for (const c of step.centers || []) {
    if (c.type !== "low") continue;
    const r = sea(c.latitude, c.longitude);
    if (!r) continue;
    checked++;
    assert.notEqual(r.key, "sea", `generic label for ${c.latitude},${c.longitude}`);
  }
}
assert.ok(checked > 0);
console.log("Cyclone region labels passed (" + checked + " sea lows checked).");

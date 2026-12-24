// A cyclone card's sea name must be computed from the point it shows, also when a track crosses basins.
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const app = fs.readFileSync(new URL("../site/home-app.js", import.meta.url), "utf8");
const start = app.indexOf("const retainBestPerSystem=");
const end = app.indexOf("// Cyclones in the current step are listed", start);
assert.ok(start > 0 && end > start);
const sandbox = { pressureForecastBasin: c => ({ key: c.latitude > 45 ? "azov" : "black-sea" }) };
vm.createContext(sandbox);
vm.runInContext(app.slice(start, end) + "\nthis.retain=retainBestPerSystem;", sandbox);
const map = new Map();
const at = (hour, latitude, pressure_hpa) => ({ track: { id: "low-1" }, forecastHour: hour, center: { latitude, longitude: 33, pressure_hpa } });
sandbox.retain(map, at(24, 42.25, 1008.9), "low", false, "Cuma");
sandbox.retain(map, at(48, 46, 1012), "low", false, "Cumartesi");
const card = [...map.values()][0];
assert.equal(card.center.latitude, 42.25);
assert.equal(card.dateLabel, "Cuma");
assert.equal(card.basin.key, "black-sea");
console.log("Cyclone card region passed.");

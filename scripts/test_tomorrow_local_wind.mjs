import assert from "node:assert/strict";
import fs from "node:fs";
import { tomorrowLocalWind, windSector } from "../shared/tomorrow-local-wind.js";

assert.equal(windSector(180), "lodos");
assert.equal(windSector(220), "lodos");
assert.equal(windSector(157.5), "lodos");
assert.equal(windSector(247.5), "other");
assert.equal(windSector(315), "karayel");
assert.equal(windSector(292.5), "karayel");
assert.equal(windSector(337.5), "other");
assert.equal(windSector(45), "poyraz");
assert.equal(windSector(22.5), "poyraz");
// ENE (67.5) is poyraz and WNW (292.5) is karayel, up to the edges of both points.
assert.equal(windSector(67.5), "poyraz");
assert.equal(windSector(78.74), "poyraz");
assert.equal(windSector(78.75), "other");
assert.equal(windSector(281.25), "karayel");
assert.equal(windSector(281.24), "other");

// The publication text keeps its own copy of the sectors (the homepage no longer writes a wind
// sentence in the five-day temperature box), and the station card works from compass names: all must agree.
for (const file of ["istanbul-gfs-worker/src/publication.js"]) {
  const source = fs.readFileSync(file, "utf8");
  assert.match(source, /d>=281\.25&&d<337\.5\) ?return "karayel"/, file);
  assert.match(source, /d>=22\.5&&d<78\.75\) ?return "poyraz"/, file);
}
const app = fs.readFileSync("site/home-app.js", "utf8");
const start = app.indexOf("const windCardinal=(()=>{");
const card = new Function("rawWindDirection", "station", "windSpeed", "WIND_BADGE_MIN_KMH",
  app.slice(start, app.indexOf("const rainLabel=", start)) + ";return windBadge;");
const label = name => card(name, { wind_direction_cardinal: name }, 20, 10.5);
for (const name of ["WNW", "Batı-kuzeybatı", "NW", "NNW"]) assert.equal(label(name), "Karayel hakim", name);
for (const name of ["ENE", "Doğu-kuzeydoğu", "NE", "NNE"]) assert.equal(label(name), "Poyraz hakim", name);
for (const name of ["W", "WSW", "SW", "S"]) assert.equal(label(name), "Lodos hakim", name);
assert.equal(label("E"), "");
assert.equal(windSector(0), "other");
assert.equal(windSector(90), "other");
assert.equal(windSector(270), "other");
assert.equal(windSector(-90), "other");

assert.equal(tomorrowLocalWind([{ speed: 10, direction: 180 }]), null);
assert.equal(tomorrowLocalWind([{ speed: 10.1, direction: 180 }]).phrase, "lodos etkili");
assert.equal(tomorrowLocalWind([{ speed: 15, direction: 220 }]).phrase, "lodos etkili");
assert.equal(tomorrowLocalWind([{ speed: 15, direction: 310 }]).phrase, "karayel etkili");
assert.equal(tomorrowLocalWind([{ speed: 15, direction: 40 }]).phrase, "poyraz etkili");
assert.equal(tomorrowLocalWind([{ speed: 20, direction: 90 }]), null);
assert.equal(tomorrowLocalWind([{ speed: 20, direction: 0 }]), null);
assert.equal(tomorrowLocalWind([{ speed: 30, direction: null }]), null);

const westDominates = [
  ...Array.from({ length: 6 }, () => ({ speed: 15, direction: 270 })),
  ...Array.from({ length: 2 }, () => ({ speed: 12, direction: 220 }))
];
assert.equal(tomorrowLocalWind(westDominates), null);

const southAndSouthwest = [
  { speed: 12, direction: 190 },
  { speed: 14, direction: 200 },
  { speed: 16, direction: 230 },
  { speed: 11, direction: 210 },
  { speed: 18, direction: 80 }
];
const lodos = tomorrowLocalWind(southAndSouthwest);
assert.equal(lodos.phrase, "lodos etkili");
assert.equal(lodos.hours, 4);
assert.equal(lodos.direction_deg, 230);

const tied = [
  { speed: 12, direction: 180 },
  { speed: 18, direction: 200 },
  { speed: 12, direction: 270 },
  { speed: 18, direction: 280 }
];
assert.equal(tomorrowLocalWind(tied), null);

console.log(JSON.stringify({ ok: true }));

import fs from "node:fs";
import assert from "node:assert/strict";
const home = fs.readFileSync("site/index.html", "utf8");
const koy = fs.readFileSync("site/koy.html", "utf8");
const script = fs.readFileSync("site/koy-climate.js", "utf8");
const sw = fs.readFileSync("site/service-worker.js", "utf8");
const start = home.indexOf('<section class="section koy-climate-section" id="istanbul-climate"');
const end = home.indexOf("</section>", start);
const panel = start >= 0 && end >= 0 ? home.slice(start, end + 10) : "";
assert.ok(panel, "homepage climatology panel exists");
for (const value of [
  'data-location-key="istanbul"', 'data-station-key="eyupsultan"',
  'data-station-id="18101"', 'data-latitude="41.090884"',
  'data-longitude="28.943407"'
]) assert.ok(panel.includes(value), "homepage panel missing " + value);
assert.ok(home.indexOf('id="ecmwf-tahmin"') < start);
assert.ok(start < home.indexOf('id="enka-kamera"'));
assert.ok(home.includes('src="./koy-climate.js?v=20261123-climate-fixes-1"'));
assert.ok(koy.includes('id="koy-climate" data-climate-panel data-location-key="koy"'));
assert.ok(koy.includes('src="./koy-climate.js?v=20261123-climate-fixes-1"'));
assert.ok(script.includes('document.querySelector("[data-climate-panel]")'));
assert.ok(script.includes('root.querySelector("#" + id)'));
assert.ok(script.includes('encodeURIComponent(LOCATION_KEY)'));
assert.ok(script.includes('monthData.station?.key !== STATION_KEY'));
assert.ok(sw.includes("istanbul-hava-shell-v39-climate-history-fixes"));
console.log("Homepage climatology UI contract passed.");

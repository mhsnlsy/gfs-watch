// Runs the badge script against a minimal page: land colder than the sea and a
// northerly wind above 10.5 km/h, using only a fresh sea temperature.
import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const source = fs.readFileSync("site/sea-effect-badge.js", "utf8");
const hoursAgo = h => new Date(Date.now() - h * 3600000).toISOString();
const seaDoc = (extra = {}) => ({ schema: "istanbul-north-sst.v1", average_c: 14.2,
  updated_at_utc: hoursAgo(2), valid_at_utc: hoursAgo(2), ...extra });

async function shown({ temp = "10,4°", wind = "14,0km/sa", direction = "NE", sea = seaDoc() } = {}) {
  const elements = { temperature: { textContent: temp }, wind: { textContent: wind },
    "wind-direction": { textContent: direction } };
  let badge;
  const timers = [];
  vm.runInNewContext(source, {
    document: {
      readyState: "complete",
      getElementById: id => (id === "sea-effect-precip-badge" ? badge : elements[id]) || null,
      createElement: () => ({ style: {}, hidden: true }),
      body: { appendChild: el => { badge = el; } },
      querySelector: () => null,
    },
    MutationObserver: class { observe() {} },
    setTimeout: fn => timers.push(fn),
    setInterval: () => {},
    fetch: async () => ({ ok: true, json: async () => sea }),
  });
  timers.forEach(fn => fn());
  await new Promise(resolve => setImmediate(resolve));
  return !badge.hidden;
}

for (const direction of ["N", "NW", "NE", "NNW", "NNE", "WNW", "ENE", "Kuzey", "Kuzeybatı",
  "Kuzeydoğu", "Kuzey-kuzeydoğu", "Batı-kuzeybatı", "Doğu-kuzeydoğu", "Karayel", "Poyraz"]) {
  assert.equal(await shown({ direction }), true, "northerly: " + direction);
}
for (const direction of ["S", "SW", "E", "W", "Güney", "Güneydoğu", "Doğu", "Batı", "Yön —"]) {
  assert.equal(await shown({ direction }), false, "not northerly: " + direction);
}
assert.equal(await shown({ wind: "10,5km/sa" }), false, "10.5 is not above the threshold");
assert.equal(await shown({ wind: "10,6km/sa" }), true);
assert.equal(await shown({ temp: "14,2°" }), false, "land must be colder than the sea");
assert.equal(await shown({ temp: "15,0°" }), false);
assert.equal(await shown({ temp: "—°" }), false, "stale station reading");
assert.equal(await shown({ sea: seaDoc({ updated_at_utc: hoursAgo(50) }) }), false, "stale refresh");
assert.equal(await shown({ sea: seaDoc({ valid_at_utc: hoursAgo(50) }) }), false, "stale source value");
assert.equal(await shown({ sea: { average_c: 14.2, updated_at: hoursAgo(1) } }), false,
  "the old hand-written file is not a measurement");

assert.ok(fs.readFileSync(".github/workflows/sea-temperature.yml", "utf8").includes('cron: "17 4,16 * * *"'));
assert.ok(fs.readFileSync(".github/workflows/deploy-cloudflare-platform.yml", "utf8").includes('"Sea Surface Temperature"'),
  "a data commit by the workflow must be deployed");
console.log("Sea-effect badge: wind, temperature and freshness rules passed.");

// Tests the live sea-effect badge against station rain and current GFS wind layers.
import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const source = fs.readFileSync("site/sea-effect-badge.js", "utf8");
const hoursAgo = h => new Date(Date.now() - h * 3600000).toISOString();
const seaDoc = (extra = {}) => ({
  schema: "istanbul-north-sst.v1", average_c: 14.2,
  updated_at_utc: hoursAgo(2), valid_at_utc: hoursAgo(2), ...extra
});

async function shown({
  temp = "10,4°", rain = "Yağışlı · 0,4 mm / son 1 saat",
  sea = seaDoc(), wind10 = 25, direction10 = 315,
  wind850 = 25, direction850 = 45, validOffsetMinutes = 0, runAgeHours = 3
} = {}) {
  const badge = { hidden: true, title: "" };
  const elements = {
    temperature: { textContent: temp },
    "rain-brief-current": { textContent: rain },
    "sea-effect-precip-badge": badge
  };
  const now = Date.now();
  const forecastDoc = {
    schema: "gfs-watch.forecast.v1",
    run_id_utc: new Date(now - runAgeHours * 3600000).toISOString(),
    forecast_6_hourly: [{
      valid_time_utc: new Date(now + validOffsetMinutes * 60000).toISOString(),
      wind_speed_10m_kmh: wind10, wind_direction_10m_deg: direction10,
      wind_speed_850hpa_kmh: wind850, wind_direction_850hpa_deg: direction850
    }]
  };
  const timers = [];
  vm.runInNewContext(source, {
    window: { addEventListener() {} },
    document: {
      readyState: "complete", getElementById: id => elements[id] || null,
      createElement: () => ({ style: {}, hidden: true }),
      body: { appendChild() {} }, querySelector: () => null
    },
    MutationObserver: class { observe() {} },
    setTimeout: fn => timers.push(fn), setInterval: () => {},
    fetch: async url => String(url).startsWith("/data/")
      ? { ok: true, json: async () => sea }
      : { ok: true, json: async () => forecastDoc }
  });
  timers.forEach(fn => fn());
  await new Promise(resolve => setImmediate(resolve));
  return !badge.hidden;
}

for (const [label, direction] of [
  ["Karayel", 315], ["Kuzey", 0], ["Poyraz", 45],
  ["WNW sınırı", 292.5], ["ENE sınırı", 67.5]
]) assert.equal(await shown({ direction10: direction, direction850: direction }), true, label);

assert.equal(await shown({ rain: "Yağış yok" }), false, "0.0 mm live rain suppresses the warning");
assert.equal(await shown({ rain: "— mm" }), false, "missing live rain suppresses the warning");
assert.equal(await shown({ wind10: 20 }), false, "10 m wind must be strictly above 20 km/h");
assert.equal(await shown({ wind850: 20 }), false, "850 hPa wind must be strictly above 20 km/h");
assert.equal(await shown({ wind10: 20.1, wind850: 20.1 }), true, "both levels above 20 km/h are accepted");
assert.equal(await shown({ direction10: 180 }), false, "southerly 10 m wind suppresses the warning");
assert.equal(await shown({ direction850: 180 }), false, "southerly 850 hPa wind suppresses the warning");
assert.equal(await shown({ temp: "14,2°" }), false, "land must be colder than the sea");
assert.equal(await shown({ temp: "—°" }), false, "missing station temperature suppresses the warning");
assert.equal(await shown({ sea: seaDoc({ updated_at_utc: hoursAgo(50) }) }), false, "stale sea refresh is rejected");
assert.equal(await shown({ sea: seaDoc({ valid_at_utc: hoursAgo(50) }) }), false, "stale sea observation is rejected");
assert.equal(await shown({ sea: { average_c: 14.2, updated_at: hoursAgo(1) } }), false, "unversioned sea data is rejected");
assert.equal(await shown({ validOffsetMinutes: 91 }), false, "a non-current GFS step is rejected");
assert.equal(await shown({ runAgeHours: 19 }), false, "stale GFS runs are rejected");

assert.ok(fs.readFileSync(".github/workflows/sea-temperature.yml", "utf8").includes('cron: "17 4,16 * * *"'));
assert.ok(fs.readFileSync(".github/workflows/deploy-cloudflare-platform.yml", "utf8").includes('"Sea Surface Temperature"'));
console.log("Sea-effect badge: live rain, two-level wind and freshness rules passed.");

// The badge lives with the live station rain badges, not in the collapsed Uyarılar panel.
const html = fs.readFileSync("site/index.html", "utf8");
const brief = html.match(/<div class="rain-brief" id="rain-brief"[\s\S]*?<\/div>\s*<\/div>|<div class="rain-brief" id="rain-brief"[\s\S]*?id="rain-brief-heavy"[^>]*><\/div>\s*<\/div>/);
assert.ok(brief && brief[0].includes('id="sea-effect-precip-badge"'), "badge sits inside #rain-brief on the station card");
assert.ok(!/weather-alerts-sea-effect/.test(html), "the old Uyarılar sea row is gone");
console.log("Sea-effect badge: station-card placement passed.");

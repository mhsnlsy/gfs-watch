// Tests the live sea-effect badge against ECMWF current-step rain, sea temperature and GFS wind layers.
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
  temp = "10,4°", ecmwfRain = 0.1, sea = seaDoc(), wind10 = 25, direction10 = 315,
  wind850 = 25, direction850 = 45, validOffsetMinutes = 0, runAgeHours = 3,
  ecmwfRunAgeHours = 6, ecmwfStatus = "ready", ecmwfIntervalHours = 3, ecmwfStepOffsetMinutes = 60,
  ecmwfDoc = undefined
} = {}) {
  const badge = { hidden: true, title: "" };
  const elements = {
    temperature: { textContent: temp },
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
  // ECMWF step valid `ecmwfStepOffsetMinutes` from now; its interval ends then.
  const ecmwfPayload = ecmwfDoc || {
    schema: "gfs-watch.ecmwf-eps.v1", status: ecmwfStatus,
    run_id_utc: new Date(now - ecmwfRunAgeHours * 3600000).toISOString(),
    forecasts: [
      { forecast_hour: 3, valid_time_utc: new Date(now + ecmwfStepOffsetMinutes * 60000 - 3 * 3600000).toISOString(), precipitation_interval_mm: 9, precipitation_interval_hours: 3 },
      { forecast_hour: 6, valid_time_utc: new Date(now + ecmwfStepOffsetMinutes * 60000).toISOString(), precipitation_interval_mm: ecmwfRain, precipitation_interval_hours: ecmwfIntervalHours },
      { forecast_hour: 9, valid_time_utc: new Date(now + ecmwfStepOffsetMinutes * 60000 + 3 * 3600000).toISOString(), precipitation_interval_mm: 9, precipitation_interval_hours: 3 }
    ]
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
    fetch: async url => {
      const u = String(url);
      if (u.startsWith("/data/")) return { ok: true, json: async () => sea };
      if (u.includes("ecmwf")) return { ok: true, json: async () => ecmwfPayload };
      return { ok: true, json: async () => forecastDoc };
    }
  });
  timers.forEach(fn => fn());
  await new Promise(resolve => setImmediate(resolve));
  return !badge.hidden;
}

for (const [label, direction] of [
  ["Karayel", 315], ["Kuzey", 0], ["Poyraz", 45],
  ["WNW sınırı", 292.5], ["ENE sınırı", 67.5]
]) assert.equal(await shown({ direction10: direction, direction850: direction }), true, label);

assert.equal(await shown({ ecmwfRain: 0 }), false, "0.0 mm ECMWF rain suppresses the warning");
assert.equal(await shown({ ecmwfRain: 0.09 }), false, "ECMWF rain below 0.1 mm suppresses the warning");
assert.equal(await shown({ ecmwfRain: 0.1 }), true, "0.1 mm ECMWF rain is enough");
assert.equal(await shown({ ecmwfRain: 2.4 }), true, "more ECMWF rain is accepted");
assert.equal(await shown({ ecmwfRain: null }), false, "missing ECMWF rain suppresses the warning");
assert.equal(await shown({ ecmwfStatus: "waiting" }), false, "an ECMWF payload that is not ready is rejected");
assert.equal(await shown({ ecmwfRunAgeHours: 40 }), false, "stale ECMWF runs are rejected");
assert.equal(await shown({ ecmwfDoc: { schema: "other", status: "ready", forecasts: [] } }), false, "wrong ECMWF schema is rejected");
assert.equal(await shown({ ecmwfStepOffsetMinutes: 60, ecmwfIntervalHours: 3, ecmwfRain: 0.1 }), true, "the interval containing now is used");
assert.equal(await shown({ ecmwfStepOffsetMinutes: 200 }), true, "a step ending later still covers now when its 3 h interval started before now");
const stepDoc = (offsetMinutes, hours, rain) => ({
  schema: "gfs-watch.ecmwf-eps.v1", status: "ready",
  run_id_utc: new Date(Date.now() - 6 * 3600000).toISOString(),
  forecasts: [{ forecast_hour: 6, valid_time_utc: new Date(Date.now() + offsetMinutes * 60000).toISOString(), precipitation_interval_mm: rain, precipitation_interval_hours: hours }]
});
assert.equal(await shown({ ecmwfDoc: stepDoc(200, 1, 5) }), false, "a step whose interval has not started yet is not current");
assert.equal(await shown({ ecmwfDoc: stepDoc(200, 6, 0.2) }), true, "a 6 h interval ending in 200 min covers now");
assert.equal(await shown({ ecmwfDoc: stepDoc(-30, 3, 5) }), false, "a past ECMWF step does not count");
assert.equal(await shown({ wind10: 11 }), false, "10 m wind must be strictly above 11 km/h");
assert.equal(await shown({ wind10: 11.1 }), true, "10 m wind above 11 km/h is enough (850 hPa is separate)");
assert.equal(await shown({ wind10: 15, wind850: 25 }), true, "a 15 km/h 10 m wind passes now");
assert.equal(await shown({ wind850: 20 }), false, "850 hPa wind must still be strictly above 20 km/h");
assert.equal(await shown({ wind10: 30, wind850: 19.9 }), false, "a strong 10 m wind does not replace the 850 hPa condition");
assert.equal(await shown({ wind850: 20.1 }), true, "850 hPa above 20 km/h is accepted");
assert.equal(await shown({ direction10: 180 }), false, "southerly 10 m wind suppresses the warning");
assert.equal(await shown({ direction850: 180 }), false, "southerly 850 hPa wind suppresses the warning");
assert.equal(await shown({ temp: "14,2°" }), false, "land must be colder than the sea");
assert.equal(await shown({ temp: "—°" }), false, "missing station temperature suppresses the warning");
assert.equal(await shown({ sea: seaDoc({ updated_at_utc: hoursAgo(50) }) }), false, "stale sea refresh is rejected");
assert.equal(await shown({ sea: seaDoc({ valid_at_utc: hoursAgo(50) }) }), false, "stale sea observation is rejected");
assert.equal(await shown({ sea: { average_c: 14.2, updated_at: hoursAgo(1) } }), false, "unversioned sea data is rejected");
assert.equal(await shown({ validOffsetMinutes: 91 }), false, "a non-current GFS step is rejected");
assert.equal(await shown({ runAgeHours: 19 }), false, "stale GFS runs are rejected");

assert.ok(fs.readFileSync("radar-worker/wrangler.jsonc", "utf8").includes('"17 4,16 * * *"'), "sea temperature refresh is owned by Radar Worker Cron");
assert.ok(!/schedule:/m.test(fs.readFileSync(".github/workflows/sea-temperature.yml", "utf8")), "legacy GitHub sea-temperature workflow must remain manual-only");
assert.ok(fs.readFileSync(".github/workflows/deploy-cloudflare-platform.yml", "utf8").includes('"Sea Surface Temperature"'));
console.log("Sea-effect badge: ECMWF current-step rain, two-level wind and freshness rules passed.");

// Wind speeds come from GFS only: ECMWF's own wind fields are ignored either way.
{
  const ecmwfBadWinds = {
    schema: "gfs-watch.ecmwf-eps.v1", status: "ready", run_id_utc: hoursAgo(6),
    forecasts: [{ forecast_hour: 6, valid_time_utc: new Date(Date.now() + 3600000).toISOString(), precipitation_interval_mm: 1,
      precipitation_interval_hours: 3, wind_speed_10m_kmh: 1, wind_direction_10m_deg: 180, wind_850hpa: { mean_kmh: 1 }, wind_direction_850hpa_deg: 180 }]
  };
  assert.equal(await shown({ ecmwfDoc: ecmwfBadWinds }), true, "weak/southerly ECMWF winds do not block when GFS winds qualify");
  const ecmwfGoodWinds = JSON.parse(JSON.stringify(ecmwfBadWinds));
  Object.assign(ecmwfGoodWinds.forecasts[0], { wind_speed_10m_kmh: 40, wind_direction_10m_deg: 315, wind_850hpa: { mean_kmh: 60 }, wind_direction_850hpa_deg: 315 });
  assert.equal(await shown({ ecmwfDoc: ecmwfGoodWinds, wind10: 5 }), false, "strong ECMWF winds do not replace weak GFS winds");
}

// Slot API used by the homepage rain sentence: same rule, any forecast slot.
async function slotApi({ sea = seaDoc(), wind10 = 25, direction10 = 315, wind850 = 25, direction850 = 45 } = {}) {
  const now = Date.now();
  const target = new Date(now + 6 * 3600000).toISOString();
  const forecastDoc = {
    schema: "gfs-watch.forecast.v1", run_id_utc: new Date(now - 3 * 3600000).toISOString(),
    forecast_6_hourly: [{
      valid_time_utc: target, wind_speed_10m_kmh: wind10, wind_direction_10m_deg: direction10,
      wind_speed_850hpa_kmh: wind850, wind_direction_850hpa_deg: direction850
    }]
  };
  const timers = [], events = [];
  const win = { addEventListener() {}, dispatchEvent: e => events.push(e) };
  vm.runInNewContext(source, {
    window: win, CustomEvent: class { constructor(type) { this.type = type; } },
    document: { readyState: "complete", getElementById: id => id === "temperature" ? { textContent: "3,0°" } : id === "sea-effect-precip-badge" ? { hidden: true } : null,
      createElement: () => ({ style: {}, hidden: true }), body: { appendChild() {} }, querySelector: () => null },
    MutationObserver: class { observe() {} }, setTimeout: fn => timers.push(fn), setInterval: () => {},
    fetch: async url => String(url).startsWith("/data/") ? { ok: true, json: async () => sea } : String(url).includes("ecmwf") ? { ok: false } : { ok: true, json: async () => forecastDoc }
  });
  assert.equal(typeof win.GFSWatchSeaEffect.slotActive, "function");
  const before = win.GFSWatchSeaEffect.slotActive(target, 3, 0.1); // nothing loaded yet
  for (let i = 0; i < 3; i++) { timers.splice(0).forEach(fn => fn()); await new Promise(resolve => setImmediate(resolve)); }
  return { api: win.GFSWatchSeaEffect, target, before, events };
}
{
  const ok = await slotApi();
  assert.equal(ok.before, false, "no data yet means not active");
  assert.equal(ok.api.slotActive(ok.target, 3, 0.1), true, "0.1 mm with cold land and northerly winds is active");
  assert.equal(ok.api.slotActive(ok.target, 3, 0.09), false, "below 0.1 mm is never active");
  assert.equal(ok.api.slotActive(ok.target, 15, 0.1), false, "land warmer than the sea is not active");
  assert.equal(ok.api.slotActive(ok.target, NaN, 0.1), false, "unknown land temperature is not active");
  assert.equal(ok.api.slotActive(new Date(Date.parse(ok.target) + 5 * 3600000).toISOString(), 3, 0.1), false, "no GFS step near the slot");
  assert.ok(ok.events.some(e => e.type === "sea-effect-data-updated"), "data updates are announced to the homepage");
  assert.equal((await slotApi({ wind850: 10 })).api.slotActive(ok.target, 3, 0.1), false, "weak 850 hPa wind");
  assert.equal((await slotApi({ wind10: 12, wind850: 21 })).api.slotActive(ok.target, 3, 0.1), true, "12 km/h at 10 m and 21 km/h at 850 hPa qualify for a slot");
  assert.equal((await slotApi({ wind10: 10 })).api.slotActive(ok.target, 3, 0.1), false, "10 m wind of 10 km/h is below the 11 km/h threshold");
  assert.equal((await slotApi({ direction10: 180 })).api.slotActive(ok.target, 3, 0.1), false, "southerly 10 m wind");
}

// The badge lives with the live station rain badges, not in the collapsed Uyarılar panel.
const html = fs.readFileSync("site/index.html", "utf8");
const brief = html.match(/<div class="rain-brief" id="rain-brief"[\s\S]*?<\/div>\s*<\/div>|<div class="rain-brief" id="rain-brief"[\s\S]*?id="rain-brief-heavy"[^>]*><\/div>\s*<\/div>/);
assert.ok(brief && brief[0].includes('id="sea-effect-precip-badge"'), "badge sits inside #rain-brief on the station card");
assert.ok(!/weather-alerts-sea-effect/.test(html), "the old Uyarılar sea row is gone");
console.log("Sea-effect badge: station-card placement passed.");

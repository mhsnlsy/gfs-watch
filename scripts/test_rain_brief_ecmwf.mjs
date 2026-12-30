// The homepage "kuru aralık / yağış bekleniyor" sentence must come from the ECMWF package and
// use the same TSİ clock as the ECMWF table (published valid time minus 3 h, shown as TSİ).
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const app = fs.readFileSync(new URL("../site/home-app.js", import.meta.url), "utf8");
const heavySrc = fs.readFileSync(new URL("../site/heavy-rain.js", import.meta.url), "utf8");
const clock = app.slice(app.indexOf("const meteoptCanonicalDateLabel"), app.indexOf("const symbolFor"));
const fmtDef = app.match(/const fmt=\(value,digits=1\)=>[^\n]+/)[0];
const start = app.indexOf("let latestRainForecastPoints=[]");
const end = app.indexOf("function attachStationHistoryTooltip");
assert.ok(start > 0 && end > start, "rain brief code must be present");
const ecmwfTableLabelSrc = fs.readFileSync(new URL("../site/ecmwf-app.js", import.meta.url), "utf8");
assert.ok(ecmwfTableLabelSrc.includes("rawDate.getTime()-3*3600000"), "ECMWF table still shifts valid time by -3 h");

function run(points, nowIso, seaEffect) {
  const nodes = {};
  const el = id => nodes[id] || (nodes[id] = { textContent: "", innerHTML: "", hidden: true, dataset: {} });
  const RealDate = Date, fixed = RealDate.parse(nowIso);
  class FakeDate extends RealDate {
    constructor(...a) { a.length ? super(...a) : super(fixed); }
    static now() { return fixed; }
  }
  const sandbox = { window: {}, $: el, Date: FakeDate, Intl, Number, Math, Array, Promise, document: {} };
  sandbox.window.addEventListener = () => {};
  if (seaEffect) sandbox.window.GFSWatchSeaEffect = seaEffect;
  vm.createContext(sandbox);
  vm.runInContext(heavySrc, sandbox);
  vm.runInContext(
    "const numeric=v=>typeof v==='number'&&Number.isFinite(v);\n" + fmtDef + "\n" + clock + "\n" +
    app.slice(start, end) + "\nthis.__api={ecmwfRainPoints,renderRainWindow,setLoaded(){ecmwfRainLoaded=true}};",
    sandbox
  );
  sandbox.__api.setLoaded();
  sandbox.__api.renderRainWindow(sandbox.__api.ecmwfRainPoints({ forecasts: points }));
  return { forecast: el("rain-brief-forecast"), heavy: el("rain-brief-heavy"), label: sandbox.window.__METEOPT_CANONICAL_DATE_LABEL };
}

const run0 = Date.parse("2026-12-06T12:00:00Z");
const step = (hour, mm, hours = 3) => ({
  forecast_hour: hour, valid_time_utc: new Date(run0 + hour * 3600000).toISOString(), temperature_2m_c: 4,
  precipitation_interval_mm: mm, precipitation_interval_hours: hours
});
// 06 Dec 22:10 on the TSİ wall clock. Rain through the interval ending Mon 00:00, dry until a
// 12:00-15:00 interval, then rain again.
const points = [];
for (let h = 3; h <= 60; h += 3) points.push(step(h, 0));
const set = (h, mm) => { points.find(p => p.forecast_hour === h).precipitation_interval_mm = mm; };
set(9, 0.5);   // valid 21:00 Sun... interval 18:00-21:00
set(12, 0.6);  // valid Mon 00:00, interval 21:00-00:00  -> active at 22:10
set(27, 1.0);  // valid Mon 15:00, interval 12:00-15:00  -> resumes 12:00

const out = run(points, "2026-12-06T19:10:00Z");
assert.equal(
  out.forecast.textContent,
  "MeteoPT ECMWF tahminine göre kuru aralık: Pazartesi · 03:00 TSİ–Pazartesi · 12:00 TSİ. Yağışın Pazartesi · 15:00 TSİ itibarıyla yeniden başlaması bekleniyor."
);
// Clock parity with the ECMWF table: same shift, same hour.
const tableDate = new Date(Date.parse("2026-12-07T03:00:00Z") - 3 * 3600000);
const tableHour = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Istanbul", hour: "2-digit", hourCycle: "h23" }).format(tableDate);
assert.equal(tableHour, "03");
assert.ok(out.forecast.textContent.includes("Pazartesi · " + tableHour + ":00 TSİ"));

// Sea-effect exception: a 0.1 mm slot is not "dry" when the sea-effect rule holds for it.
const withTrace = (rainy) => {
  const calls = [];
  return { calls, api: { slotActive: (valid, temp, mm) => { calls.push([valid, temp, mm]); return rainy(valid, temp, mm); } } };
};
const tail = points.map(p => ({ ...p }));
tail.find(p => p.forecast_hour === 15).precipitation_interval_mm = 0.1;  // Mon 03:00 slot
tail.find(p => p.forecast_hour === 18).precipitation_interval_mm = 0.1;  // Mon 06:00 slot
const noSea = withTrace(() => false);
assert.match(run(tail, "2026-12-06T19:10:00Z", noSea.api).forecast.textContent, /kuru aralık: Pazartesi · 03:00 TSİ–Pazartesi · 12:00 TSİ\./, "0.1 mm stays dry without the sea-effect rule");
const sea = withTrace(() => true);
assert.match(run(tail, "2026-12-06T19:10:00Z", sea.api).forecast.textContent, /kuru aralık: Pazartesi · 09:00 TSİ–Pazartesi · 12:00 TSİ\./, "0.1 mm slots covered by the sea-effect rule are not dry");
assert.deepEqual(sea.calls.map(c => c[2]).sort(), [0.1, 0.1], "only 0.1-0.19 mm slots are checked");
assert.equal(sea.calls[0][1], 4, "the slot's ECMWF 2 m temperature is passed to the rule");
assert.ok(sea.calls.every(c => /^2026-12-07T0[36]:00:00/.test(c[0])), "the slot's valid time is passed to the rule");
// Only the slot the rule accepts is kept: 03:00 yes, 06:00 no.
const partial = withTrace(valid => valid.startsWith("2026-12-07T03"));
assert.match(run(tail, "2026-12-06T19:10:00Z", partial.api).forecast.textContent, /kuru aralık: Pazartesi · 06:00 TSİ–Pazartesi · 12:00 TSİ\./);
// 0.2 mm and above never needs the rule.
const strong = withTrace(() => false);
const loud = points.map(p => ({ ...p })); loud.find(p => p.forecast_hour === 15).precipitation_interval_mm = 0.2;
assert.match(run(loud, "2026-12-06T19:10:00Z", strong.api).forecast.textContent, /kuru aralık: Pazartesi · 06:00 TSİ/);
assert.equal(strong.calls.length, 0);

// No rain active, next rain ahead.
const dry = [];
for (let h = 3; h <= 60; h += 3) dry.push(step(h, 0));
dry.find(p => p.forecast_hour === 27).precipitation_interval_mm = 1.0;
const ahead = run(dry, "2026-12-06T19:10:00Z");
assert.match(ahead.forecast.innerHTML, /^MeteoPT ECMWF tahminine göre yaklaşık \d+ saat içinde<br>\(Pazartesi · 15:00 TSİ\) yağış bekleniyor\.$/);

// Nothing coming.
const none = [];
for (let h = 3; h <= 60; h += 3) none.push(step(h, 0));
assert.equal(run(none, "2026-12-06T19:10:00Z").forecast.textContent, "MeteoPT ECMWF tahmininde mevcut zamandan sonra belirgin yağış görünmüyor.");

// Rain that never resumes.
const ends = [];
for (let h = 3; h <= 60; h += 3) ends.push(step(h, 0));
ends.find(p => p.forecast_hour === 12).precipitation_interval_mm = 0.6;
assert.match(run(ends, "2026-12-06T19:10:00Z").forecast.textContent, /^MeteoPT ECMWF tahminine göre Pazartesi · 03:00 TSİ itibarıyla yağış sona eriyor;/);

// Only 3 h steps warn: a 6 h step (after F144) never raises the heavy-rain badge, however wet.
assert.equal(run([step(150, 0, 6), step(156, 0, 6), step(162, 30, 6), step(168, 0, 6)], "2026-12-12T00:00:00Z").heavy.hidden, true);
assert.match(run([step(24, 0), step(27, 5.4), step(30, 0)], "2026-12-06T19:10:00Z").heavy.textContent, /5,4 mm \/ 3 saat \(5,25 mm ve üzeri\)/);
assert.equal(run([step(24, 0), step(27, 5.2), step(30, 0)], "2026-12-06T19:10:00Z").heavy.hidden, true);

// Next week's Saturday must not read as this Saturday: the date is added six or more days ahead.
{
  const far = [
    { forecast_hour: 96, valid_time_utc: "2027-01-02T12:00:00Z", temperature_2m_c: 8, precipitation_interval_mm: 0.2, precipitation_interval_hours: 3 },
    { forecast_hour: 264, valid_time_utc: "2027-01-09T12:00:00Z", temperature_2m_c: 8, precipitation_interval_mm: 13.2, precipitation_interval_hours: 6 }
  ];
  const farOut = run(far, "2026-12-30T06:30:00Z");
  assert.match(farOut.forecast.innerHTML, /\(Cumartesi · 12:00 TSİ\)/);
  assert.equal(farOut.heavy.hidden, true, "6 h step ten days ahead must not warn");
  assert.match(run(far.slice(1).concat({ ...far[1], valid_time_utc: "2027-01-09T18:00:00Z", forecast_hour: 270 }), "2026-12-30T06:30:00Z").forecast.innerHTML, /\(9 Ocak Cumartesi · 12:00 TSİ\)/);
}

// Table-row parity (screenshot case): every time in the sentence is a label of an ECMWF table row.
// Rain through F048 (with 0.1 mm sea-effect slots), dry F051-F060, F063 0.1 mm (rule false, still dry), rain F066.
const shot = [];
for (let h = 3; h <= 75; h += 3) shot.push(step(h, 0));
const put = (h, mm) => { shot.find(p => p.forecast_hour === h).precipitation_interval_mm = mm; };
[[12, 1.0], [15, 1.0], [18, 1.0], [21, 0.6], [24, 0.2], [27, 0.2], [30, 0.2], [33, 0.1], [36, 0.1], [39, 0.4], [42, 0.4], [45, 0.8], [48, 0.2], [63, 0.1], [66, 0.3], [69, 0.3], [72, 0.1]].forEach(([h, mm]) => put(h, mm));
const seaShot = { slotActive: (valid, temp, mm) => mm >= 0.1 && mm < 0.2 && /^2026-12-0(7T(21|00)|8T0)/.test(valid) ? Date.parse(valid) < run0 + 40 * 3600000 : false };
const shotOut = run(shot, "2026-12-06T20:20:00Z", seaShot).forecast.textContent;
const labelOf = h => new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", weekday: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const rowLabel = h => run(shot.map(p => ({ ...p, precipitation_interval_mm: p.forecast_hour === h ? 9 : 0 })), "2026-12-06T20:20:00Z").label(run0 + h * 3600000);
assert.equal(
  shotOut,
  "MeteoPT ECMWF tahminine göre kuru aralık: " + rowLabel(51) + "–" + rowLabel(63) + ". Yağışın " + rowLabel(66) + " itibarıyla yeniden başlaması bekleniyor.",
  "sentence uses ECMWF table row labels: first dry row, last dry row, first rainy row"
);

// Too little data.
assert.equal(run([], "2026-12-06T19:10:00Z").forecast.textContent, "MeteoPT ECMWF verisi yeterli değil; yağış zamanı hesaplanamıyor.");
assert.ok(!app.includes("MeteoPT GFS tahminine göre kuru aralık"), "GFS wording is gone from the homepage sentence");
console.log("Homepage rain sentence: ECMWF source and ECMWF-table TSİ clock passed.");

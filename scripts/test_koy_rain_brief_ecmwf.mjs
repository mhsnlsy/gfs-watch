// Köy rain sentence: ECMWF (Köy point) as source, ECMWF-table clock (valid UTC clock shown as TSİ).
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const src = fs.readFileSync(new URL("../site/koy.js", import.meta.url), "utf8");
const num = "const num=v=>v==null||v===\"\"||!Number.isFinite(Number(v))?null:Number(v);\n";
const a = src.indexOf("const tsEcmwfValid");
const b = src.indexOf("const dayKey=v=>");
assert.ok(a > 0 && b > a, "Köy ECMWF sentence helper must exist");
const ctx = { Intl, Date, Number, Array };
vm.createContext(ctx);
vm.runInContext(num + src.slice(a, b) + "\nthis.brief=koyEcmwfRainBrief;this.label=tsEcmwfValid;", ctx);

const run0 = Date.parse("2026-12-06T12:00:00Z");
const mk = (rain = {}) => {
  const pts = [];
  for (let h = 3; h <= 144; h += 3) pts.push({
    forecast_hour: h, valid_time_utc: new Date(run0 + h * 3600000).toISOString(),
    precipitation_6h_mm: rain[h] ?? 0, precipitation_interval_hours: 3
  });
  return { run_id_utc: "2026-12-06T12:00:00+00:00", forecast_6_hourly: pts };
};
const now = Date.parse("2026-12-06T19:10:00Z"); // 22:10 on the TSİ-labelled clock

// Same label as the Köy ECMWF table (en-GB, UTC clock + " TSİ").
const tableLabel = iso => {
  const d = new Date(iso);
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(d) +
    " " + new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", hour: "2-digit", hourCycle: "h23" }).format(d) + " TSİ";
};
assert.equal(ctx.label("2026-12-07T00:00:00Z"), tableLabel("2026-12-07T00:00:00Z"));

// No rain now: first rainy time (F27 -> 2026-12-07T15:00Z).
let text = ctx.brief(mk({ 27: 1.2 }), "none", now);
assert.equal(text, "MeteoPT ECMWF tahminine göre ilk yağışlı zaman: " + tableLabel("2026-12-07T15:00:00Z") + ".");
// Raining now: first dry time after the rain block (F27 rain, F30 dry).
text = ctx.brief(mk({ 12: 0.6, 15: 0.4 }), "rain", now);
assert.equal(text, "MeteoPT ECMWF tahminine göre ilk kuru zaman: " + tableLabel("2026-12-07T06:00:00Z") + ".");
// Rain never ends within horizon.
const all = {}; for (let h = 12; h <= 144; h += 3) all[h] = 1;
assert.equal(ctx.brief(mk(all), "rain", now), "MeteoPT ECMWF tahminine göre yağış tahmin süresinin sonuna kadar devam ediyor.");
// Nothing in the next 120 h.
assert.equal(ctx.brief(mk(), "none", now), "MeteoPT ECMWF tahmininde önümüzdeki 120 saatte anlamlı yağış görünmüyor.");
// Rain only beyond 120 h is ignored; steps already behind the labelled clock are ignored.
assert.equal(ctx.brief(mk({ 144: 5 }), "none", now), "MeteoPT ECMWF tahmininde önümüzdeki 120 saatte anlamlı yağış görünmüyor.");
assert.equal(ctx.brief(mk({ 6: 5 }), "none", now), "MeteoPT ECMWF tahmininde önümüzdeki 120 saatte anlamlı yağış görünmüyor.");
// Missing data / package not loaded yet.
assert.equal(ctx.brief(null, "none", now), "MeteoPT ECMWF tahmini bekleniyor.");
assert.equal(ctx.brief({ forecast_6_hourly: [] }, "none", now), "MeteoPT ECMWF verisi yeterli değil; yağış zamanı hesaplanamıyor.");
assert.ok(!/MeteoPT GFS tahminine göre ilk/.test(src), "GFS wording removed from the Köy sentence");

// Heavy warning on the Köy page: same ECMWF-only rule as the homepage (rain 5.25 mm / 3 h, snow 0.5 mm / 3 h = hafif, 5.25 mm / 3 h = kuvvetli).
{
  const wetBulbSrc = src.match(/function wetBulb\([^\n]+/)[0];
  const heavyCtx = { Intl, Date, Number, Array, window: {} };
  vm.createContext(heavyCtx);
  vm.runInContext(fs.readFileSync(new URL("../site/precipitation-type.js", import.meta.url), "utf8"), heavyCtx);
  vm.runInContext(fs.readFileSync(new URL("../site/heavy-rain.js", import.meta.url), "utf8"), heavyCtx);
  vm.runInContext(num + wetBulbSrc + "\n" + src.slice(a, b) + "\nthis.heavy=koyEcmwfHeavyBrief;", heavyCtx);
  const mkT = (rain, temp, rh) => {
    const doc = mk(rain);
    doc.forecast_6_hourly.forEach(p => { p.temperature_2m_c = temp; p.humidity_2m_percent = rh; });
    return doc;
  };
  assert.equal(heavyCtx.heavy(mkT({ 27: 5.2 }, 9, 80), now), "", "5.2 mm in 3 h is below 5.25");
  assert.match(heavyCtx.heavy(mkT({ 27: 5.4 }, 9, 80), now), /^Kuvvetli yağış uyarısı: Mon 7 Dec 15 TSİ itibarıyla 5,4 mm \/ 3 saat \(5,25 mm ve üzeri\) tahmin ediliyor\.$/);
  assert.match(heavyCtx.heavy(mkT({ 27: 0.5 }, 0.5, 92), now), /^Hafif kar uyarısı: /);
  assert.match(heavyCtx.heavy(mkT({ 27: 5.5 }, 0.5, 92), now), /^Kuvvetli kar uyarısı: /);
  assert.equal(heavyCtx.heavy(mkT({ 27: 0.4 }, 0.5, 92), now), "");
  assert.equal(heavyCtx.heavy(null, now), "");
}
console.log("Köy rain sentence: ECMWF source and ECMWF-table clock passed.");

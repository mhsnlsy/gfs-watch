import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const sandbox = { Intl, Math, Date, JSON, Array, Number, Object, console };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync("site/air-quality.js", "utf8"), sandbox);
const A = sandbox.IstanbulHavasiAirQuality;
assert.ok(A);

// Avrupa AQI bantları
assert.equal(A.aqiBand(0).key, "good");
assert.equal(A.aqiBand(20).key, "good");
assert.equal(A.aqiBand(21).key, "fair");
assert.equal(A.aqiBand(60).key, "moderate");
assert.equal(A.aqiBand(61).key, "poor");
assert.equal(A.aqiBand(100).key, "vpoor");
assert.equal(A.aqiBand(140).key, "xpoor");
assert.equal(A.aqiBand(null), null);

// US AQI bands used by the Windy-compatible station readouts.
assert.equal(A.usAqiBand(50).key, "good");
assert.equal(A.usAqiBand(75).key, "moderate");
assert.equal(A.usAqiBand(125).key, "unhealthy-sensitive");
assert.equal(A.usAqiBand(175).key, "unhealthy");
assert.equal(A.usAqiBand(250).key, "very-unhealthy");
assert.equal(A.usAqiBand(350).key, "hazardous");
assert.equal(A.usAqiBand(null), null);

assert.equal(A.pm25Band(0).key, "good");
assert.equal(A.pm25Band(9.0).key, "good");
assert.equal(A.pm25Band(9.1).key, "moderate");
assert.equal(A.pm25Band(35.4).key, "moderate");
assert.equal(A.pm25Band(35.5).key, "unhealthy-sensitive");
assert.equal(A.pm25Band(55.5).key, "unhealthy");
assert.equal(A.pm25Band(125.5).key, "very-unhealthy");
assert.equal(A.pm25Band(159.6).key, "very-unhealthy");
assert.equal(A.pm25Band(225.5).key, "hazardous");
assert.equal(A.pm25Band(null), null);
assert.equal(A.pm25Band(-1), null);


// Station PM2.5 must use the same current-hour CAMS timestep, not the 15-minute current field.
const pm25Hour = Date.UTC(2026, 11, 6, 9, 42);
const pm25HourlyDoc = { hourly: {
  time: [Date.UTC(2026, 11, 6, 8, 0) / 1000, Date.UTC(2026, 11, 6, 9, 0) / 1000],
  pm2_5: [8.2, 12.6]
} };
assert.deepEqual(JSON.parse(JSON.stringify(A.stationPM25ForHour(pm25HourlyDoc, pm25Hour))), {
  value: 12.6, timeMs: Date.UTC(2026, 11, 6, 9, 0)
});
assert.equal(A.stationPM25ForHour({ hourly: { time: [1], pm2_5: [20] } }, pm25Hour), null);
assert.equal(A.stationPM25ForHour({ hourly: { time: [Date.UTC(2026, 11, 6, 9, 0) / 1000], pm2_5: [0] } }, pm25Hour).value, null);
const currentPM25Doc = { current: { time: Date.UTC(2026, 11, 6, 9, 30) / 1000, pm2_5: 184.2 }, hourly: { time: [Date.UTC(2026, 11, 6, 9, 0) / 1000], pm2_5: [0] } };
assert.deepEqual(JSON.parse(JSON.stringify(A.stationPM25ForCurrent(currentPM25Doc, pm25Hour))), { value: 184.2, timeMs: Date.UTC(2026, 11, 6, 9, 30), source: "current" });
assert.equal(A.stationPM25ForCurrent({ current: { time: Date.UTC(2026, 11, 6, 9, 30) / 1000, pm2_5: 0 } }, pm25Hour).value, null);

const stationPM25Records = {
  besiktas: { current: { value: 4.4, time_ms: Date.UTC(2026, 11, 6, 9, 30) }, source: "FMI SILAM Europe" },
  eyupsultan: { current: { value: 184.2, time_ms: Date.UTC(2026, 11, 6, 9, 30) }, source: "FMI SILAM Europe" },
  sisli: { current: { value: 6.6, time_ms: Date.UTC(2026, 11, 6, 9, 30) }, source: "FMI SILAM Europe" }
};
assert.equal(A.stationPM25ForStation(stationPM25Records, "enka", pm25Hour).value, 4.4);
assert.equal(A.stationPM25ForStation(stationPM25Records, "eyupsultan", pm25Hour).value, 184.2);
assert.equal(A.stationPM25ForStation(stationPM25Records, "sisli", pm25Hour).value, 6.6);
assert.equal(A.stationPM25ForStation(stationPM25Records, "balkon", pm25Hour).value, 184.2);
assert.equal(A.stationPM25ForStation({ points: stationPM25Records }, "eyupsultan", pm25Hour).value, 184.2);
assert.equal(A.stationPM25ForStation({ points: { eyupsultan: { current: { value: 0, time_ms: Date.UTC(2026, 11, 6, 9, 30) } } } }, "eyupsultan", pm25Hour).value, 0);
assert.equal(A.stationPM25ForStation({ points: {} }, "eyupsultan", pm25Hour).value, null);
// UV bantları
assert.equal(A.uvBand(2.9).key, "low");
assert.equal(A.uvBand(3).key, "moderate");
assert.equal(A.uvBand(6.2).key, "high");
assert.equal(A.uvBand(9).key, "vhigh");
assert.equal(A.uvBand(12).key, "extreme");
assert.match(A.uvAdvice(1), /gerekmez/);
assert.match(A.aqiAdvice(A.aqiBand(70)), /azaltmak/);

// 2026-12-06 12:30 İstanbul = 09:30 UTC. Veri: dünden başlayan 96 saat.
const now = Date.UTC(2026, 11, 6, 9, 30);
const start = Date.UTC(2026, 11, 5, 21, 0) / 1000; // 2026-12-06 00:00 İstanbul
const time = Array.from({ length: 96 }, (_, i) => start - 86400 + i * 3600);
const idx = t => Math.round((t - start) / 3600); // 0 = bugün 00:00 yerel
const doc = { hourly: {
  time,
  european_aqi: time.map(t => (idx(t) === 20 ? 85 : 30)),
  pm2_5: time.map(() => 12.4), pm10: time.map(() => 30), dust: time.map(() => 80),
  uv_index: time.map(t => { const h = idx(t); return h >= 0 && h < 24 ? Math.max(0, 4 - Math.abs(h - 12) * 0.5) : 0; }),
} };
const r = A.analyze(doc, now);
assert.equal(r.now.aqi, 30);
assert.equal(r.now.ms, Date.UTC(2026, 11, 6, 9, 0));
assert.equal(r.ahead.length, 48);
assert.equal(r.aqiWorst.aqi, 85);
assert.equal(r.uvPeak.uv, 4);
assert.equal(r.uvPeak.ms, Date.UTC(2026, 11, 6, 9, 0), "UV tepesi bugünün (TSİ günü) en yüksek saati");
// Kart saatleri gerçek TSİ'dir (UTC+3): 09:00 UTC = 12:00.
assert.equal(A.clock(r.uvPeak.ms), "12:00");
assert.equal(A.clock(r.now.ms), "12:00");
// TSİ gece yarısından sonra (22:30 UTC = 01:30 TSİ) "bugün" yeni gündür.
const two = A.analyze({ hourly: { time, uv_index: time.map(t => (idx(t) === 12 ? 4 : idx(t) === 37 ? 2 : 0)) } }, now);
assert.equal(two.uvPeak.uv, 4);
assert.equal(two.uvPeakTomorrow.uv, 2);
assert.equal(A.clock(two.uvPeakTomorrow.ms), "13:00");
assert.equal(A.analyze({ hourly: { time } }, now).uvPeakTomorrow, null);
const late = A.analyze({ hourly: { time, uv_index: time.map(t => (idx(t) === 12 ? 4 : idx(t) === 36 ? 2 : 0)) } }, Date.UTC(2026, 11, 6, 22, 30));
assert.equal(late.uvPeak.uv, 2);
assert.equal(A.clock(late.uvPeak.ms), "12:00");
// Null alanlar ve boş yanıt çökmemeli.
assert.equal(A.analyze({}, now), null);
assert.equal(A.analyze({ hourly: { time: [1, 2] } }, now), null);
const sparse = A.analyze({ hourly: { time, european_aqi: time.map(() => null) } }, now);
assert.equal(sparse.now.aqi, null);
assert.equal(sparse.aqiWorst, null);
assert.equal(sparse.uvPeak, null);
console.log("Air quality tests passed: bands, advice, UV peak, 48h window, missing data.");


// The station badge keeps the PM2.5 label fixed; only the numeric value receives a band colour.
const stationBadgeMarkup = fs.readFileSync("site/air-quality.js", "utf8");
const stationBadgeCss = fs.readFileSync("site/home.css", "utf8");
assert.match(stationBadgeMarkup, /station-pm25-label/);
assert.match(stationBadgeMarkup, /station-pm25-value" data-level=/);
assert.match(stationBadgeCss, /\.station-pm25-label\{color:#b8d8df\}/);
assert.match(stationBadgeCss, /\.station-pm25-value\[data-level="very-unhealthy"\]\{color:#a855f7\}/);
assert.doesNotMatch(stationBadgeCss, /\.station-current-pm25\[data-level=/);

// Kart Open-Meteo CAMS'ten, istasyon PM2.5'i /api/air-quality'den (FMI SILAM) beslenmeli; adresler karışmasın.
async function loadCard(cardDoc) {
  const urls = [], stored = {};
  const node = () => ({ children: [], dataset: {}, textContent: "", innerHTML: "", title: "",
    appendChild(c) { this.children.push(c); }, setAttribute() {}, addEventListener() {} });
  const nodes = { "hava-kalitesi": node(), "air-quality-body": node(), "station-current-pm25": node() };
  const page = { Intl, Math, Date, JSON, Array, Number, Object, URLSearchParams, console, setTimeout() {},
    sessionStorage: { getItem: k => stored[k] || null, setItem: (k, v) => { stored[k] = v; } },
    document: { getElementById: id => nodes[id] || null, createElement: node, querySelector: () => null, addEventListener() {} },
    fetch: async url => { urls.push(String(url)); return { ok: true, json: async () =>
      String(url).startsWith("/api/air-quality") ? { ok: true, points: stationPM25Records } : cardDoc }; } };
  page.globalThis = page;
  vm.createContext(page);
  vm.runInContext(stationBadgeMarkup, page);
  await new Promise(resolve => setTimeout(resolve, 20));
  const flat = n => n.textContent + " " + n.children.map(flat).join(" ");
  return { urls, stored, text: flat(nodes["air-quality-body"]), badge: nodes["station-current-pm25"].innerHTML };
}
const hour0 = Math.floor(Date.now() / 3600000) * 3600 - 48 * 3600;
const live = Array.from({ length: 120 }, (_, i) => hour0 + i * 3600);
const good = await loadCard({ hourly: { time: live, european_aqi: live.map(() => 35), pm2_5: live.map(() => 12), pm10: live.map(() => 20), uv_index: live.map(() => 1), dust: live.map(() => 0) } });
assert.equal(good.urls.filter(u => u.startsWith("https://air-quality-api.open-meteo.com/v1/air-quality?")).length, 1);
assert.equal(good.urls.filter(u => u === "/api/air-quality").length, 1);
assert.match(good.text, /Makul/);
assert.match(good.text, /Bugünün tepesi: 1,0 \(Düşük\) · \d\d:00 \| Yarın: 1,0 \(Düşük\) · \d\d:00/);
assert.match(good.badge, /184,2/);
const bad = await loadCard({ ok: true, points: {} });
assert.match(bad.text, /yeniden denenecek/);
assert.ok(!Object.keys(bad.stored).some(k => k.startsWith("air-quality-v2")), "Geçersiz yanıt önbelleğe alınmamalı");
console.log("Air quality source tests passed.");

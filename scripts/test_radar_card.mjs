import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const sandbox = { Intl, Math, Date, JSON, Array, Number, Object, console, RegExp };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync("site/radar-card.js", "utf8"), sandbox);
const R = sandbox.IstanbulHavasiRadar;
assert.ok(R);

const index = {
  host: "https://tilecache.rainviewer.com",
  radar: {
    past: [{ time: 1000, path: "/v2/radar/aaa" }, { time: 400, path: "/v2/radar/bbb" }, { time: "x", path: "/v2/radar/bad" }, { time: 800, path: "https://evil.example/x" }],
    nowcast: [{ time: 1600, path: "/v2/radar/ccc" }],
  },
};
const list = R.frames(index);
assert.equal(JSON.stringify(list.map(f => f.path)), JSON.stringify(["/v2/radar/bbb", "/v2/radar/aaa", "/v2/radar/ccc"]), "sıralı, geçersiz kayıtlar ve yabancı yollar atılır");
assert.equal(list[0].time, 400000);
assert.equal(list[2].nowcast, true);
assert.equal(R.tileUrl(list[1]), "https://tilecache.rainviewer.com/v2/radar/aaa/256/{z}/{x}/{y}/2/1_1.png");
// Güvenilmeyen host reddedilir.
assert.equal(R.frames({ host: "http://evil.example", radar: { past: [{ time: 1, path: "/v2/radar/a" }] } })[0].host, "https://tilecache.rainviewer.com");
assert.equal(R.frames(null).length, 0);
assert.equal(R.frames({}).length, 0);
assert.equal(R.frames({ radar: {} }).length, 0);

const now = Date.UTC(2026, 11, 6, 9, 30); // 12:30 İstanbul
const mk = (minutes, nowcast) => ({ time: now + minutes * 60000, nowcast });
assert.equal(R.label(mk(-1, false), now), "12:29 · şimdi");
assert.equal(R.label(mk(-30, false), now), "12:00 · 30 dk önce");
assert.equal(R.label(mk(20, true), now), "12:50 · tahmin (+20 dk)");
assert.equal(R.staleMinutes([mk(-50, false), mk(-40, false), mk(10, true)], now), 40);
assert.equal(R.staleMinutes([mk(10, true)], now), null);
console.log("Radar card tests passed: frame parsing, host/path validation, tile url, labels, staleness.");

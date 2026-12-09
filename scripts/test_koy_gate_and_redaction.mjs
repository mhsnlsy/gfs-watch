import assert from "node:assert/strict";
import vm from "node:vm";
import { createKoyRedactor, redactKoyResponse } from "../shared/koy-redact.js";
import { applyKoyCoordinates, readKoyCoordinates } from "../shared/koy-config.js";
import { webWorkerSource } from "./lib/load-web-worker.mjs";
import koyWorker from "../koy-gfs-worker/src/index.js";

// Sahte test değerleri: gerçek Köy koordinatı depoda tutulmaz.
const LAT = "40.123456", LON = "39.654321";
const env = { KOY_LATITUDE: LAT, KOY_LONGITUDE: LON };

// --- yapılandırma ---
assert.deepEqual(readKoyCoordinates(env), { latitude: 40.123456, longitude: 39.654321 });
assert.equal(readKoyCoordinates({}), null);
assert.equal(readKoyCoordinates({ KOY_LATITUDE: "", KOY_LONGITUDE: "" }), null, "boş secret geçersizdir");
assert.equal(readKoyCoordinates({ KOY_LATITUDE: "abc", KOY_LONGITUDE: "1" }), null);
assert.equal(readKoyCoordinates({ KOY_LATITUDE: "91", KOY_LONGITUDE: "1" }), null);
const target = { latitude: null, longitude: null, surfacePoint: [null, null], upperPoint: [null, null] };
assert.equal(applyKoyCoordinates({}, target), false);
assert.equal(target.latitude, null);
assert.equal(applyKoyCoordinates(env, target), true);
assert.deepEqual(target.surfacePoint, [40.123456, 39.654321]);

// --- redaksiyon: JSON ---
const redactor = createKoyRedactor(env);
assert.ok(redactor);
assert.equal(createKoyRedactor({}), null);
const doc = {
  location: { key: "koy", latitude: 40.123456, longitude: 39.654321 },
  istanbul: { latitude: 41.090884, longitude: 28.943407 },
  source_url: "https://www.meteopt.com/modelos/gfs?lat=40.123456&lon=39.654321",
  surfacePoint: [40.1235, 39.6543],
  coordinate: { lat: 40.12346, lon: 39.65432 },
  label: "Nokta 40.123456°N, 39.654321°E ve 40,123456",
  temperature_2m_c: [40.1, 39.7, 12.5],
  derived: 40.12346,
};
const cleaned = JSON.parse(redactor.redactJson(JSON.stringify(doc)));
const { derived, ...withoutDerived } = cleaned;
const flat = JSON.stringify(withoutDerived);
assert.ok(!flat.includes("40.1234") && !flat.includes("39.6543") && !flat.includes("40,1234"), flat);
assert.equal(cleaned.location.latitude, null);
assert.equal(cleaned.location.key, "koy");
assert.equal(cleaned.istanbul.latitude, 41.090884, "İstanbul koordinatı dokunulmaz");
assert.deepEqual(cleaned.surfacePoint, [null, null]);
assert.deepEqual(cleaned.temperature_2m_c, [40.1, 39.7, 12.5], "veri dizilerine dokunulmaz");
assert.equal(derived, 40.12346, "koordinat anahtarı olmayan yakın sayı korunur (tam eşleşme değilse)");

// Virgülle ayrılan diziler, iç içe diziler ve JSON içindeki JSON metni
const tricky = {
  grid: [[1, 40.123456, 39.654321], [2, 40.123456, 39.654321]],
  flat: "[1,40.123456,39.654321]",
  inner: JSON.stringify({ location: { latitude: 40.123456, longitude: 39.654321 } }),
  series: [12.5, 40.123456, 3],
};
const trickyClean = redactor.redactJson(JSON.stringify(tricky));
assert.ok(!trickyClean.includes("40.1234") && !trickyClean.includes("39.6543"), trickyClean);
const trickyResponse = await redactKoyResponse(new Response('{"a":[1,40.123456,39.654321]}', { headers: { "Content-Type": "application/json" } }), env);
assert.ok(!(await trickyResponse.text()).includes("40.1234"));

// --- redaksiyon: metin / SVG ---
const svg = '<svg><text>40.123456°N, 39.654321°E</text><text>40.123°N</text><path d="M40.5 39.7"/></svg>';
const cleanSvg = redactor.redactText(svg);
assert.ok(!cleanSvg.includes("40.123") && !cleanSvg.includes("39.654"), cleanSvg);
assert.ok(cleanSvg.includes('d="M40.5 39.7"'), "yol verisi korunur");

// --- redaksiyon: Response ---
const { derived: _ignored, ...docNoDerived } = doc;
const jsonResponse = await redactKoyResponse(new Response(JSON.stringify(docNoDerived), {
  status: 200, headers: { "Content-Type": "application/json", "Content-Length": "999", "Content-Encoding": "gzip" },
}), env);
assert.ok(!(await jsonResponse.text()).includes("40.1234"));
assert.equal(jsonResponse.headers.get("content-length"), null);
const png = new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "image/png" } });
assert.equal(await redactKoyResponse(png, env), png, "ikili yanıt olduğu gibi döner");
const untouched = new Response(JSON.stringify(docNoDerived), { headers: { "Content-Type": "application/json" } });
assert.equal(await redactKoyResponse(untouched, {}), untouched, "secret yoksa yanıt değişmez");

// --- Köy Worker: koordinat secret'ı yoksa 503 ---
const unconfigured = await koyWorker.fetch(new Request("https://example.test/api/health"), {});
assert.equal(unconfigured.status, 503);
assert.equal((await unconfigured.json()).error, "koy_location_not_configured");

// --- Web Worker: kapı, enjeksiyon, redaksiyon ---
const koyHtml = '<html><body><section id="kar-penceresi" data-latitude="__KOY_LATITUDE__" data-longitude="__KOY_LONGITUDE__"></section>' +
  '<div data-coordinates="__KOY_COORDS_TEXT__"></div></body></html>';
const assets = {
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/koy.html" || path === "/koy") return new Response(koyHtml, { headers: { "Content-Type": "text/html; charset=utf-8" } });
    if (path === "/data/leak.json") return new Response(JSON.stringify({ location: { latitude: 40.123456, longitude: 39.654321 } }), { headers: { "Content-Type": "application/json" } });
    return new Response(koyHtml, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  },
};
const sandbox = { URL, Request, Response, Headers, TextEncoder, Uint8Array, Date, JSON, console, setTimeout, clearTimeout, crypto: globalThis.crypto,
  HTMLRewriter: class { on() { return this; } transform(r) { return r; } } };
vm.runInNewContext(webWorkerSource(), sandbox);
const worker = sandbox.__worker;
const webEnv = { ...env, KOY_KEY: "test-key", ASSETS: assets };
const get = (url, headers = {}, e = webEnv) => worker.fetch(new Request(url, { headers, redirect: "manual" }), e);

let response = await get("https://istanbulunhavasi.com/koy");
assert.equal(response.status, 404);
assert.ok(!(await response.text()).includes("40.1234"));

response = await get("https://istanbulunhavasi.com/koy?k=wrong");
assert.equal(response.status, 404);

response = await get("https://istanbulunhavasi.com/koy?k=test-key");
assert.equal(response.status, 302);
assert.equal(response.headers.get("location"), "/koy");
const cookie = response.headers.get("set-cookie").split(";")[0];
assert.match(response.headers.get("set-cookie"), /HttpOnly/);
assert.match(response.headers.get("set-cookie"), /Max-Age=630720000/, "çerez 20 yıl");

response = await get("https://istanbulunhavasi.com/koy", { Cookie: cookie });
assert.equal(response.status, 200);
const page = await response.text();
assert.ok(page.includes('data-latitude="40.123456"') && page.includes('data-longitude="39.654321"'), "yetkili sayfaya koordinat yazılır");
assert.ok(page.includes('data-coordinates="40.123456°N, 39.654321°E"'));
assert.ok(!page.includes("__KOY_"), "yer tutucu kalmaz");
assert.match(response.headers.get("cache-control"), /no-store/);
assert.match(response.headers.get("set-cookie") || "", /koy_access=/, "çerez her ziyarette yenilenir");

response = await get("https://istanbulunhavasi.com/koy.html", { Cookie: "koy_access=" + "a".repeat(64) });
assert.equal(response.status, 404);

// Çerezsiz hiçbir yanıt koordinat taşımaz; herkese açık JSON'dan silinir.
response = await get("https://istanbulunhavasi.com/data/leak.json");
const leaked = await response.text();
assert.ok(!leaked.includes("40.1234") && !leaked.includes("39.6543"), leaked);

// Kapı kapalıyken (KOY_KEY yok) sayfaya koordinat yazılmaz.
response = await get("https://istanbulunhavasi.com/koy", {}, { ...webEnv, KOY_KEY: undefined });
const openPage = await response.text();
assert.ok(!openPage.includes("40.1234") && openPage.includes("__KOY_LATITUDE__"));

// Koordinat secret'ları yoksa sayfa açılır ama koordinat yazılmaz (yer tutucu kalır).
response = await get("https://istanbulunhavasi.com/koy", { Cookie: cookie }, { KOY_KEY: "test-key", ASSETS: assets });
assert.equal(response.status, 200);
assert.ok((await response.text()).includes("__KOY_LATITUDE__"));

// Anahtar değişince eski çerez geçersiz olur.
response = await get("https://istanbulunhavasi.com/koy", { Cookie: cookie }, { ...webEnv, KOY_KEY: "rotated-key" });
assert.equal(response.status, 404);

console.log("Köy kapısı, koordinat enjeksiyonu ve redaksiyon testleri geçti.");

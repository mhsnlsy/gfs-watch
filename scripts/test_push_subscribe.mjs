import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { allowedOrigins, isAllowedOrigin } from "../push-worker/src/origins.js";

// Site tarafı
const sandbox = { Math, Number, Array, Object, Uint8Array, URL, String, atob: s => Buffer.from(s, "base64").toString("binary"), console };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync("site/push-subscribe.js", "utf8"), sandbox);
const P = sandbox.IstanbulHavasiPushSubscribe;
assert.ok(P);
assert.equal(P.apiBase({ apiBaseUrl: "https://gfs-watch-push.muhsin-ulusoy.workers.dev" }), "https://gfs-watch-push.muhsin-ulusoy.workers.dev");
assert.equal(P.apiBase({ apiBaseUrl: "https://example.com/api/" }), "https://example.com/api");
assert.equal(P.apiBase({ apiBaseUrl: "" }), null);
assert.equal(P.apiBase({ apiBaseUrl: "http://example.com" }), null);
assert.equal(P.apiBase({ apiBaseUrl: "https://example.com?x=1" }), null);
assert.equal(P.apiBase(null), null);
assert.equal(P.apiBase({ apiBaseUrl: "not a url" }), null);
// base64url → bayt (65 baytlık P-256 anahtarı gibi)
const bytes = P.urlBase64ToBytes("AQID-_8");
assert.equal(bytes.length, 5);
assert.equal(bytes[0], 1); assert.equal(bytes[3], 251); assert.equal(bytes[4], 255);
// Arayüz durumları
const base = { hasApi: true, supported: true, ios: false, standalone: false, permission: "default", subscribed: false };
assert.equal(P.uiState({ ...base, hasApi: false }), "hidden");
assert.equal(P.uiState(base), "off");
assert.equal(P.uiState({ ...base, subscribed: true, permission: "granted" }), "on");
assert.equal(P.uiState({ ...base, permission: "denied" }), "denied");
assert.equal(P.uiState({ ...base, supported: false, ios: true }), "ios-install");
assert.equal(P.uiState({ ...base, supported: false, ios: true, standalone: true }), "unsupported");
assert.equal(P.uiState({ ...base, supported: false }), "unsupported");

// Worker tarafı: kaynak izinleri
assert.ok(isAllowedOrigin("https://istanbulunhavasi.com", {}));
assert.ok(isAllowedOrigin("https://gfs-watch-web.muhsin-ulusoy.workers.dev", { ALLOWED_ORIGIN: "https://gfs-watch-web.muhsin-ulusoy.workers.dev" }));
assert.ok(!isAllowedOrigin("https://evil.example", {}));
assert.ok(!isAllowedOrigin("https://istanbulunhavasi.com.evil.example", {}));
assert.ok(!isAllowedOrigin("http://istanbulunhavasi.com", {}));
assert.ok(!isAllowedOrigin(null, {}));
assert.ok(isAllowedOrigin("https://extra.example", { ALLOWED_ORIGIN: "https://extra.example/, junk" }));
assert.ok(allowedOrigins({ ALLOWED_ORIGIN: "junk" }).includes("https://istanbulunhavasi.com"), "geçersiz yapılandırma varsayılanlara düşer");
console.log("Push subscribe tests passed: api url, VAPID key decode, UI states, origin allow-list.");

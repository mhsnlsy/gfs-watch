import assert from "node:assert/strict";
import { parseGnssProbePayload, ingestGnssProbe, getGnssProbes, GNSS_PROBE_MAX_BYTES } from "../station-worker/src/gnss-probe.js";

const now = Date.parse("2026-12-12T08:00:00.000Z");
const verdict = {
  raw: "yes", carrier_phase_l1: "no", dual_frequency: "no", carrier_phase_l5: "no",
  continuous: "yes", ionosphere: "no", water_vapor: "no", lines: ["Ham ölçüm: var.", "L1 taşıyıcı faz: yok."]
};
const good = { app_version: "1.5.0", device: { model: "SM-G990B" }, epochs: 300, verdict };

// ---- Gövde doğrulama ----
let r = parseGnssProbePayload(JSON.stringify(good), now);
assert.equal(r.record.device_model, "SM-G990B");
assert.equal(r.record.app_version, "1.5.0");
assert.equal(r.record.received_at_utc, new Date(now).toISOString());
assert.deepEqual(JSON.parse(r.record.payload_json), good);
for (const bad of ["", "x", "[]", "null", JSON.stringify({}), JSON.stringify({ verdict: { ...verdict, raw: "maybe" } }),
  JSON.stringify({ verdict: { ...verdict, lines: [1] } })]) {
  assert.ok(parseGnssProbePayload(bad, now).error, "should reject " + bad);
}
assert.ok(parseGnssProbePayload(JSON.stringify({ ...good, pad: "x".repeat(GNSS_PROBE_MAX_BYTES) }), now).error);

// ---- Kayıt ve okuma (sahte D1) ----
const rows = [];
const db = {
  prepare(sql) {
    return {
      bind(...args) {
        return {
          async run() {
            if (sql.startsWith("INSERT")) rows.push({ id: rows.length + 1, received_at_utc: args[0], device_model: args[1], app_version: args[2], payload_json: args[3] });
            return {};
          },
          async all() {
            return { results: [...rows].sort((a, b) => b.id - a.id).slice(0, args[0]) };
          }
        };
      }
    };
  }
};
const env = { INDOOR_INGEST_TOKEN: "secret", STATIONS_DB: db };
const req = (token, body) => new Request("https://x.dev/api/gnss/probe", {
  method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body
});
let res = await ingestGnssProbe(env, req("wrong", JSON.stringify(good)));
assert.equal(res.status, 401);
res = await ingestGnssProbe(env, req("secret", "{bad"));
assert.equal(res.status, 400);
res = await ingestGnssProbe(env, req("secret", JSON.stringify(good)));
assert.equal(res.status, 200);
assert.equal((await ingestGnssProbe({}, req("secret", "{}"))).status, 503);
const list = await getGnssProbes(env, 5);
assert.equal(list.length, 1);
assert.equal(list[0].probe.verdict.dual_frequency, "no");
assert.deepEqual(await getGnssProbes({}, 5), []);

console.log("gnss probe tests ok");

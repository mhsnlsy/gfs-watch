import assert from "node:assert/strict";
import {
  buildSstDocument,
  refreshSst,
  sstRequestUrl,
  SST_POINTS,
  SST_CRON,
} from "../radar-worker/src/sea-temperature.js";

const now = new Date("2026-12-18T12:00:00.123Z");
const answer = (value, time = "2026-12-18T12:00") => ({
  current: { time, sea_surface_temperature: value },
});
const payload = [answer(14.0), answer(14.4), answer(null), answer(99)];

const doc = buildSstDocument(payload, now);
assert.equal(doc.schema, "istanbul-north-sst.v1");
assert.equal(doc.average_c, 14.2);
assert.equal(doc.points.length, 2);
assert.equal(doc.updated_at_utc, "2026-12-18T12:00:00Z");
assert.equal(doc.points[0].name, SST_POINTS[0].name);

assert.throws(
  () => buildSstDocument([answer(14.0), answer(null), answer(null), answer(null)], now),
  /only 1 usable sea points/,
  "fewer than two valid points must not produce an average",
);
assert.throws(
  () => buildSstDocument([answer(14.0, "2026-12-10T00:00")] , now),
  /expected 4 marine locations/,
  "partial provider response must be rejected",
);
assert.throws(
  () => buildSstDocument([answer(14.0, "2026-12-10T00:00"), answer(14.2, "2026-12-10T00:00"), answer(14.1, "2026-12-10T00:00"), answer(14.3, "2026-12-10T00:00")], now),
  /only 0 usable sea points/,
  "stale provider values must be rejected",
);

const url = new URL(sstRequestUrl());
assert.equal(url.origin + url.pathname, "https://marine-api.open-meteo.com/v1/marine");
assert.equal(url.searchParams.get("current"), "sea_surface_temperature");
assert.equal(url.searchParams.get("cell_selection"), "sea");
assert.equal(url.searchParams.get("timezone"), "GMT");
assert.equal(url.searchParams.get("latitude").split(",").length, 4);
assert.equal(SST_CRON, "17 4,16 * * *");

let stored = null;
const env = {
  LIVE_ARCHIVE: {
    async put(key, value, options) { stored = { key, value, options }; },
  },
};
const result = await refreshSst(env, now, async () => Response.json(payload));
assert.equal(result.status, "published");
assert.equal(stored.key, "data/istanbul-north-sst.json");
assert.equal(JSON.parse(stored.value).average_c, 14.2);
assert.equal(stored.options.customMetadata.source, "Open-Meteo-Marine-API");

await assert.rejects(
  () => refreshSst({}, now, async () => Response.json(payload)),
  /LIVE_ARCHIVE R2 binding is unavailable/,
);

console.log("Sea temperature Worker: source request, four-point QC, stale rejection, average and R2 publication passed.");

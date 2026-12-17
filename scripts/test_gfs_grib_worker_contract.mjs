import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { validatePressurePayload } from "../gfs-grib-worker/src/validation.mjs";

const baselinePath = new URL("../site/data/gfs-pressure-centers.json", import.meta.url);
const baseline = JSON.parse(await readFile(baselinePath, "utf8"));
const validated = validatePressurePayload(baseline, baseline.cycle_utc);

assert.equal(validated.forecast_steps.length, 21);
assert.equal(validated.forecast_steps[0].forecast_hour, 0);
assert.equal(validated.forecast_steps.at(-1).forecast_hour, 120);
assert.equal(validated.detector_version, "2026-12-08-v15-cyclone-pressure-ceiling");
assert.equal(validated.tracking_version, "2026-11-25-track-v3");

const incomplete = {
  ...baseline,
  forecast_steps: baseline.forecast_steps.slice(0, -1),
};
assert.throws(
  () => validatePressurePayload(incomplete, baseline.cycle_utc),
  /exactly 21 six-hour steps/,
);

const wrongVersion = {
  ...baseline,
  detector_version: "stale-detector",
};
assert.throws(
  () => validatePressurePayload(wrongVersion, baseline.cycle_utc),
  /reviewed production version/,
);

console.log(
  "GRIB2 output contract OK:",
  validated.cycle_utc,
  "|",
  validated.forecast_steps.length,
  "forecast steps |",
  validated.tracks.length,
  "tracks",
);

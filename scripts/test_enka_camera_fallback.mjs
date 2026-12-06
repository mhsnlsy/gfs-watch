import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  cameraConsistencyProblem,
  knotsToKmh,
  observationFromCameraReading,
  parseCameraOverlayText,
  recognizeCameraOverlay,
  shouldUseCameraFallback
} from "../station-worker/src/enka-camera.js";

assert.equal(knotsToKmh(1.7), 3.1);
assert.equal(knotsToKmh(0), 0);
assert.equal(knotsToKmh(10), 18.5);

assert.equal(shouldUseCameraFallback(null), true);
assert.equal(shouldUseCameraFallback({
  is_stale: true,
  status: "stale",
  temperature_2m_c: 11.2,
  observed_at_utc: "2026-11-10T22:55:00.000Z",
  age_minutes: 343
}), true);
assert.equal(shouldUseCameraFallback({
  is_stale: false,
  status: "live",
  temperature_2m_c: 12,
  observed_at_utc: "2026-11-11T04:30:00.000Z",
  age_minutes: 4
}), false);
assert.equal(shouldUseCameraFallback({
  is_stale: false,
  status: "live",
  temperature_2m_c: null,
  observed_at_utc: "2026-11-11T04:30:00.000Z",
  age_minutes: 2
}), true);

const parsed = parseCameraOverlayText(
  ["11.22S", "86?", "1019.3?9?", "1.7?SSW", "0.0 mm"],
  "11-11-202607:36:20"
);
assert.equal(parsed.temperature_c, 11.2);
assert.equal(parsed.humidity_percent, 86);
assert.equal(parsed.pressure_hpa, 1019.3);
assert.equal(parsed.wind_knots, 1.7);
assert.equal(parsed.wind_direction_cardinal, "SSW");
assert.equal(parsed.observed_at_utc, "2026-11-11T04:36:20.000Z");
assert.equal("precipitation_daily_mm" in parsed, false);

const observation = observationFromCameraReading(parsed, 20, Date.parse("2026-11-11T04:38:00.000Z"));
assert.equal(observation.observation_method, "enka-camera-overlay");
assert.equal(observation.source, "ENKA · OCR");
assert.equal(observation.is_stale, false);
assert.equal(observation.status, "live");
assert.equal(observation.wind_speed_10m_kmh, 3.1);
assert.equal(observation.temperature_2m_c, 11.2);
assert.equal(observation.precipitation_1h_mm, null);
assert.equal(observation.precipitation_daily_mm, null);
assert.equal(observation.precipitation_source, null);
assert.equal(observation.wet_bulb_c, 9.7);
assert.equal("dew_point_c" in observation, false);
assert.ok(observation.feels_like_c != null);

const staleCamera = observationFromCameraReading(parsed, 20, Date.parse("2026-11-11T06:00:00.000Z"));
assert.equal(staleCamera.is_stale, true);

const jpeg = readFileSync(new URL("./fixtures/enka-camera-overlay.jpg", import.meta.url));
const recognized = recognizeCameraOverlay(jpeg);
assert.equal(recognized.temperature_c, 11.2);
assert.equal(recognized.humidity_percent, 86);
assert.equal(recognized.pressure_hpa, 1019.3);
assert.equal(recognized.wind_knots, 1.7);
assert.equal(recognized.wind_direction_cardinal, "SSW");
assert.equal(recognized.observed_at_utc, "2026-11-11T04:36:20.000Z");
assert.equal(recognized.precipitation_daily_mm, undefined);

console.log(JSON.stringify({
  ok: true,
  temperature_c: recognized.temperature_c,
  wind_kmh: knotsToKmh(recognized.wind_knots),
  observed_at_utc: recognized.observed_at_utc
}));

// OCR sanity check against the last WeatherLink observation (2026-12-06 incident:
// OCR returned 9.6 C / 59 % while WeatherLink said 3.1 C / 87 %).
const weatherlinkRef = {
  observed_at_utc: "2026-12-06T17:50:00.000Z",
  temperature_2m_c: 3.1,
  humidity_percent: 87,
  station_pressure_hpa: 1029.7
};
const cam = (over) => ({
  observed_at_utc: "2026-12-06T18:08:00.000Z",
  temperature_2m_c: 3.0,
  humidity_percent: 87,
  station_pressure_hpa: 1029.7,
  ...over
});
assert.equal(cameraConsistencyProblem(cam({}), weatherlinkRef), null);
assert.equal(cameraConsistencyProblem(cam({}), null), null);
assert.match(cameraConsistencyProblem(cam({ temperature_2m_c: 9.6, humidity_percent: 59 }), weatherlinkRef), /tutarsız/);
assert.match(cameraConsistencyProblem(cam({ humidity_percent: 59 }), weatherlinkRef), /nem/);
assert.match(cameraConsistencyProblem(cam({ station_pressure_hpa: 1002.7 }), weatherlinkRef), /basınç/);
assert.match(cameraConsistencyProblem(cam({ observed_at_utc: "2026-12-06T17:40:00.000Z" }), weatherlinkRef), /yeni değil/);
assert.match(cameraConsistencyProblem(cam({ temperature_2m_c: 99 }), null), /aralık dışı/);
// A long WeatherLink outage widens the tolerance so a genuine camera reading is still accepted.
assert.equal(cameraConsistencyProblem(cam({ observed_at_utc: "2026-12-06T22:50:00.000Z", temperature_2m_c: 7.0, humidity_percent: 75 }), weatherlinkRef), null);
console.log("ENKA camera consistency checks passed");

// OCR consensus voting.
assert.equal(recognized.ocr_engine, "pixel");
assert.ok(recognized.ocr_agreement >= 2, "fixture should be read consistently by several threshold/region votes");
assert.equal(recognized.ocr_runner_up, 0);
const voted = (over) => cam({ ocr_engine: "pixel", ocr_agreement: 3, ocr_runner_up: 0, ...over });
assert.equal(cameraConsistencyProblem(voted({}), null), null);
assert.match(cameraConsistencyProblem(voted({ ocr_agreement: 1 }), null), /tek bir OCR/);
assert.equal(cameraConsistencyProblem(voted({ ocr_agreement: 1 }), weatherlinkRef), null);
assert.match(cameraConsistencyProblem(voted({ ocr_agreement: 2, ocr_runner_up: 2 }), weatherlinkRef), /belirsiz/);
assert.match(cameraConsistencyProblem(voted({ ocr_engine: "ai", ocr_agreement: 1 }), null), /AI-OCR/);
assert.equal(cameraConsistencyProblem(voted({ ocr_engine: "ai", ocr_agreement: 1 }), weatherlinkRef), null);
console.log("ENKA OCR consensus checks passed");

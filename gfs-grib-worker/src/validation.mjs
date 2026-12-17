const DETECTOR_EXPECTED_RADIUS_KM = 1500;
const EXPECTED_DETECTOR_VERSION = "2026-12-08-v15-cyclone-pressure-ceiling";
const EXPECTED_TRACKING_VERSION = "2026-11-25-track-v3";
const REQUIRED_FORECAST_HOURS = Array.from({ length: 21 }, (_, index) => index * 6);

export function validatePressurePayload(payload, expectedCycle) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("container returned a non-object JSON payload");
  }
  if (payload.status !== "ok") throw new Error("container payload status is not ok");
  if (payload.cycle_utc !== expectedCycle) throw new Error("container returned a different GFS cycle");
  if (payload.detector_version !== EXPECTED_DETECTOR_VERSION) {
    throw new Error("detector version does not match the reviewed production version");
  }
  if (payload.tracking_version !== EXPECTED_TRACKING_VERSION) {
    throw new Error("tracking version does not match the reviewed production version");
  }
  if (payload.analysis?.center_latitude !== 41.014 ||
      payload.analysis?.center_longitude !== 28.95 ||
      payload.analysis?.radius_km !== DETECTOR_EXPECTED_RADIUS_KM ||
      payload.analysis?.diameter_km !== 3000 ||
      !Array.isArray(payload.analysis?.centers)) {
    throw new Error("pressure-analysis geometry or f000 centers do not match the production contract");
  }
  if (payload.analysis?.thresholds?.low_hpa !== 1013 ||
      payload.analysis?.thresholds?.high_hpa !== 1023) {
    throw new Error("pressure thresholds do not match the production contract");
  }
  if (payload.regional_audit?.wind_detection_10m?.method !==
      "relative_vorticity_plus_counter_clockwise_flow_and_mslp_depression") {
    throw new Error("10 m wind-vorticity audit is missing or incompatible");
  }
  if (!payload.diagnostic_windy_target?.nearest_grid ||
      !payload.regional_audit?.regional_minimum) {
    throw new Error("required regional diagnostics are missing");
  }
  if (!Array.isArray(payload.forecast_steps) ||
      payload.forecast_steps.length !== REQUIRED_FORECAST_HOURS.length) {
    throw new Error("forecast must contain exactly 21 six-hour steps from f000 to f120");
  }

  const cycleMs = Date.parse(expectedCycle);
  if (!Number.isFinite(cycleMs)) throw new Error("expected GFS cycle timestamp is invalid");

  for (let index = 0; index < REQUIRED_FORECAST_HOURS.length; index += 1) {
    const lead = REQUIRED_FORECAST_HOURS[index];
    const point = payload.forecast_steps[index];
    const expectedValidTime = new Date(cycleMs + lead * 60 * 60 * 1000)
      .toISOString()
      .replace(".000Z", "Z");

    if (Number(point?.forecast_hour) !== lead ||
        point?.valid_time_utc !== expectedValidTime) {
      throw new Error("forecast step sequence or valid time is incomplete/out of order");
    }
    if (!Array.isArray(point?.centers) ||
        !point?.diagnostic_windy_target?.nearest_grid ||
        !point?.regional_audit?.regional_minimum) {
      throw new Error("forecast step " + lead + " is missing required diagnostics");
    }
  }

  if (!Array.isArray(payload.tracks)) {
    throw new Error("cyclone tracks are missing");
  }
  const seenTrackIds = new Set();
  const seenCenters = new Set();
  for (const track of payload.tracks) {
    if (!track || !track.id || seenTrackIds.has(track.id) ||
        !Array.isArray(track.points) || track.points.length === 0) {
      throw new Error("cyclone track identity or points are invalid");
    }
    seenTrackIds.add(track.id);

    for (let index = 0; index < track.points.length; index += 1) {
      const point = track.points[index];
      if (point?.latitude == null || point?.longitude == null || point?.pressure_hpa == null) {
        throw new Error("cyclone track contains a missing coordinate or pressure");
      }
      const hour = Number(point.forecast_hour);
      const latitude = Number(point.latitude);
      const longitude = Number(point.longitude);
      const pressure = Number(point.pressure_hpa);
      if (!point.lifecycle || !Number.isFinite(hour) ||
          !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
          !Number.isFinite(pressure)) {
        throw new Error("cyclone track contains an invalid point or missing lifecycle label");
      }
      if (index > 0 &&
          hour - Number(track.points[index - 1]?.forecast_hour) !== 6) {
        throw new Error("cyclone track contains a non-consecutive six-hour gap: " + track.id);
      }

      const centerKey = [
        String(track.type || "center"),
        hour,
        Math.round(latitude * 100) / 100,
        Math.round(longitude * 100) / 100,
      ].join("|");
      if (seenCenters.has(centerKey)) {
        throw new Error("one cyclone center is assigned to multiple tracks: " + centerKey);
      }
      seenCenters.add(centerKey);
    }
  }

  return payload;
}

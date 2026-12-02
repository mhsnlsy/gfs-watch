const MODEL_KEYS = ["gfs", "ecmwf", "aifs", "aigfs"];
// MGM station source data is accepted as live for at most 20 minutes.
// Match within that same tolerance; do not compare distant readings.
const MATCH_WINDOW_MS = 20 * 60 * 1000;
const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const THREE_HOURS_MS = 3 * 60 * 60 * 1000;
const DRY_THRESHOLD_MM = 0.2;

function finite(value) {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function timestamp(value) {
  const parsed = Date.parse(value || "");
  return Number.isFinite(parsed) ? parsed : null;
}

function clampScore(value) {
  return Math.max(0, Math.min(100, value));
}

function sampleTime(sample) {
  return timestamp(
    sample.observed_at_utc ||
    sample.source_observed_at_utc ||
    sample.logged_at_utc ||
    sample.fetched_at_utc
  );
}

function prepareObservations(rawSamples, now) {
  // The station worker archives every poll. MGM can repeat the same source
  // observation timestamp over several polls; retain the latest fetched copy
  // for that timestamp so an older duplicate cannot win the nearest-time tie.
  const byObservedTime = new Map();
  for (const sample of Array.isArray(rawSamples) ? rawSamples : []) {
    const time = sampleTime(sample);
    if (time === null || time > now) continue;
    const fetchedAt = timestamp(sample.fetched_at_utc) ?? time;
    if (fetchedAt > now) continue;
    const previous = byObservedTime.get(time);
    if (!previous || fetchedAt > previous.fetchedAt) {
      byObservedTime.set(time, { sample, time, fetchedAt });
    }
  }
  return [...byObservedTime.values()].sort((a, b) => a.time - b.time);
}

function nearestObservation(samples, target) {
  let best = null;
  let bestGap = MATCH_WINDOW_MS + 1;
  let bestFetchedAt = -1;
  for (const item of samples) {
    const gap = Math.abs(item.time - target);
    if (gap < bestGap || (gap === bestGap && item.fetchedAt > bestFetchedAt)) {
      best = item.sample;
      bestGap = gap;
      bestFetchedAt = item.fetchedAt;
    }
    if (item.time > target + MATCH_WINDOW_MS) break;
  }
  return bestGap <= MATCH_WINDOW_MS ? { sample: best, gapMs: bestGap } : null;
}

function pointMap(model) {
  const map = new Map();
  for (const point of Array.isArray(model?.forecast_6_hourly) ? model.forecast_6_hourly : []) {
    const time = timestamp(point.valid_time_utc);
    if (time !== null) map.set(time, point);
  }
  return map;
}

function sixHourPrecipitation(modelKey, point, pointsByTime, validTime, startTime) {
  const value = finite(point?.precipitation_6h_mm);
  if (value === null) return null;
  const interval = finite(point?.precipitation_interval_hours) ?? 6;

  if (interval === 6) {
    return validTime - SIX_HOURS_MS >= startTime ? value : null;
  }

  if (interval === 3) {
    // For a 6-hour accumulation ending at this valid time, combine the
    // preceding 3-hour block and the current 3-hour block.
    if (validTime - SIX_HOURS_MS < startTime) return null;
    const previous = pointsByTime.get(validTime - THREE_HOURS_MS);
    if (!previous) return null;
    const previousInterval = finite(previous.precipitation_interval_hours);
    const previousValue = finite(previous.precipitation_6h_mm);
    if (previousInterval !== 3 || previousValue === null) return null;
    return previousValue + value;
  }

  return null;
}

function mean(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function temperatureScore(pairs) {
  if (!pairs.length) return null;
  const errors = pairs.map(pair => pair.forecast - pair.actual);
  const mae = mean(errors.map(Math.abs));
  const rmse = Math.sqrt(mean(errors.map(error => error * error)));
  return {
    score: clampScore(100 - 25 * mae),
    mae,
    rmse,
    bias: mean(errors),
    n: pairs.length
  };
}

function precipitationScore(pairs) {
  if (!pairs.length) return null;
  const hits = pairs.filter(pair =>
    (pair.forecast >= DRY_THRESHOLD_MM) === (pair.actual >= DRY_THRESHOLD_MM)
  ).length;
  const hitRate = hits / pairs.length * 100;
  const errors = pairs.map(pair => pair.forecast - pair.actual);
  const mae = mean(errors.map(Math.abs));
  return {
    score: clampScore(0.5 * hitRate + 0.5 * clampScore(100 - 20 * mae)),
    hitRate,
    mae,
    bias: mean(errors),
    n: pairs.length
  };
}

function circularDifference(a, b) {
  const difference = Math.abs(a - b) % 360;
  return difference > 180 ? 360 - difference : difference;
}

function windScore(speedPairs, directionPairs) {
  if (!speedPairs.length) return null;
  const speedErrors = speedPairs.map(pair => pair.forecast - pair.actual);
  const speedMae = mean(speedErrors.map(Math.abs));
  const speedPart = clampScore(100 - 10 * speedMae);
  const directionErrors = directionPairs.map(pair =>
    circularDifference(pair.forecast, pair.actual)
  );
  const directionMae = mean(directionErrors);
  const directionPart = directionPairs.length
    ? clampScore(100 - 2 * directionMae)
    : null;
  return {
    score: directionPart === null ? speedPart : (speedPart + directionPart) / 2,
    speedScore: speedPart,
    directionScore: directionPart,
    speedMae,
    directionMae,
    speedN: speedPairs.length,
    directionN: directionPairs.length,
    n: speedPairs.length
  };
}

function localDayKey(time) {
  const local = new Date(time + 3 * 60 * 60 * 1000);
  return local.getUTCFullYear() + "-" +
    String(local.getUTCMonth() + 1).padStart(2, "0") + "-" +
    String(local.getUTCDate()).padStart(2, "0");
}

export function calculateModelRealization(snapshot, rawSamples, now = Date.now()) {
  const startTime = timestamp(snapshot?.started_at_utc);
  const endTime = timestamp(snapshot?.valid_until_utc);
  if (startTime === null || endTime === null) {
    throw new Error("Dondurulmuş yarışma başlangıç/bitiş tarihleri eksik.");
  }

  const samples = prepareObservations(rawSamples, now);

  const maps = Object.fromEntries(MODEL_KEYS.map(key => [key, pointMap(snapshot.models?.[key])]));
  for (const key of MODEL_KEYS) {
    if (!maps[key].size) throw new Error(key.toUpperCase() + " tahmin noktası bulunamadı.");
  }

  // Each frozen model is scored on its own forecast valid times after the
  // 15:00 TSİ competition start. Do NOT require all four models to have the
  // same valid time; that would delay scoring simply because model cadences differ.
  const forecastTimesByModel = Object.fromEntries(MODEL_KEYS.map(key => [
    key,
    [...maps[key].keys()]
      .filter(time => time >= startTime && time <= endTime && time <= now)
      .sort((a, b) => a - b)
  ]));

  const pairs = Object.fromEntries(MODEL_KEYS.map(key => [key, {
    temperature: [], precipitation: [], windSpeed: [], windDirection: [], daily: {}
  }]));
  const matchedTimesByModel = Object.fromEntries(MODEL_KEYS.map(key => [key, []]));
  const unmatchedTimesByModel = Object.fromEntries(MODEL_KEYS.map(key => [key, []]));
  let maxObservationOffsetMs = 0;

  for (const key of MODEL_KEYS) {
    for (const validTime of forecastTimesByModel[key]) {
      const matched = nearestObservation(samples, validTime);
      if (!matched) {
        unmatchedTimesByModel[key].push(new Date(validTime).toISOString());
        continue;
      }
      const observation = matched.sample;
      const observedTemperature = finite(observation.temperature_c ?? observation.temperature_2m_c);
      const observedRain = finite(observation.rain_6h_mm ?? observation.precipitation_6h_mm);
      const observedWind = finite(observation.wind_speed_kmh ?? observation.wind_speed_10m_kmh);
      const observedDirection = finite(observation.wind_direction ?? observation.wind_direction_10m_deg);
      const forecast = maps[key].get(validTime);
      const temperatureForecast = finite(forecast.temperature_2m_c);
    if (observedTemperature !== null && temperatureForecast !== null) {
      pairs[key].temperature.push({
        time: new Date(validTime).toISOString(),
        forecast: temperatureForecast,
        actual: observedTemperature
      });
    }

    const rainForecast = sixHourPrecipitation(key, forecast, maps[key], validTime, startTime);
    if (observedRain !== null && rainForecast !== null) {
      pairs[key].precipitation.push({
        time: new Date(validTime).toISOString(),
        forecast: rainForecast,
        actual: observedRain
      });
    }

    const windForecast = finite(forecast.wind_speed_10m_kmh);
    if (observedWind !== null && windForecast !== null) {
      pairs[key].windSpeed.push({
        time: new Date(validTime).toISOString(),
        forecast: windForecast,
        actual: observedWind
      });
    }

    const directionForecast = finite(forecast.wind_direction_10m_deg);
    if (observedDirection !== null && directionForecast !== null) {
      pairs[key].windDirection.push({
        time: new Date(validTime).toISOString(),
        forecast: directionForecast,
        actual: observedDirection
      });
    }

    matchedTimesByModel[key].push(new Date(validTime).toISOString());
    maxObservationOffsetMs = Math.max(maxObservationOffsetMs, matched.gapMs);
    const day = localDayKey(validTime);
    pairs[key].daily[day] = (pairs[key].daily[day] || 0) + 1;
    }
  }

  const models = {};
  for (const key of MODEL_KEYS) {
    const current = pairs[key];
    const t = temperatureScore(current.temperature);
    const r = precipitationScore(current.precipitation);
    const w = windScore(current.windSpeed, current.windDirection);
    const available = [t, r, w].filter(Boolean);
    const score = available.length ? mean(available.map(component => component.score)) : null;
    const componentCount = available.length;
    const minimumSamples = componentCount ? Math.min(...available.map(component => component.n)) : 0;
    models[key] = {
      t, r, w,
      score,
      n: Math.max(current.temperature.length, current.precipitation.length, current.windSpeed.length),
      componentCount,
      minimumSamples,
      provisional: componentCount < 3 || minimumSamples < 3,
      daily: current.daily
    };
  }

  return {
    schema: "istanbul-model-realization-scores.v1",
    updated_at_utc: new Date(now).toISOString(),
    started_at_utc: snapshot.started_at_utc,
    frozen_at_utc: snapshot.frozen_at_utc,
    valid_until_utc: snapshot.valid_until_utc,
    station: { id: "18101", key: "eyupsultan", name: "MGM Eyüpsultan" },
    method: {
      scoring_times: "Her model kendi dondurulmuş tahmininin gerçekleşmiş geçerlilik saatlerinden ayrı ayrı puanlanır; modellerin aynı saatte tahmin vermesi şart değildir.",
      observation_match_window_minutes: MATCH_WINDOW_MS / 60000,
      duplicate_observation_policy: "Aynı MGM ölçüm zamanının tekrarlanan arşiv kayıtlarında en son alınan kayıt kullanılır.",
      future_observation_policy: "Hesaplama anından sonraki gözlem zamanları kullanılmaz.",
      temperature: "MAE üzerinden 100 - 25 × MAE(°C), alt sınır 0.",
      precipitation: "50% yağış var/yok isabeti + 50% miktar puanı; miktar 100 - 20 × MAE(mm), alt sınır 0.",
      wind: "Hız ve yön puanlarının ortalaması; hız 100 - 10 × MAE(km/sa), yön 100 - 2 × ortalama yön hatası(°).",
      precipitation_window: "Tüm yağışlar 6 saatlik pencerede karşılaştırılır; ECMWF'nin ardışık 3 saatlik iki toplamı birleştirilir.",
      overall: "Mevcut sıcaklık, yağış ve rüzgâr bileşenlerinin eşit ağırlıklı ortalaması. 3 eşleşmeden azsa geçicidir."
    },
    observations: {
      fetched_samples: Array.isArray(rawSamples) ? rawSamples.length : 0,
      unique_observation_times: samples.length,
      forecast_times_by_model: Object.fromEntries(MODEL_KEYS.map(key => [key, forecastTimesByModel[key].length])),
      matched_times_by_model: Object.fromEntries(MODEL_KEYS.map(key => [key, matchedTimesByModel[key].length])),
      unmatched_times_by_model: Object.fromEntries(MODEL_KEYS.map(key => [key, unmatchedTimesByModel[key].length])),
      maximum_observation_offset_minutes: maxObservationOffsetMs / 60000,
      first_matched_valid_time_utc: Object.fromEntries(MODEL_KEYS.map(key => [key, matchedTimesByModel[key][0] || null])),
      last_matched_valid_time_utc: Object.fromEntries(MODEL_KEYS.map(key => [key, matchedTimesByModel[key].at(-1) || null]))
    },
    matched_valid_times_by_model_utc: matchedTimesByModel,
    models
  };
}

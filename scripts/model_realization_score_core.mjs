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
  // MeteoPT GFS stores 3-hour totals without an interval field.
  const interval = finite(point?.precipitation_interval_hours) ?? (modelKey === "gfs" ? 3 : 6);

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
    if ((previousInterval ?? (modelKey === "gfs" ? 3 : null)) !== 3 || previousValue === null) return null;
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

// Speed-weighted vector mean; null when there is no meaningful direction.
function meanDirection(winds) {
  let x = 0;
  let y = 0;
  let total = 0;
  for (const wind of winds) {
    if (wind.speed === null || wind.direction === null) continue;
    const angle = wind.direction * Math.PI / 180;
    x += wind.speed * Math.sin(angle);
    y += wind.speed * Math.cos(angle);
    total += wind.speed;
  }
  if (!total || Math.hypot(x, y) / total < 0.05) return null;
  return (Math.atan2(x, y) * 180 / Math.PI + 360) % 360;
}

// Station wind over the 6 hours ending at `time`, like the 6-hour rain total.
// At least 75% of the 10-minute bins must have a reading.
function observedWindWindow(samples, time) {
  const inside = samples.filter(item => item.time > time - SIX_HOURS_MS && item.time <= time + 60 * 1000);
  const winds = inside.map(item => ({
    time: item.time,
    speed: finite(item.sample.wind_speed_kmh ?? item.sample.wind_speed_10m_kmh),
    direction: finite(item.sample.wind_direction ?? item.sample.wind_direction_10m_deg)
  })).filter(wind => wind.speed !== null);
  const bins = new Set(winds.map(wind => Math.min(35, Math.floor((time - wind.time) / 600000))));
  if (bins.size < 27) return { speed: null, direction: null };
  return { speed: mean(winds.map(wind => wind.speed)), direction: meanDirection(winds) };
}

// Models are averaged from the two values all four share: window start and end.
function forecastWindWindow(points, time) {
  const winds = [time - SIX_HOURS_MS, time].map(at => ({
    speed: finite(points.get(at)?.wind_speed_10m_kmh),
    direction: finite(points.get(at)?.wind_direction_10m_deg)
  }));
  if (winds.some(wind => wind.speed === null)) return { speed: null, direction: null };
  return {
    speed: mean(winds.map(wind => wind.speed)),
    direction: winds.some(wind => wind.direction === null) ? null : meanDirection(winds)
  };
}

// Radiosonde levels: same 100 - 25 × MAE(°C) rule as surface temperature.
// Overall score weights (percent). Wind is split between 10 m and 850 hPa.
const WEIGHTS = { t: 25, r: 25, w: 15, w850: 10, u850: 15, u500: 10 };
const UPPER = [
  { key: "u850", level: "tmp850mb", field: "temperature_850hpa_c" },
  { key: "u500", level: "tmp500mb", field: "temperature_500hpa_c" }
];

// Soundings exist at 00Z and 12Z. A time counts only if all four have a value.
function upperPairs(snapshot, soundings, upper, startTime, endTime, now) {
  const forecasts = Object.fromEntries(MODEL_KEYS.map(key => [key,
    pointMap(upper?.models?.[key] ? { forecast_6_hourly: upper.models[key].points } : snapshot.models[key])]));
  const result = Object.fromEntries(MODEL_KEYS.map(key => [key, { u850: [], u500: [], speed850: [], direction850: [] }]));
  const used = [];
  for (const sounding of soundings) {
    const time = timestamp(sounding.nominal_time_utc);
    if (time === null || time <= startTime || time > endTime || time > now) continue;
    for (const item of UPPER) {
      const actual = finite(sounding.levels?.[item.level]?.value);
      const values = MODEL_KEYS.map(key => finite(forecasts[key].get(time)?.[item.field]));
      if (actual === null || values.includes(null)) continue;
      MODEL_KEYS.forEach((key, i) => result[key][item.key].push({ time: new Date(time).toISOString(), forecast: values[i], actual }));
      used.push(time);
    }
    // 850 hPa wind at the sounding time; same rules as every other field.
    for (const [list, level, field] of [
      ["speed850", "wspd850mb", "wind_speed_850hpa_kmh"],
      ["direction850", "wdir850mb", "wind_direction_850hpa_deg"]
    ]) {
      const actual = finite(sounding.levels?.[level]?.value);
      const values = MODEL_KEYS.map(key => finite(forecasts[key].get(time)?.[field]));
      if (actual === null || values.includes(null)) continue;
      MODEL_KEYS.forEach((key, i) => result[key][list].push({ time: new Date(time).toISOString(), forecast: values[i], actual }));
      used.push(time);
    }
  }
  const lastTime = used.length ? new Date(Math.max(...used)).toISOString() : null;
  return { result, lastTime };
}

function localDayKey(time) {
  const local = new Date(time + 3 * 60 * 60 * 1000);
  return local.getUTCFullYear() + "-" +
    String(local.getUTCMonth() + 1).padStart(2, "0") + "-" +
    String(local.getUTCDate()).padStart(2, "0");
}

// Same component rules for any subset of pairs (all times, or one local day).
function summarizePairs(p, a) {
  const comps = {
    t: temperatureScore(p.temperature),
    r: precipitationScore(p.precipitation),
    w: windScore(p.windSpeed, p.windDirection),
    w850: windScore(a.speed850, a.direction850),
    u850: temperatureScore(a.u850),
    u500: temperatureScore(a.u500)
  };
  const parts = Object.entries(comps).filter(([, component]) => component);
  const weight = parts.reduce((sum, [name]) => sum + WEIGHTS[name], 0);
  const score = weight
    ? parts.reduce((sum, [name, component]) => sum + WEIGHTS[name] * component.score, 0) / weight
    : null;
  return { ...comps, score, componentCount: parts.length };
}

// Day score out of 100 for every local day that has at least one matched pair.
function scoreByDay(p, a) {
  const dayOf = pair => localDayKey(Date.parse(pair.time));
  const lists = [p.temperature, p.precipitation, p.windSpeed, p.windDirection, a.u850, a.u500, a.speed850, a.direction850];
  const days = [...new Set(lists.flatMap(list => list.map(dayOf)))].sort();
  const only = (list, day) => list.filter(pair => dayOf(pair) === day);
  const byDay = {};
  for (const day of days) {
    byDay[day] = summarizePairs(
      { temperature: only(p.temperature, day), precipitation: only(p.precipitation, day),
        windSpeed: only(p.windSpeed, day), windDirection: only(p.windDirection, day) },
      { u850: only(a.u850, day), u500: only(a.u500, day), speed850: only(a.speed850, day), direction850: only(a.direction850, day) });
  }
  return byDay;
}

export function calculateModelRealization(snapshot, rawSamples, now = Date.now(), soundings = [], upper = null) {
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

  // Fair contest: every model is scored on exactly the same 6-hourly valid
  // times (the cadence all four share), strictly after the start, and only once
  // the whole observation match window has passed.
  const slots = [];
  for (let time = Math.floor(startTime / SIX_HOURS_MS + 1) * SIX_HOURS_MS; time <= endTime; time += SIX_HOURS_MS) {
    if (time + MATCH_WINDOW_MS <= now) slots.push(time);
  }

  const pairs = Object.fromEntries(MODEL_KEYS.map(key => [key, {
    temperature: [], precipitation: [], windSpeed: [], windDirection: [], daily: {}
  }]));
  const matched = [];
  const unmatched = [];
  let maxObservationOffsetMs = 0;
  const fields = [
    ["temperature", s => s.temperature_c ?? s.temperature_2m_c, key => time => maps[key].get(time)?.temperature_2m_c],
    ["precipitation", s => s.rain_6h_mm ?? s.precipitation_6h_mm,
      key => time => sixHourPrecipitation(key, maps[key].get(time), maps[key], time, startTime)]
  ];

  for (const time of slots) {
    const iso = new Date(time).toISOString();
    const match = nearestObservation(samples, time);
    let used = false;
    const values = (match ? fields : []).map(([name, observed, forecastOf]) =>
      [name, finite(observed(match.sample)), MODEL_KEYS.map(key => finite(forecastOf(key)(time)))]);
    const windActual = observedWindWindow(samples, time);
    const windForecasts = MODEL_KEYS.map(key => forecastWindWindow(maps[key], time));
    values.push(
      ["windSpeed", windActual.speed, windForecasts.map(wind => wind.speed)],
      ["windDirection", windActual.direction, windForecasts.map(wind => wind.direction)]
    );
    for (const [name, actual, forecasts] of values) {
      // One model missing a value removes that time for all four.
      if (actual === null || forecasts.includes(null)) continue;
      MODEL_KEYS.forEach((key, i) => pairs[key][name].push({ time: iso, forecast: forecasts[i], actual }));
      used = true;
    }
    if (!used) {
      unmatched.push(iso);
      continue;
    }
    matched.push(iso);
    maxObservationOffsetMs = Math.max(maxObservationOffsetMs, match?.gapMs ?? 0);
    const day = localDayKey(time);
    for (const key of MODEL_KEYS) pairs[key].daily[day] = (pairs[key].daily[day] || 0) + 1;
  }

  // Dry-for-everyone times would inflate every rain score, so rain is scored only
  // where the station or at least one model had rain. Same times for all four.
  const rainyTimes = new Set(MODEL_KEYS.flatMap(key => pairs[key].precipitation
    .filter(pair => pair.forecast >= DRY_THRESHOLD_MM || pair.actual >= DRY_THRESHOLD_MM)
    .map(pair => pair.time)));
  for (const key of MODEL_KEYS) {
    pairs[key].precipitation = pairs[key].precipitation.filter(pair => rainyTimes.has(pair.time));
  }

  const perModel = value => Object.fromEntries(MODEL_KEYS.map(key => [key, value]));

  const { result: aloft, lastTime: lastSounding } = upperPairs(snapshot, soundings, upper, startTime, endTime, now);
  const models = {};
  for (const key of MODEL_KEYS) {
    const current = pairs[key];
    const t = temperatureScore(current.temperature);
    const r = precipitationScore(current.precipitation);
    const w = windScore(current.windSpeed, current.windDirection);
    const u850 = temperatureScore(aloft[key].u850);
    const u500 = temperatureScore(aloft[key].u500);
    const w850 = windScore(aloft[key].speed850, aloft[key].direction850);
    const available = [t, r, w, w850, u850, u500].filter(Boolean);
    // A component without data yet drops out and the rest keep their proportions.
    const parts = Object.entries({ t, r, w, w850, u850, u500 }).filter(([, component]) => component);
    const weight = parts.reduce((sum, [name]) => sum + WEIGHTS[name], 0);
    const score = weight
      ? parts.reduce((sum, [name, component]) => sum + WEIGHTS[name] * component.score, 0) / weight
      : null;
    const componentCount = available.length;
    const minimumSamples = componentCount ? Math.min(...available.map(component => component.n)) : 0;
    models[key] = {
      t, r, w, w850, u850, u500,
      score,
      n: Math.max(current.temperature.length, current.precipitation.length, current.windSpeed.length),
      componentCount,
      minimumSamples,
      // A dry spell may leave rain with few or no times; that must not block ranking.
      provisional: !t || !w || Math.min(t.n, w.n) < 3,
      daily: current.daily
    };
    models[key].byDay = scoreByDay(current, aloft[key]);
    const dayScores = Object.values(models[key].byDay).map(day => day.score).filter(value => value !== null);
    // Plain mean of the day scores (each day counts once), next to the pooled overall score.
    models[key].dailyAverage = dayScores.length ? mean(dayScores) : null;
  }

  return {
    schema: "istanbul-model-realization-scores.v1",
    updated_at_utc: new Date(now).toISOString(),
    started_at_utc: snapshot.started_at_utc,
    frozen_at_utc: snapshot.frozen_at_utc,
    valid_until_utc: snapshot.valid_until_utc,
    final: now >= endTime + 48 * 60 * 60 * 1000,
    station: { id: "18101", key: "eyupsultan", name: "MGM Eyüpsultan" },
    method: {
      scoring_times: "Dört model yalnızca ortak 6 saatlik geçerlilik saatlerinde (03, 09, 15, 21 TSİ), aynı ölçümlerle puanlanır.",
      observation_match_window_minutes: MATCH_WINDOW_MS / 60000,
      duplicate_observation_policy: "Aynı MGM ölçüm zamanının tekrarlanan arşiv kayıtlarında en son alınan kayıt kullanılır.",
      future_observation_policy: "Hesaplama anından sonraki gözlem zamanları kullanılmaz.",
      temperature: "MAE üzerinden 100 - 25 × MAE(°C), alt sınır 0.",
      precipitation: "Yalnızca istasyonda veya en az bir modelde yağış (0,2 mm+) olan saatler: 50% var/yok isabeti + 50% miktar puanı (100 - 20 × MAE mm).",
      wind: "6 saatlik ortalama rüzgâr (istasyon ölçümleri; modellerde pencerenin başı ve sonu). Hız ve yön puanlarının ortalaması; hız 100 - 10 × MAE(km/sa), yön 100 - 2 × ortalama yön hatası(°).",
      precipitation_window: "Tüm yağışlar 6 saatlik pencerede karşılaştırılır; GFS ve ECMWF'nin ardışık 3 saatlik iki toplamı birleştirilir.",
      overall: "Ağırlıklar: sıcaklık %25, yağış %25, 10 m rüzgâr %15, 850 hPa rüzgâr %10, 850 hPa sıcaklık %15, 500 hPa sıcaklık %10. Verisi olmayan bileşen çıkarılır, kalanlar oranlanır. 3 eşleşmeden azsa geçicidir."
    },
    observations: {
      fetched_samples: Array.isArray(rawSamples) ? rawSamples.length : 0,
      unique_observation_times: samples.length,
      last_station_score_time_utc: matched.at(-1) || null,
      last_sounding_score_time_utc: lastSounding,
      forecast_times_by_model: perModel(slots.length),
      matched_times_by_model: perModel(matched.length),
      unmatched_times_by_model: perModel(unmatched.length),
      maximum_observation_offset_minutes: maxObservationOffsetMs / 60000,
      first_matched_valid_time_utc: perModel(matched[0] || null),
      last_matched_valid_time_utc: perModel(matched.at(-1) || null)
    },
    common_valid_times_utc: matched,
    matched_valid_times_by_model_utc: Object.fromEntries(MODEL_KEYS.map(key => [key, matched])),
    models
  };
}

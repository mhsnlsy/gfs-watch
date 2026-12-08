/* ECMWF / AIFS / GFS / AIGFS forecast verification.
 * Upper air: independent NOAA IGRA radiosonde observations + 1991-2020 climatology.
 * Surface: independent Eyupsultan station observations.
 */
(function () {
  "use strict";
  var root = document.getElementById("model-score-panel");
  if (!root) return;

  // Validated as a set for colour-vision deficiency on the panel surface; the
  // AI models are also dashed so colour is never the only cue.
  var MODELS = ["ecmwf", "aifs", "gfs", "aigfs"];
  var COLORS = { ecmwf: "#2BA7C4", aifs: "#7C6CF0", gfs: "#C98500", aigfs: "#C2410C" };
  var NAMES = { ecmwf: "ECMWF IFS", aifs: "ECMWF AIFS", gfs: "GFS", aigfs: "AIGFS" };
  var SHORT = { ecmwf: "ECMWF", aifs: "AIFS", gfs: "GFS", aigfs: "AIGFS" };
  var DASH = { aifs: "7 5", aigfs: "7 5" };
  var REFRESH_MS = 15 * 60 * 1000;
  var LEADS = [24, 48, 72, 96, 120, 144, 168, 192, 216, 240];
  var PANELS = [{ id: "all", title: "Tahmin vadesi · F+24–F+240" }];
  var VARIABLES = {
    hgt500mb: {
      plain: "500 hPa yaklaşık 5,5 km yükseklik: büyük hava sistemlerinin (sırt ve oluk) gidişatını gösterir.",
      label: "500 hPa", title: "500 hPa jeopotansiyel yükseklik",
      field: "geopotential_height_500hpa_m", unit: "m", digits: 0, method: "radiosonde", metric: "acc"
    },
    tmp850mb: {
      plain: "850 hPa yaklaşık 1,5 km yükseklik: bölgeye gelen sıcak veya soğuk havayı gösterir.",
      label: "850 hPa", title: "850 hPa sıcaklık",
      field: "temperature_850hpa_c", unit: "°C", digits: 1, method: "radiosonde", metric: "acc"
    },
    tmp2m: {
      plain: "Yerden 2 m yükseklikte, hissettiğin seviyeye yakın sıcaklık.",
      label: "2 m", title: "2 m sıcaklık",
      field: "temperature_2m_c", observed: "temperature_c",
      unit: "°C", digits: 1, method: "station", metric: "acc"
    },
    wind10m: {
      plain: "Yerden 10 m yükseklikte rüzgâr hızı.",
      label: "Rüzgâr", title: "10 m rüzgâr hızı",
      field: "wind_speed_10m_kmh", observed: "wind_speed_kmh",
      unit: "km/sa", digits: 1, method: "station", metric: "acc"
    },
    rain6h: {
      plain: "6 saatlik toplam yağış.",
      label: "Yağış", title: "6 saatlik yağış",
      field: "precipitation_6h_mm", observed: "rain_6h_mm",
      unit: "mm", digits: 1, method: "station", metric: "acc"
    }
  };
  var MIN_SAMPLES = 8;
  var OBSERVATION_MATCH_MS = 45 * 60 * 1000;
  var RADIOSONDE_MATCH_MS = 90 * 60 * 1000;
  var HOUR_MS = 60 * 60 * 1000;
  var state = { variable: "hgt500mb", lead: 120, data: null };

  function finite(value) {
    if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
    var number = Number(value);
    return Number.isFinite(number) ? number : null;
  }
  function fmt(value, digits) {
    return value === null || value === undefined || !Number.isFinite(Number(value))
      ? "—"
      : Number(value).toLocaleString("tr-TR", {
          minimumFractionDigits: digits,
          maximumFractionDigits: digits
        });
  }
  function runTime(run) {
    return Date.parse(run && run.run_id_utc || "");
  }
  function validTime(point) {
    return Date.parse(point && point.valid_time_utc || "");
  }
  function readRuns(document, key) {
    var candidates = Array.isArray(document && document[key]) ? document[key] : [];
    var seen = new Set();
    return candidates.filter(function (run) {
      if (!run || !run.run_id_utc || !Array.isArray(run.forecast_6_hourly) ||
          !Number.isFinite(runTime(run)) || seen.has(run.run_id_utc)) return false;
      seen.add(run.run_id_utc);
      return true;
    }).sort(function (a, b) { return runTime(a) - runTime(b); });
  }
  function prepareObservations(samples) {
    return (Array.isArray(samples) ? samples : []).filter(function (sample) {
      return sample && Number.isFinite(Date.parse(
        sample.observed_at_utc || sample.source_observed_at_utc ||
        sample.logged_at_utc || sample.fetched_at_utc || ""
      ));
    }).map(function (sample) {
      return {
        time: Date.parse(sample.observed_at_utc || sample.source_observed_at_utc ||
          sample.logged_at_utc || sample.fetched_at_utc || ""),
        sample: sample
      };
    }).sort(function (a, b) { return a.time - b.time; });
  }
  function nearestObservation(observations, targetMs) {
    var lo = 0, hi = observations.length;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (observations[mid].time < targetMs) lo = mid + 1;
      else hi = mid;
    }
    var best = null, gap = OBSERVATION_MATCH_MS + 1;
    [lo - 1, lo].forEach(function (index) {
      if (index < 0 || index >= observations.length) return;
      var candidate = observations[index];
      var distance = Math.abs(candidate.time - targetMs);
      if (distance < gap) {
        gap = distance;
        best = candidate.sample;
      }
    });
    return gap <= OBSERVATION_MATCH_MS ? best : null;
  }
  function statsForPairs(pairs, minimum) {
    var n = pairs.length;
    if (!n) return { n: 0, mae: null, rmse: null, bias: null, acc: null,
      accuracy: null, referenceLeadAvg: null, referenceRuns: 0 };
    var errors = pairs.map(function (pair) { return pair.forecast - pair.reference; });
    var mae = errors.reduce(function (sum, error) { return sum + Math.abs(error); }, 0) / n;
    var rmse = Math.sqrt(errors.reduce(function (sum, error) { return sum + error * error; }, 0) / n);
    var bias = errors.reduce(function (sum, error) { return sum + error; }, 0) / n;
    var haveClimatology = pairs.every(function (pair) {
      return finite(pair.forecastAnomaly) !== null && finite(pair.referenceAnomaly) !== null;
    });
    var forecastMean = pairs.reduce(function (sum, pair) { return sum + pair.forecast; }, 0) / n;
    var referenceMean = pairs.reduce(function (sum, pair) { return sum + pair.reference; }, 0) / n;
    var numerator = 0, forecastVariance = 0, referenceVariance = 0;
    pairs.forEach(function (pair) {
      // Upper-air ACC uses 1991–2020 station climatological anomalies.
      // Surface variables keep their existing sample-centred statistics.
      var forecastAnomaly = haveClimatology ? pair.forecastAnomaly : pair.forecast - forecastMean;
      var referenceAnomaly = haveClimatology ? pair.referenceAnomaly : pair.reference - referenceMean;
      numerator += forecastAnomaly * referenceAnomaly;
      forecastVariance += forecastAnomaly * forecastAnomaly;
      referenceVariance += referenceAnomaly * referenceAnomaly;
    });
    var denominator = Math.sqrt(forecastVariance * referenceVariance);
    var acc = denominator > 0 ? Math.max(-1, Math.min(1, numerator / denominator)) : null;
    var accuracy = pairs.some(function (pair) { return pair.hit !== undefined; })
      ? pairs.filter(function (pair) { return pair.hit === true; }).length * 100 /
        pairs.filter(function (pair) { return pair.hit !== undefined; }).length
      : null;
    var referenceLeads = pairs.map(function (pair) { return pair.referenceLead; })
      .filter(function (lead) { return lead !== null && lead !== undefined; });
    var referenceRuns = new Set(pairs.map(function (pair) { return pair.referenceRun; }));
    return {
      n: n,
      mae: n >= minimum ? mae : null,
      rmse: n >= minimum ? rmse : null,
      bias: n >= minimum ? bias : null,
      acc: n >= minimum ? acc : null,
      accuracy: n >= minimum ? accuracy : null,
      referenceLeadAvg: n >= minimum && referenceLeads.length
        ? referenceLeads.reduce(function (sum, lead) { return sum + lead; }, 0) / referenceLeads.length : null,
      referenceRuns: referenceRuns.size
    };
  }
  function nearestRadiosondeForecast(points, targetMs) {
    var best = null, smallestGap = RADIOSONDE_MATCH_MS + 1;
    (Array.isArray(points) ? points : []).forEach(function (point) {
      var stamp = validTime(point);
      if (!Number.isFinite(stamp)) return;
      var gap = Math.abs(stamp - targetMs);
      if (gap < smallestGap) {
        smallestGap = gap;
        best = point;
      }
    });
    return smallestGap <= RADIOSONDE_MATCH_MS ? best : null;
  }

  function collectRadiosondeVerifiedModel(runs, radiosondeDocument, variable, historicalPairs) {
    var info = VARIABLES[variable];
    var soundings = Array.isArray(radiosondeDocument && radiosondeDocument.soundings)
      ? radiosondeDocument.soundings : [];
    var climateGroups = radiosondeDocument && radiosondeDocument.climatology &&
      radiosondeDocument.climatology.groups || {};
    var byLead = {};
    LEADS.forEach(function (lead) { byLead[lead] = []; });

    runs.forEach(function (run) {
      var runMs = runTime(run);
      if (!Number.isFinite(runMs)) return;
      var runDate = new Date(runMs);
      // Compare like-for-like synoptic cycles: both models' 00Z and 12Z runs.
      if (runDate.getUTCHours() !== 0 && runDate.getUTCHours() !== 12) return;
      var forecasts = Array.isArray(run.radiosonde_forecast_6_hourly)
        ? run.radiosonde_forecast_6_hourly : [];
      var fallback = false;
      if (!forecasts.length && variable === "tmp850mb") {
        // Cycles archived before the radiosonde-point series existed only carry the
        // Eyüpsultan point. 500 hPa height was never stored for them, so only
        // 850 hPa can fall back, and every such pair is counted and flagged.
        forecasts = Array.isArray(run.forecast_6_hourly) ? run.forecast_6_hourly : [];
        fallback = true;
      }
      if (!forecasts.length) return;

      soundings.forEach(function (sounding) {
        if (finite(sounding.nominal_hour_utc) !== runDate.getUTCHours()) return;
        var nominalMs = Date.parse(sounding.nominal_time_utc || "");
        if (!Number.isFinite(nominalMs) || nominalMs <= runMs) return;
        var nominalLeadHours = (nominalMs - runMs) / HOUR_MS;
        var lead = Math.round(nominalLeadHours / 24) * 24;
        // Only daily lead points are scored; matching 00Z/12Z cycles make
        // these nominal leads exact multiples of 24 hours.
        if (LEADS.indexOf(lead) < 0 || Math.abs(nominalLeadHours - lead) > 0.01) return;

        var measured = sounding.levels && sounding.levels[variable];
        if (!measured) return;
        var observedAt = Date.parse(measured.valid_time_utc || "");
        var actual = finite(measured.value);
        if (!Number.isFinite(observedAt) || actual === null) return;
        var modelPoint = nearestRadiosondeForecast(forecasts, observedAt);
        if (!modelPoint) return;
        var forecast = finite(modelPoint[info.field]);
        if (forecast === null) return;

        var month = String(sounding.month_utc);
        var hour = String(sounding.nominal_hour_utc);
        var normal = climateGroups[month] && climateGroups[month][hour] &&
          climateGroups[month][hour][variable];
        var climateMean = finite(normal && normal.mean);
        if (climateMean === null) return;

        byLead[lead].push({
          forecast: forecast,
          reference: actual,
          forecastAnomaly: forecast - climateMean,
          referenceAnomaly: actual - climateMean,
          referenceRun: sounding.sounding_id,
          referenceLead: finite(modelPoint.forecast_hour),
          fallback: fallback,
          validTime: measured.valid_time_utc,
          qualityFlag: measured.quality_flag || ""
        });
      });
    });

    // Add the one-time IGRA full-period × historical-MeteoPT matches.
    // Deduplicate against live D1 cycles by sounding identity and valid time.
    LEADS.forEach(function (lead) {
      var extras = historicalPairs && historicalPairs[String(lead)];
      if (!Array.isArray(extras) || !extras.length) return;
      // One pair per sounding: GTS and IGRA may stamp the same sounding differently.
      var seen = new Set(byLead[lead].map(function (pair) {
        return String(pair.referenceRun || "");
      }));
      extras.forEach(function (pair) {
        if (!pair || !pair.referenceRun || !pair.validTime) return;
        var key = String(pair.referenceRun);
        if (seen.has(key)) return;
        if (finite(pair.forecast) === null || finite(pair.reference) === null ||
            finite(pair.forecastAnomaly) === null || finite(pair.referenceAnomaly) === null) return;
        byLead[lead].push(pair);
        seen.add(key);
      });
    });

    return byLead;
  }

  // Surface "climatology": mean observed value per UTC hour over the observation
  // window. Removing it keeps the diurnal cycle from inflating ACC.
  function hourlyClimatology(observations, variable) {
    var info = VARIABLES[variable];
    var sums = {}, counts = {};
    observations.forEach(function (item) {
      var value = finite(item.sample[info.observed]);
      if (value === null && variable === "rain6h") value = finite(item.sample.precipitation_6h_mm);
      if (value === null) return;
      var hour = new Date(item.time).getUTCHours();
      sums[hour] = (sums[hour] || 0) + value;
      counts[hour] = (counts[hour] || 0) + 1;
    });
    var result = {};
    Object.keys(counts).forEach(function (hour) { result[hour] = sums[hour] / counts[hour]; });
    return result;
  }
  function collectStationVerifiedModel(runs, observations, variable, model) {
    var info = VARIABLES[variable];
    var climatology = hourlyClimatology(observations, variable);
    var byLead = {};
    LEADS.forEach(function (lead) { byLead[lead] = []; });
    runs.forEach(function (run) {
      var pointByLead = new Map();
      run.forecast_6_hourly.forEach(function (point) {
        var lead = finite(point.forecast_hour);
        if (lead !== null) pointByLead.set(Math.round(lead), point);
      });
      LEADS.forEach(function (lead) {
        var point = pointByLead.get(lead);
        if (!point) return;
        var targetMs = validTime(point);
        if (!Number.isFinite(targetMs) || targetMs > Date.now()) return;
        if (variable === "rain6h" && model === "ecmwf" &&
            finite(point.precipitation_interval_hours) !== 6) return;
        var actualSample = nearestObservation(observations, targetMs);
        if (!actualSample) return;
        var forecast = finite(point[info.field]);
        var actual = finite(actualSample[info.observed]);
        if (variable === "rain6h" && actual === null) {
          actual = finite(actualSample.precipitation_6h_mm);
        }
        if (forecast === null || actual === null) return;
        var normal = climatology[new Date(targetMs).getUTCHours()];
        byLead[lead].push({
          forecast: forecast,
          reference: actual,
          forecastAnomaly: normal === undefined ? null : forecast - normal,
          referenceAnomaly: normal === undefined ? null : actual - normal,
          referenceRun: "station:" + (actualSample.observed_at_utc || actualSample.source_observed_at_utc || ""),
          // Same lead + same valid time means the same model cycle for everyone.
          matchKey: String(targetMs),
          hit: variable === "rain6h" ? (forecast >= 0.2) === (actual >= 0.2) :
            variable === "tmp2m" ? Math.abs(forecast - actual) <= 1 : undefined
        });
      });
    });
    return byLead;
  }
  // Score every model on exactly the same observations at each lead. A model
  // with too few matches at a lead is left out of that lead instead of
  // shrinking everyone else's sample to nothing.
  function alignedScores(pairsByModel) {
    var scores = {}, kept = {};
    MODELS.forEach(function (model) { scores[model] = {}; kept[model] = []; });
    LEADS.forEach(function (lead) {
      var keyOf = function (pair) { return String(pair.matchKey || pair.referenceRun); };
      var taking = MODELS.filter(function (model) {
        return pairsByModel[model][lead].length >= MIN_SAMPLES;
      });
      var sets = taking.map(function (model) { return new Set(pairsByModel[model][lead].map(keyOf)); });
      MODELS.forEach(function (model) {
        var pairs = taking.indexOf(model) < 0 ? [] : pairsByModel[model][lead].filter(function (pair) {
          return sets.every(function (set) { return set.has(keyOf(pair)); });
        });
        scores[model][lead] = statsForPairs(pairs, MIN_SAMPLES);
        kept[model] = kept[model].concat(pairs);
      });
    });
    return { scores: scores, kept: kept };
  }
  function mergeRuns() {
    var byId = new Map();
    Array.prototype.slice.call(arguments).forEach(function (list) {
      (Array.isArray(list) ? list : []).forEach(function (run) {
        if (run && run.run_id_utc) byId.set(run.run_id_utc, run); // later lists win
      });
    });
    return readRuns({ runs: Array.from(byId.values()) }, "runs");
  }
  function buildData(history, gfsDocument, ecmwfDocument, radiosondeDocument, backfillDocument,
      aiRunsDocument, aiLiveDocument, aiBackfillDocument) {
    var observations = prepareObservations(history.samples);
    var historicalPairs = Object.assign({},
      backfillDocument &&
        (backfillDocument.status === "complete" || backfillDocument.status === "partial") &&
        backfillDocument.pairs || {},
      aiBackfillDocument && aiBackfillDocument.pairs || {});
    function aiRuns(document, model) {
      return document && document.models && document.models[model] && document.models[model].runs;
    }
    var runs = {
      gfs: readRuns(gfsDocument, "comparison_runs"),
      ecmwf: readRuns(ecmwfDocument, "runs"),
      // Repository history plus the newest cycles collected by the worker.
      aifs: mergeRuns(aiRuns(aiRunsDocument, "aifs"), aiRuns(aiLiveDocument, "aifs")),
      aigfs: mergeRuns(aiRuns(aiRunsDocument, "aigfs"), aiRuns(aiLiveDocument, "aigfs"))
    };
    var models = {}, matched = {}, fallback = {};
    Object.keys(VARIABLES).forEach(function (variable) {
      var pairsByModel = {};
      MODELS.forEach(function (model) {
        pairsByModel[model] = VARIABLES[variable].method === "radiosonde"
          ? collectRadiosondeVerifiedModel(
              runs[model], radiosondeDocument, variable,
              historicalPairs[model] && historicalPairs[model][variable])
          : collectStationVerifiedModel(runs[model], observations, variable, model);
      });
      var aligned = alignedScores(pairsByModel);
      models[variable] = aligned.scores;
      matched[variable] = {};
      fallback[variable] = {};
      MODELS.forEach(function (model) {
        matched[variable][model] = aligned.kept[model].length;
        fallback[variable][model] = aligned.kept[model].filter(function (pair) { return pair.fallback; }).length;
      });
    });
    return {
      models: models,
      matched: matched,
      fallback: fallback,
      observations: observations.length,
      radiosondeSoundings: Array.isArray(radiosondeDocument && radiosondeDocument.soundings)
        ? radiosondeDocument.soundings.length : 0,
      radiosondeUpdatedAt: radiosondeDocument && radiosondeDocument.generated_at_utc || null,
      radiosondeSource: radiosondeDocument && radiosondeDocument.source || null,
      radiosondeError: radiosondeDocument && ((radiosondeDocument.live_feed && radiosondeDocument.live_feed.error) || radiosondeDocument.error) || null,
      radiosondeLiveFeed: radiosondeDocument && radiosondeDocument.live_feed || null,
      radiosondeSourceCounts: radiosondeDocument && radiosondeDocument.source_counts || {},
      latest500Observation: radiosondeDocument && radiosondeDocument.latest_500hpa_observation_utc || null,
      latest850Observation: radiosondeDocument && radiosondeDocument.latest_850hpa_observation_utc || null,
      runs: runs,
      historicalBackfill: { status: backfillDocument && backfillDocument.status || "not_published" },
      updatedAt: history.updated_at_utc || null
    };
  }
  function entry(model, lead) {
    return state.data.models[state.variable][model][lead] ||
      { n: 0, acc: null, mae: null, rmse: null, bias: null,
        accuracy: null, referenceLeadAvg: null, referenceRuns: 0 };
  }
  var VERDICT_BUCKETS = [
    { id: "short", label: "Kısa vade", range: "F+24–72", leads: [24, 48, 72] },
    { id: "mid", label: "Orta vade", range: "F+96–168", leads: [96, 120, 144, 168] },
    { id: "long", label: "Uzun vade", range: "F+192–240", leads: [192, 216, 240] }
  ];
  // Historical ranking per lead bucket: average ACC over the leads that every
  // ranked model has. Models within 0.03 of the best are listed together.
  var TIE_MARGIN = 0.03;
  function verdictFor(bucket) {
    var ranked = MODELS.filter(function (model) {
      return bucket.leads.some(function (lead) { return entry(model, lead).acc !== null; });
    });
    var leads = bucket.leads.filter(function (lead) {
      return ranked.every(function (model) { return entry(model, lead).acc !== null; });
    });
    if (ranked.length < 2 || !leads.length) return { state: "none" };
    var average = {};
    ranked.forEach(function (model) {
      average[model] = leads.reduce(function (sum, lead) { return sum + entry(model, lead).acc; }, 0) / leads.length;
    });
    var top = Math.max.apply(null, ranked.map(function (model) { return average[model]; }));
    var best = ranked.filter(function (model) { return top - average[model] < TIE_MARGIN; })
      .sort(function (a, b) { return average[b] - average[a]; });
    return { state: "ranked", best: best, ranked: ranked, average: average };
  }
  // Agreement between the latest runs. Runs are compared pairwise at the SAME
  // VALID TIME: runs may start hours apart, so equal forecast_hour does not
  // mean equal moment. Windows are counted from the newer run.
  var AGREE_MATCH_MS = 90 * 60 * 1000;
  // Use each model's newest run that has data for the selected variable (the
  // GFS/ECMWF radiosonde-point series exists only for 00Z/12Z cycles).
  function latestRuns() {
    var info = VARIABLES[state.variable];
    var latest = {};
    MODELS.forEach(function (model) {
      var runs = state.data.runs[model];
      for (var i = runs.length - 1; i >= 0; i--) {
        var points = info.method === "radiosonde"
          ? runs[i].radiosonde_forecast_6_hourly : runs[i].forecast_6_hourly;
        if ((points || []).some(function (point) { return finite(point[info.field]) !== null; })) {
          latest[model] = runs[i];
          break;
        }
      }
    });
    return latest;
  }
  function anchorTime(runs) {
    var times = Object.keys(runs).map(function (model) { return runTime(runs[model]); });
    return times.length ? Math.max.apply(null, times) : null;
  }
  // A run more than a day behind the newest one is stale and is not compared.
  var STALE_RUN_MS = 24 * 60 * 60 * 1000;
  function currentModels(runs) {
    var anchor = anchorTime(runs);
    return MODELS.filter(function (model) {
      return runs[model] && anchor - runTime(runs[model]) <= STALE_RUN_MS;
    });
  }
  function pointAt(run, info, targetMs) {
    var points = info.method === "radiosonde"
      ? (run.radiosonde_forecast_6_hourly || []) : (run.forecast_6_hourly || []);
    var best = null, gap = AGREE_MATCH_MS + 1;
    points.forEach(function (point) {
      var distance = Math.abs(validTime(point) - targetMs);
      if (distance < gap && finite(point[info.field]) !== null) { gap = distance; best = point; }
    });
    return best;
  }
  // Typical error at an arbitrary lead, interpolated between the scored daily leads.
  function typicalError(model, lead, key) {
    var known = LEADS.filter(function (l) { return entry(model, l)[key] !== null; });
    if (!known.length) return null;
    var lower = null, upper = null;
    known.forEach(function (l) {
      if (l <= lead) lower = l;
      if (l >= lead && upper === null) upper = l;
    });
    // Do not borrow an error from more than one day away.
    if (lower === null) return upper - lead <= 24 ? entry(model, upper)[key] : null;
    if (upper === null) return lead - lower <= 24 ? entry(model, lower)[key] : null;
    if (lower === upper) return entry(model, lower)[key];
    var a = entry(model, lower)[key], b = entry(model, upper)[key];
    return a + (b - a) * (lead - lower) / (upper - lower);
  }
  // Mean over all model pairs of |difference| / that pair's typical error.
  function agreementFor(bucket) {
    var info = VARIABLES[state.variable];
    var runs = latestRuns();
    var current = currentModels(runs);
    if (current.length < 2) return { state: "none" };
    var anchor = anchorTime(runs);
    var key = info.method === "radiosonde" ? "rmse" : "mae";
    var ratios = [], used = new Set();
    bucket.leads.forEach(function (lead) {
      var target = anchor + lead * HOUR_MS;
      var values = [];
      current.forEach(function (model) {
        var point = pointAt(runs[model], info, target);
        var error = typicalError(model, (target - runTime(runs[model])) / HOUR_MS, key);
        if (point && error !== null) {
          values.push({ model: model, value: finite(point[info.field]), error: error, at: validTime(point) });
        }
      });
      for (var i = 0; i < values.length; i++) {
        for (var j = i + 1; j < values.length; j++) {
          var a = values[i], b = values[j];
          if (Math.abs(a.at - b.at) > 60 * 1000 || !(a.error + b.error > 0)) continue;
          ratios.push(Math.abs(a.value - b.value) / ((a.error + b.error) / 2));
          used.add(a.model); used.add(b.model);
        }
      }
    });
    if (!ratios.length) return { state: "none" };
    var avg = ratios.reduce(function (sum, r) { return sum + r; }, 0) / ratios.length;
    return { state: "ratio", ratio: avg, level: avg < 0.7 ? "good" : avg < 1.3 ? "mid" : "low",
      models: used.size };
  }
  function dateRange(bucket) {
    var anchor = anchorTime(latestRuns());
    if (anchor === null) return "";
    function day(lead) {
      // Valid dates on the model tables' clock (UTC date, as the tables show it).
      return new Date(anchor + lead * HOUR_MS).toLocaleDateString("tr-TR",
        { timeZone: "UTC", day: "numeric", month: "short" });
    }
    return day(bucket.leads[0]) + " – " + day(bucket.leads[bucket.leads.length - 1]);
  }
  function skillWord(acc) {
    return acc >= 0.9 ? "çok yüksek" : acc >= 0.8 ? "yüksek" : acc >= 0.6 ? "orta" : "zayıf";
  }
  var AGREE_TEXT = { good: "Uyumlu", mid: "Biraz farklı", low: "Çok farklı" };
  function dot(model) {
    return '<i style="background:' + COLORS[model] + '"></i>';
  }
  function historyCell(verdict) {
    if (verdict.state === "none") return "Veri yok";
    var count = verdict.ranked.length;
    var note = count < MODELS.length ? '<small>' + count + " model</small>" : "";
    if (verdict.best.length === count) {
      return (count === MODELS.length ? "Dördü benzer" : "Benzer") + note;
    }
    return verdict.best.map(function (model) {
      return '<span class="ms-best">' + dot(model) + SHORT[model] + "</span>";
    }).join(" ") + note;
  }
  function renderCards() {
    root.querySelector(".ms-rows").innerHTML = VERDICT_BUCKETS.map(function (bucket) {
      var a = agreementFor(bucket);
      var level = a.state === "none" ? "none" : a.level;
      var note = a.state !== "none" && a.models < MODELS.length ? '<small>' + a.models + " model</small>" : "";
      return '<tr><th scope="row">' + dateRange(bucket) + '<small>' + bucket.leads[0] / 24 + "–" +
        bucket.leads[bucket.leads.length - 1] / 24 + '. gün</small></th>' +
        '<td><span class="ms-dot ms-dot-' + level + '"></span>' + (AGREE_TEXT[level] || "Veri yok") + note + '</td>' +
        '<td>' + historyCell(verdictFor(bucket)) + '</td></tr>';
    }).join("");
    var runs = latestRuns();
    // Run times are written like the model tables' run label ("06:00Z").
    root.querySelector(".ms-runs").innerHTML = "<span>Son çalışma</span>" +
      MODELS.map(function (model) {
        var run = runs[model];
        var text = run ? new Date(run.run_id_utc).toLocaleString("tr-TR", { timeZone: "UTC",
          day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) + "Z" : "yok";
        return "<span>" + dot(model) + "<b>" + SHORT[model] + "</b> " + text + "</span>";
      }).join("");
  }
  function activePanels() {
    // One continuous F+0–F+240 axis for every variable.
    // Surface scores simply have no F+0 observation point.
    return PANELS;
  }
  function appendSvgNode(svg, tag, attributes, text) {
    var node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    Object.keys(attributes || {}).forEach(function (key) {
      node.setAttribute(key, attributes[key]);
    });
    if (text !== undefined) node.textContent = text;
    svg.appendChild(node);
    return node;
  }
  function drawPanel(panel, host) {
    var width = Math.max(285, Math.round(host.clientWidth || 520));
    var desktop = !document.documentElement.classList.contains("ipad-mobile-layout") && window.matchMedia("(min-width: 900px)").matches;
    var height = desktop ? Math.max(280, Math.min(350, Math.round(width * 0.5))) :
      width < 520 ? 256 : Math.max(304, Math.min(460, Math.round(width * 0.52)));
    var margin = { left: 38, right: 12, top: 12, bottom: 52 };
    var info = VARIABLES[state.variable];
    var leads = LEADS;
    var values = [];
    leads.forEach(function (lead) {
      MODELS.forEach(function (model) {
        var value = entry(model, lead)[info.metric];
        if (value !== null) values.push(value);
      });
    });
    host.innerHTML = "";
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 " + width + " " + height);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", panel.title + " · " + info.title);
    host.appendChild(svg);
    if (!values.length) {
      appendSvgNode(svg, "text", {
        x: width / 2, y: height / 2, "text-anchor": "middle",
        fill: "#9bb1bf", "font-size": 12
      }, info.method === "radiosonde"
        ? "Bu vadede en az " + MIN_SAMPLES + " eşleşme yok · " +
          "tahmin arşivi Nisan 2026'dan itibaren eşleştiriliyor"
        : state.variable === "rain6h"
          ? "En az " + MIN_SAMPLES + " eşleşme yok ya da pencerede yağış çeşitliliği yok · ACC hesaplanamıyor"
          : "Bu vadeler için en az " + MIN_SAMPLES + " eşleşme henüz yok");
      return;
    }
    var min, max;
    if (info.metric === "acc") {
      // Keep 1 fixed at the top; adapt the lower bound to the displayed skill values.
      var lowest = Math.min.apply(null, values);
      var padding = Math.max(0.025, (1 - lowest) * 0.10);
      min = Math.max(-1, Math.floor((lowest - padding) * 10) / 10);
      max = 1;
    } else {
      min = 0;
      max = Math.max.apply(null, values) * 1.16;
      if (max <= 0) max = 1;
    }
    var x = function (lead) {
      return margin.left + (lead - leads[0]) /
        Math.max(1, leads[leads.length - 1] - leads[0]) *
        (width - margin.left - margin.right);
    };
    var y = function (value) {
      return margin.top + (1 - (value - min) / (max - min)) *
        (height - margin.top - margin.bottom);
    };
    var step = info.metric !== "acc" ? (max - min) / 4 : max - min > 0.85 ? 0.2 : 0.1;
    var tickCount = Math.floor((max - min) / step + 1e-6);
    for (var tickIndex = 0; tickIndex <= tickCount; tickIndex++) {
      var tickValue = max - step * tickIndex;
      var tickY = y(tickValue);
      appendSvgNode(svg, "line", {
        x1: margin.left, x2: width - margin.right, y1: tickY, y2: tickY,
        stroke: "rgba(204,225,239,.16)"
      });
      appendSvgNode(svg, "text", {
        x: margin.left - 8, y: tickY + 4, "text-anchor": "end",
        fill: "#c9dbe4", "font-size": 13
      }, fmt(tickValue, info.metric === "acc" ? 1 : info.digits));
    }
    var narrow = width < 520;
    leads.forEach(function (lead, index) {
      // Plot every 24-hour score; thin the tick labels on narrow screens.
            appendSvgNode(svg, "text", {
        x: x(lead), y: height - margin.bottom + 22, "text-anchor": "middle",
        fill: "#e7f2f6", "font-size": 13
      }, String(lead / 24));
    });
    appendSvgNode(svg, "text", {
      x: (margin.left + width - margin.right) / 2, y: height - 5,
      "text-anchor": "middle", fill: "#b7cad3", "font-size": 13
    }, "Kaç gün sonrası?");
    MODELS.forEach(function (model) {
      var path = "", active = false;
      leads.forEach(function (lead) {
        var value = entry(model, lead)[info.metric];
        if (value === null) { active = false; return; }
        path += (active ? "L" : "M") + x(lead).toFixed(1) + " " + y(value).toFixed(1) + " ";
        active = true;
      });
      if (path) {
        var attributes = { d: path.trim(), fill: "none", stroke: COLORS[model],
          "stroke-width": 2.6, "stroke-linecap": "butt", "stroke-linejoin": "round" };
        if (DASH[model]) attributes["stroke-dasharray"] = DASH[model];
        appendSvgNode(svg, "path", attributes);
      }
    });
    attachTooltip(svg, host, leads, x, y, width, height, margin, info);
  }
  function attachTooltip(svg, host, leads, x, y, width, height, margin, info) {
    var cross = appendSvgNode(svg, "line", {
      y1: margin.top, y2: height - margin.bottom, stroke: "rgba(204,225,239,.45)",
      "stroke-dasharray": "3 3", visibility: "hidden"
    });
    var markers = {};
    MODELS.forEach(function (model) {
      markers[model] = appendSvgNode(svg, "circle", {
        r: 5, fill: COLORS[model], stroke: "#0f2536", "stroke-width": 2, visibility: "hidden"
      });
    });
    // Values sit above the plot so a finger on the chart never hides them.
    var tip = document.createElement("div");
    tip.className = "ms-readout";
    tip.setAttribute("aria-live", "polite");
    host.insertBefore(tip, svg);
    function line(model, lead) {
      var v = entry(model, lead)[info.metric];
      return '<div><span>' + dot(model) + SHORT[model] + '</span><b>' +
        (v === null ? "—" : fmt(v, 2)) + '</b></div>';
    }
    function select(best) {
      state.lead = best;
      cross.setAttribute("x1", x(best)); cross.setAttribute("x2", x(best));
      cross.setAttribute("visibility", "visible");
      MODELS.forEach(function (model) {
        var v = entry(model, best)[info.metric];
        if (v === null) { markers[model].setAttribute("visibility", "hidden"); return; }
        markers[model].setAttribute("cx", x(best)); markers[model].setAttribute("cy", y(v));
        markers[model].setAttribute("visibility", "visible");
      });
      tip.innerHTML = '<strong>' + best / 24 + ". gün isabeti" +
        '<small>Başka gün için grafiğe dokun</small></strong>' +
        MODELS.map(function (model) { return line(model, best); }).join("");
    }
    function show(event) {
      var box = svg.getBoundingClientRect();
      var px = (event.clientX - box.left) * width / box.width;
      var best = leads[0];
      leads.forEach(function (lead) { if (Math.abs(x(lead) - px) < Math.abs(x(best) - px)) best = lead; });
      select(best);
    }
    select(state.lead);
    svg.addEventListener("pointermove", show);
    svg.addEventListener("pointerdown", show);
  }
  function renderTable() {
    var info = VARIABLES[state.variable];
    var upperAir = info.method === "radiosonde";
    function value(row, key, digits) {
      return row[key] === null ? '<span class="muted">—</span>' : fmt(row[key], digits);
    }
    root.querySelector(".ms-tables").innerHTML = MODELS.map(function (model) {
      return '<div><table class="ms-table"><caption>' + NAMES[model] + " · hata ve sapma: " + info.unit +
        '</caption><thead><tr><th>Gün</th><th>ACC</th><th>' + (upperAir ? "RMSE" : "MAE") +
        '</th><th>Sapma</th><th>N</th></tr></thead><tbody>' + LEADS.map(function (lead) {
          var row = entry(model, lead);
          return "<tr><td>" + lead / 24 + "</td><td>" + value(row, "acc", 2) + "</td><td>" +
            value(row, upperAir ? "rmse" : "mae", info.digits) + "</td><td>" +
            value(row, "bias", info.digits) + "</td><td>" + row.n + "</td></tr>";
        }).join("") + "</tbody></table></div>";
    }).join("");
  }
  function render() {
    var info = VARIABLES[state.variable];
    var radiosondeSource = state.data.radiosondeSource || {};
    var radiosondeLiveFeed = state.data.radiosondeLiveFeed || {};
    var radiosondeSourceCounts = state.data.radiosondeSourceCounts || {};
    var gtsCounts = radiosondeSourceCounts["NWSTG GTS TEMP"] || {};
    var igraCounts = radiosondeSourceCounts["NOAA IGRA 2.2"] || {};
    root.querySelector(".ms-tabs").innerHTML = Object.keys(VARIABLES).map(function (key) {
      return '<button type="button" role="tab" data-var="' + key + '" aria-selected="' +
        (key === state.variable) + '"' + (key === state.variable ? ' class="on"' : '') + '>' +
        VARIABLES[key].label + '</button>';
    }).join("");
    root.querySelector(".ms-intro").textContent = info.plain + " " + (info.method === "radiosonde"
      ? "Karşılaştırma, İstanbul'dan bırakılan hava balonunun (radiosonde) ölçümleriyle yapılır."
      : "Karşılaştırma, Eyüpsultan istasyonunun ölçümleriyle yapılır.");
    activePanels().forEach(function (panel) {
      var cell = root.querySelector('[data-panel="' + panel.id + '"]');
      cell.querySelector("h3").textContent = "Gün uzadıkça isabet";
      drawPanel(panel, cell.querySelector(".ms-chart"));
    });
    renderCards();
    renderTable();
    var matched = state.data.matched[state.variable];
    var matched = state.data.matched[state.variable];
    function perModel(count) {
      return MODELS.map(function (model) { return SHORT[model] + " " + count(model); }).join(", ");
    }
    var fallbackTotal = MODELS.reduce(function (sum, model) {
      return sum + state.data.fallback[state.variable][model];
    }, 0);
    root.querySelector(".ms-status").textContent =
      "Tahmin döngüsü: " + perModel(function (model) { return state.data.runs[model].length; }) +
      " · Skora giren eşleşme: " + perModel(function (model) { return matched[model]; }) +
      (info.method === "radiosonde"
        ? " · radiosonde sounding: " + state.data.radiosondeSoundings +
          " · NWSTG/GTS: " + (gtsCounts.soundings || 0) +
          " · IGRA yedek: " + (igraCounts.soundings || 0) +
          " · canlı akış: " + (radiosondeLiveFeed.status || "bilinmiyor") +
          " · GFS/ECMWF tek seferlik tarihsel arşiv: " + (state.data.historicalBackfill.status || "yok") +
          " · ölçüm eşleştirme ±90 dk" +
          (state.variable === "tmp850mb" && fallbackTotal > 0
            ? " · " + fallbackTotal + " eşleşme, radiosonde noktası serisi olmayan eski döngülerde yüzey noktası serisinden alındı"
            : "")
        : " · yüzey istasyonu: " + state.data.observations + " ölçüm, ±45 dk tolerans") + ".";
    root.querySelector(".ms-meta").textContent = info.method === "radiosonde"
      ? (radiosondeSource.primary || "NOAA NWSTG/GTS FM35 TEMP") +
        " · Yedek: " + (radiosondeSource.fallback || "NOAA IGRA 2.2") +
        " · TUM00017064 İstanbul Bölge · klimatoloji 1991–2020. Kaynak sayıları: GTS 500 hPa " +
        (gtsCounts.hgt500mb || 0) + ", 850 hPa " + (gtsCounts.tmp850mb || 0) +
        " · IGRA 500 hPa " + (igraCounts.hgt500mb || 0) + ", 850 hPa " + (igraCounts.tmp850mb || 0) +
        ". Canlı akış: " + (radiosondeLiveFeed.status || "bilinmiyor") +
        (radiosondeLiveFeed.error ? " · akış notu: " + radiosondeLiveFeed.error : "") +
        ". FM35 TEMP zaman damgası fırlatma saatidir; IGRA'da seviyeye ulaşma süresi varsa seviye zamanı kullanılır. Model tahminleri aynı radiosonde koordinatlarında ve eşleşen 00Z/12Z döngülerinde alınır. En az " + MIN_SAMPLES + " eşleşme olmayan vadelerde skor yayımlanmaz. Son 500 hPa ölçümü: " +
        (state.data.latest500Observation ? new Date(state.data.latest500Observation).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" }) : "yok") +
        " · son 850 hPa ölçümü: " +
        (state.data.latest850Observation ? new Date(state.data.latest850Observation).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" }) : "yok") +
        ". Birleşik arşiv üretimi: " +
        (state.data.radiosondeUpdatedAt ? new Date(state.data.radiosondeUpdatedAt).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" }) : "henüz yok") + "."
      : "Bu skorlar bağımsız Eyüpsultan istasyon ölçümlerine dayanır. 8'den az eşleşme varsa skor yayımlanmaz. Gözlem arşivinin son güncellemesi: " +
        (state.data.updatedAt ? new Date(state.data.updatedAt).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" }) : "bilinmiyor") + ".";
  }

  root.innerHTML =
    '<h2>Dört model karşılaştırması</h2>' +
    '<div class="ms-tabs" role="tablist" aria-label="Doğrulanan değişken"></div>' +
    '<table class="ms-summary"><thead><tr><th scope="col">Tarih</th><th scope="col">Modeller şu an</th>' +
      '<th scope="col">Geçmişte en iyi</th></tr></thead><tbody class="ms-rows"></tbody></table>' +
    '<p class="ms-runs"></p>' +
    '<div class="ms-cell" data-panel="all"><h3></h3><p class="ms-help">Yukarıdaki çizgi daha isabetli. 1 = kusursuz uyum. Kesikli çizgiler yapay zekâ modelleri.</p>' +
      '<div class="ms-legend">' + MODELS.map(function (model) {
        return '<span><svg width="22" height="8" aria-hidden="true"><line x1="0" x2="22" y1="4" y2="4" stroke="' + COLORS[model] +
          '" stroke-width="3"' + (DASH[model] ? ' stroke-dasharray="6 4"' : "") + '/></svg>' + SHORT[model] + '</span>';
      }).join("") + '</div>' +
      '<div class="ms-chart"></div></div>' +
    '<p class="ms-credit">AIFS, AIGFS ve geçmiş tahmin arşivi: <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a> (CC BY 4.0)</p>' +
    '<details><summary>Nasıl okunur?</summary><div class="ms-explain">' +
      '<p class="ms-intro"></p>' +
      '<p>Grafikte 1 kusursuz uyumdur; çizgi yukarıdaysa isabet yüksektir. Bu bir yüzde değildir.</p>' +
      '<p><b>Geçmişte en iyi:</b> Arşivdeki eski tahminlerden hangisi ölçümlere daha çok uymuş? Her tahmin gününde modeller birebir aynı ölçümlerle puanlanır. En yüksek ortalamaya 0,03\'ten yakın olanların hepsi yazılır. Bugünkü havada kimin haklı çıkacağını garanti etmez.</p>' +
      '<p><b>Modeller şu an:</b> Son tahminler aynı an için birbirine ne kadar yakın? Tüm model çiftlerinin ortalama farkı, o uzaklıktaki tipik hatanın 0,7 katından azsa "uyumlu", 1,3 katından azsa "biraz farklı", daha büyükse "çok farklı". Tek bir modelin ayrışması ortalamada yumuşayabilir. Uyum, tahminin doğru olduğunu kanıtlamaz; hepsi birlikte de yanılabilir.</p>' +
      '<p><b>ACC (anomali korelasyonu):</b> "Normalden farkı" ne kadar doğru takip ettiğini ölçer. Örneğin model normalden soğuk günleri soğuk, sıcak günleri sıcak gösterebiliyor mu? 1 en iyisi, 0 ilişki yok demektir. 500 ve 850 hPa için "normal", 1991–2020 ortalamasıdır (aynı ay, aynı ölçüm saati). Yer seviyesinde ise son ölçüm penceresinde aynı saatin ortalamasıdır. Burada tek bir noktada zaman içindeki eşleşmelerden hesaplanır; meteoroloji merkezlerinin harita üzerinden hesapladığı ACC ile doğrudan kıyaslanmaz. "Çok yüksek / yüksek / orta / zayıf" sözleri bu sayfanın kaba sınıflamasıdır.</p>' +
      '<p><b>RMSE / MAE:</b> Tipik hata büyüklüğü; küçük olan iyidir. <b>Sapma (bias):</b> tahmin eksi ölçüm; artı değer modelin fazla, eksi değer az tahmin ettiğini gösterir. <b>N:</b> eşleşme sayısı.</p>' +
    '</div></details>' +
    '<details><summary>Sayılar</summary><div class="ms-tables"></div></details>' +
    '<details><summary>Yöntem ve veri kaynakları</summary><div class="ms-explain">' +
      '<p>500 ve 850 hPa ölçümleri önce NOAA NWSTG/GTS radiosonde TEMP raporlarından, rapor yoksa NOAA IGRA 2.2 arşivinden alınır (istasyon TUM00017064 İstanbul Bölge). 500 ve 850 hPa puanında yalnızca 00Z ve 12Z çalışmaları kullanılır; ölçüme en yakın tahmin (en çok ±90 dk) seçilir. Yeni balon ölçümü günde iki kez geldiği için bu puanlar her model çalışmasında değişmeyebilir.</p>' +
      '<p>Model verileri: GFS ve ECMWF güncel tahminleri MeteoPT; AIFS (ECMWF) ve AIGFS (NOAA) tahminleri ile geçmiş arşiv Open-Meteo Single Runs API (CC BY 4.0). Yer ölçümü karşılaştırmasında ECMWF, AIFS ve AIGFS Eyüpsultan noktasından, GFS kendi İstanbul noktasından alınır. Sayfa açık kaldığında veriler 15 dakikada bir yenilenir.</p>' +
      '<p class="ms-status">Tahmin ve gözlem arşivleri yükleniyor…</p><p class="ms-meta"></p></div></details>';

  root.addEventListener("click", function (event) {
    var key = event.target && event.target.getAttribute && event.target.getAttribute("data-var");
    if (key && VARIABLES[key]) {
      state.variable = key;
      if (state.data) render();
    }
  });

  // AI sources are optional: if one is unavailable the panel still shows the rest.
  function optionalJson(url) {
    return fetch(url, { cache: "no-store" }).then(function (response) {
      return response.ok ? response.json() : null;
    }).catch(function () { return null; });
  }
  function required(url, label) {
    return fetch(url, { cache: "no-store" }).then(function (response) {
      if (!response.ok) throw new Error(label + " HTTP " + response.status);
      return response.json();
    });
  }
  function load() {
    return Promise.all([
      required("/api/history/eyupsultan?hours=384", "Eyüpsultan ölçüm arşivi"),
      required("/gfs/verification", "GFS tahmin arşivi"),
      required("/ecmwf/verification", "ECMWF tahmin arşivi"),
      fetch("/data/radiosonde-observations.json", { cache: "no-store" }).then(function (response) {
        if (response.ok) return response.json();
        // Keep the previous IGRA-only deployment readable during the first rollout.
        return fetch("/data/igra-observations.json", { cache: "no-store" }).then(function (fallback) {
          if (!fallback.ok) {
            return {
              error: "Birleşik radiosonde ve IGRA arşivi yayımlanmadı",
              soundings: [],
              climatology: { groups: {} }
            };
          }
          return fallback.json();
        });
      }),
      optionalJson("/data/model-score-backfill.json"),
      optionalJson("/data/ai-model-runs.json"),
      optionalJson("/ai/verification?table=0"),
      optionalJson("/data/ai-score-backfill.json")
    ]).then(function (results) {
      if (results.slice(0, 4).some(function (document) { return document && document.ok === false; })) {
        throw new Error("Arşiv servislerinden biri doğrulama verisi döndürmedi");
      }
      state.data = buildData(results[0], results[1], results[2], results[3],
        results[4] || { status: "not_published", pairs: {} }, results[5], results[6], results[7]);
      render();
    }).catch(function (error) {
      if (state.data) return; // keep the last good view if a refresh fails
      var rows = root.querySelector(".ms-rows");
      if (rows) rows.innerHTML = '<tr><td colspan="3"></td></tr>';
      if (rows) rows.querySelector("td").textContent = "Doğrulama verisi yüklenemedi: " + (error.message || error);
    });
  }
  var loadedAt = Date.now();
  load();
  function refreshIfDue() {
    if (document.hidden || Date.now() - loadedAt < REFRESH_MS) return;
    loadedAt = Date.now();
    load();
  }
  setInterval(refreshIfDue, 60 * 1000);
  document.addEventListener("visibilitychange", refreshIfDue);

  var lastWidth = window.innerWidth;
  window.addEventListener("resize", function () {
    // Mobile browsers fire resize while scrolling; redraw only on width changes.
    if (window.innerWidth === lastWidth) return;
    lastWidth = window.innerWidth;
    if (state.data) render();
  });
})();
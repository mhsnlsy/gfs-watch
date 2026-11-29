/* GFS / ECMWF forecast verification.
 * Upper air: independent NOAA IGRA radiosonde observations + 1991-2020 climatology.
 * Surface: independent Eyupsultan station observations.
 */
(function () {
  "use strict";
  var root = document.getElementById("model-score-panel");
  if (!root) return;

  var COLORS = { gfs: "#F1C98B", ecmwf: "#7DD3D7" };
  var NAMES = { gfs: "GFS", ecmwf: "ECMWF IFS" };
  var LEADS = [24, 48, 72, 96, 120, 144, 168, 192, 216, 240];
  var ALL_LEADS = [0].concat(LEADS);
  var PANELS = [
    { id: "all", title: "Tahmin vadesi · F+0–F+240", leads: ALL_LEADS }
  ];
  var VARIABLES = {
    hgt500mb: {
      label: "500 hPa", title: "500 hPa jeopotansiyel yükseklik",
      field: "geopotential_height_500hpa_m", unit: "m", digits: 0, method: "radiosonde", metric: "acc"
    },
    tmp850mb: {
      label: "850 hPa", title: "850 hPa sıcaklık",
      field: "temperature_850hpa_c", unit: "°C", digits: 1, method: "radiosonde", metric: "acc"
    },
    tmp2m: {
      label: "2 m", title: "2 m sıcaklık",
      field: "temperature_2m_c", observed: "temperature_c",
      unit: "°C", digits: 1, method: "station", metric: "acc"
    },
    wind10m: {
      label: "10 m rüzgâr", title: "10 m rüzgâr hızı",
      field: "wind_speed_10m_kmh", observed: "wind_speed_kmh",
      unit: "km/sa", digits: 1, method: "station", metric: "acc"
    },
    rain6h: {
      label: "Yağış", title: "6 saatlik yağış",
      field: "precipitation_6h_mm", observed: "rain_6h_mm",
      unit: "mm", digits: 1, method: "station", metric: "acc"
    }
  };
  var MIN_SAMPLES = 8;
  var OBSERVATION_MATCH_MS = 45 * 60 * 1000;
  var RADIOSONDE_MATCH_MS = 90 * 60 * 1000;
  var HOUR_MS = 60 * 60 * 1000;
  var state = { variable: "hgt500mb", data: null };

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
      var seen = new Set(byLead[lead].map(function (pair) {
        return String(pair.referenceRun || "") + "|" + String(pair.validTime || "");
      }));
      extras.forEach(function (pair) {
        if (!pair || !pair.referenceRun || !pair.validTime) return;
        var key = String(pair.referenceRun) + "|" + String(pair.validTime);
        if (seen.has(key)) return;
        if (finite(pair.forecast) === null || finite(pair.reference) === null ||
            finite(pair.forecastAnomaly) === null || finite(pair.referenceAnomaly) === null) return;
        byLead[lead].push(pair);
        seen.add(key);
      });
    });

    var scores = {};
    LEADS.forEach(function (lead) {
      scores[lead] = statsForPairs(byLead[lead], MIN_SAMPLES);
    });
    scores[0] = {
      n: 0, acc: 1, mae: null, rmse: null, bias: null, accuracy: null,
      referenceLeadAvg: null, referenceRuns: 0, baseline: true
    };
    return {
      scores: scores,
      matched: LEADS.reduce(function (sum, lead) { return sum + byLead[lead].length; }, 0),
      fallback: LEADS.reduce(function (sum, lead) {
        return sum + byLead[lead].filter(function (pair) { return pair.fallback; }).length;
      }, 0)
    };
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
          hit: variable === "rain6h" ? (forecast >= 0.2) === (actual >= 0.2) :
            variable === "tmp2m" ? Math.abs(forecast - actual) <= 1 : undefined
        });
      });
    });
    var scores = {};
    LEADS.forEach(function (lead) { scores[lead] = statsForPairs(byLead[lead], MIN_SAMPLES); });
    return { scores: scores, matched: LEADS.reduce(function (sum, lead) {
      return sum + byLead[lead].length;
    }, 0) };
  }
  function buildData(history, gfsDocument, ecmwfDocument, radiosondeDocument, backfillDocument) {
    var observations = prepareObservations(history.samples);
    var historicalPairs = backfillDocument &&
      (backfillDocument.status === "complete" || backfillDocument.status === "partial") &&
      backfillDocument.pairs || {};
    var runs = {
      gfs: readRuns(gfsDocument, "comparison_runs"),
      ecmwf: readRuns(ecmwfDocument, "runs")
    };
    var models = {}, matched = {}, fallback = {};
    Object.keys(VARIABLES).forEach(function (variable) {
      var gfsResult = VARIABLES[variable].method === "radiosonde"
        ? collectRadiosondeVerifiedModel(
            runs.gfs, radiosondeDocument, variable,
            historicalPairs.gfs && historicalPairs.gfs[variable]
          )
        : collectStationVerifiedModel(runs.gfs, observations, variable, "gfs");
      var ecmwfResult = VARIABLES[variable].method === "radiosonde"
        ? collectRadiosondeVerifiedModel(
            runs.ecmwf, radiosondeDocument, variable,
            historicalPairs.ecmwf && historicalPairs.ecmwf[variable]
          )
        : collectStationVerifiedModel(runs.ecmwf, observations, variable, "ecmwf");
      models[variable] = { gfs: gfsResult.scores, ecmwf: ecmwfResult.scores };
      matched[variable] = { gfs: gfsResult.matched, ecmwf: ecmwfResult.matched };
      fallback[variable] = { gfs: gfsResult.fallback || 0, ecmwf: ecmwfResult.fallback || 0 };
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
      radiosondeModelRuns: {
        gfs: runs.gfs.filter(function (run) {
          return Array.isArray(run.radiosonde_forecast_6_hourly) && run.radiosonde_forecast_6_hourly.length > 0;
        }).length,
        ecmwf: runs.ecmwf.filter(function (run) {
          return Array.isArray(run.radiosonde_forecast_6_hourly) && run.radiosonde_forecast_6_hourly.length > 0;
        }).length
      },
      runs: runs,
      gfsRuns: runs.gfs.length,
      ecmwfRuns: runs.ecmwf.length,
      historicalBackfill: {
        status: backfillDocument && backfillDocument.status || "not_published",
        historyWindow: backfillDocument && backfillDocument.history_window || {},
        pairCounts: backfillDocument && backfillDocument.pair_counts || {},
        generatedAt: backfillDocument && backfillDocument.generated_at_utc || null
      },
      updatedAt: history.updated_at_utc || null
    };
  }
  function entry(model, lead) {
    if (lead === 0) {
      return {
        n: 0, acc: 1, mae: null, rmse: null, bias: null, accuracy: null,
        referenceLeadAvg: null, referenceRuns: 0, baseline: true
      };
    }
    return state.data.models[state.variable][model][lead] ||
      { n: 0, acc: null, mae: null, rmse: null, bias: null,
        accuracy: null, referenceLeadAvg: null, referenceRuns: 0 };
  }
  var VERDICT_BUCKETS = [
    { id: "short", label: "Kısa vade", range: "F+24–72", leads: [24, 48, 72] },
    { id: "mid", label: "Orta vade", range: "F+96–168", leads: [96, 120, 144, 168] },
    { id: "long", label: "Uzun vade", range: "F+192–240", leads: [192, 216, 240] }
  ];
  // "Bugün hangi modele bakayım?" summary: average ACC per lead bucket, per
  // model, using only leads where both models cleared MIN_SAMPLES. A plain
  // historical score chart answers "how skillful is each model", this
  // answers the more immediately useful question before reading the chart.
  function verdictFor(bucket) {
    var gfsTotal = 0, ecmwfTotal = 0, count = 0;
    bucket.leads.forEach(function (lead) {
      var g = entry("gfs", lead), e = entry("ecmwf", lead);
      if (g.acc === null || e.acc === null) return;
      gfsTotal += g.acc; ecmwfTotal += e.acc; count += 1;
    });
    if (!count) return { state: "none" };
    var gfsAvg = gfsTotal / count, ecmwfAvg = ecmwfTotal / count;
    var diff = gfsAvg - ecmwfAvg;
    if (Math.abs(diff) < 0.03) return { state: "tie", gfsAvg: gfsAvg, ecmwfAvg: ecmwfAvg, count: count };
    return {
      state: "win", winner: diff > 0 ? "gfs" : "ecmwf",
      gfsAvg: gfsAvg, ecmwfAvg: ecmwfAvg, count: count
    };
  }
  // Historical ACC says which model has generally been sharper at a lead.
  // This instead looks at the two models' MOST RECENT runs and asks whether
  // they currently agree with each other at that lead, scaled against each
  // model's own typical error there (RMSE for radiosonde, MAE for surface).
  // Low spread relative to typical error = both models pointing the same
  // way right now = a reason to trust the forecast a bit more today; a wide
  // spread is the live early-warning signal a static score chart can't give.
  function currentForecastSeries(run, variable) {
    if (!run) return {};
    var info = VARIABLES[variable];
    var points = info.method === "radiosonde"
      ? (run.radiosonde_forecast_6_hourly || []) : (run.forecast_6_hourly || []);
    var byLead = {};
    points.forEach(function (point) {
      var lead = finite(point.forecast_hour);
      var value = finite(point[info.field]);
      if (lead === null || value === null) return;
      byLead[lead] = value;
    });
    return byLead;
  }
  function agreementFor(bucket) {
    var info = VARIABLES[state.variable];
    var gfsRun = state.data.runs.gfs[state.data.runs.gfs.length - 1];
    var ecmwfRun = state.data.runs.ecmwf[state.data.runs.ecmwf.length - 1];
    var gfsSeries = currentForecastSeries(gfsRun, state.variable);
    var ecmwfSeries = currentForecastSeries(ecmwfRun, state.variable);
    var ratios = [];
    bucket.leads.forEach(function (lead) {
      var gfsValue = gfsSeries[lead], ecmwfValue = ecmwfSeries[lead];
      if (gfsValue === undefined || ecmwfValue === undefined) return;
      var g = entry("gfs", lead), e = entry("ecmwf", lead);
      var typical = info.method === "radiosonde" ? g.rmse : g.mae;
      var typicalB = info.method === "radiosonde" ? e.rmse : e.mae;
      if (typical === null || typicalB === null) return;
      var reference = (typical + typicalB) / 2;
      if (!(reference > 0)) return;
      ratios.push(Math.abs(gfsValue - ecmwfValue) / reference);
    });
    if (!ratios.length) return { state: "none" };
    var avgRatio = ratios.reduce(function (sum, r) { return sum + r; }, 0) / ratios.length;
    var level = avgRatio < 0.7 ? "good" : avgRatio < 1.3 ? "mid" : "low";
    return { state: "ratio", ratio: avgRatio, level: level, n: ratios.length };
  }
  function renderAgreement() {
    var host = root.querySelector(".ms-agree");
    if (!host) return;
    var gfsRun = state.data.runs.gfs[state.data.runs.gfs.length - 1];
    var ecmwfRun = state.data.runs.ecmwf[state.data.runs.ecmwf.length - 1];
    if (!gfsRun || !ecmwfRun) {
      host.innerHTML = '<p class="ms-agree-empty">Güncel döngü verisi henüz yok.</p>';
      return;
    }
    host.innerHTML = '<p class="ms-verdict-lead">Şu anki tahminde modeller ne kadar uyumlu?</p>' +
      '<div class="ms-verdict">' + VERDICT_BUCKETS.map(function (bucket) {
        var a = agreementFor(bucket);
        var cls = "ms-verdict-chip", text;
        if (a.state === "none") {
          text = bucket.label + " <span class=\"muted\">· kıyaslanacak güncel tahmin yok</span>";
        } else if (a.level === "good") {
          cls += " ms-agree-good";
          text = bucket.label + " · <b>Modeller uyumlu</b> <span class=\"muted\">(fark, tipik hatanın altında)</span>";
        } else if (a.level === "mid") {
          cls += " ms-agree-mid";
          text = bucket.label + " · <b>Hafif ayrışma</b> <span class=\"muted\">(fark tipik hataya yakın)</span>";
        } else {
          cls += " ms-agree-low";
          text = bucket.label + " · <b>Belirgin ayrışma</b> <span class=\"muted\">(fark tipik hatanın üstünde — temkinli yaklaş)</span>";
        }
        return '<div class="' + cls + '"><span class="ms-verdict-range">' + bucket.range + '</span>' +
          '<span class="ms-verdict-text">' + text + '</span></div>';
      }).join("") + '</div>' +
      '<p class="ms-agree-note">GFS ' +
      new Date(gfsRun.run_id_utc).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" }) +
      " döngüsü · ECMWF " +
      new Date(ecmwfRun.run_id_utc).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" }) +
      ' döngüsü · tarihsel hata referans alınarak ölçeklenir, yeterli geçmiş skor olmayan vadeler kıyaslanmaz.</p>';
  }
  function renderVerdict() {
    root.querySelector(".ms-verdict").innerHTML = VERDICT_BUCKETS.map(function (bucket) {
      var v = verdictFor(bucket);
      var cls = "ms-verdict-chip", text;
      if (v.state === "none") {
        text = bucket.label + " <span class=\"muted\">· henüz yeterli veri yok</span>";
      } else if (v.state === "tie") {
        text = bucket.label + " <span class=\"muted\">· iki model de benzer (ACC " + fmt(v.gfsAvg, 2) + ")</span>";
      } else {
        cls += " ms-verdict-" + v.winner;
        text = bucket.label + " · <b>" + NAMES[v.winner] + "</b> daha isabetli" +
          " <span class=\"muted\">(ACC " + fmt(v.winner === "gfs" ? v.gfsAvg : v.ecmwfAvg, 2) +
          " / " + fmt(v.winner === "gfs" ? v.ecmwfAvg : v.gfsAvg, 2) + ")</span>";
      }
      return '<div class="' + cls + '"><span class="ms-verdict-range">' + bucket.range + '</span>' +
        '<span class="ms-verdict-text">' + text + '</span></div>';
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
    var height = 285;
    var margin = { left: 50, right: 26, top: 18, bottom: 40 };
    var info = VARIABLES[state.variable];
    // F+0 is the ideal reference (ACC = 1) for every variable.
    var leads = ALL_LEADS;
    var values = [];
    leads.forEach(function (lead) {
      ["gfs", "ecmwf"].forEach(function (model) {
        var value = entry(model, lead)[info.metric];
        if (value !== null && lead !== 0) values.push(value);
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
          "tarihsel GFS/ECMWF tekil döngü arşivi 2 Nis 2026'dan itibaren eşleştiriliyor"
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
      min = Math.max(-1, Math.floor((lowest - padding) * 100) / 100);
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
    for (var tickIndex = 0; tickIndex <= 4; tickIndex++) {
      var tickValue = min + (max - min) * tickIndex / 4;
      var tickY = y(tickValue);
      appendSvgNode(svg, "line", {
        x1: margin.left, x2: width - margin.right, y1: tickY, y2: tickY,
        stroke: "rgba(204,225,239,.13)", "stroke-dasharray": "3 4"
      });
      appendSvgNode(svg, "text", {
        x: margin.left - 8, y: tickY + 4, "text-anchor": "end",
        fill: "#9bb1bf", "font-size": 11
      }, fmt(tickValue, info.metric === "acc" ? 2 : info.digits));
    }
    var narrow = width < 520;
    leads.forEach(function (lead, index) {
      // Plot every 24-hour score; thin the tick labels on narrow screens.
      if (narrow && (leads.length - 1 - index) % 2 !== 0) return;
      appendSvgNode(svg, "text", {
        x: x(lead), y: height - margin.bottom + 18, "text-anchor": "middle",
        fill: "#c9dbe4", "font-size": 10
      }, "F+" + lead);
    });
    appendSvgNode(svg, "text", {
      x: (margin.left + width - margin.right) / 2, y: height - 5,
      "text-anchor": "middle", fill: "#9bb1bf", "font-size": 11
    }, "Tahmin vadesi");
    ["gfs", "ecmwf"].forEach(function (model) {
      var path = "", active = false, points = [];
      leads.forEach(function (lead) {
        var stats = entry(model, lead);
        var value = stats[info.metric];
        if (value === null) { active = false; return; }
        var point = { lead: lead, x: x(lead), y: y(value), value: value, stats: stats };
        points.push(point);
        path += (active ? "L" : "M") + point.x.toFixed(1) + " " + point.y.toFixed(1) + " ";
        active = true;
      });
      if (path) {
        appendSvgNode(svg, "path", {
          d: path.trim(), fill: "none", stroke: COLORS[model],
          "stroke-width": 2.6, "stroke-linecap": "round", "stroke-linejoin": "round"
        });
      }
      points.forEach(function (point) {
        appendSvgNode(svg, "circle", {
          cx: point.x, cy: point.y, r: 4.2, fill: COLORS[model],
          stroke: "#0d2130", "stroke-width": 1.5
        });
      });
    });
    attachTooltip(svg, host, leads, x, y, width, height, margin, info);
  }
  function attachTooltip(svg, host, leads, x, y, width, height, margin, info) {
    var cross = appendSvgNode(svg, "line", {
      y1: margin.top, y2: height - margin.bottom, stroke: "rgba(204,225,239,.45)",
      "stroke-dasharray": "3 3", visibility: "hidden"
    });
    var tip = document.createElement("div");
    tip.className = "ms-tooltip";
    tip.hidden = true;
    host.appendChild(tip);
    function line(model, lead) {
      var e = entry(model, lead), v = e[info.metric];
      var color = '<i style="background:' + COLORS[model] + '"></i>';
      if (v === null) return '<div>' + color + NAMES[model] + ' <span class="muted">veri yok (N=' + e.n + ')</span></div>';
      var main = info.metric === "acc" ? "ACC " + fmt(v, 3) : "MAE " + fmt(v, info.digits) + " " + info.unit;
      var errorText = info.method === "radiosonde"
        ? "RMSE " + fmt(e.rmse, info.digits) : "MAE " + fmt(e.mae, info.digits) + " " + info.unit;
      var extra = e.baseline ? " · referans" :
        " · " + errorText + " · bias " + fmt(e.bias, info.digits) + " · N=" + e.n;
      return '<div>' + color + '<b>' + NAMES[model] + '</b> ' + main + extra + '</div>';
    }
    function show(event) {
      var box = svg.getBoundingClientRect();
      var px = (event.clientX - box.left) * width / box.width;
      var best = leads[0];
      leads.forEach(function (lead) { if (Math.abs(x(lead) - px) < Math.abs(x(best) - px)) best = lead; });
      cross.setAttribute("x1", x(best)); cross.setAttribute("x2", x(best));
      cross.setAttribute("visibility", "visible");
      tip.innerHTML = '<strong>F+' + best + '</strong>' + line("gfs", best) + line("ecmwf", best);
      tip.hidden = false;
      var left = x(best) * box.width / width;
      var tw = tip.offsetWidth;
      tip.style.left = Math.max(4, Math.min(box.width - tw - 4, left - tw / 2)) + "px";
    }
    function hide() { tip.hidden = true; cross.setAttribute("visibility", "hidden"); }
    svg.addEventListener("pointermove", show);
    svg.addEventListener("pointerdown", show);
    svg.addEventListener("pointerleave", hide);
  }
  function renderTable() {
    var info = VARIABLES[state.variable];
    var upperAir = info.method === "radiosonde";
    var cols = upperAir ? ["ACC", "RMSE", "bias", "N"] : ["ACC", "MAE", "bias", "N"];
    var head = "<tr><th>Vade</th>" + ["GFS", "ECMWF"].map(function (name) {
      return cols.map(function (col) { return "<th>" + name + " " + col + "</th>"; }).join("");
    }).join("") + "</tr>";
    function value(row, key, digits, suffix) {
      return row[key] === null ? '<span class="muted">—</span>' : fmt(row[key], digits) + (suffix || "");
    }
    function cells(row) {
      return "<td>" + value(row, "acc", 3, "") + "</td><td>" +
        value(row, upperAir ? "rmse" : "mae", info.digits, " " + info.unit) + "</td><td>" +
        value(row, "bias", info.digits, " " + info.unit) + "</td><td>" + (row.baseline ? "—" : row.n) + "</td>";
    }
    var body = ALL_LEADS.map(function (lead) {
      return "<tr><td>F+" + lead + "</td>" + cells(entry("gfs", lead)) + cells(entry("ecmwf", lead)) + "</tr>";
    }).join("");
    root.querySelector(".ms-table").innerHTML = "<thead>" + head + "</thead><tbody>" + body + "</tbody>";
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
    root.querySelector(".ms-intro").textContent = info.method === "radiosonde"
      ? "500/850 hPa tahminleri önce NOAA NWSTG/GTS radiosonde raporlarıyla, canlı rapor bulunmadığında NOAA IGRA 2.2 arşiviyle doğrulanır. ACC, 1991–2020 aylık ve sinoptik-saat klimatolojisine göre hesaplanır; 1 en iyi değerdir."
      : "Yüzey tahminleri aynı geçerlilik saatindeki Eyüpsultan istasyon ölçümleriyle eşleştirilir. ACC, tahmin ve ölçümün saat-saat ortalamadan sapmalarının ne kadar uyumlu olduğunu gösterir; günlük döngü çıkarıldığı için gerçek beceriyi ölçer. 1 en iyidir. Tablo ve tooltip ortalama mutlak hatayı (MAE) ve bias'ı da verir.";
    activePanels().forEach(function (panel) {
      var cell = root.querySelector('[data-panel="' + panel.id + '"]');
      cell.querySelector("h3").textContent = "Tahmin vadesi · F+" +
        "0–F+" + LEADS[LEADS.length - 1] + " · ACC";
      drawPanel(panel, cell.querySelector(".ms-chart"));
    });
    renderVerdict();
    renderAgreement();
    renderTable();
    var matched = state.data.matched[state.variable];
    root.querySelector(".ms-status").textContent =
      "Arşiv: GFS " + state.data.gfsRuns + " döngü · ECMWF " + state.data.ecmwfRuns +
      " döngü · Eşleşme: GFS " + matched.gfs + ", ECMWF " + matched.ecmwf +
      (info.method === "radiosonde"
        ? " · radiosonde sounding: " + state.data.radiosondeSoundings +
          " · NWSTG/GTS: " + (gtsCounts.soundings || 0) +
          " · IGRA yedek: " + (igraCounts.soundings || 0) +
          " · canlı akış: " + (radiosondeLiveFeed.status || "bilinmiyor") +
          " · istasyon noktası tahmin arşivi GFS " + state.data.radiosondeModelRuns.gfs + "/" + state.data.gfsRuns +
          ", ECMWF " + state.data.radiosondeModelRuns.ecmwf + "/" + state.data.ecmwfRuns +
          " · gerçekleşme 45 gün / tahmin arşivi 56 gün" +
          " · tek seferlik tarihsel arşiv: " + (state.data.historicalBackfill.status || "yok") +
          " · ölçüm eşleştirme ±90 dk" +
          (state.variable === "tmp850mb" && (state.data.fallback.tmp850mb.gfs + state.data.fallback.tmp850mb.ecmwf) > 0
            ? " · 850 hPa eşleşmelerinin GFS " + state.data.fallback.tmp850mb.gfs + ", ECMWF " +
              state.data.fallback.tmp850mb.ecmwf + " tanesi istasyon-noktası serisi olmayan eski döngülerde Eyüpsultan noktası serisinden alındı (≈20–25 km fark; iki model için aynı yöntem)"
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
    '<h2>Model skoru: GFS ↔ ECMWF</h2>' +
    '<p class="ms-intro">Tahmin ve doğrulama yöntemi seçilen değişkene göre uygulanır.</p>' +
    '<div class="ms-tabs" role="tablist" aria-label="Doğrulanan değişken"></div>' +
    '<div class="ms-legend"><span><i style="background:' + COLORS.gfs + '"></i>GFS</span><span><i style="background:' + COLORS.ecmwf + '"></i>ECMWF IFS</span></div>' +
    '<p class="ms-verdict-lead">Bugün hangi modele bakmalı?</p>' +
    '<div class="ms-verdict"></div>' +
    '<div class="ms-agree"></div>' +
    '<div class="ms-grid ms-grid-single">' +
      '<div class="ms-cell" data-panel="all"><h3></h3><div class="ms-chart"></div></div>' +
    '</div>' +
    '<details class="ms-table-wrap"><summary>Sayısal değerler · skor, hata, bias ve eşleşme sayısı</summary><table class="ms-table"></table></details>' +
    '<p class="ms-note">500 hPa ve 850 hPa için canlı gerçekleşme kaynağı NOAA NWSTG/GTS sabit kara radiosonde TEMP raporlarıdır; yeni GTS raporu yoksa NOAA IGRA 2.2 kullanılır. IGRA geçmiş pencereyi ve BUFR tabanlı eksik tamamlama verilerini sağlar. 00Z/12Z model başlangıçları aynı sounding zamanlarıyla eşleştirilir; TEMP seviyeleri fırlatma saatini, IGRA ise varsa gerçek seviye zamanını kullanır. Tahmin dizisindeki en yakın ±90 dakika noktası seçilir. ACC, 1991–2020 ay/sounding-saati klimatolojik anomalileri üzerinden hesaplanır. F+0 yalnızca 1,000 ideal referans çizgisidir; örnek sayısına katılmaz. 2 m sıcaklık, 10 m rüzgâr ve yağış Eyüpsultan yüzey istasyonuyla doğrulanır; bunların ACC değeri, ölçüm penceresindeki UTC saatine göre ortalamadan sapmalar üzerinden hesaplanır.</p>' +
    '<p class="ms-status">Tahmin ve gözlem arşivleri yükleniyor…</p><p class="ms-meta"></p>';

  root.addEventListener("click", function (event) {
    var key = event.target && event.target.getAttribute && event.target.getAttribute("data-var");
    if (key && VARIABLES[key]) {
      state.variable = key;
      if (state.data) render();
    }
  });

  Promise.all([
    fetch("/api/history/eyupsultan?hours=384", { cache: "no-store" }).then(function (response) {
      if (!response.ok) throw new Error("Eyüpsultan ölçüm arşivi HTTP " + response.status);
      return response.json();
    }),
    fetch("/gfs/verification", { cache: "no-store" }).then(function (response) {
      if (!response.ok) throw new Error("GFS tahmin arşivi HTTP " + response.status);
      return response.json();
    }),
    fetch("/ecmwf/verification", { cache: "no-store" }).then(function (response) {
      if (!response.ok) throw new Error("ECMWF tahmin arşivi HTTP " + response.status);
      return response.json();
    }),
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
    fetch("/data/model-score-backfill.json", { cache: "no-store" }).then(function (response) {
      if (!response.ok) return { status: "not_published", pairs: {} };
      return response.json();
    }).catch(function () {
      return { status: "not_published", pairs: {} };
    })
  ]).then(function (results) {
    if (results.some(function (document) { return document && document.ok === false; })) {
      throw new Error("Arşiv servislerinden biri doğrulama verisi döndürmedi");
    }
    state.data = buildData(results[0], results[1], results[2], results[3], results[4]);
    render();
  }).catch(function (error) {
    var status = root.querySelector(".ms-status");
    if (status) status.textContent = "Doğrulama verisi yüklenemedi: " + (error.message || error);
  });

  window.addEventListener("resize", function () {
    if (state.data) render();
  });
})();
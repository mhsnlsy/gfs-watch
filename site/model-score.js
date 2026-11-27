/* GFS / ECMWF skill verification by valid time.
 * Upper air: compare each forecast with the latest later cycle of the same model
 * that verifies the exact same valid time (analysis proxy, not an independent obs).
 * Surface: compare with independent Eyupsultan station observations.
 */
(function () {
  "use strict";
  var root = document.getElementById("model-score-panel");
  if (!root) return;

  var COLORS = { gfs: "#F1C98B", ecmwf: "#7DD3D7" };
  var NAMES = { gfs: "GFS", ecmwf: "ECMWF IFS" };
  var LEADS = [24, 48, 72, 96, 120, 168, 192, 216, 240];
  var PANELS = [
    { id: "near", title: "Yakın ve orta vade · F+0–F+120", leads: [0, 24, 48, 72, 96, 120] },
    { id: "far", title: "Uzun vade · F+168–F+240", leads: [168, 192, 216, 240] }
  ];
  var SURFACE_PANELS = [
    { id: "near", title: "Yakın ve orta vade · F+24–F+120", leads: [24, 48, 72, 96, 120] },
    { id: "far", title: "Uzun vade · F+168–F+240", leads: [168, 192, 216, 240] }
  ];
  var VARIABLES = {
    hgt500mb: {
      label: "500 hPa", title: "500 hPa jeopotansiyel yükseklik",
      field: "geopotential_height_500hpa_m", unit: "m", digits: 0, method: "cycle", metric: "acc"
    },
    tmp850mb: {
      label: "850 hPa", title: "850 hPa sıcaklık",
      field: "temperature_850hpa_c", unit: "°C", digits: 1, method: "cycle", metric: "acc"
    },
    tmp2m: {
      label: "2 m", title: "2 m sıcaklık",
      field: "temperature_2m_c", observed: "temperature_c",
      unit: "°C", digits: 1, method: "station", metric: "mae"
    },
    wind10m: {
      label: "10 m rüzgâr", title: "10 m rüzgâr hızı",
      field: "wind_speed_10m_kmh", observed: "wind_speed_kmh",
      unit: "km/sa", digits: 1, method: "station", metric: "mae"
    },
    rain6h: {
      label: "Yağış", title: "6 saatlik yağış",
      field: "precipitation_6h_mm", observed: "rain_6h_mm",
      unit: "mm", digits: 1, method: "station", metric: "mae"
    }
  };
  var MIN_SAMPLES = 8;
  var OBSERVATION_MATCH_MS = 45 * 60 * 1000;
  var SAME_VALID_TIME_MATCH_MS = 60 * 1000;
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
  function findPointAtValidTime(run, targetMs, toleranceMs) {
    var best = null, smallestGap = toleranceMs + 1;
    run.forecast_6_hourly.forEach(function (point) {
      var stamp = validTime(point);
      if (!Number.isFinite(stamp)) return;
      var gap = Math.abs(stamp - targetMs);
      if (gap < smallestGap) {
        smallestGap = gap;
        best = point;
      }
    });
    return smallestGap <= toleranceMs ? best : null;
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
  function valueFor(variable, point) {
    return finite(point && point[VARIABLES[variable].field]);
  }
  function latestLaterCyclePoint(runs, sourceRun, targetMs, field) {
    var originMs = runTime(sourceRun);
    var best = null;
    runs.forEach(function (candidateRun) {
      var initMs = runTime(candidateRun);
      // The confirming cycle must be newer than the original forecast and
      // strictly earlier than the valid time. F0 is intentionally not used.
      if (!Number.isFinite(initMs) || initMs <= originMs || initMs >= targetMs) return;
      var point = findPointAtValidTime(candidateRun, targetMs, SAME_VALID_TIME_MATCH_MS);
      if (!point || finite(point[field]) === null) return;
      if (!best || initMs > best.initMs) {
        best = {
          run: candidateRun,
          point: point,
          initMs: initMs,
          referenceLead: finite(point.forecast_hour)
        };
      }
    });
    return best;
  }
  function statsForPairs(pairs, minimum) {
    var n = pairs.length;
    if (!n) return { n: 0, mae: null, rmse: null, bias: null, acc: null,
      accuracy: null, referenceLeadAvg: null, referenceRuns: 0 };
    var errors = pairs.map(function (pair) { return pair.forecast - pair.reference; });
    var mae = errors.reduce(function (sum, error) { return sum + Math.abs(error); }, 0) / n;
    var rmse = Math.sqrt(errors.reduce(function (sum, error) { return sum + error * error; }, 0) / n);
    var bias = errors.reduce(function (sum, error) { return sum + error; }, 0) / n;
    var referenceMean = pairs.reduce(function (sum, pair) { return sum + pair.reference; }, 0) / n;
    var numerator = 0, forecastVariance = 0, referenceVariance = 0;
    pairs.forEach(function (pair) {
      var forecastAnomaly = pair.forecast - referenceMean;
      var referenceAnomaly = pair.reference - referenceMean;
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
  function collectCycleVerifiedModel(runs, variable) {
    var field = VARIABLES[variable].field;
    var byLead = {};
    LEADS.forEach(function (lead) { byLead[lead] = []; });
    runs.forEach(function (sourceRun) {
      var sourceRunMs = runTime(sourceRun);
      var pointByLead = new Map();
      sourceRun.forecast_6_hourly.forEach(function (point) {
        var lead = finite(point.forecast_hour);
        if (lead !== null) pointByLead.set(Math.round(lead), point);
      });
      LEADS.forEach(function (lead) {
        var sourcePoint = pointByLead.get(lead);
        if (!sourcePoint) return;
        var targetMs = validTime(sourcePoint);
        var forecast = valueFor(variable, sourcePoint);
        if (!Number.isFinite(targetMs) || forecast === null || targetMs <= sourceRunMs) return;
        var confirming = latestLaterCyclePoint(runs, sourceRun, targetMs, field);
        if (!confirming) return;
        var reference = valueFor(variable, confirming.point);
        if (reference === null) return;
        byLead[lead].push({
          forecast: forecast,
          reference: reference,
          referenceLead: confirming.referenceLead,
          referenceRun: confirming.run.run_id_utc,
          validTime: sourcePoint.valid_time_utc
        });
      });
    });
    var scores = {};
    LEADS.forEach(function (lead) { scores[lead] = statsForPairs(byLead[lead], MIN_SAMPLES); });
    // F+0 is the ideal analysis anchor (ACC=1); it is not counted as a sample.
    scores[0] = {
      n: 0, acc: 1, mae: null, rmse: null, bias: null, accuracy: null,
      referenceLeadAvg: null, referenceRuns: 0, baseline: true
    };
    return { scores: scores, matched: LEADS.reduce(function (sum, lead) {
      return sum + byLead[lead].length;
    }, 0) };
  }
  function collectStationVerifiedModel(runs, observations, variable, model) {
    var info = VARIABLES[variable];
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
        byLead[lead].push({
          forecast: forecast,
          reference: actual,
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
  function buildData(history, gfsDocument, ecmwfDocument) {
    var observations = prepareObservations(history.samples);
    var runs = {
      gfs: readRuns(gfsDocument, "comparison_runs"),
      ecmwf: readRuns(ecmwfDocument, "runs")
    };
    var models = {}, matched = {};
    Object.keys(VARIABLES).forEach(function (variable) {
      var gfsResult = VARIABLES[variable].method === "cycle"
        ? collectCycleVerifiedModel(runs.gfs, variable)
        : collectStationVerifiedModel(runs.gfs, observations, variable, "gfs");
      var ecmwfResult = VARIABLES[variable].method === "cycle"
        ? collectCycleVerifiedModel(runs.ecmwf, variable)
        : collectStationVerifiedModel(runs.ecmwf, observations, variable, "ecmwf");
      models[variable] = { gfs: gfsResult.scores, ecmwf: ecmwfResult.scores };
      matched[variable] = { gfs: gfsResult.matched, ecmwf: ecmwfResult.matched };
    });
    return {
      models: models,
      matched: matched,
      observations: observations.length,
      gfsRuns: runs.gfs.length,
      ecmwfRuns: runs.ecmwf.length,
      updatedAt: history.updated_at_utc || null
    };
  }
  function entry(model, lead) {
    if (lead === 0 && VARIABLES[state.variable].method === "cycle") {
      return {
        n: 0, acc: 1, mae: null, rmse: null, bias: null, accuracy: null,
        referenceLeadAvg: null, referenceRuns: 0, baseline: true
      };
    }
    return state.data.models[state.variable][model][lead] ||
      { n: 0, acc: null, mae: null, rmse: null, bias: null,
        accuracy: null, referenceLeadAvg: null, referenceRuns: 0 };
  }
  function activePanels() {
    return VARIABLES[state.variable].method === "cycle" ? PANELS : SURFACE_PANELS;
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
    var margin = { left: 50, right: 12, top: 18, bottom: 40 };
    var info = VARIABLES[state.variable];
    var values = [];
    panel.leads.forEach(function (lead) {
      ["gfs", "ecmwf"].forEach(function (model) {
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
      }, "Bu vadeler için en az " + MIN_SAMPLES + " eşleşme henüz yok");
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
      return margin.left + (lead - panel.leads[0]) /
        Math.max(1, panel.leads[panel.leads.length - 1] - panel.leads[0]) *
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
    panel.leads.forEach(function (lead) {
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
      panel.leads.forEach(function (lead) {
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
        var dot = appendSvgNode(svg, "circle", {
          cx: point.x, cy: point.y, r: 4.2, fill: COLORS[model],
          stroke: "#0d2130", "stroke-width": 1.5
        });
        var title = document.createElementNS(svg.namespaceURI, "title");
        title.textContent = NAMES[model] + " · F+" + point.lead + " · " +
          info.metric.toUpperCase() + " " + fmt(point.value, info.metric === "acc" ? 3 : info.digits) +
          " · RMSE " + fmt(point.stats.rmse, info.digits) + " " + info.unit +
          " · bias " + fmt(point.stats.bias, info.digits) + " " + info.unit +
          " · N=" + (point.stats.baseline ? "referans" : point.stats.n);
        dot.appendChild(title);
        // Inline score labels mirror the supplied chart.
        appendSvgNode(svg, "text", {
          x: point.x + 7,
          y: point.y + (model === "gfs" ? 15 : -8),
          fill: COLORS[model],
          "font-size": 10,
          "font-weight": 700
        }, fmt(point.value, info.metric === "acc" ? 3 : info.digits));
      });
    });
  }
  function renderTable() {
    var info = VARIABLES[state.variable];
    var proxy = info.method === "cycle";
    var head = proxy
      ? "<tr><th>Vade</th><th>GFS ACC</th><th>GFS RMSE</th><th>GFS bias</th><th>GFS N</th><th>GFS doğrulama F ort.</th><th>ECMWF ACC</th><th>ECMWF RMSE</th><th>ECMWF bias</th><th>ECMWF N</th><th>ECMWF doğrulama F ort.</th></tr>"
      : "<tr><th>Vade</th><th>GFS MAE</th><th>GFS bias</th><th>GFS isabet</th><th>GFS N</th><th>ECMWF MAE</th><th>ECMWF bias</th><th>ECMWF isabet</th><th>ECMWF N</th></tr>";
    function value(row, key, digits, suffix) {
      return row[key] === null ? '<span class="muted">—</span>' : fmt(row[key], digits) + (suffix || "");
    }
    var displayedLeads = proxy ? [0].concat(LEADS) : LEADS;
    var body = displayedLeads.map(function (lead) {
      var g = entry("gfs", lead), e = entry("ecmwf", lead);
      if (proxy) {
        return "<tr><td>F+" + lead + "</td>" +
          "<td>" + value(g, "acc", 3, "") + "</td><td>" + value(g, "rmse", info.digits, " " + info.unit) +
          "</td><td>" + value(g, "bias", info.digits, " " + info.unit) + "</td><td>" + (g.baseline ? "—" : g.n) +
          "</td><td>" + value(g, "referenceLeadAvg", 1, " h") +
          "</td><td>" + value(e, "acc", 3, "") + "</td><td>" + value(e, "rmse", info.digits, " " + info.unit) +
          "</td><td>" + value(e, "bias", info.digits, " " + info.unit) + "</td><td>" + (e.baseline ? "—" : e.n) +
          "</td><td>" + value(e, "referenceLeadAvg", 1, " h") + "</td></tr>";
      }
      return "<tr><td>F+" + lead + "</td><td>" + value(g, "mae", info.digits, " " + info.unit) +
        "</td><td>" + value(g, "bias", info.digits, " " + info.unit) +
        "</td><td>" + value(g, "accuracy", 0, "%") + "</td><td>" + g.n +
        "</td><td>" + value(e, "mae", info.digits, " " + info.unit) +
        "</td><td>" + value(e, "bias", info.digits, " " + info.unit) +
        "</td><td>" + value(e, "accuracy", 0, "%") + "</td><td>" + e.n + "</td></tr>";
    }).join("");
    root.querySelector(".ms-table").innerHTML = "<thead>" + head + "</thead><tbody>" + body + "</tbody>";
  }
  function render() {
    var info = VARIABLES[state.variable];
    root.querySelector(".ms-tabs").innerHTML = Object.keys(VARIABLES).map(function (key) {
      return '<button type="button" role="tab" data-var="' + key + '" aria-selected="' +
        (key === state.variable) + '"' + (key === state.variable ? ' class="on"' : '') + '>' +
        VARIABLES[key].label + '</button>';
    }).join("");
    root.querySelector(".ms-intro").textContent = info.method === "cycle"
      ? "Her tahmin, aynı modelin aynı valid time için yayımladığı en yeni sonraki döngünün kısa vadeli tahminiyle karşılaştırılır. GFS 6 saatlik, ECMWF 12 saatlik döngüler kullanır. Grafik anomali korelasyonunu (ACC) gösterir; 1'e yaklaştıkça tahmin ile son döngü daha uyumludur."
      : "Her tahmin, aynı geçerlilik saatindeki Eyüpsultan istasyon ölçümüyle eşleştirilir. Grafik ortalama mutlak hatayı (MAE) gösterir; düşük değer daha iyi tahmindir. Bias, modelin sistematik olarak yüksek (+) veya düşük (−) tahminini gösterir.";
    activePanels().forEach(function (panel) {
      var cell = root.querySelector('[data-panel="' + panel.id + '"]');
      cell.querySelector("h3").textContent = panel.title + " · " +
        (info.metric === "acc" ? "ACC" : "MAE");
      drawPanel(panel, cell.querySelector(".ms-chart"));
    });
    renderTable();
    var matched = state.data.matched[state.variable];
    root.querySelector(".ms-status").textContent =
      "Arşiv: GFS " + state.data.gfsRuns + " döngü · ECMWF " + state.data.ecmwfRuns +
      " döngü · Eşleşme: GFS " + matched.gfs + ", ECMWF " + matched.ecmwf +
      (info.method === "cycle"
        ? " · referans: valid time'dan önceki en yeni aynı-model döngüsü"
        : " · istasyon: " + state.data.observations + " ölçüm, ±45 dk tolerans") + ".";
    root.querySelector(".ms-meta").textContent = info.method === "cycle"
      ? "500/850 hPa için bu yöntem bağımsız atmosfer gözlemi değil, aynı modelin en yeni kısa-vade çıktısını analiz vekili olarak kullanır. Tablo, doğrulama döngüsünün ortalama F adımını da gösterir. 8'den az eşleşme varsa skor yayımlanmaz."
      : "Bu skorlar bağımsız Eyüpsultan istasyon ölçümlerine dayanır. 8'den az eşleşme varsa skor yayımlanmaz. Gözlem arşivinin son güncellemesi: " +
        (state.data.updatedAt ? new Date(state.data.updatedAt).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" }) : "bilinmiyor") + ".";
  }

  root.innerHTML =
    '<h2>Model skoru: GFS ↔ ECMWF</h2>' +
    '<p class="ms-intro">Tahmin ve doğrulama yöntemi seçilen değişkene göre uygulanır.</p>' +
    '<div class="ms-tabs" role="tablist" aria-label="Doğrulanan değişken"></div>' +
    '<div class="ms-legend"><span><i style="background:' + COLORS.gfs + '"></i>GFS</span><span><i style="background:' + COLORS.ecmwf + '"></i>ECMWF IFS</span></div>' +
    '<div class="ms-grid">' + PANELS.map(function (panel) {
      return '<div class="ms-cell" data-panel="' + panel.id + '"><h3></h3><div class="ms-chart"></div></div>';
    }).join("") + '</div>' +
    '<details class="ms-table-wrap"><summary>Sayısal değerler · ACC/MAE, RMSE, bias ve eşleşme sayısı</summary><table class="ms-table"></table></details>' +
    '<p class="ms-note">500 hPa jeopotansiyel yüksekliği ve 850 hPa sıcaklığı için aynı geçerlilik zamanındaki en yeni sonraki döngü kullanılır. ACC için 1 en iyi değerdir; F+0 yalnızca ideal referans çizgisidir ve örnek sayısına katılmaz. ACC -1 ile 1 arasındadır; negatif değer ters yönlü ilişkiyi gösterir. Bu iki seviye bağımsız atmosfer gözlemi değil, modelin daha yeni kısa-vade tahminiyle doğrulanır. 2 m sıcaklık, 10 m rüzgâr ve yağış ise istasyon ölçümleriyle doğrulanır.</p>' +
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
    })
  ]).then(function (results) {
    if (results.some(function (document) { return document && document.ok === false; })) {
      throw new Error("Arşiv servislerinden biri doğrulama verisi döndürmedi");
    }
    state.data = buildData(results[0], results[1], results[2]);
    render();
  }).catch(function (error) {
    var status = root.querySelector(".ms-status");
    if (status) status.textContent = "Doğrulama verisi yüklenemedi: " + (error.message || error);
  });

  window.addEventListener("resize", function () {
    if (state.data) render();
  });
})();
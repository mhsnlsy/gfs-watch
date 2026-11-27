/* GFS / ECMWF forecast verification against Eyupsultan station observations. */
(function () {
  "use strict";
  var root = document.getElementById("model-score-panel");
  if (!root) return;

  var COLORS = { gfs: "#F1C98B", ecmwf: "#7DD3D7" };
  var NAMES = { gfs: "GFS", ecmwf: "ECMWF IFS" };
  var LEADS = [6, 12, 24, 48, 72, 96, 120, 144, 168, 180];
  var PANELS = [
    { id: "near", title: "Yakın ve orta vade · F+6–F+120", leads: [6, 12, 24, 48, 72, 96, 120] },
    { id: "far", title: "Uzun vade · F+144–F+180", leads: [144, 168, 180] }
  ];
  var VARIABLES = {
    temp: { label: "2 m sıcaklık", unit: "°C", field: "temperature_2m_c", observed: "temperature_c", digits: 1 },
    wind: { label: "10 m rüzgâr", unit: "km/sa", field: "wind_speed_10m_kmh", observed: "wind_speed_kmh", digits: 1 },
    rain: { label: "6 saatlik yağış", unit: "mm", field: "precipitation_6h_mm", observed: "rain_6h_mm", digits: 1 }
  };
  var MIN_SAMPLES = 8;
  var MATCH_MS = 45 * 60 * 1000;
  var state = { variable: "temp", data: null };

  function finite(value) {
    if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
    var n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  function fmt(value, digits) {
    return value === null || value === undefined || !Number.isFinite(Number(value)) ? "—" :
      Number(value).toLocaleString("tr-TR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }
  function sampleTime(sample) {
    return Date.parse(sample.observed_at_utc || sample.source_observed_at_utc ||
      sample.logged_at_utc || sample.fetched_at_utc || "");
  }
  function prepareSamples(samples) {
    return (Array.isArray(samples) ? samples : []).filter(function (s) {
      return s && Number.isFinite(sampleTime(s));
    }).map(function (s) {
      return { time: sampleTime(s), data: s };
    }).sort(function (a, b) { return a.time - b.time; });
  }
  function nearest(samples, target) {
    var lo = 0, hi = samples.length;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (samples[mid].time < target) lo = mid + 1;
      else hi = mid;
    }
    var best = null, gap = MATCH_MS + 1;
    [lo - 1, lo].forEach(function (i) {
      if (i < 0 || i >= samples.length) return;
      var d = Math.abs(samples[i].time - target);
      if (d < gap) { gap = d; best = samples[i].data; }
    });
    return gap <= MATCH_MS ? best : null;
  }
  function readRuns(doc, key) {
    var rows = Array.isArray(doc && doc[key]) ? doc[key] : [];
    var seen = new Set();
    return rows.filter(function (run) {
      if (!run || !run.run_id_utc || !Array.isArray(run.forecast_6_hourly) || seen.has(run.run_id_utc)) return false;
      seen.add(run.run_id_utc);
      return true;
    }).sort(function (a, b) { return Date.parse(a.run_id_utc) - Date.parse(b.run_id_utc); });
  }
  function getPair(variable, model, step, observation) {
    if (variable === "rain" && model === "ecmwf" && finite(step.precipitation_interval_hours) !== 6) return null;
    var info = VARIABLES[variable];
    var forecast = finite(step[info.field]);
    var actual = finite(observation[info.observed]);
    if (variable === "rain" && actual === null) actual = finite(observation.precipitation_6h_mm);
    if (forecast === null || actual === null) return null;
    return { forecast: forecast, actual: actual, error: forecast - actual };
  }
  function scoreModel(model, runs, samples, variable) {
    var pairsByLead = {};
    LEADS.forEach(function (lead) { pairsByLead[lead] = []; });
    runs.forEach(function (run) {
      var steps = new Map();
      run.forecast_6_hourly.forEach(function (step) {
        var lead = finite(step.forecast_hour);
        if (lead !== null && LEADS.indexOf(Math.round(lead)) !== -1) steps.set(Math.round(lead), step);
      });
      LEADS.forEach(function (lead) {
        var step = steps.get(lead);
        if (!step) return;
        var valid = Date.parse(step.valid_time_utc || "");
        if (!Number.isFinite(valid) || valid > Date.now()) return;
        var obs = nearest(samples, valid);
        if (!obs) return;
        var pair = getPair(variable, model, step, obs);
        if (pair) pairsByLead[lead].push(pair);
      });
    });
    var result = {}, matched = 0;
    LEADS.forEach(function (lead) {
      var pairs = pairsByLead[lead], n = pairs.length;
      matched += n;
      var errors = pairs.map(function (p) { return p.error; });
      var mae = n ? errors.reduce(function (sum, x) { return sum + Math.abs(x); }, 0) / n : null;
      var bias = n ? errors.reduce(function (sum, x) { return sum + x; }, 0) / n : null;
      var accuracy = null;
      if (variable === "temp" && n) {
        accuracy = pairs.filter(function (p) { return Math.abs(p.error) <= 1; }).length * 100 / n;
      } else if (variable === "rain" && n) {
        accuracy = pairs.filter(function (p) { return (p.forecast >= 0.2) === (p.actual >= 0.2); }).length * 100 / n;
      }
      result[lead] = { n: n, mae: n >= MIN_SAMPLES ? mae : null,
        bias: n >= MIN_SAMPLES ? bias : null, accuracy: n >= MIN_SAMPLES ? accuracy : null };
    });
    return { scores: result, matched: matched };
  }
  function buildData(history, gfs, ecmwf) {
    var samples = prepareSamples(history.samples);
    var gfsRuns = readRuns(gfs, "comparison_runs");
    var ecmwfRuns = readRuns(ecmwf, "runs");
    var models = {}, matched = {};
    Object.keys(VARIABLES).forEach(function (variable) {
      var gs = scoreModel("gfs", gfsRuns, samples, variable);
      var es = scoreModel("ecmwf", ecmwfRuns, samples, variable);
      models[variable] = { gfs: gs.scores, ecmwf: es.scores };
      matched[variable] = { gfs: gs.matched, ecmwf: es.matched };
    });
    return { models: models, matched: matched, samples: samples.length,
      gfsRuns: gfsRuns.length, ecmwfRuns: ecmwfRuns.length,
      updatedAt: history.updated_at_utc || null };
  }
  function entry(model, lead) {
    return state.data.models[state.variable][model][lead];
  }
  function svgNode(svg, tag, attrs, text) {
    var node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    Object.keys(attrs || {}).forEach(function (key) { node.setAttribute(key, attrs[key]); });
    if (text !== undefined) node.textContent = text;
    svg.appendChild(node);
    return node;
  }
  function drawPanel(panel, host) {
    var width = Math.max(285, Math.round(host.clientWidth || 520)), height = 285;
    var m = { l: 48, r: 12, t: 18, b: 40 };
    var info = VARIABLES[state.variable], values = [];
    panel.leads.forEach(function (lead) {
      ["gfs", "ecmwf"].forEach(function (model) {
        var v = entry(model, lead).mae;
        if (v !== null) values.push(v);
      });
    });
    host.innerHTML = "";
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 " + width + " " + height);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", panel.title + " · " + info.label + " MAE");
    host.appendChild(svg);
    if (!values.length) {
      svgNode(svg, "text", { x: width / 2, y: height / 2, "text-anchor": "middle",
        fill: "#9bb1bf", "font-size": 12 }, "En az " + MIN_SAMPLES + " eşleşme henüz yok");
      return;
    }
    var max = Math.max.apply(null, values) * 1.16;
    if (max <= 0) max = 1;
    var x = function (lead) {
      return m.l + (lead - panel.leads[0]) /
        Math.max(1, panel.leads[panel.leads.length - 1] - panel.leads[0]) * (width - m.l - m.r);
    };
    var y = function (v) { return m.t + (1 - v / max) * (height - m.t - m.b); };
    for (var i = 0; i <= 4; i++) {
      var value = max * i / 4, yy = y(value);
      svgNode(svg, "line", { x1: m.l, x2: width - m.r, y1: yy, y2: yy,
        stroke: "rgba(204,225,239,.13)", "stroke-dasharray": "3 4" });
      svgNode(svg, "text", { x: m.l - 7, y: yy + 4, "text-anchor": "end",
        fill: "#9bb1bf", "font-size": 11 }, fmt(value, 1));
    }
    panel.leads.forEach(function (lead) {
      svgNode(svg, "text", { x: x(lead), y: height - m.b + 18,
        "text-anchor": "middle", fill: "#c9dbe4", "font-size": 11 }, "F+" + lead);
    });
    svgNode(svg, "text", { x: (m.l + width - m.r) / 2, y: height - 5,
      "text-anchor": "middle", fill: "#9bb1bf", "font-size": 11 }, "Tahmin vadesi");
    ["gfs", "ecmwf"].forEach(function (model) {
      var path = "", active = false, points = [];
      panel.leads.forEach(function (lead) {
        var stats = entry(model, lead);
        if (stats.mae === null) { active = false; return; }
        var p = { lead: lead, x: x(lead), y: y(stats.mae), stats: stats };
        points.push(p);
        path += (active ? "L" : "M") + p.x.toFixed(1) + " " + p.y.toFixed(1) + " ";
        active = true;
      });
      if (path) svgNode(svg, "path", { d: path.trim(), fill: "none",
        stroke: COLORS[model], "stroke-width": 2.5, "stroke-linecap": "round", "stroke-linejoin": "round" });
      points.forEach(function (p) {
        var dot = svgNode(svg, "circle", { cx: p.x, cy: p.y, r: 4.2, fill: COLORS[model],
          stroke: "#0d2130", "stroke-width": 1.5 });
        var title = document.createElementNS(svg.namespaceURI, "title");
        title.textContent = NAMES[model] + " · F+" + p.lead + " · MAE " +
          fmt(p.stats.mae, info.digits) + " " + info.unit + " · bias " +
          fmt(p.stats.bias, info.digits) + " " + info.unit + " · N=" + p.stats.n;
        dot.appendChild(title);
      });
    });
  }
  function render() {
    var info = VARIABLES[state.variable];
    root.querySelector(".ms-tabs").innerHTML = Object.keys(VARIABLES).map(function (key) {
      return '<button type="button" role="tab" data-var="' + key + '" aria-selected="' +
        (key === state.variable) + '"' + (key === state.variable ? ' class="on"' : '') + '>' +
        VARIABLES[key].label + '</button>';
    }).join("");
    PANELS.forEach(function (panel) {
      var cell = root.querySelector('[data-panel="' + panel.id + '"]');
      cell.querySelector("h3").textContent = panel.title + " · MAE";
      drawPanel(panel, cell.querySelector(".ms-chart"));
    });
    var head = "<tr><th>Vade</th><th>GFS MAE</th><th>GFS bias</th><th>GFS N</th>" +
      "<th>ECMWF MAE</th><th>ECMWF bias</th><th>ECMWF N</th>" +
      (state.variable === "temp" ? "<th>±1 °C isabeti GFS</th><th>±1 °C isabeti ECMWF</th>" :
       state.variable === "rain" ? "<th>Yağış isabeti GFS</th><th>Yağış isabeti ECMWF</th>" : "") + "</tr>";
    var body = LEADS.map(function (lead) {
      var g = entry("gfs", lead), e = entry("ecmwf", lead);
      function val(row, key, digits, suffix) {
        return row[key] === null ? '<span class="muted">—</span>' : fmt(row[key], digits) + (suffix || "");
      }
      return "<tr><td>F+" + lead + "</td><td>" + val(g, "mae", info.digits, " " + info.unit) +
        "</td><td>" + val(g, "bias", info.digits, " " + info.unit) + "</td><td>" + g.n +
        "</td><td>" + val(e, "mae", info.digits, " " + info.unit) +
        "</td><td>" + val(e, "bias", info.digits, " " + info.unit) + "</td><td>" + e.n + "</td>" +
        (state.variable === "temp" || state.variable === "rain" ?
          "<td>" + val(g, "accuracy", 0, "%") + "</td><td>" + val(e, "accuracy", 0, "%") + "</td>" : "") +
        "</tr>";
    }).join("");
    root.querySelector(".ms-table").innerHTML = "<thead>" + head + "</thead><tbody>" + body + "</tbody>";
    var counts = state.data.matched[state.variable];
    root.querySelector(".ms-status").textContent =
      "Arşiv: GFS " + state.data.gfsRuns + " döngü · ECMWF " + state.data.ecmwfRuns +
      " döngü · Eşleşen tahmin/ölçüm: GFS " + counts.gfs + ", ECMWF " + counts.ecmwf +
      " · istasyon arşivi " + state.data.samples + " ölçüm · ±45 dk eşleştirme · 16 günlük karşılaştırma penceresi.";
    root.querySelector(".ms-meta").textContent =
      "En az " + MIN_SAMPLES + " eşleşmesi olmayan vadelerde hata değeri gösterilmez. " +
      "Ölçüm arşivinin son güncellemesi: " + (state.data.updatedAt ?
        new Date(state.data.updatedAt).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" }) : "bilinmiyor") + ".";
  }

  root.innerHTML =
    '<h2>Model skoru: GFS ↔ ECMWF</h2>' +
    '<p class="ms-intro">Her modelin geçmiş tahmini, aynı geçerlilik saatindeki Eyüpsultan istasyon ölçümüyle eşleştirilir. Grafik ortalama mutlak hatayı (MAE) gösterir; düşük değer daha iyi tahmindir. Bias, modelin sistematik olarak yüksek (+) veya düşük (−) tahminini gösterir.</p>' +
    '<div class="ms-tabs" role="tablist" aria-label="Doğrulanan değişken"></div>' +
    '<div class="ms-legend"><span><i style="background:' + COLORS.gfs + '"></i>GFS</span><span><i style="background:' + COLORS.ecmwf + '"></i>ECMWF IFS</span></div>' +
    '<div class="ms-grid">' + PANELS.map(function (p) {
      return '<div class="ms-cell" data-panel="' + p.id + '"><h3></h3><div class="ms-chart"></div></div>';
    }).join("") + '</div>' +
    '<details class="ms-table-wrap"><summary>Sayısal değerler · MAE, bias ve eşleşme sayısı</summary><table class="ms-table"></table></details>' +
    '<p class="ms-note">Doğrulama yalnızca bağımsız istasyon ölçümü bulunan yüzey değişkenlerinde yapılır: 2 m sıcaklık, 10 m rüzgâr ve 6 saatlik yağış. Arşivde 500 hPa / 850 hPa için aynı saatli bağımsız üst seviye gerçekleşen gözlemi bulunmadığından bu seviyelere skor verilmez. Tek nokta doğrulamasında ACC yerine doğrudan yorumlanabilen MAE ve bias kullanılır. ECMWF yağışı yalnızca 6 saatlik birikim adımlarında eşleştirilir.</p>' +
    '<p class="ms-status">Tahmin ve gözlem arşivleri yükleniyor…</p><p class="ms-meta"></p>';

  root.addEventListener("click", function (event) {
    var key = event.target && event.target.getAttribute && event.target.getAttribute("data-var");
    if (key && VARIABLES[key]) { state.variable = key; render(); }
  });

  Promise.all([
    fetch("/api/history/eyupsultan?hours=384", { cache: "no-store" }).then(function (r) {
      if (!r.ok) throw new Error("Eyüpsultan ölçüm arşivi HTTP " + r.status);
      return r.json();
    }),
    fetch("/gfs/verification", { cache: "no-store" }).then(function (r) {
      if (!r.ok) throw new Error("GFS tahmin arşivi HTTP " + r.status);
      return r.json();
    }),
    fetch("/ecmwf/verification", { cache: "no-store" }).then(function (r) {
      if (!r.ok) throw new Error("ECMWF tahmin arşivi HTTP " + r.status);
      return r.json();
    })
  ]).then(function (results) {
    if (results.some(function (doc) { return doc && doc.ok === false; })) {
      throw new Error("Arşiv servislerinden biri doğrulama verisi döndürmedi");
    }
    state.data = buildData(results[0], results[1], results[2]);
    render();
  }).catch(function (error) {
    var status = root.querySelector(".ms-status");
    if (status) status.textContent = "Doğrulama verisi yüklenemedi: " + (error.message || error);
  });

  window.addEventListener("resize", function () { if (state.data) render(); });
})();
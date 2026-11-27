// GFS vs ECMWF forecast score by lead time (500 hPa, 850 hPa, 2 m) for the GFS
// "Gerçekleşme" page. Data: /data/model-scores.json (scripts/model_scores.py).
(function () {
  "use strict";
  var COLORS = { gfs: "#F1C98B", ecmwf: "#7DD3D7" };
  var NAMES = { gfs: "GFS", ecmwf: "ECMWF IFS" };
  var VARIABLES = ["hgt500mb", "tmp850mb", "tmp2m"];
  var PANELS = [
    { id: "near", title: "Yakın ve orta vade · 0–120 saat", leads: [0, 24, 48, 72, 96, 120] },
    { id: "far", title: "Uzun vade · 168–240 saat", leads: [168, 192, 216, 240] }
  ];
  var NS = "http://www.w3.org/2000/svg";
  var root = document.getElementById("model-score-panel");
  if (!root) return;
  var state = { data: null, variable: "hgt500mb" };

  function fmt(value, digits) {
    return Number(value).toLocaleString("tr-TR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }
  function el(tag, attrs, parent) {
    var node = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach(function (key) { node.setAttribute(key, attrs[key]); });
    if (parent) parent.appendChild(node);
    return node;
  }
  function entry(model, variable, lead) {
    var table = state.data.models[model] && state.data.models[model][variable];
    return (table && table[String(lead)]) || { acc: null, rmse: null, n: 0 };
  }
  function niceTicks(min, max) {
    var span = max - min || 0.02;
    var raw = span / 4;
    var pow = Math.pow(10, Math.floor(Math.log10(raw)));
    var step = [1, 2, 2.5, 5, 10].map(function (m) { return m * pow; }).find(function (s) { return s >= raw; });
    var start = Math.floor(min / step) * step;
    var ticks = [];
    for (var v = start; v <= max + step * 0.999; v += step) ticks.push(Math.round(v / step) * step);
    return { ticks: ticks, step: step };
  }

  function drawPanel(panel, host, tooltip) {
    var W = Math.max(280, Math.round(host.clientWidth || (panel.id === "near" ? 560 : 330))), H = 300;
    var m = { l: 48, r: 14, t: 14, b: 40 };
    var values = [];
    panel.leads.forEach(function (lead) {
      Object.keys(COLORS).forEach(function (model) {
        var v = entry(model, state.variable, lead).acc;
        if (v !== null) values.push(v);
      });
    });
    host.innerHTML = "";
    var svg = el("svg", { viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": panel.title + " model skoru" }, host);
    svg.style.touchAction = "pan-y";
    if (values.length < 2 && !(values.length === 1 && panel.leads[0] === 0)) {
      var note = el("text", { x: W / 2, y: H / 2, "text-anchor": "middle", fill: "#9bb1bf", "font-size": 13 }, svg);
      note.textContent = "Bu vadeler için yeterli veri henüz birikmedi";
      return;
    }
    var lo = Math.min.apply(null, values), hi = Math.max.apply(null, values);
    var pad = (hi - lo || 0.02) * 0.12;
    var scale = niceTicks(lo - pad, hi + pad);
    scale.ticks = scale.ticks.filter(function (tick) { return tick <= 1.0000001; });  // ACC cannot exceed 1
    if (scale.ticks.length < 2) scale.ticks = [Math.floor(lo * 100) / 100, 1];
    var yMin = scale.ticks[0], yMax = Math.max(scale.ticks[scale.ticks.length - 1], hi);
    var digits = scale.step >= 0.1 ? 1 : scale.step >= 0.01 ? 2 : 3;
    var x0 = panel.leads[0], x1 = panel.leads[panel.leads.length - 1];
    var X = function (lead) { return m.l + (lead - x0) / (x1 - x0) * (W - m.l - m.r); };
    var Y = function (v) { return m.t + (1 - (v - yMin) / (yMax - yMin)) * (H - m.t - m.b); };

    scale.ticks.forEach(function (tick) {
      el("line", { x1: m.l, x2: W - m.r, y1: Y(tick), y2: Y(tick), stroke: "rgba(204,225,239,.12)", "stroke-dasharray": "3 4" }, svg);
      var label = el("text", { x: m.l - 8, y: Y(tick) + 4, "text-anchor": "end", fill: "#9bb1bf", "font-size": 12 }, svg);
      label.textContent = fmt(tick, digits);
    });
    panel.leads.forEach(function (lead) {
      var label = el("text", { x: X(lead), y: H - m.b + 18, "text-anchor": "middle", fill: "#c9dbe4", "font-size": 12 }, svg);
      label.textContent = lead;
    });
    var axis = el("text", { x: (m.l + W - m.r) / 2, y: H - 6, "text-anchor": "middle", fill: "#9bb1bf", "font-size": 12 }, svg);
    axis.textContent = "Tahmin vadesi (saat)";
    el("line", { x1: m.l, x2: m.l, y1: m.t, y2: H - m.b, stroke: "rgba(204,225,239,.3)" }, svg);
    el("line", { x1: m.l, x2: W - m.r, y1: H - m.b, y2: H - m.b, stroke: "rgba(204,225,239,.3)" }, svg);

    Object.keys(COLORS).forEach(function (model) {
      var points = panel.leads.map(function (lead) {
        var v = entry(model, state.variable, lead).acc;
        return v === null ? null : { lead: lead, x: X(lead), y: Y(v) };
      });
      var path = "", pen = false;
      points.forEach(function (p) {
        if (!p) { pen = false; return; }
        path += (pen ? "L" : "M") + p.x.toFixed(1) + " " + p.y.toFixed(1) + " ";
        pen = true;
      });
      if (path) el("path", { d: path, fill: "none", stroke: COLORS[model], "stroke-width": 2.5, "stroke-linejoin": "round", "stroke-linecap": "round" }, svg);
      points.forEach(function (p) {
        if (p) el("circle", { cx: p.x, cy: p.y, r: 4.2, fill: COLORS[model], stroke: "#0d2130", "stroke-width": 1.5 }, svg);
      });
    });

    var cross = el("line", { y1: m.t, y2: H - m.b, stroke: "rgba(231,242,246,.45)", "stroke-dasharray": "4 3", visibility: "hidden" }, svg);
    function show(event) {
      var box = svg.getBoundingClientRect();
      var px = (event.clientX - box.left) / box.width * W;
      var best = panel.leads.reduce(function (a, b) { return Math.abs(X(b) - px) < Math.abs(X(a) - px) ? b : a; });
      cross.setAttribute("x1", X(best)); cross.setAttribute("x2", X(best)); cross.setAttribute("visibility", "visible");
      var info = state.data.variables[state.variable];
      var rows = Object.keys(COLORS).map(function (model) {
        var e = entry(model, state.variable, best);
        var body = e.acc === null
          ? '<span class="ms-muted">veri birikiyor (' + e.n + '/' + state.data.min_samples + ')</span>'
          : 'ACC <b>' + fmt(e.acc, 3) + '</b> · hata ' + fmt(e.rmse, 1) + ' ' + info.unit + ' · ' + e.n + ' eşleşme';
        return '<div><i style="background:' + COLORS[model] + '"></i><b>' + NAMES[model] + '</b> ' + body + '</div>';
      }).join("");
      tooltip.innerHTML = '<strong>' + (best === 0 ? "Analiz (0 saat)" : best + " saat sonrası") + ' · ' + info.label + '</strong>' + rows;
      tooltip.hidden = false;
      var wrap = host.getBoundingClientRect();
      var left = Math.min(Math.max(X(best) / W * box.width - 6, 6), Math.max(wrap.width - tooltip.offsetWidth - 6, 6));
      tooltip.style.left = left + "px";
      tooltip.style.top = "6px";
    }
    function hide() { cross.setAttribute("visibility", "hidden"); tooltip.hidden = true; }
    svg.addEventListener("pointermove", show);
    svg.addEventListener("pointerdown", show);
    svg.addEventListener("pointerleave", hide);
  }

  function render() {
    var data = state.data;
    var info = data.variables[state.variable];
    root.querySelector(".ms-tabs").innerHTML = VARIABLES.map(function (name) {
      var active = name === state.variable;
      return '<button type="button" role="tab" aria-selected="' + active + '" data-var="' + name + '"' + (active ? ' class="on"' : '') + '>' + data.variables[name].label + '</button>';
    }).join("");
    root.querySelector(".ms-title").textContent = info.title + " · " + data.location.name + " noktası";
    PANELS.forEach(function (panel) {
      var cell = root.querySelector('[data-panel="' + panel.id + '"]');
      cell.querySelector("h3").textContent = panel.title + " · ACC";
      drawPanel(panel, cell.querySelector(".ms-chart"), cell.querySelector(".ms-tooltip"));
    });
    var gfs = data.runs.gfs, ec = data.runs.ecmwf;
    var anyScore = PANELS.some(function (p) { return p.leads.some(function (l) { return l > 0 && entry("gfs", state.variable, l).acc !== null; }); });
    root.querySelector(".ms-status").textContent = anyScore
      ? "Arşivde GFS " + gfs.count + ", ECMWF " + ec.count + " adet 00Z çıktısı var. Son " + data.window_days + " gün, en az " + data.min_samples + " eşleşmesi olan vadeler gösterilir."
      : "Skorlar birikiyor: arşivde GFS " + gfs.count + ", ECMWF " + ec.count + " çıktı var. 24 saatlik vade için en az " + (data.min_samples + 1) + " gün, 240 saatlik vade için en az " + (data.min_samples + 10) + " gün çıktı gerekir.";

    var head = "<tr><th>Vade</th><th>GFS ACC</th><th>ECMWF ACC</th><th>GFS hata</th><th>ECMWF hata</th></tr>";
    var body = data.leads.map(function (lead) {
      var g = entry("gfs", state.variable, lead), e = entry("ecmwf", state.variable, lead);
      var acc = function (x) { return x.acc === null ? "—" : fmt(x.acc, 3); };
      var err = function (x) { return x.rmse === null ? "—" : fmt(x.rmse, 1) + " " + info.unit; };
      return "<tr><td>" + lead + " saat</td><td>" + acc(g) + "</td><td>" + acc(e) + "</td><td>" + err(g) + "</td><td>" + err(e) + "</td></tr>";
    }).join("");
    root.querySelector(".ms-table").innerHTML = "<thead>" + head + "</thead><tbody>" + body + "</tbody>";
    root.querySelector(".ms-meta").textContent = data.verification + " doğrulama · Kaynak: " + data.source +
      " · Güncelleme: " + new Date(data.generated_at_utc).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", dateStyle: "medium", timeStyle: "short" });
  }

  root.innerHTML =
    '<h2>Model skoru: GFS ↔ ECMWF</h2>' +
    '<p class="score-intro">İki modelin tahmini, aynı modelin sonradan ürettiği analizle karşılaştırılır. ACC 1\'e ne kadar yakınsa tahmin o kadar tutuyor; vade uzadıkça düşer.</p>' +
    '<div class="ms-tabs" role="tablist" aria-label="Değişken"></div>' +
    '<div class="ms-legend"><span><i style="background:' + COLORS.gfs + '"></i>GFS</span><span><i style="background:' + COLORS.ecmwf + '"></i>ECMWF IFS</span></div>' +
    '<h3 class="ms-title"></h3>' +
    '<div class="ms-grid">' +
    PANELS.map(function (p) { return '<div class="ms-cell" data-panel="' + p.id + '"><h3></h3><div class="ms-chart"></div><div class="ms-tooltip" hidden></div></div>'; }).join("") +
    '</div>' +
    '<p class="ms-status"></p>' +
    '<details class="ms-details"><summary>Sayısal değerler</summary><div class="ms-table-wrap"><table class="f-table ms-table"></table></div></details>' +
    '<p class="ms-meta"></p>';
  root.querySelector(".ms-tabs").addEventListener("click", function (event) {
    var name = event.target && event.target.getAttribute && event.target.getAttribute("data-var");
    if (name && state.data) { state.variable = name; render(); }
  });
  var wait = root.querySelector(".ms-status");
  wait.textContent = "Skorlar yükleniyor…";
  fetch("/data/model-scores.json", { cache: "no-store" })
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then(function (data) { state.data = data; render(); })
    .catch(function (error) { wait.textContent = "Skor verisi alınamadı: " + (error.message || error); });
  window.addEventListener("resize", function () { if (state.data) render(); });
})();

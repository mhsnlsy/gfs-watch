/* Model başarısı (F6–F384): geçmiş GFS / ECMWF / AIFS / AIGFS tahminleri gerçek ölçümlerle karşılaştırılır.
 * Tek ölçü: "100 tahminden kaçı tuttu?" (her değişkenin açık bir tolerans sınırı var).
 * Yer seviyesi: Eyüpsultan istasyonu. Üst hava: İstanbul radiosonde.
 */
(function () {
  "use strict";
  var HOUR_MS = 3600000;
  var MODELS = ["ecmwf", "aifs", "gfs", "aigfs"];
  var NAMES = { ecmwf: "ECMWF", aifs: "AIFS", gfs: "GFS", aigfs: "AIGFS" };
  // Renk körlüğüne karşı küme olarak doğrulanmış renkler; yapay zekâ modelleri ayrıca kesik çizgili.
  var COLORS = { ecmwf: "#2BA7C4", aifs: "#7C6CF0", gfs: "#C98500", aigfs: "#C2410C" };
  var DASH = { aifs: "7 5", aigfs: "7 5" };
  // F6–F384. ECMWF ve AIFS F360'ta, GFS ve AIGFS F384'te biter.
  var DAYS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
  var LAST_DAY = 16;
  // Bu puandan yakın modeller eşit sayılır: örnek sayısı daha ince bir ayrımı taşımaz.
  var TIE_POINTS = 3;
  var RAIN_MM = 0.2;
  var REFRESH_MS = 15 * 60 * 1000;

  var VARIABLES = {
    tmp2m: { label: "Sıcaklık", source: "station", field: "temperature_2m_c", unit: "°", digits: 1, tolerance: 2, min: 20,
      rule: "Tahmin, ölçülen sıcaklıktan en çok 2 °C saptıysa tuttu sayılır." },
    rain6h: { label: "Yağış", source: "station", field: "precipitation_6h_mm", unit: " mm", digits: 1, min: 20,
      rule: "6 saatlik dilimde “yağar” ya da “yağmaz” doğru bilindiyse tuttu sayılır (sınır 0,2 mm)." },
    wind10m: { label: "Rüzgâr", source: "station", field: "wind_speed_10m_kmh", unit: " km/sa", digits: 0, tolerance: 5, min: 20,
      rule: "Tahmin, ölçülen rüzgâr hızından en çok 5 km/sa saptıysa tuttu sayılır." },
    tmp850mb: { label: "850 hPa", source: "sonde", field: "temperature_850hpa_c", unit: "°", digits: 1, tolerance: 2, min: 8,
      rule: "Yaklaşık 1,5 km yükseklikteki sıcaklık. En çok 2 °C sapma tuttu sayılır." },
    hgt500mb: { label: "500 hPa", source: "sonde", field: "geopotential_height_500hpa_m", unit: " m", digits: 0, tolerance: 30, min: 8,
      rule: "Yaklaşık 5,5 km yükseklikteki basınç düzeni (jeopotansiyel). En çok 30 m sapma tuttu sayılır." }
  };

  function fmt(value, digits) {
    return Number(value).toLocaleString("tr-TR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }
  function mean(values) {
    return values.reduce(function (sum, value) { return sum + value; }, 0) / values.length;
  }

  // ---- Puanlama ------------------------------------------------------------
  function keyTime(key) { return Date.parse(key + ":00:00Z"); }
  function timeKey(time) { return new Date(time).toISOString().slice(0, 13); }
  // Aylık arşivler → { observations: {saat: değerler}, forecasts: {model: {çalışma: diziler}} }
  function mergeMonths(months) {
    var all = { observations: {}, forecasts: {} };
    MODELS.forEach(function (model) { all.forecasts[model] = {}; });
    months.forEach(function (month) {
      Object.assign(all.observations, month.observations);
      MODELS.forEach(function (model) { Object.assign(all.forecasts[model], month.forecasts[model]); });
    });
    return all;
  }
  // Çift: { key, day, forecast, actual, time }. key aynıysa aynı çalışma saati ve aynı ölçümdür.
  function archivePairs(archive, model, variable) {
    var step = VARIABLES[variable].source === "sonde" ? 24 : 6, pairs = [];
    Object.keys(archive.forecasts[model]).forEach(function (run) {
      var start = keyTime(run);
      (archive.forecasts[model][run][variable] || []).forEach(function (forecast, index) {
        if (forecast === null) return;
        var lead = (index + 1) * step, time = start + lead * HOUR_MS;
        var actual = archive.observations[timeKey(time)];
        actual = actual && actual[variable];
        if (actual === null || actual === undefined) return;
        pairs.push({ key: run + ":" + lead, day: Math.ceil(lead / 24), forecast: forecast, actual: actual, time: time });
      });
    });
    return pairs;
  }
  function isHit(variable, pair) {
    return variable === "rain6h" ? (pair.forecast >= RAIN_MM) === (pair.actual >= RAIN_MM)
      : Math.abs(pair.forecast - pair.actual) <= VARIABLES[variable].tolerance + 1e-9;
  }
  // Adil karşılaştırma: her günde bütün modeller birebir aynı ölçümlerle puanlanır.
  // Yeterli verisi olmayan model o günün dışında kalır, diğerlerini eksiltmez.
  function score(variable, pairsByModel) {
    var minimum = VARIABLES[variable].min;
    var cells = {}, used = new Map();
    MODELS.forEach(function (model) { cells[model] = {}; });
    DAYS.forEach(function (day) {
      var lists = {};
      MODELS.forEach(function (model) {
        lists[model] = (pairsByModel[model] || []).filter(function (pair) { return pair.day === day; });
      });
      var taking = MODELS.filter(function (model) { return lists[model].length >= minimum; });
      var sets = taking.map(function (model) {
        return new Set(lists[model].map(function (pair) { return pair.key; }));
      });
      taking.forEach(function (model) {
        var common = lists[model].filter(function (pair) {
          return sets.every(function (set) { return set.has(pair.key); });
        });
        if (common.length < minimum) return;
        cells[model][day] = {
          n: common.length,
          hits: common.filter(function (pair) { return isHit(variable, pair); }).length,
          error: mean(common.map(function (pair) { return Math.abs(pair.forecast - pair.actual); }))
        };
        cells[model][day].pct = cells[model][day].hits / common.length * 100;
        common.forEach(function (pair) { used.set(pair.time, pair.actual); });
      });
    });
    var times = Array.from(used.keys());
    return {
      cells: cells,
      from: times.length ? Math.min.apply(null, times) : null,
      to: times.length ? Math.max.apply(null, times) : null,
      times: times.length,
      wet: times.filter(function (time) { return used.get(time) >= RAIN_MM; }).length
    };
  }
  // values: { model: yüzde }. En iyiler ve "fark yok" bilgisi; tek model varsa kazanan yazılmaz.
  function leaders(values) {
    var present = MODELS.filter(function (model) { return values[model] !== undefined; });
    if (present.length < 2) return { best: [], equal: false, present: present };
    var top = Math.max.apply(null, present.map(function (model) { return values[model]; }));
    var best = present.filter(function (model) { return top - values[model] <= TIE_POINTS; })
      .sort(function (a, b) { return values[b] - values[a]; });
    return { best: best, equal: best.length === present.length, present: present };
  }
  // Bir vade aralığı: yalnızca aralığın tüm günlerinde puanı olan modeller, günlerin ortalamasıyla.
  function rangeValues(result, days) {
    var open = days.filter(function (day) { return MODELS.some(function (model) { return result.cells[model][day]; }); });
    var values = {};
    MODELS.forEach(function (model) {
      if (open.length && open.every(function (day) { return result.cells[model][day]; })) {
        values[model] = mean(open.map(function (day) { return result.cells[model][day].pct; }));
      }
    });
    return values;
  }

  window.__modelScore = { mergeMonths: mergeMonths, archivePairs: archivePairs, score: score, leaders: leaders, rangeValues: rangeValues };

  // ---- Görünüm -------------------------------------------------------------
  var root = document.getElementById("model-score");
  if (!root) return;
  var state = { variable: "tmp2m", day: null, archive: null, updated: null, last: {}, results: {}, error: null };
  var $ = function (selector) { return root.querySelector(selector); };
  var RANGES = [
    { name: "Yakın", days: [1, 2, 3] },
    { name: "Orta", days: [4, 5, 6, 7] },
    { name: "Uzak", days: [8, 9, 10] },
    { name: "Çok uzak", days: [11, 12, 13, 14, 15] }
  ];

  function dot(model) { return '<i class="ms-dot" style="background:' + COLORS[model] + '"></i>'; }
  function isSonde() { return VARIABLES[state.variable].source === "sonde"; }
  function hourLabel(day) { return isSonde() ? "F" + day * 24 : "F" + (day * 24 - 18) + "–" + day * 24; }
  function pct(value) { return "%" + Math.round(value); }
  function dateText(time) {
    return new Date(time).toLocaleDateString("tr-TR", { timeZone: "Europe/Istanbul", day: "numeric", month: "long" });
  }

  // Modelin yayımladığı son F saati (arşivdeki en uzun tahmin).
  function lastHour(model) {
    if (state.last[model] === undefined) {
      var runs = state.archive.forecasts[model];
      state.last[model] = Object.keys(runs).reduce(function (last, run) {
        return Math.max(last, (runs[run].tmp2m || []).length * 6);
      }, 0);
    }
    return state.last[model];
  }
  function ended(model, day) { return lastHour(model) > 0 && lastHour(model) <= (day - 1) * 24; }

  function currentResult() {
    var key = state.variable;
    if (!state.archive) return null;
    if (!state.results[key]) {
      var pairs = {};
      MODELS.forEach(function (model) { pairs[model] = archivePairs(state.archive, model, key); });
      state.results[key] = score(key, pairs);
    }
    return state.results[key];
  }

  function renderCards(result) {
    $(".ms-cards").innerHTML = RANGES.map(function (range) {
      var values = rangeValues(result, range.days);
      var lead = leaders(values);
      var last = range.days[range.days.length - 1];
      var head = '<span class="ms-when">' + range.name + " vade · " + (isSonde() ? "F" + range.days[0] * 24 : "F" + (range.days[0] * 24 - 18)) + "–" + last * 24 + "</span>";
      if (!lead.best.length) return '<div class="ms-card">' + head + "<strong>Yeterli veri yok</strong></div>";
      var title = lead.equal ? "Belirgin fark yok" : lead.best.map(function (model) {
        return '<span class="ms-name">' + dot(model) + NAMES[model] + "</span>";
      }).join(" ");
      var top = Math.round(values[lead.best[0]]);
      var note = lead.equal ? "Hepsinde 100 tahminin yaklaşık " + top + " tanesi tuttu"
        : lead.best.length > 1 ? "Başa baş: 100 tahminin yaklaşık " + top + " tanesi tuttu"
        : "En başarılı: 100 tahminin " + top + " tanesi tuttu";
      return '<div class="ms-card">' + head + "<strong>" + title + "</strong><span>" + note + "</span></div>";
    }).join("");
  }
  function renderTable(result) {
    var info = VARIABLES[state.variable];
    $(".ms-table").innerHTML = '<thead><tr><th scope="col">F saati</th>' + MODELS.map(function (model) {
      return '<th scope="col">' + dot(model) + NAMES[model] + "</th>";
    }).join("") + "</tr></thead><tbody>" + DAYS.map(function (day) {
      var values = {};
      MODELS.forEach(function (model) { if (result.cells[model][day]) values[model] = result.cells[model][day].pct; });
      var lead = leaders(values);
      return '<tr data-day="' + day + '"><th scope="row">' + hourLabel(day) + "<small>" + day + ". gün</small></th>" +
        MODELS.map(function (model) {
          var cell = result.cells[model][day];
          if (!cell) return '<td class="ms-none"><span>' + (ended(model, day) ? "bitti" : "—") + "</span></td>";
          var best = !lead.equal && lead.best.indexOf(model) >= 0;
          return '<td><span class="' + (best ? "ms-best" : "") + '" style="background:rgba(43,167,196,' +
            (0.04 + 0.5 * Math.pow(cell.pct / 100, 2)).toFixed(2) + ')"><b>' + pct(cell.pct) + "</b><small>" +
            fmt(cell.error, info.digits) + info.unit + (best ? '<em class="ms-sr"> en başarılı</em>' : "") + "</small></span></td>";
        }).join("") + "</tr>";
    }).join("") + "</tbody>";
  }
  function svgNode(parent, tag, attributes, text) {
    var node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    Object.keys(attributes).forEach(function (key) { node.setAttribute(key, attributes[key]); });
    if (text !== undefined) node.textContent = text;
    parent.appendChild(node);
    return node;
  }
  function selectDay(day) {
    state.day = day;
    Array.prototype.forEach.call(root.querySelectorAll(".ms-table tbody tr"), function (row) {
      row.className = Number(row.getAttribute("data-day")) === day ? "ms-on" : "";
    });
    if (state.mark) state.mark(day);
    var result = currentResult();
    $(".ms-readout").innerHTML = "<strong>" + hourLabel(day) + "</strong>" + MODELS.map(function (model) {
      var cell = result.cells[model][day];
      return "<span>" + dot(model) + NAMES[model] + " <b>" + (cell ? pct(cell.pct) : ended(model, day) ? "F" + lastHour(model) + "'ta bitti" : "—") + "</b></span>";
    }).join("");
  }
  function renderChart(result) {
    var host = $(".ms-chart");
    host.innerHTML = "";
    var width = Math.max(280, Math.round(host.clientWidth || 480));
    var height = width < 460 ? 260 : 330;
    var left = 44, right = 14, top = 12, bottom = 46;
    var x = function (day) { return left + (day - 1) / (LAST_DAY - 1) * (width - left - right); };
    var y = function (value) { return top + (1 - value / 100) * (height - top - bottom); };
    var svg = svgNode(host, "svg", { viewBox: "0 0 " + width + " " + height, role: "img",
      "aria-label": "F saati büyüdükçe her modelin başarı yüzdesi; sayılar tabloda" });
    [0, 25, 50, 75, 100].forEach(function (tick) {
      svgNode(svg, "line", { x1: left, x2: width - right, y1: y(tick), y2: y(tick), stroke: "rgba(204,225,239,.15)" });
      svgNode(svg, "text", { x: left - 8, y: y(tick) + 4, "text-anchor": "end", fill: "#b7cad3", "font-size": 12 }, "%" + tick);
    });
    DAYS.forEach(function (day) {
      if (day % (width < 460 ? 4 : 2)) return;
      svgNode(svg, "text", { x: x(day), y: height - bottom + 20, "text-anchor": "middle", fill: "#e7f2f6", "font-size": 12 }, "F" + day * 24);
    });
    svgNode(svg, "text", { x: (left + width - right) / 2, y: height - 6, "text-anchor": "middle", fill: "#93aebb", "font-size": 12 },
      "Tahmin kaç saat sonrası için?");
    var cross = svgNode(svg, "line", { y1: top, y2: height - bottom, stroke: "rgba(231,242,246,.5)", visibility: "hidden" });
    var dots = {};
    MODELS.forEach(function (model) {
      var path = "", open = false;
      DAYS.forEach(function (day) {
        var cell = result.cells[model][day];
        if (cell) path += (open ? "L" : "M") + x(day).toFixed(1) + " " + y(cell.pct).toFixed(1) + " ";
        open = !!cell;
      });
      var line = { d: path || "M0 0", fill: "none", stroke: COLORS[model], "stroke-width": 2.6, "stroke-linejoin": "round" };
      if (DASH[model]) line["stroke-dasharray"] = DASH[model];
      svgNode(svg, "path", line);
    });
    MODELS.forEach(function (model) {
      dots[model] = svgNode(svg, "circle", { r: 5, fill: COLORS[model], stroke: "#0f2536", "stroke-width": 2, visibility: "hidden" });
    });
    state.mark = function (day) {
      cross.setAttribute("x1", x(day));
      cross.setAttribute("x2", x(day));
      cross.setAttribute("visibility", "visible");
      MODELS.forEach(function (model) {
        var cell = result.cells[model][day];
        dots[model].setAttribute("visibility", cell ? "visible" : "hidden");
        if (cell) { dots[model].setAttribute("cx", x(day)); dots[model].setAttribute("cy", y(cell.pct)); }
      });
    };
    var pick = function (event) {
      var box = svg.getBoundingClientRect();
      var day = Math.round(((event.clientX - box.left) * width / box.width - left) / (width - left - right) * (LAST_DAY - 1)) + 1;
      day = Math.max(1, Math.min(LAST_DAY, day));
      if (day !== state.day) selectDay(day);
    };
    // iOS 12'de pointer olayları yok; dokunuş click olarak gelir.
    ["pointermove", "pointerdown", "click"].forEach(function (name) { svg.addEventListener(name, pick); });
  }
  function sampleText(result) {
    var counts = [];
    MODELS.forEach(function (model) {
      DAYS.forEach(function (day) { if (result.cells[model][day]) counts.push(result.cells[model][day].n); });
    });
    var low = Math.min.apply(null, counts), high = Math.max.apply(null, counts);
    return low === high ? String(low) : low + "–" + high;
  }
  function render() {
    var info = VARIABLES[state.variable];
    $(".ms-tabs").innerHTML = Object.keys(VARIABLES).map(function (key) {
      var on = key === state.variable;
      return '<button type="button" data-var="' + key + '" aria-pressed="' + on + '"' + (on ? ' class="on"' : "") + ">" + VARIABLES[key].label + "</button>";
    }).join("");
    $(".ms-rule").textContent = info.rule;
    var result = currentResult();
    var ready = !!result && result.from !== null;
    $(".ms-body").hidden = !ready;
    $(".ms-status").hidden = ready;
    if (!ready) {
      $(".ms-status").textContent = state.error ? "Başarı verisi şu an alınamıyor (" + state.error + "). Sayfa kendiliğinden yeniden deneyecek."
        : result ? "Bu değişken için henüz yeterli eşleşme yok."
        : "Geçmiş tahminler gerçek ölçümlerle karşılaştırılıyor…";
      return;
    }
    renderCards(result);
    renderTable(result);
    renderChart(result);
    selectDay(state.day || 1);
    var missing = MODELS.filter(function (model) { return DAYS.every(function (day) { return !result.cells[model][day]; }); });
    $(".ms-meta").textContent = dateText(result.from) + " – " + dateText(result.to) + " arası " +
      (isSonde() ? "İstanbul hava balonu ölçümleri" : "Eyüpsultan istasyonu ölçümleri") + ". Her kutuda " + sampleText(result) + " tahmin var." +
      (state.variable === "rain6h" ? " Bu dönemdeki " + result.times + " ölçümün " + result.wet + " tanesinde yağış vardı." : "") +
      (missing.length ? " " + missing.map(function (model) { return NAMES[model]; }).join(", ") + " için bu değişkende yeterli veri yok." : "") +
      (state.updated ? " Arşiv en son " + new Date(state.updated).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul",
        day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) + " güncellendi." : "");
  }

  // ---- Yükleme -------------------------------------------------------------
  function getJson(url) {
    return fetch(url, { cache: "no-cache" }).then(function (response) {
      if (!response.ok) throw new Error("HTTP " + response.status);
      return response.json();
    });
  }
  // Tahminler ve ölçümler kalıcı arşivden gelir (scripts/update_forecast_archive.mjs).
  function load() {
    var base = "/data/forecast-archive/";
    return getJson(base + "index.json").then(function (index) {
      if (state.archive && index.updated_at_utc === state.updated) return;
      return Promise.all(index.months.map(function (month) { return getJson(base + month + ".json"); })).then(function (months) {
        state.archive = mergeMonths(months);
        state.updated = index.updated_at_utc;
        state.results = {};
        state.last = {};
      });
    }).then(function () { state.error = null; render(); }, function (error) {
      if (state.archive) return; // yenileme düşerse son iyi görünüm kalır
      state.error = error && error.message || "bağlantı sorunu";
      render();
    });
  }

  root.addEventListener("click", function (event) {
    var button = event.target.closest && event.target.closest("[data-var]");
    if (!button) return;
    state.variable = button.getAttribute("data-var");
    render();
  });
  var table = $(".ms-table");
  ["mouseover", "click"].forEach(function (name) {
    table.addEventListener(name, function (event) {
      var row = event.target.closest && event.target.closest("[data-day]");
      var day = row && Number(row.getAttribute("data-day"));
      if (day && day !== state.day) selectDay(day);
    });
  });

  render();
  load();
  var loadedAt = Date.now();
  function refreshIfDue() {
    var wait = state.archive ? REFRESH_MS : 60 * 1000;
    if (document.hidden || Date.now() - loadedAt < wait) return;
    loadedAt = Date.now();
    load();
  }
  setInterval(refreshIfDue, 60 * 1000);
  document.addEventListener("visibilitychange", refreshIfDue);
  var lastWidth = window.innerWidth;
  window.addEventListener("resize", function () {
    // Telefonda kaydırma da resize üretir; yalnızca genişlik değişince çizilir.
    if (window.innerWidth === lastWidth) return;
    lastWidth = window.innerWidth;
    render();
  });
})();

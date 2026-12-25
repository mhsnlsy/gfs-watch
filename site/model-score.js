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
  var STATION_MATCH_MS = 20 * 60 * 1000;
  var WIND_WINDOW_MS = 30 * 60 * 1000;
  var SONDE_MATCH_MS = 90 * 60 * 1000;
  var RAIN_MM = 0.2;
  var REFRESH_MS = 15 * 60 * 1000;
  var STATION_HOURS = 504;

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

  function finite(value) {
    if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
    var number = Number(value);
    return Number.isFinite(number) ? number : null;
  }
  function fmt(value, digits) {
    return Number(value).toLocaleString("tr-TR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }
  function mean(values) {
    return values.reduce(function (sum, value) { return sum + value; }, 0) / values.length;
  }

  // ---- Puanlama ------------------------------------------------------------
  // Listeler birleştirilir; aynı çalışma iki listede varsa sonraki kazanır.
  function mergeRuns() {
    var byTime = new Map();
    Array.prototype.slice.call(arguments).forEach(function (list) {
      (Array.isArray(list) ? list : []).forEach(function (run) {
        var time = Date.parse(run && run.run_id_utc || "");
        if (Number.isFinite(time) && Array.isArray(run.forecast_6_hourly)) byTime.set(time, run);
      });
    });
    return Array.from(byTime.keys()).sort(function (a, b) { return a - b; }).map(function (time) {
      return { time: time, run: byTime.get(time) };
    });
  }
  // İstasyon arşivi her yoklamayı saklar; aynı ölçüm zamanından yalnızca biri tutulur.
  function prepareStation(samples, now) {
    var byTime = new Map();
    (Array.isArray(samples) ? samples : []).forEach(function (sample) {
      var time = Date.parse(sample && (sample.observed_at_utc || sample.fetched_at_utc) || "");
      if (Number.isFinite(time) && time <= now) byTime.set(time, sample);
    });
    return Array.from(byTime.keys()).sort(function (a, b) { return a - b; }).map(function (time) {
      return { time: time, sample: byTime.get(time) };
    });
  }
  function firstIndex(station, time) {
    var lo = 0, hi = station.length;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (station[mid].time < time) lo = mid + 1; else hi = mid;
    }
    return lo;
  }
  function stationValue(station, variable, target) {
    var reach = variable === "wind10m" ? WIND_WINDOW_MS : STATION_MATCH_MS;
    var key = variable === "tmp2m" ? "temperature_c" : variable === "wind10m" ? "wind_speed_kmh" : "rain_6h_mm";
    var values = [], best = null, gap = Infinity;
    for (var i = firstIndex(station, target - reach); i < station.length && station[i].time <= target + reach; i++) {
      var value = finite(station[i].sample[key]);
      if (value === null) continue;
      values.push(value);
      if (Math.abs(station[i].time - target) < gap) { gap = Math.abs(station[i].time - target); best = value; }
    }
    if (!values.length) return null;
    // Tek rüzgâr okuması çok oynaktır: saat başı çevresindeki ±30 dakikanın ortalaması alınır.
    return variable === "wind10m" ? mean(values) : best;
  }
  // Modeller yağışı 3 ya da 6 saatlik toplam verir; hepsi 6 saatlik toplama çevrilir.
  function rainSixHours(points, lead) {
    var total = 0, covered = 0;
    for (var i = points.length - 1; i >= 0; i--) {
      if (points[i].lead > lead) continue;
      if (points[i].lead <= lead - 6) break;
      var value = finite(points[i].point.precipitation_6h_mm);
      var interval = finite(points[i].point.precipitation_interval_hours);
      if (interval === null) interval = points[i].lead - (i > 0 ? points[i - 1].lead : 0);
      if (value === null) return null;
      total += value;
      covered += interval;
    }
    return covered === 6 ? total : null;
  }
  function leadPoints(run) {
    return run.forecast_6_hourly.map(function (point) {
      return { lead: finite(point && point.forecast_hour), point: point };
    }).filter(function (item) { return item.lead !== null && item.lead > 0; })
      .sort(function (a, b) { return a.lead - b.lead; });
  }
  // Çift: { key, day, forecast, actual, time }. key aynıysa aynı çalışma saati ve aynı ölçümdür.
  function stationPairs(runs, station, variable, now) {
    var pairs = [], cache = new Map();
    runs.forEach(function (item) {
      var points = leadPoints(item.run);
      points.forEach(function (entry) {
        if (entry.lead % 6 !== 0 || entry.lead > LAST_DAY * 24) return;
        var target = item.time + entry.lead * HOUR_MS;
        if (target > now) return;
        if (!cache.has(target)) cache.set(target, stationValue(station, variable, target));
        var actual = cache.get(target);
        var forecast = variable === "rain6h" ? rainSixHours(points, entry.lead)
          : finite(entry.point[VARIABLES[variable].field]);
        if (actual === null || forecast === null) return;
        pairs.push({ key: item.time + ":" + entry.lead, day: Math.ceil(entry.lead / 24), forecast: forecast, actual: actual, time: target });
      });
    });
    return pairs;
  }
  function sondePairs(runs, soundings, variable, archive) {
    var pairs = [], seen = new Set(), field = VARIABLES[variable].field;
    runs.forEach(function (item) {
      var hour = new Date(item.time).getUTCHours();
      if (hour !== 0 && hour !== 12) return;
      // GFS'in balon serisi F360'ta kesik; ana seri aynı noktadan F384'e kadar gider.
      var points = (item.run.radiosonde_forecast_6_hourly || []).concat(item.run.forecast_6_hourly)
        .filter(function (point) { return point && finite(point[field]) !== null; });
      soundings.forEach(function (sounding) {
        var nominal = Date.parse(sounding.nominal_time_utc || "");
        var day = (nominal - item.time) / HOUR_MS / 24;
        if (DAYS.indexOf(day) < 0) return;
        var level = sounding.levels && sounding.levels[variable];
        var actual = finite(level && level.value);
        var at = Date.parse(level && level.valid_time_utc || "");
        if (actual === null || !Number.isFinite(at)) return;
        var best = null, gap = SONDE_MATCH_MS + 1;
        points.forEach(function (point) {
          var distance = Math.abs(Date.parse(point.valid_time_utc || "") - at);
          if (distance < gap) { gap = distance; best = point; }
        });
        var forecast = finite(best && best[field]);
        if (forecast === null) return;
        var key = sounding.sounding_id + ":" + day;
        seen.add(key);
        pairs.push({ key: key, day: day, forecast: forecast, actual: actual, time: nominal });
      });
    });
    DAYS.forEach(function (day) {
      (archive && archive[String(day * 24)] || []).forEach(function (old) {
        var key = old.referenceRun + ":" + day;
        var forecast = finite(old.forecast), actual = finite(old.reference);
        if (seen.has(key) || forecast === null || actual === null) return;
        seen.add(key);
        pairs.push({ key: key, day: day, forecast: forecast, actual: actual, time: Date.parse(old.validTime) });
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

  window.__modelScore = { mergeRuns: mergeRuns, prepareStation: prepareStation, stationPairs: stationPairs,
    sondePairs: sondePairs, rainSixHours: rainSixHours, leadPoints: leadPoints, score: score, leaders: leaders, rangeValues: rangeValues };

  // ---- Görünüm -------------------------------------------------------------
  var root = document.getElementById("model-score");
  if (!root) return;
  var state = { variable: "tmp2m", day: null, core: null, upper: null, results: {}, failed: [], error: null };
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
    if (state.core.last[model] === undefined) {
      state.core.last[model] = state.core.runs[model].reduce(function (last, item) {
        return item.run.forecast_6_hourly.reduce(function (most, point) {
          return finite(point && point.temperature_2m_c) === null ? most : Math.max(most, finite(point.forecast_hour) || 0);
        }, last);
      }, 0);
    }
    return state.core.last[model];
  }
  function ended(model, day) { return lastHour(model) > 0 && lastHour(model) <= (day - 1) * 24; }

  function currentResult() {
    var key = state.variable;
    if (state.results[key]) return state.results[key];
    if (!state.core || (isSonde() && !state.upper)) return null;
    var now = Date.now(), pairs = {};
    MODELS.forEach(function (model) {
      pairs[model] = isSonde()
        ? sondePairs(state.core.runs[model], state.upper.soundings, key, state.upper.archive[model] && state.upper.archive[model][key])
        : stationPairs(state.core.runs[model], state.core.station, key, now);
    });
    state.results[key] = score(key, pairs);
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
      (missing.length ? " " + missing.map(function (model) { return NAMES[model]; }).join(", ") + " için " +
        (missing.some(function (model) { return state.failed.indexOf(model) >= 0; }) ? "arşiv şu an alınamadı." : "bu değişkende veri yok.") : "");
  }

  // ---- Yükleme -------------------------------------------------------------
  function getJson(url) {
    return fetch(url, { cache: "no-store" }).then(function (response) {
      if (!response.ok) throw new Error("HTTP " + response.status);
      return response.json();
    }).then(function (document) {
      if (!document || document.ok === false) throw new Error("boş yanıt");
      return document;
    });
  }
  // Adresler sırayla denenir; hiçbiri olmazsa null döner ve sayfa kalan verilerle çizilir.
  function firstOf(urls) {
    return urls.reduce(function (previous, url) {
      return previous.then(function (found) { return found || getJson(url).catch(function () { return null; }); });
    }, Promise.resolve(null));
  }
  function aiRuns(document, model) {
    return document && document.models && document.models[model] && document.models[model].runs;
  }
  var DIRECT = "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev";
  function loadCore() {
    return Promise.all([
      firstOf(["/api/history/eyupsultan?hours=" + STATION_HOURS, "/api/history/eyupsultan?hours=384"]),
      firstOf(["/gfs/verification", DIRECT + "/gfs/verification"]),
      firstOf(["/ecmwf/verification", DIRECT + "/ecmwf/verification"]),
      firstOf(["/data/ai-model-runs.json"]),
      firstOf(["/ai/verification?table=0"])
    ]).then(function (docs) {
      var runs = {
        gfs: mergeRuns(docs[1] && docs[1].comparison_runs),
        ecmwf: mergeRuns(docs[2] && docs[2].runs),
        aifs: mergeRuns(aiRuns(docs[3], "aifs"), aiRuns(docs[4], "aifs")),
        aigfs: mergeRuns(aiRuns(docs[3], "aigfs"), aiRuns(docs[4], "aigfs"))
      };
      var failed = MODELS.filter(function (model) { return !runs[model].length; });
      // Yenileme sırasında bir kaynak düşerse son iyi görünüm korunur.
      if (state.core && (!docs[0] || failed.length > state.failed.length)) return;
      if (failed.length === MODELS.length) throw new Error("tahmin arşivi yok");
      state.failed = failed;
      state.core = { station: prepareStation(docs[0] && docs[0].samples, Date.now()), runs: runs, last: {} };
      state.error = docs[0] || isSonde() ? null : "istasyon ölçümleri yok";
      state.results = {};
    });
  }
  // Üst hava arşivi büyüktür (~8 MB); yalnızca o sekmeler açılınca indirilir.
  function loadUpper() {
    if (state.upper || state.upperLoading) return state.upperLoading || Promise.resolve();
    state.upperLoading = Promise.all([
      firstOf(["/data/radiosonde-observations.json", "/data/igra-observations.json"]),
      firstOf(["/data/model-score-backfill.json"]),
      firstOf(["/data/ai-score-backfill.json"])
    ]).then(function (docs) {
      state.upperLoading = null;
      if (!docs[0] && !docs[1]) throw new Error("hava balonu arşivi yok");
      state.upper = {
        soundings: docs[0] && docs[0].soundings || [],
        archive: Object.assign({}, docs[1] && docs[1].pairs, docs[2] && docs[2].pairs)
      };
      state.error = null;
    }).catch(function (error) {
      state.upperLoading = null;
      throw error;
    });
    return state.upperLoading;
  }
  function update(promise) {
    return promise.then(render, function (error) {
      state.error = error && error.message || "bağlantı sorunu";
      render();
    });
  }

  root.addEventListener("click", function (event) {
    var button = event.target.closest && event.target.closest("[data-var]");
    if (!button) return;
    state.variable = button.getAttribute("data-var");
    state.error = state.core && !isSonde() && !state.core.station.length ? "istasyon ölçümleri yok" : null;
    render();
    if (isSonde() && !state.upper) update(loadUpper());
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
  update(loadCore());
  var loadedAt = Date.now();
  function refreshIfDue() {
    var wait = state.core && !state.failed.length && !state.error ? REFRESH_MS : 60 * 1000;
    if (document.hidden || Date.now() - loadedAt < wait) return;
    loadedAt = Date.now();
    update(isSonde() && !state.upper ? Promise.all([loadCore(), loadUpper()]) : loadCore());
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

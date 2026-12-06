(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const HOUR = 3600000;
  const MAX_F = 360;
  const base = String(window.GFS_WATCH_API_BASE || window.location.origin).replace(/\/$/, "");
  // Model lines (white / cyan) never share a hue with the agreement colours (green / yellow / red).
  const COLORS = { gfs: "#F4F1EA", ec: "#4FC3F7", aifs: "#B794FF", aigfs: "#FF8AD8", ok: "#3FB58A", warn: "#FFD43B", major: "#FF5C5C" };
  const MODELS = [{ id: "gfs", name: "GFS" }, { id: "ec", name: "ECMWF" }, { id: "aifs", name: "AIFS" }, { id: "aigfs", name: "AIGFS" }];
  const BAND_OPACITY = { ok: ".10", warn: ".32", major: ".40" };
  const STATUS_TEXT = { ok: "tutarlı", warn: "orta fark", major: "belirgin ayrışma" };
  const RANK = { ok: 0, warn: 1, major: 2 };

  // Her değişken için eşikler: fark >= warn → orta, fark >= major → belirgin.
  const VARS = [
    { id: "t2m", label: "2 m sıcaklık", unit: "°C", field: "temperature_2m_c", warn: 1.5, major: 3, digits: 1 },
    { id: "wb", label: "2 m wet-bulb", unit: "°C", field: "wet_bulb_c", warn: 1.5, major: 3, digits: 1 },
    { id: "t850", label: "850 hPa sıcaklık", unit: "°C", field: "temperature_850hpa_c", warn: 1.5, major: 3, digits: 1 },
    { id: "wind", label: "10 m rüzgâr", unit: "km/sa", field: "wind_speed_10m_kmh", warn: 8, major: 15, digits: 0 },
    { id: "wind850", label: "850 hPa rüzgâr", unit: "km/sa", field: "wind_speed_850hpa_kmh", warn: 12, major: 25, digits: 0 },
    { id: "rain", label: "Yağış (6–12 saatlik toplam)", unit: "mm", field: "precipitation_6h_mm", warn: 0.8, major: 2, digits: 1 },
  ];

  const num = value => {
    if (value === null || value === undefined || value === "") return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  };
  const fmt = (value, digits = 1) => value === null || value === undefined
    ? "—"
    : Number(value).toLocaleString("tr-TR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const pad2 = value => String(value).padStart(2, "0");

  function trLabel(ms) {
    const date = new Date(ms);
    // Model-table clock: the UTC clock of the valid time, labelled TSİ by product convention.
    const day = new Intl.DateTimeFormat("tr-TR", { timeZone: "UTC", weekday: "short", day: "2-digit", month: "2-digit" }).format(date);
    const clock = new Intl.DateTimeFormat("tr-TR", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
    return day + " " + clock;
  }
  function runLabel(iso) {
    const date = new Date(iso);
    return pad2(date.getUTCHours()) + "Z · " + pad2(date.getUTCDate()) + "." + pad2(date.getUTCMonth() + 1);
  }
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  }

  // Stull yaklaşımı (AIFS/AIGFS tablosundaki hesapla aynı).
  function wetBulb(tempC, rh) {
    if (tempC === null || rh === null || tempC < -20 || tempC > 50 || rh < 5 || rh > 100) return null;
    if (rh === 100) return tempC;
    const r = Math.min(rh, 99);
    return Math.min(tempC, tempC * Math.atan(0.151977 * Math.sqrt(r + 8.313659)) + Math.atan(tempC + r) -
      Math.atan(r - 1.676331) + 0.00391838 * Math.pow(r, 1.5) * Math.atan(0.023101 * r) - 4.686035);
  }

  // ---- Veri hazırlama -----------------------------------------------------
  function prepare(doc) {
    const initMs = Date.parse(doc.run_id_utc);
    const raw = (Array.isArray(doc.forecast_6_hourly) ? doc.forecast_6_hourly : [])
      .map(point => ({ point: { ...point, wet_bulb_c: wetBulb(num(point?.temperature_2m_c), num(point?.humidity_2m_percent)) }, fh: num(point?.forecast_hour), ms: Date.parse(point?.valid_time_utc) }))
      .filter(item => item.fh !== null && item.fh > 0 && item.fh <= MAX_F && Number.isFinite(item.ms))
      .sort((a, b) => a.fh - b.fh);
    let previous = 0;
    const rows = raw.map(item => {
      const row = { ...item, interval: item.fh - previous };
      previous = item.fh;
      return row;
    });
    const byMs = new Map(rows.map(row => [row.ms, row]));
    // Yağış adım başına aralık toplamıdır; 6 saatlik pencereyi tam kapsıyorsa toplanır.
    const rainWindow = (ms, hours) => {
      const window = rows.filter(row => row.ms > ms - hours * HOUR && row.ms <= ms);
      const covered = window.reduce((sum, row) => sum + row.interval, 0);
      if (!window.length || covered !== hours) return null;
      const values = window.map(row => num(row.point.precipitation_6h_mm));
      return values.some(value => value === null) ? null : values.reduce((a, b) => a + b, 0);
    };
    return { initMs, run: doc.run_id_utc, byMs, rainWindow };
  }

  function validateRun(doc, model) {
    const points = Array.isArray(doc?.forecast_6_hourly) ? doc.forecast_6_hourly : [];
    if (!Number.isFinite(Date.parse(doc?.run_id_utc || "")) || !points.length) {
      throw new Error(model + " verisi boş");
    }
  }

  const horizonOf = doc => Math.max(0, ...(doc.forecast_6_hourly || []).map(point => num(point.forecast_hour) || 0));

  // a = en yüksek, b = en düşük model değeri; fark, modeller arasındaki yayılımdır.
  function statusOf(variable, a, b, scale = 1) {
    if (a === null || b === null) return null;
    const diff = Math.abs(a - b);
    if (variable.id === "rain") {
      // scale: 1 for 6 h windows, 2 for 12 h windows (accumulation grows with the window).
      if (diff >= variable.major * scale || (Math.max(a, b) >= scale && Math.min(a, b) < 0.1 * scale)) return "major";
      return diff >= variable.warn * scale ? "warn" : "ok";
    }
    if (diff >= variable.major) return "major";
    return diff >= variable.warn ? "warn" : "ok";
  }

  // docs: { gfs, ec, aifs, aigfs }; eksik model atlanır.
  function compare(docs) {
    const models = MODELS.filter(model => docs[model.id]).map(model => ({ ...model, data: prepare(docs[model.id]) }));
    const refInit = Math.max(...models.map(model => model.data.initMs));
    const times = [...new Set(models.flatMap(model => [...model.data.byMs.keys()]))].sort((a, b) => a - b);
    const rows = [];
    for (const ms of times) {
      if (new Date(ms).getUTCHours() % 6 !== 0) continue;
      const f = (ms - refInit) / HOUR;
      if (!(f > 0 && f <= MAX_F)) continue;
      const values = {};
      const statuses = {};
      let overall = null;
      let rainHours = 6;
      for (const variable of VARS) {
        const value = {};
        let scale = 1;
        if (variable.id === "rain") {
          const window = hours => models.map(model => model.data.rainWindow(ms, hours));
          let list = window(6);
          const long = window(12);
          const count = items => items.filter(item => item !== null).length;
          if (count(long) > count(list)) { list = long; rainHours = 12; scale = 2; }
          models.forEach((model, i) => { value[model.id] = list[i]; });
        } else {
          models.forEach(model => { value[model.id] = num(model.data.byMs.get(ms)?.point[variable.field]); });
        }
        const present = models.map(model => value[model.id]).filter(item => item !== null);
        const hi = present.length > 1 ? Math.max(...present) : null;
        const lo = present.length > 1 ? Math.min(...present) : null;
        value.diff = hi === null ? null : hi - lo;
        values[variable.id] = value;
        const s = statusOf(variable, hi, lo, scale);
        statuses[variable.id] = s;
        if (s && (overall === null || RANK[s] > RANK[overall])) overall = s;
      }
      rows.push({ f, ms, values, statuses, overall, rainHours });
    }
    return { models, refInit, rows: rows.filter(row => row.overall !== null) };
  }

  // ---- Grafik -------------------------------------------------------------
  function niceTicks(lo, hi) {
    if (!(hi > lo)) hi = lo + 1;
    const span = hi - lo;
    const raw = span / 4;
    const pow = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 5, 10].map(m => m * pow).find(value => value >= raw) || 10 * pow;
    const start = Math.floor(lo / step) * step;
    const end = Math.ceil(hi / step) * step;
    const ticks = [];
    for (let v = start; v <= end + 1e-9; v += step) ticks.push(Number(v.toFixed(6)));
    return ticks;
  }

  // Desktop: 2 columns x 3 rows (5 variables + the overall-agreement panel); phones: single column.
  const wideLayout = () => !document.documentElement.classList.contains("ipad-mobile-layout") && window.matchMedia && window.matchMedia("(min-width: 900px)").matches;

  function buildChart(result, cols) {
    const rows = result.rows;
    const panelH = 178, plotTop = 30, plotH = 104, gap = 10, padX = 6;
    const panelW = cols === 2 ? 538 : 708;
    const W = padX * 2 + cols * panelW + (cols - 1) * 12;
    const plotOff = 44, plotRight = 26;
    const plotW = panelW - plotOff - plotRight;
    const panelCount = VARS.length + 1; // + overall agreement
    const rowsOfPanels = Math.ceil(panelCount / cols);
    const H = 24 + rowsOfPanels * (panelH + gap) + 4;
    const fMin = rows[0].f, fMax = rows[rows.length - 1].f;
    const colLeft = col => padX + col * (panelW + 12);
    const xOf = (f, col = 0) => colLeft(col) + plotOff + ((f - fMin) / Math.max(1, fMax - fMin)) * plotW;
    // Each step owns the span up to the midpoints of its neighbours, so 3/6/12 h cadences leave no gaps.
    const span = rows.map((row, i) => {
      const prev = i > 0 ? rows[i - 1].f : row.f - (rows[1] ? rows[1].f - row.f : 6);
      const next = i < rows.length - 1 ? rows[i + 1].f : row.f + (row.f - prev);
      return { from: (row.f + prev) / 2, to: (row.f + next) / 2 };
    });
    const font = "system-ui,-apple-system,Segoe UI,sans-serif";
    const parts = [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + result.models.map(model => model.name).join(", ") + ' karşılaştırma grafiği">',
      '<rect width="' + W + '" height="' + H + '" fill="#0A1B29"/>',
    ];
    const tickFs = [];
    const tickStep = fMax - fMin > 200 ? 48 : 24;
    for (let f = Math.ceil(fMin / tickStep) * tickStep; f <= fMax; f += tickStep) tickFs.push(f);
    if (tickFs.length && tickFs[0] - fMin > tickStep / 2) tickFs.unshift(fMin);
    else if (!tickFs.length) tickFs.push(fMin);
    if (Math.abs(tickFs[tickFs.length - 1] - fMax) > 1) {
      if (tickFs.length > 1 && fMax - tickFs[tickFs.length - 1] < tickStep * 0.6) {
        tickFs[tickFs.length - 1] = fMax;
      } else {
        tickFs.push(fMax);
      }
    }
    const dayLabel = f => new Intl.DateTimeFormat("tr-TR", { timeZone: "UTC", weekday: "short", day: "2-digit" }).format(new Date(result.refInit + f * HOUR));
    const panelGeom = index => {
      const col = index % cols, row = Math.floor(index / cols);
      return { col, row, left: colLeft(col), top: 24 + row * (panelH + gap) };
    };
    const frame = (g, title, unit) => parts.push(
      '<rect x="' + g.left + '" y="' + g.top + '" width="' + panelW + '" height="' + panelH + '" rx="12" fill="#102a3a" stroke="#416174"/>',
      '<text x="' + (g.left + 14) + '" y="' + (g.top + 22) + '" fill="#FFFFFF" font-size="14" font-weight="700" font-family="' + font + '">' + esc(title) + "</text>",
      unit ? '<text x="' + (g.left + panelW - 14) + '" y="' + (g.top + 22) + '" text-anchor="end" fill="#B8D7DF" font-size="12" font-family="' + font + '">' + esc(unit) + "</text>" : ""
    );
    const axisTicks = (g, withDay) => tickFs.forEach(f => {
      const x = xOf(f, g.col);
      parts.push(
        '<line x1="' + x.toFixed(1) + '" x2="' + x.toFixed(1) + '" y1="' + (g.top + plotTop) + '" y2="' + (g.top + plotTop + plotH) + '" stroke="#456579" stroke-dasharray="1 5" opacity=".45"/>',
        '<text x="' + x.toFixed(1) + '" y="' + (g.top + plotTop + plotH + 16) + '" text-anchor="middle" fill="#E7F2F6" font-size="10.5" font-weight="650" font-family="' + font + '">F' + Math.round(f) + "</text>",
        withDay ? '<text x="' + x.toFixed(1) + '" y="' + (g.top + plotTop + plotH + 29) + '" text-anchor="middle" fill="#8EAEB7" font-size="9.5" font-family="' + font + '">' + esc(dayLabel(f)) + "</text>" : ""
      );
    });

    VARS.forEach((variable, index) => {
      const g = panelGeom(index);
      const series = result.models.map(model => ({ id: model.id, values: rows.map(row => row.values[variable.id][model.id]) }));
      const all = series.flatMap(item => item.values).filter(value => value !== null);
      let lo = all.length ? Math.min(...all) : 0;
      let hi = all.length ? Math.max(...all) : 1;
      if (variable.id === "rain" || variable.id === "wind" || variable.id === "wind850") lo = Math.min(0, lo);
      const ticks = niceTicks(lo, Math.max(hi, lo + (variable.id === "rain" ? 2 : 1)));
      const yLo = ticks[0], yHi = ticks[ticks.length - 1];
      const yOf = value => g.top + plotTop + (yHi - value) * plotH / (yHi - yLo);
      frame(g, variable.label, variable.unit);
      rows.forEach((row, rowIndex) => {
        const status = row.statuses[variable.id];
        if (!BAND_OPACITY[status]) return;
        const x1 = Math.max(xOf(fMin, g.col), xOf(span[rowIndex].from, g.col)), x2 = Math.min(xOf(fMax, g.col), xOf(span[rowIndex].to, g.col));
        parts.push('<rect x="' + x1.toFixed(1) + '" y="' + (g.top + plotTop) + '" width="' + Math.max(1, x2 - x1).toFixed(1) + '" height="' + plotH + '" fill="' + COLORS[status] + '" opacity="' + BAND_OPACITY[status] + '"/>');
      });
      ticks.forEach(tick => {
        const y = yOf(tick);
        parts.push(
          '<line x1="' + (g.left + plotOff) + '" x2="' + (g.left + plotOff + plotW) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '" stroke="#456579" stroke-dasharray="2 4" opacity=".6"/>',
          '<text x="' + (g.left + plotOff - 8) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="end" fill="#E7F2F6" font-size="11" font-family="' + font + '">' + fmt(tick, Math.abs(tick) < 10 && variable.id === "rain" ? 1 : 0) + "</text>"
        );
      });
      axisTicks(g, true);
      const path = (values, color, width) => {
        let d = "", open = false;
        values.forEach((value, i) => {
          if (value === null) { open = false; return; }
          d += (open ? " L " : " M ") + xOf(rows[i].f, g.col).toFixed(1) + " " + yOf(value).toFixed(1);
          open = true;
        });
        return '<path d="' + d + '" fill="none" stroke="' + color + '" stroke-width="' + width + '" stroke-linecap="round" stroke-linejoin="round"/>';
      };
      if (variable.id === "rain") {
        rows.forEach((row, i) => {
          const count = result.models.length;
          const bw = Math.max(1, (xOf(span[i].to, g.col) - xOf(span[i].from, g.col)) * 0.8 / count);
          result.models.forEach((model, k) => {
            const value = row.values.rain[model.id];
            if (value === null || value <= 0) return;
            const y = yOf(value), y0 = yOf(0);
            parts.push('<rect x="' + (xOf(row.f, g.col) + (k - count / 2) * bw).toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(1, y0 - y).toFixed(1) + '" fill="' + COLORS[model.id] + '"/>');
          });
        });
      } else {
        series.forEach(item => parts.push(path(item.values, COLORS[item.id], 1.8)));
      }
    });

    // Overall-agreement panel (last cell)
    const sg = panelGeom(VARS.length);
    frame(sg, "Genel uyum (en kötü değişken)", "");
    const barTop = sg.top + plotTop + 8;
    rows.forEach((row, rowIndex) => {
      const x1 = Math.max(xOf(fMin, sg.col), xOf(span[rowIndex].from, sg.col)), x2 = Math.min(xOf(fMax, sg.col), xOf(span[rowIndex].to, sg.col));
      parts.push('<rect x="' + x1.toFixed(1) + '" y="' + barTop + '" width="' + Math.max(1, x2 - x1).toFixed(1) + '" height="34" fill="' + COLORS[row.overall] + '" opacity=".95"/>');
    });
    tickFs.forEach(f => {
      parts.push('<text x="' + xOf(f, sg.col).toFixed(1) + '" y="' + (barTop + 50) + '" text-anchor="middle" fill="#E7F2F6" font-size="10.5" font-weight="650" font-family="' + font + '">F' + Math.round(f) + "</text>");
    });
    const count = status => rows.filter(row => row.overall === status).length;
    [["ok", "Tutarlı"], ["warn", "Orta fark"], ["major", "Belirgin ayrışma"]].forEach(([status, label], i) => {
      const x = sg.left + plotOff + i * Math.floor(plotW / 3);
      parts.push(
        '<rect x="' + x + '" y="' + (barTop + 64) + '" width="10" height="10" rx="2" fill="' + COLORS[status] + '"/>',
        '<text x="' + (x + 15) + '" y="' + (barTop + 73) + '" fill="#E7F2F6" font-size="11" font-family="' + font + '">' + label + " " + count(status) + "/" + rows.length + "</text>"
      );
    });

    // One crosshair per column, spanning that column's panels
    const crosshairs = [];
    for (let col = 0; col < cols; col++) {
      const lastRow = Math.floor((panelCount - 1 - ((panelCount - 1 - col) % cols)) / cols);
      const bottom = 24 + (Math.max(0, lastRow) + 1) * (panelH + gap) - gap;
      parts.push('<line class="kars-xhair" data-col="' + col + '" x1="0" x2="0" y1="24" y2="' + bottom + '" stroke="#EAF5F8" stroke-width="1.2" stroke-dasharray="4 4" opacity=".8" visibility="hidden" pointer-events="none"/>');
      crosshairs.push(col);
    }
    parts.push("</svg>");
    return { svg: parts.join(""), W, cols, panelW, plotOff, plotW, colLeft, fMin, fMax, xOf };
  }

  function attachReadout(host, chart, result) {
    const svg = host.querySelector("svg");
    const lines = [...svg.querySelectorAll(".kars-xhair")];
    const readout = $("kars-readout");
    const show = event => {
      const box = svg.getBoundingClientRect();
      const x = (event.clientX - box.left) / box.width * chart.W;
      const col = Math.min(chart.cols - 1, Math.max(0, Math.floor((x - 6) / (chart.panelW + 12))));
      let best = result.rows[0];
      for (const row of result.rows) if (Math.abs(chart.xOf(row.f, col) - x) < Math.abs(chart.xOf(best.f, col) - x)) best = row;
      lines.forEach(line => {
        const c = Number(line.getAttribute("data-col"));
        line.setAttribute("x1", chart.xOf(best.f, c));
        line.setAttribute("x2", chart.xOf(best.f, c));
        line.setAttribute("visibility", "visible");
      });
      readout.innerHTML = "";
      readout.appendChild(el("strong", "", "F" + Math.round(best.f) + " · " + trLabel(best.ms) + " TSİ · " + STATUS_TEXT[best.overall]));
      VARS.forEach(variable => {
        const v = best.values[variable.id];
        const status = best.statuses[variable.id];
        const line2 = el("div", "", variable.label + ": " +
          result.models.map(model => model.name + " " + fmt(v[model.id], variable.digits)).join(" / ") + " " + variable.unit +
          (v.diff === null ? "" : " (en büyük fark " + fmt(v.diff, variable.digits) + ")"));
        if (status) line2.style.color = COLORS[status];
        readout.appendChild(line2);
      });
    };
    svg.addEventListener("pointermove", show);
    svg.addEventListener("pointerdown", show);
  }

  // ---- Yazılı analiz ------------------------------------------------------
  function groupRanges(rows, predicate) {
    const ranges = [];
    let current = null;
    rows.forEach((row, index) => {
      if (predicate(row)) {
        if (current && current.end === index - 1) { current.end = index; current.rows.push(row); }
        else { current = { start: index, end: index, rows: [row] }; ranges.push(current); }
      }
    });
    return ranges;
  }
  const rangeTitle = range => {
    const a = range.rows[0], b = range.rows[range.rows.length - 1];
    const f = Math.round(a.f) === Math.round(b.f) ? "F" + Math.round(a.f) : "F" + Math.round(a.f) + "–F" + Math.round(b.f);
    return f + " · " + trLabel(a.ms) + (a === b ? "" : " → " + trLabel(b.ms)) + " TSİ";
  };

  function buildAnalysis(result) {
    const host = $("kars-analysis");
    host.innerHTML = "";
    const rows = result.rows;
    const count = status => rows.filter(row => row.overall === status).length;
    const total = rows.length;
    const summary = el("div", "kars-card");
    summary.appendChild(el("h3", "", "Özet"));
    summary.appendChild(el("p", "kars-summary",
      total + " karşılaştırma adımının (F" + Math.round(rows[0].f) + "–F" + Math.round(rows[total - 1].f) + ") " + count("ok") + "'i tutarlı, " + count("warn") + "'i orta farklı, " + count("major") + "'i belirgin ayrışıyor " +
      "(tutarlılık %" + Math.round(count("ok") / total * 100) + ")."));
    host.appendChild(summary);

    // Skill falls with lead time: show consistency per horizon band.
    const bands = [[0, 72, "F0–72 (kısa vade)"], [72, 144, "F72–144 (orta vade)"], [144, 240, "F144–240"], [240, MAX_F, "F240–360 (uzun vade)"]];
    const bandCard = el("div", "kars-card");
    bandCard.appendChild(el("h3", "", "Vade bandına göre uyum"));
    const bandTable = el("table", "kars-table");
    const bandHead = el("tr");
    ["Vade", "Adım", "Tutarlı", "Orta", "Belirgin"].forEach(text => bandHead.appendChild(el("th", "", text)));
    bandTable.appendChild(bandHead);
    bands.forEach(([lo, hi, label]) => {
      const inBand = rows.filter(row => row.f > lo && row.f <= hi);
      if (!inBand.length) return;
      const n = status => inBand.filter(row => row.overall === status).length;
      const pct = count => "%" + Math.round(count / inBand.length * 100);
      const tr = el("tr");
      [label, String(inBand.length), pct(n("ok")), pct(n("warn")), pct(n("major"))].forEach(text => tr.appendChild(el("td", "", text)));
      bandTable.appendChild(tr);
    });
    bandCard.appendChild(bandTable);
    host.appendChild(bandCard);

    const statsCard = el("div", "kars-card");
    statsCard.appendChild(el("h3", "", "Değişken bazında fark"));
    const table = el("table", "kars-table");
    const head = el("tr");
    ["Değişken", "Ort. fark", "En büyük fark", "Uyumlu adım"].forEach(text => head.appendChild(el("th", "", text)));
    table.appendChild(head);
    VARS.forEach(variable => {
      const diffs = rows.filter(row => row.values[variable.id].diff !== null);
      if (!diffs.length) return;
      const abs = diffs.map(row => row.values[variable.id].diff);
      const maxIndex = abs.indexOf(Math.max(...abs));
      const okCount = diffs.filter(row => row.statuses[variable.id] === "ok").length;
      const tr = el("tr");
      [variable.label, fmt(abs.reduce((a, b) => a + b, 0) / abs.length, variable.digits === 0 ? 1 : variable.digits) + " " + variable.unit,
        fmt(abs[maxIndex], variable.digits) + " " + variable.unit + " (F" + Math.round(diffs[maxIndex].f) + ")",
        "%" + Math.round(okCount / diffs.length * 100)].forEach(text => tr.appendChild(el("td", "", text)));
      table.appendChild(tr);
    });
    statsCard.appendChild(table);
    statsCard.appendChild(el("p", "kars-note",
      "Fark, o saatte en yüksek ve en düşük model değeri arasındaki aralıktır. Eşikler — 2 m, wet-bulb ve 850 hPa sıcaklık: ≥1,5 °C orta, ≥3 °C belirgin · 10 m rüzgâr: ≥8 orta, ≥15 km/sa belirgin · 850 hPa rüzgâr: ≥12 orta, ≥25 km/sa belirgin · 6 saatlik yağış: ≥0,8 mm orta, ≥2 mm belirgin ya da biri ≥1 mm kuru/ıslak çelişkisi. " +
      "Yağış, model adımlarının tam kapsadığı 6 saatlik toplamdır; uzun vadede adımlar seyrekleşince 12 saatlik toplam kullanılır ve eşikler 2 ile çarpılır. Wet-bulb, 2 m sıcaklık ve nemden hesaplanır; AIGFS nemi basınç seviyesinden tahmindir. F, daha yeni başlatılan modelin döngü saatine göre sayılır."));
    host.appendChild(statsCard);
  }

  // ---- Yükleme ------------------------------------------------------------
  async function getJson(path) {
    const response = await fetch(base + path + "?t=" + Date.now(), { cache: "no-store" });
    if (!response.ok) throw new Error(path + " HTTP " + response.status);
    return response.json();
  }

  let lastResult = null;
  function drawChart() {
    if (!lastResult) return;
    const chartHost = $("kars-chart");
    const chart = buildChart(lastResult, wideLayout() ? 2 : 1);
    chartHost.innerHTML = chart.svg;
    attachReadout(chartHost, chart, lastResult);
  }
  if (window.matchMedia) {
    const query = window.matchMedia("(min-width: 900px)");
    (query.addEventListener ? query.addEventListener.bind(query, "change") : query.addListener.bind(query))(drawChart);
  }

  // 6 saatlik yüzey serisine 850 hPa alanları aynı döngünün diğer serilerinden eklenir.
  function aiDoc(run) {
    const byHour = list => new Map((Array.isArray(list) ? list : []).map(point => [num(point.forecast_hour), point]));
    const table = byHour(run.forecast_3_hourly);
    const upper = byHour(run.radiosonde_forecast_6_hourly);
    return {
      run_id_utc: run.run_id_utc,
      forecast_6_hourly: (run.forecast_6_hourly || []).map(point => {
        const hour = num(point.forecast_hour);
        const t = table.get(hour) || {};
        const u = upper.get(hour) || {};
        return {
          ...point,
          // AIGFS'te 2 m nem yoksa tablodaki basınç seviyesi tahmini kullanılır.
          humidity_2m_percent: num(point.humidity_2m_percent) ?? num(t.humidity_2m_percent),
          temperature_850hpa_c: num(t.temperature_850hpa_c) ?? num(u.temperature_850hpa_c),
          wind_speed_850hpa_kmh: num(t.wind_speed_850hpa_kmh) ?? num(u.wind_speed_850hpa_kmh),
        };
      }),
    };
  }

  // F360'a ulaşan en yeni döngü; henüz yoksa en yeni döngü. Veri yoksa null.
  function latestAiDoc(doc, model) {
    const runs = (doc?.models?.[model]?.runs || [])
      .filter(run => Number.isFinite(Date.parse(run?.run_id_utc)) && run.forecast_6_hourly?.length)
      .sort((x, y) => Date.parse(y.run_id_utc) - Date.parse(x.run_id_utc));
    const full = runs.find(run => run.forecast_6_hourly.some(point => num(point.forecast_hour) === MAX_F && num(point.temperature_2m_c) !== null));
    return runs.length ? aiDoc(full || runs[0]) : null;
  }

  // Her kaynak ayrı alınır: biri hata verirse diğerleri çizilir, son iyi veri korunur.
  const docs = {};
  async function load() {
    const sources = await Promise.allSettled([
      getJson("/api/latest").then(doc => { validateRun(doc, "GFS"); docs.gfs = doc; }),
      getJson("/api/ecmwf/latest").then(doc => { validateRun(doc, "ECMWF"); docs.ec = doc; }),
      getJson("/ai/verification").then(doc => {
        for (const model of ["aifs", "aigfs"]) {
          const next = latestAiDoc(doc, model);
          if (next) docs[model] = next;
        }
      }),
    ]);
    const chartHost = $("kars-chart");
    const status = $("kars-common-status");
    MODELS.forEach(model => {
      $("kars-" + model.id + "-run").textContent = model.name + ": " + (docs[model.id] ? runLabel(docs[model.id].run_id_utc) + " · F" + Math.min(MAX_F, horizonOf(docs[model.id])) + (horizonOf(docs[model.id]) < MAX_F ? " (devamı bekleniyor)" : "") : "veri alınamadı");
    });
    try {
      const result = compare(docs);
      if (result.models.length < 2 || result.rows.length < 4) {
        const failed = sources.find(source => source.status === "rejected");
        throw new Error(failed?.reason?.message || "karşılaştırılacak veri yok");
      }
      lastResult = result;
      drawChart();
      buildAnalysis(result);
      status.textContent = result.models.length + " model · ortak grafik F" + Math.round(result.rows[result.rows.length - 1].f) + "'e kadar";
    } catch (error) {
      chartHost.innerHTML = "";
      chartHost.appendChild(el("div", "", "Karşılaştırma oluşturulamadı: " + (error.message || "geçici bağlantı sorunu")));
      chartHost.firstChild.style.cssText = "padding:30px 14px;color:#FFD43B";
      status.textContent = "Veri bekleniyor";
    }
  }

  window.__karsilastirma = { compare, statusOf, validateRun, VARS };
  load();
  let polledAt = Date.now();
  const poll = () => { if (document.hidden) return; polledAt = Date.now(); load(); };
  window.setInterval(poll, 300000);
  document.addEventListener("visibilitychange", () => { if (Date.now() - polledAt >= 300000) poll(); });
})();

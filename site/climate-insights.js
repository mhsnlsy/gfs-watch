// Klimatoloji ek kartları: aynı takvim gününün yıllara göre dizisinden (same_day_history) türetilir.
// Satır biçimi: [yıl, günlük ortalama °C, günlük yağış mm | null]. Yeni veri çekilmez.
(function (root) {
  "use strict";
  const finite = v => typeof v === "number" && Number.isFinite(v);
  const WET_MM = 1, HEAVY_MM = 10;

  function rows(history) {
    return (Array.isArray(history) ? history : [])
      .filter(r => Array.isArray(r) && finite(r[0]) && finite(r[1]))
      .map(r => ({ year: r[0], mean: r[1], precip: finite(r[2]) ? r[2] : null }))
      .sort((a, b) => a.year - b.year);
  }

  // todayMean/todayPrecip null olabilir. precipSupported=false ise yağış alanları hesaplanmaz.
  function analyze(history, todayMean, precipSupported) {
    const list = rows(history);
    if (!list.length) return null;
    const means = list.map(r => r.mean);
    const min = Math.min(...means), max = Math.max(...means);
    const avg = means.reduce((s, v) => s + v, 0) / means.length;
    const out = { years: list, n: list.length, min, max, avg, todayMean: finite(todayMean) ? todayMean : null };
    if (out.todayMean !== null) {
      const colder = list.filter(r => r.mean < out.todayMean).length;
      out.colderYears = colder;
      out.sameYears = list.filter(r => r.mean === out.todayMean).length;
      out.percentile = Math.round(colder / list.length * 100);
      out.verdict = out.percentile >= 85 ? "warm" : out.percentile <= 15 ? "cold" : "normal";
    }
    if (precipSupported) {
      const wetRows = list.filter(r => r.precip !== null);
      if (wetRows.length) {
        out.precipYears = wetRows.length;
        out.wetYears = wetRows.filter(r => r.precip >= WET_MM).length;
        out.heavyYears = wetRows.filter(r => r.precip >= HEAVY_MM).length;
        out.wetPercent = Math.round(out.wetYears / wetRows.length * 100);
      }
    }
    return out;
  }

  const dec = (v, d) => v.toFixed(d).replace(".", ",");
  const VERDICT = { warm: "Olağandışı sıcak", cold: "Olağandışı soğuk", normal: "Normal aralıkta" };

  function describe(a) {
    const lines = [];
    if (a.todayMean !== null) {
      const warmer = a.n - a.colderYears - a.sameYears;
      const detail = a.verdict === "cold"
        ? a.n + " yıldan " + warmer + " tanesinde bu tarih bugünden daha sıcaktı."
        : a.verdict === "warm"
          ? a.n + " yıldan " + a.colderYears + " tanesinde bu tarih bugünden daha soğuktu."
          : a.n + " yıldan " + a.colderYears + " tanesi bugünden daha soğuktu, " + warmer + " tanesi daha sıcaktı.";
      lines.push({ label: "Sıcaklık", value: VERDICT[a.verdict], detail: detail + (dayIsOpen() ? " Gün bitmediği için değişebilir." : "") });
    }
    if (a.wetYears !== undefined) {
      lines.push({ label: "Yağış olasılığı", value: "%" + a.wetPercent, detail: a.precipYears + " yılın " + a.wetYears + "’inde bu tarihte en az " + WET_MM + " mm yağış düştü." });
      lines.push({ label: "Kuvvetli yağış", value: a.heavyYears + " yıl", detail: "En az " + HEAVY_MM + " mm yağan yıl sayısı (" + a.precipYears + " yıl içinde)." });
    }
    return lines;
  }

  // İstanbul için yaklaşık gün batımı (UTC dakika). Basit güneş denklemi; ±5 dk yeterli.
  function sunsetUtcMinutes(date) {
    const lat = 41.09 * Math.PI / 180, lon = 28.94;
    const start = Date.UTC(date.getUTCFullYear(), 0, 0);
    const n = Math.floor((Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) - start) / 864e5);
    const g = 2 * Math.PI / 365 * (n - 1);
    const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g);
    const eqt = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
    const ha = Math.acos(Math.cos(90.833 * Math.PI / 180) / (Math.cos(lat) * Math.cos(decl)) - Math.tan(lat) * Math.tan(decl)) * 180 / Math.PI;
    return 720 - 4 * (lon - ha) - eqt;
  }
  function dayIsOpen(now) {
    const d = now || new Date();
    return d.getUTCHours() * 60 + d.getUTCMinutes() < sunsetUtcMinutes(d);
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderChart(host, a) {
    host.textContent = "";
    const span = a.max - a.min || 1;
    const pad = span * 0.12, lo = a.min - pad, hi = a.max + pad, size = hi - lo;
    const pct = v => Math.max(0, Math.min(100, (v - lo) / size * 100));
    a.years.forEach(r => {
      const bar = el("i", "climate-year-bar" + (r.mean === a.max ? " is-max" : r.mean === a.min ? " is-min" : r.mean >= a.avg ? " is-above" : " is-below"));
      bar.style.height = pct(r.mean).toFixed(1) + "%";
      bar.title = r.year + " · " + dec(r.mean, 1) + " °C" + (r.precip !== null ? " · " + dec(r.precip, 1) + " mm" : "");
      host.appendChild(bar);
    });
    const avgLine = el("span", "climate-year-line climate-year-avg");
    avgLine.style.bottom = pct(a.avg).toFixed(1) + "%";
    host.appendChild(avgLine);
    if (a.todayMean !== null) {
      const now = el("span", "climate-year-line climate-year-now");
      now.style.bottom = pct(a.todayMean).toFixed(1) + "%";
      now.title = "Bugün (şimdiye dek) " + dec(a.todayMean, 1) + " °C";
      host.appendChild(now);
    }
  }

  // ctx: { history, todayMean, precipSupported, historyLabel }
  function render(ctx) {
    const chart = document.getElementById("climate-years-chart");
    const card = document.getElementById("climate-years");
    const rank = document.getElementById("climate-rank");
    if (!card || !chart) return;
    const a = analyze(ctx.history, ctx.todayMean, ctx.precipSupported);
    card.hidden = !a;
    if (rank) rank.hidden = !a;
    if (!a) return;
    renderChart(chart, a);
    const first = a.years[0].year, last = a.years[a.years.length - 1].year;
    document.getElementById("climate-years-title").textContent = a.n + " yılın aynı günü · ortalama sıcaklık";
    const axis = document.getElementById("climate-years-axis");
    if (axis) {
      axis.textContent = "";
      a.years.forEach((r, i) => {
        if (r.year % 5 !== 0) return;
        const tick = el("span", "climate-year-tick", String(r.year));
        tick.style.left = ((i + 0.5) / a.n * 100).toFixed(2) + "%";
        axis.appendChild(tick);
      });
    }
    const parts = [first + "–" + last, "ort. " + dec(a.avg, 1) + " °C"];
    document.getElementById("climate-years-note").textContent = parts.join(" · ") + (a.todayMean !== null ? " · çizgi: bugün (şimdiye dek) " + dec(a.todayMean, 1) + " °C" : "");
    const list = document.getElementById("climate-rank-list");
    if (list) {
      list.textContent = "";
      describe(a).forEach(line => {
        const row = el("div", "climate-rank-row");
        row.appendChild(el("span", "climate-rank-label", line.label));
        row.appendChild(el("strong", "climate-rank-value", line.value));
        row.appendChild(el("small", "climate-rank-detail", line.detail));
        list.appendChild(row);
      });
      if (!list.children.length) rank.hidden = true;
    }
  }

  root.IstanbulHavasiClimateInsights = { analyze, describe, render, rows, sunsetUtcMinutes, dayIsOpen };
})(typeof window !== "undefined" ? window : globalThis);

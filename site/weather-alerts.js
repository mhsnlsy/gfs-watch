// Expandable weather alerts for Istanbul Havası live observation card.
(function () {
  "use strict";

  const GFS_URLS = [
    "/gfs/latest",
    "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev/gfs/latest"
  ];
  const AIFS_URLS = [
    "/ai/verification?runs=4",
    "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev/ai/verification?runs=4"
  ];
  const SST_URL = "/data/istanbul-north-sst.json";
  const SEVEN_DAYS_MS = 168 * 3600000;
  const SST_MAX_AGE_MS = 48 * 3600000;
  const MAX_SNOW_SURFACE_TEMP_C = 4.0;
  const $ = id => document.getElementById(id);
  const finite = value => value !== null && value !== undefined && value !== "" &&
    Number.isFinite(Number(value));
  const num = value => finite(value) ? Number(value) : null;
  const fmt = value => Number(value).toLocaleString("tr-TR", {
    minimumFractionDigits: 1, maximumFractionDigits: 1
  });

  function localDateKey(ms) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(new Date(ms));
    const part = type => parts.find(item => item.type === type)?.value || "";
    return part("year") + "-" + part("month") + "-" + part("day");
  }

  function localDayLabel(key) {
    const date = new Date(key + "T12:00:00+03:00");
    return new Intl.DateTimeFormat("tr-TR", {
      timeZone: "Europe/Istanbul", weekday: "short", day: "numeric", month: "short"
    }).format(date);
  }

  function localTimeLabel(ms) {
    return new Intl.DateTimeFormat("tr-TR", {
      timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
    }).format(new Date(ms));
  }

  function wetBulb(tempC, humidityPercent) {
    if (!Number.isFinite(tempC) || !Number.isFinite(humidityPercent) ||
        tempC < -20 || tempC > 50 || humidityPercent < 5 || humidityPercent > 100) return null;
    if (humidityPercent === 100) return tempC;
    const rh = Math.min(humidityPercent, 99);
    const value = tempC * Math.atan(0.151977 * Math.sqrt(rh + 8.313659))
      + Math.atan(tempC + rh) - Math.atan(rh - 1.676331)
      + 0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh) - 4.686035;
    return Number.isFinite(value) ? Math.min(tempC, value) : null;
  }

  function isNortherly(degrees) {
    const bearing = num(degrees);
    if (bearing === null) return false;
    const value = ((bearing % 360) + 360) % 360;
    // WNW → N → ENE, matching the live sea-effect rain indicator.
    return value >= 292.5 || value <= 67.5;
  }

  function usableSeaTemperature(data, now) {
    if (!data || data.schema !== "istanbul-north-sst.v1" || !finite(data.average_c)) return null;
    const updated = Date.parse(data.updated_at_utc || "");
    const valid = Date.parse(data.valid_at_utc || "");
    if (!Number.isFinite(updated) || !Number.isFinite(valid)) return null;
    if (now - updated < -3600000 || now - updated > SST_MAX_AGE_MS) return null;
    if (now - valid < -3600000 || now - valid > SST_MAX_AGE_MS) return null;
    return Number(data.average_c);
  }

  function scoreSnowPotential(point, seaTemperature) {
    const rain = num(point.precipitation_6h_mm ?? point.precipitation_interval_mm);
    const temp2 = num(point.temperature_2m_c);
    const temp850 = num(point.temperature_850hpa_c);
    const humidity = num(point.humidity_2m_percent);
    const wet = temp2 === null || humidity === null ? null : wetBulb(temp2, humidity);
    const snowline = num(point.snowln ?? point.snowln_m ?? point.snow_level_m);
    const wind = num(point.wind_speed_10m_kmh);
    const direction = num(point.wind_direction_10m_deg);

    // A precipitation signal and a near-surface temperature at or below 4.0 °C
    // are mandatory for snow/sleet potential, including sea-effect scenarios.
    // Above this limit the event is treated as rain, regardless of wind or SST.
    if (rain === null || rain < 0.2) return null;
    if (temp2 === null || temp2 > MAX_SNOW_SURFACE_TEMP_C) return null;

    let score = 0;

    if (temp850 !== null) {
      if (temp850 <= -10) score += 3.2;
      else if (temp850 <= -8) score += 2.8;
      else if (temp850 <= -6) score += 2.2;
      else if (temp850 <= -4) score += 1.5;
      else if (temp850 <= -2) score += 0.8;
      else if (temp850 <= 0) score += 0.2;
    }

    if (wet !== null) {
      if (wet <= 0) score += 3.0;
      else if (wet <= 0.5) score += 2.5;
      else if (wet <= 1.0) score += 2.0;
      else if (wet <= 2.0) score += 1.0;
      else if (wet <= 2.8) score += 0.5;
    }

    if (temp2 !== null) {
      if (temp2 <= 0) score += 2.0;
      else if (temp2 <= 1.5) score += 1.7;
      else if (temp2 <= 3) score += 1.2;
      else if (temp2 <= 4.5) score += 0.7;
      else if (temp2 <= 6) score += 0.2;
    }

    if (snowline !== null) {
      if (snowline <= 100) score += 2.0;
      else if (snowline <= 300) score += 1.6;
      else if (snowline <= 600) score += 1.1;
      else if (snowline <= 1000) score += 0.6;
      else if (snowline <= 1500) score += 0.2;
    }

    if (rain >= 2) score += 1.1;
    else if (rain >= 0.8) score += 0.8;
    else score += 0.4;

    const northerly = isNortherly(direction);
    const northerlyWind = northerly && wind !== null && wind > 10.5;
    const seaVsSurface = seaTemperature !== null && temp2 !== null
      ? seaTemperature - temp2 : null;
    const seaVs850 = seaTemperature !== null && temp850 !== null
      ? seaTemperature - temp850 : null;
    // Sea-effect snow support is a compound signal: fresh Black Sea SST,
    // WNW–N–ENE wind above the site's 10.5 km/h threshold, warmer sea than
    // land, and a cold enough 850 hPa air mass. Wind alone never creates
    // a snow alert.
    const marineSupport = northerlyWind &&
      seaVsSurface !== null && seaVsSurface >= 0.5 &&
      seaVs850 !== null && seaVs850 >= 5 &&
      temp850 !== null && temp850 <= -2;

    if (marineSupport) {
      score += 1.2;
      if (seaVs850 >= 8) score += 0.8;
    }

    // Do not suppress marginal mixed-precipitation setups merely because
    // one diagnostic is outside the narrow ideal-snow range.
    const hasColdPotential =
      (temp850 !== null && temp850 <= -2) ||
      (wet !== null && wet <= 2.8 && temp2 !== null && temp2 <= 5.5) ||
      (snowline !== null && snowline <= 1200 && temp2 !== null && temp2 <= 4.5) ||
      marineSupport;
    if (!hasColdPotential) return null;

    const strongSnowProfile = score >= 8 &&
      (wet === null || wet <= 0.3) &&
      (temp2 === null || temp2 <= 1.5) &&
      (temp850 === null || temp850 <= -7) &&
      (snowline === null || snowline <= 350);

    const boundaryLimited =
      (temp2 !== null && temp2 > 2.5) ||
      (wet !== null && wet > 1.2) ||
      (temp850 !== null && temp850 > -5) ||
      (snowline !== null && snowline > 500);

    let type;
    if (strongSnowProfile) {
      type = "Kar ihtimali";
    } else if (marineSupport) {
      type = "Deniz etkili karla karışık yağmur ihtimali";
    } else {
      type = "Karla karışık yağmur ihtimali";
    }

    let level = score >= 8 && !boundaryLimited ? "Orta" : "Düşük";
    if (score < 5) level = "Düşük";

    const reasons = [];
    if (marineSupport) {
      reasons.push(
        "Kuzeyli rüzgâr " + fmt(wind) + " km/sa; deniz suyu " +
        fmt(seaTemperature) + "°C, 850 hPa hava " + fmt(temp850) +
        "°C. Deniz etkisi yağış bantlarını destekleyebilir."
      );
    } else if (northerlyWind && seaTemperature !== null && temp850 !== null && temp850 > -2) {
      reasons.push("Kuzeyli rüzgâr deniz etkisini destekliyor; ancak üst seviyedeki soğuk hava henüz sınırlı.");
    }

    if (temp2 !== null && temp2 > 2.5) {
      reasons.push("2 m sıcaklığı " + fmt(temp2) + "°C; kar için üst sınıra yakın.");
    }
    if (wet !== null && wet > 0.5) {
      reasons.push("Wet-bulb " + fmt(wet) + "°C; pozitif değer karın yere kadar ulaşmasını zorlaştırıyor.");
    }
    if (temp850 !== null && temp850 > -7) {
      reasons.push("T.850 " + fmt(temp850) + "°C; üst seviyedeki soğuk hava kuvvetli kar için yeterince güçlü değil.");
    }
    if (snowline !== null && snowline > 300) {
      reasons.push("Snowln " + Math.round(snowline) + " m; kar seviyesi deniz seviyesine kadar inmiyor.");
    }
    if (!reasons.length) {
      reasons.push("Yağış ve sıcaklık profili kar oluşumunu destekliyor; saat yaklaştıkça güncellenecek.");
    }

    return {
      score,
      type,
      level,
      temp2,
      temp850,
      wet,
      snowline,
      rain,
      wind,
      direction,
      marineSupport,
      reasons
    };
  }

  function latestAifsRun(doc) {
    const runs = Array.isArray(doc?.models?.aifs?.runs) ? doc.models.aifs.runs : [];
    return runs
      .filter(run => run?.run_id_utc && Array.isArray(run.forecast_3_hourly) && run.forecast_3_hourly.length)
      .sort((a, b) => Date.parse(b.run_id_utc) - Date.parse(a.run_id_utc))[0] || null;
  }

  function aifsPointAtTime(run, targetMs) {
    if (!run || !Array.isArray(run.forecast_3_hourly) || !Number.isFinite(targetMs)) return null;
    let best = null;
    let bestDiff = Infinity;
    for (const point of run.forecast_3_hourly) {
      const stamp = Date.parse(point?.valid_time_utc || "");
      if (!Number.isFinite(stamp)) continue;
      const diff = Math.abs(stamp - targetMs);
      if (diff < bestDiff) {
        best = point;
        bestDiff = diff;
      }
    }
    // GFS alert steps are 6-hourly and AIFS is 3-hourly; they should align
    // exactly. Keep a small tolerance only for provider timestamp quirks.
    return best && bestDiff <= 90 * 60000 ? best : null;
  }

  function classifyAifsPoint(point) {
    if (!point) return null;
    const temp2 = num(point.temperature_2m_c);
    const humidity = num(point.humidity_2m_percent);
    const wet = temp2 !== null && humidity !== null ? wetBulb(temp2, humidity) : null;
    const t850 = num(point.temperature_850hpa_c);
    const wind = num(point.wind_speed_10m_kmh);
    const precip = num(point.precipitation_6h_mm ?? point.precipitation_interval_mm);
    const snowline = num(point.snowln_m);
    if (temp2 === null && precip === null) return null;
    if (precip === null) return {
      summary: "Yağış verisi yok",
      temp2, wet, t850, wind, precip, snowline
    };
    if (precip < 0.2) return {
      summary: "Yağış yok",
      temp2, wet, t850, wind, precip, snowline
    };
    if (temp2 !== null && temp2 > MAX_SNOW_SURFACE_TEMP_C) return {
      summary: "Yağmur",
      temp2, wet, t850, wind, precip, snowline
    };
    let summary = "Karla karışık yağmur ihtimali";
    if (temp2 !== null && temp2 <= 1.5 && (t850 === null || t850 <= -7)) {
      summary = "Kar ihtimali";
    }
    return { summary, temp2, wet, t850, wind, precip, snowline };
  }

  function aifsSummaryAtTime(doc, targetMs) {
    const run = latestAifsRun(doc);
    const point = aifsPointAtTime(run, targetMs);
    return classifyAifsPoint(point);
  }

  const CATEGORY_LABEL = { none: "Yağış yok", rain: "Yağmur", mixed: "Karla karışık", snow: "Kar" };

  function aifsCategory(aifs) {
    if (!aifs) return null;
    if (aifs.summary === "Yağış yok") return "none";
    if (aifs.summary === "Yağmur") return "rain";
    if (aifs.summary === "Kar ihtimali") return "snow";
    return "mixed";
  }

  function buildStep(item, scored, aifs, key) {
    const point = item.point;
    const rain = num(point.precipitation_6h_mm ?? point.precipitation_interval_mm);
    const temp2 = num(point.temperature_2m_c);
    const humidity = num(point.humidity_2m_percent);
    let cat, level = null, note;
    if (scored) {
      cat = scored.type.includes("Kar ihtimali") ? "snow" : "mixed";
      level = scored.level.toLocaleLowerCase("tr-TR");
      note = conciseReason(scored) || "Sınırlayıcı etken yok";
    } else if (rain === null || rain < 0.2) {
      cat = "none";
      note = "Anlamlı yağış beklenmiyor";
    } else {
      cat = "rain";
      note = "Yağış var ama yüzey sıcaklığı kar için fazla yüksek";
    }
    return {
      key, stamp: item.stamp, startStamp: item.stamp - 6 * 3600000, cat, level,
      score: scored ? scored.score : 0,
      marine: !!(scored && scored.marineSupport),
      note,
      gfs: {
        temp2, wet: temp2 !== null && humidity !== null ? wetBulb(temp2, humidity) : null,
        t850: num(point.temperature_850hpa_c), wind: num(point.wind_speed_10m_kmh),
        rain, snowline: num(point.snowln ?? point.snowln_m ?? point.snow_level_m)
      },
      aifs,
      aifsCat: aifsCategory(aifs)
    };
  }

  function evaluateForecast(doc, nowMs, seaDocument) {
    const now = Number.isFinite(nowMs) ? nowMs : Date.now();
    const seaTemperature = usableSeaTemperature(seaDocument, now);
    const raw = Array.isArray(doc?.forecast_6_hourly) ? doc.forecast_6_hourly : [];
    const points = raw.map(point => ({
      point,
      stamp: Date.parse(point?.valid_time_utc || "")
    })).filter(item => Number.isFinite(item.stamp) &&
      item.stamp >= now - 30 * 60000 && item.stamp <= now + SEVEN_DAYS_MS)
      .sort((a, b) => a.stamp - b.stamp);

    const snowByDay = new Map();
    const stepsByDay = new Map();
    for (const item of points) {
      const scored = scoreSnowPotential(item.point, seaTemperature);
      const aifs = aifsSummaryAtTime(window.__ISTANBUL_HAVASI_AIFS_DOC__, item.stamp);
      // A GFS step covers the 6 h that end at its valid time, so 00:00 belongs
      // to the previous local day (18:00–24:00).
      const key = localDateKey(item.stamp - 1);
      const step = buildStep(item, scored, aifs, key);
      if (!stepsByDay.has(key)) stepsByDay.set(key, []);
      stepsByDay.get(key).push(step);
      if (!scored) continue;
      const candidate = { key, stamp: item.stamp, ...scored, aifs };
      const previous = snowByDay.get(key);
      if (!previous || candidate.score > previous.score ||
          (candidate.score === previous.score && candidate.rain > previous.rain)) {
        snowByDay.set(key, candidate);
      }
    }
    const days = [...stepsByDay.entries()]
      .filter(([, steps]) => steps.some(step => step.cat === "mixed" || step.cat === "snow"))
      .map(([key, steps]) => ({ key, steps }))
      .sort((a, b) => a.steps[0].stamp - b.steps[0].stamp);

    return {
      runId: doc?.run_id_utc || null,
      forecastHorizonHours: num(doc?.forecast_horizon_hours),
      seaTemperature,
      snowAlerts: [...snowByDay.values()].sort((a, b) => a.stamp - b.stamp),
      days
    };
  }

  function shortSnowLabel(item) {
    if (item.type.includes("Kar ihtimali")) return "Kar";
    if (item.marineSupport) return "Deniz etkili karla karışık yağmur";
    return item.type.includes("Karla karışık") ? "Karla karışık yağmur" : "Kar";
  }

  function shortAifsLabel(summary) {
    if (summary === "Karla karışık yağmur ihtimali") return "Karla karışık yağmur";
    if (summary === "Kar ihtimali") return "Kar";
    return summary || "Veri yok";
  }

  function conciseReason(item) {
    const notes = [];
    if (item.temp2 !== null && item.temp2 > 2.5) notes.push("yüzey sıcaklığı sınırda");
    if (item.wet !== null && item.wet > 0.5) notes.push("wet-bulb pozitif");
    if (item.temp850 !== null && item.temp850 > -7) notes.push("üst seviye soğuğu sınırlı");
    if (item.snowline !== null && item.snowline > 300) notes.push("kar seviyesi yüksek");
    return notes.slice(0, 2).join(" · ");
  }

  const COLUMNS = ["T.2m", "Wet-bulb", "T.850", "Rüzgâr", "Yağış", "Snowln"];

  function cells(values) {
    const f = (v, digits) => v === null || v === undefined ? "—" : (digits ? fmt(v) : String(Math.round(v)));
    return [f(values.temp2, 1), f(values.wet, 1), f(values.t850, 1), f(values.wind, 1),
      f(values.rain, 1), f(values.snowline, 0)];
  }

  function modelRow(name, cls, values) {
    return '<tr class="' + cls + '"><th scope="row">' + name + '</th>' +
      (values ? cells(values).map(v => '<td>' + v + '</td>').join("")
        : '<td colspan="6" class="weather-alert-missing">Bu saat için veri yok</td>') + '</tr>';
  }

  const selected = new Map();

  function hourLabel(ms) {
    const h = localTimeLabel(ms).slice(0, 2);
    return h === "00" ? "24" : h;
  }

  function stepVerdict(step) {
    return CATEGORY_LABEL[step.cat] + (step.level ? " · " + step.level : "");
  }

  function agreement(step) {
    if (!step.aifsCat) return { cls: "na", text: "AIFS verisi yok" };
    if (step.aifsCat === step.cat) return { cls: "yes", text: "Modeller aynı fikirde" };
    return { cls: "no", text: "Modeller ayrışıyor · AIFS: " + CATEGORY_LABEL[step.aifsCat].toLocaleLowerCase("tr-TR") };
  }

  function bestStep(steps) {
    return steps.reduce((best, step) => step.score > best.score ? step : best, steps[0]);
  }

  function renderDay(day) {
    const steps = day.steps;
    const pick = steps.find(step => step.stamp === selected.get(day.key)) || bestStep(steps);
    const ai = step => step.aifs ? { temp2: step.aifs.temp2, wet: step.aifs.wet, t850: step.aifs.t850,
      wind: step.aifs.wind, rain: step.aifs.precip, snowline: step.aifs.snowline } : null;
    return '<article class="weather-alert-snow-day" data-day="' + day.key + '">' +
      '<h3 class="weather-alert-time">' + localDayLabel(day.key) + '</h3>' +
      '<div class="weather-alert-strip" role="group" aria-label="Saat aralıkları" style="--n:' + steps.length + '">' +
      steps.map(step => {
        const on = step === pick;
        const same = step.aifsCat && step.aifsCat === step.cat;
        return '<button type="button" class="weather-alert-block cat-' + step.cat +
          (on ? ' is-selected' : '') + '" data-day="' + day.key + '" data-stamp="' + step.stamp +
          '" aria-pressed="' + on + '">' +
          '<b>' + hourLabel(step.startStamp) + '–' + hourLabel(step.stamp) + '</b>' +
          '<span>' + CATEGORY_LABEL[step.cat] + '</span>' +
          (step.level ? '<em>' + step.level + '</em>' : '') +
          '<i class="' + (step.aifsCat ? (same ? 'yes' : 'no') : 'na') + '">AIFS ' +
            (step.aifsCat ? (same ? '✓' : '≠') : '–') + '</i></button>';
      }).join("") + '</div>' +
      steps.map(step => {
        const ag = agreement(step);
        return '<div class="weather-alert-detail"' + (step === pick ? '' : ' hidden') +
          ' data-stamp="' + step.stamp + '">' +
          '<p class="weather-alert-verdicts"><span class="weather-alert-v-gfs"><b>GFS</b> ' + stepVerdict(step) +
          '</span><span class="weather-alert-v-aifs"><b>AIFS</b> ' +
          (step.aifs ? shortAifsLabel(step.aifs.summary) : "Veri yok") + '</span></p>' +
          '<table class="weather-alert-table"><thead><tr><th></th>' +
          COLUMNS.map(c => '<th scope="col">' + c + '</th>').join("") + '</tr></thead><tbody>' +
          modelRow("GFS", "gfs", step.gfs) + modelRow("AIFS", "aifs", ai(step)) + '</tbody></table>' +
          '<p class="weather-alert-model-note ' + ag.cls + '">' + step.note +
          (step.note ? ' · ' : '') + ag.text + '</p></div>';
      }).join("") + '</article>';
  }

  function render(result) {
    const snowSection = $("weather-alerts-snow");
    const status = $("weather-alerts-status");

    if (snowSection) {
      snowSection.hidden = !result.snowAlerts.length;
      const host = $("weather-alerts-snow-days");
      if (host) host.innerHTML = result.days.map(renderDay).join("");
    }

    if (status) {
      status.hidden = false;
      const runDate = result.runId ? new Date(result.runId) : null;
      const runText = runDate && Number.isFinite(runDate.getTime())
        ? new Intl.DateTimeFormat("tr-TR", {
          timeZone: "Europe/Istanbul", day: "2-digit", month: "2-digit",
          hour: "2-digit", minute: "2-digit", hourCycle: "h23"
        }).format(runDate) + " TSİ"
        : "—";
      status.textContent = "GFS · MeteoPT" +
        (result.seaTemperature === null ? "" : " · Karadeniz SST " + fmt(result.seaTemperature) + "°C") +
        " · Döngü " + runText;
    }
  }
  async function loadSeaTemperature() {
    try {
      const response = await fetch(SST_URL + "?weather-alerts=" + Date.now(), { cache: "no-store" });
      if (!response.ok) return null;
      return await response.json();
    } catch (_) {
      return null;
    }
  }

  async function loadAifsForecast() {
    for (const url of AIFS_URLS) {
      try {
        const response = await fetch(url + (url.includes("?") ? "&" : "?") + "weather-alerts=" + Date.now(), {
          cache: "no-store",
          mode: url.startsWith("/") ? "same-origin" : "cors"
        });
        if (!response.ok) continue;
        const doc = await response.json();
        if (doc?.models?.aifs?.runs?.length) return doc;
      } catch (_) {}
    }
    return null;
  }

  let lastLoadedAt = 0;
  let loading = false;
  let lastDocument = null;

  async function loadForecast(force) {
    if (loading || (!force && lastLoadedAt && Date.now() - lastLoadedAt < 4 * 60000)) return;
    loading = true;
    let lastError = null;
    try {
      for (const base of GFS_URLS) {
        try {
          const url = base + (base.includes("?") ? "&" : "?") + "weather-alerts=" + Date.now();
          const response = await fetch(url, {
            cache: "no-store",
            mode: base.startsWith("/") ? "same-origin" : "cors"
          });
          if (!response.ok) {
            lastError = new Error("GFS HTTP " + response.status);
            continue;
          }
          const doc = await response.json();
          const points = Array.isArray(doc?.forecast_6_hourly) ? doc.forecast_6_hourly : [];
          const maxLead = points.reduce((max, point) =>
            Math.max(max, Number(point?.forecast_hour) || 0), 0);
          if (!doc || !["gfs-watch.forecast.v1", "gfs-watch.forecast.v2"].includes(doc.schema) ||
              points.length < 2 || maxLead < 168) {
            lastError = new Error("GFS F168+ tahmin paketi henüz hazır değil.");
            continue;
          }
          const [seaDocument, aifsDocument] = await Promise.all([
            loadSeaTemperature(),
            loadAifsForecast()
          ]);
          window.__ISTANBUL_HAVASI_AIFS_DOC__ = aifsDocument;
          lastDocument = doc;
          lastLoadedAt = Date.now();
          render(evaluateForecast(doc, Date.now(), seaDocument));
          return;
        } catch (error) {
          lastError = error;
        }
      }
      if (!lastDocument) {
        const status = $("weather-alerts-status");
        if (status) {
          status.hidden = false;
          status.textContent = "GFS uzun vadeli tahmin özeti şu anda alınamıyor.";
        }
      }
    } finally {
      loading = false;
    }
    if (lastError) console.warn("UYARILAR GFS özeti:", lastError);
  }

  function init() {
    const button = $("weather-alerts-toggle");
    const panel = $("weather-alerts-panel");
    if (button && panel) {
      button.addEventListener("click", () => {
        const open = button.getAttribute("aria-expanded") !== "true";
        button.setAttribute("aria-expanded", String(open));
        panel.hidden = !open;
        if (open) loadForecast(false);
      });
    }
    const list = $("weather-alerts-snow-days");
    if (list) list.addEventListener("click", event => {
      const block = event.target.closest && event.target.closest(".weather-alert-block");
      if (!block) return;
      const day = block.closest(".weather-alert-snow-day");
      selected.set(block.dataset.day, Number(block.dataset.stamp));
      day.querySelectorAll(".weather-alert-block").forEach(el => {
        const on = el === block;
        el.classList.toggle("is-selected", on);
        el.setAttribute("aria-pressed", String(on));
      });
      day.querySelectorAll(".weather-alert-detail").forEach(el => {
        el.hidden = el.dataset.stamp !== block.dataset.stamp;
      });
    });
    loadForecast(true);
    window.setInterval(() => loadForecast(true), 5 * 60000);
  }

  // Pure evaluator is exposed for offline contract tests; the page UI remains private.
  window.__ISTANBUL_HAVASI_ALERTS__ = {
    evaluateForecast, wetBulb, scoreSnowPotential, isNortherly, usableSeaTemperature,
    aifsSummaryAtTime, classifyAifsPoint, buildStep, renderDay, shortSnowLabel, shortAifsLabel, conciseReason
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();

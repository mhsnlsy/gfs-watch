const fs = require("fs");
const path = require("path");
const { chromium } = require(process.env.PLAYWRIGHT_PACKAGE);
const out = process.env.RUNNER_TEMP + "/live-site-evidence";
const base = process.env.PUBLIC_SITE;
const report = {
  url: base,
  checked_at_utc: new Date().toISOString(),
  viewports: {},
  koy_viewports: {},
  ai_page_viewports: {},
  f180: null,
  snow_warning_audit: null,
  console_errors: [],
  page_errors: [],
  failed_requests: [],
  bad_responses: []
};

// Enforce the product's explicit cycle-clock contract for every live model:
// F003 is run UTC + 3 hours and is displayed directly as TSİ (12Z -> 15:00).
function assertF003Clock(data, label) {
  const cycle = String(data?.run || "").match(/(\d{1,2})(?::(\d{2}))?Z/i);
  if (!cycle) throw new Error(label + ": cannot read the UTC model cycle from " + data?.run);
  const expectedHour = (Number(cycle[1]) + 3) % 24;
  const expectedMinute = Number(cycle[2] || 0);
  const firstCell = String(data?.first_time_cell || "");
  const displayed = firstCell.match(/\b(\d{1,2})(?::(\d{2}))?\s*TSİ/i);
  if (!displayed || Number(displayed[1]) !== expectedHour ||
      (displayed[2] != null && Number(displayed[2]) !== expectedMinute)) {
    throw new Error(label + ": F003 must display " +
      String(expectedHour).padStart(2, "0") + " TSİ; got " + firstCell);
  }
}


async function captureSnowWarningAudit(page) {
  try {
    const toggle = page.locator("#weather-alerts-toggle");
    await toggle.waitFor({ state: "visible", timeout: 20000 });
    if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
    await page.waitForFunction(() =>
      (document.querySelector("#weather-alerts-status")?.textContent || "").includes("GFS · MeteoPT"),
      null,
      { timeout: 30000 }
    ).catch(() => {});
    return await page.evaluate(async () => {
      const fetchJson = async url => {
        const response = await fetch(url + (url.includes("?") ? "&" : "?") + "snow-audit=" + Date.now(), {
          cache: "no-store"
        });
        if (!response.ok) throw new Error(url + " HTTP " + response.status);
        return response.json();
      };
      const [gfs, aifs, sst] = await Promise.all([
        fetchJson("/gfs/latest"),
        fetchJson("/ai/verification?runs=4"),
        fetchJson("/data/istanbul-north-sst.json").catch(() => null)
      ]);
      const evaluator = window.__ISTANBUL_HAVASI_ALERTS__;
      if (!evaluator) throw new Error("Weather-alert evaluator is not available on the live page.");
      window.__ISTANBUL_HAVASI_AIFS_DOC__ = aifs;
      const evaluation = evaluator.evaluateForecast(gfs, Date.now(), sst);
      const latestAifs = (aifs?.models?.aifs?.runs || [])
        .filter(run => run?.run_id_utc && Array.isArray(run.forecast_3_hourly))
        .sort((a, b) => Date.parse(b.run_id_utc) - Date.parse(a.run_id_utc))[0] || null;
      const dateKey = ms => {
        const parts = new Intl.DateTimeFormat("en-CA", {
          timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit"
        }).formatToParts(new Date(ms));
        const part = type => parts.find(item => item.type === type)?.value || "";
        return part("year") + "-" + part("month") + "-" + part("day");
      };
      const time = ms => new Intl.DateTimeFormat("tr-TR", {
        timeZone: "Europe/Istanbul", day: "2-digit", month: "2-digit",
        hour: "2-digit", minute: "2-digit", hourCycle: "h23"
      }).format(new Date(ms));
      const targetDays = new Set(["2026-12-07", "2026-12-08"]);
      const gfsRaw = (gfs.forecast_6_hourly || []).map((point, index, rows) => {
        const stamp = Date.parse(point?.valid_time_utc || "");
        const nextStamp = index + 1 < rows.length ? Date.parse(rows[index + 1]?.valid_time_utc || "") : NaN;
        const declared = Number(point?.precipitation_interval_hours);
        const gap = (nextStamp - stamp) / 3600000;
        const duration = Number.isFinite(gap) && gap >= 1 && gap <= 6 ? gap
          : Number.isFinite(declared) && declared > 0 && declared <= 6 ? declared : 3;
        const scored = evaluator.scoreSnowPotential(point, evaluation.seaTemperature);
        const rain = Number(point?.precipitation_6h_mm ?? point?.precipitation_interval_mm);
        const temp2 = Number(point?.temperature_2m_c);
        const humidity = Number(point?.humidity_2m_percent);
        return { point, stamp, duration, scored, rain, temp2, humidity };
      }).filter(item => Number.isFinite(item.stamp) && targetDays.has(dateKey(item.stamp)))
        .map(item => ({
          valid_time_tsI: time(item.stamp),
          interval_end_tsI: time(item.stamp + item.duration * 3600000),
          forecast_hour: item.point.forecast_hour ?? null,
          precipitation_mm: Number.isFinite(item.rain) ? item.rain : null,
          t2m_c: Number.isFinite(item.temp2) ? item.temp2 : null,
          wet_bulb_c: Number.isFinite(item.temp2) && Number.isFinite(item.humidity)
            ? evaluator.wetBulb(item.temp2, item.humidity) : null,
          rh2m_percent: Number.isFinite(item.humidity) ? item.humidity : null,
          t850_c: item.point.temperature_850hpa_c ?? null,
          snowline_m: item.point.snowln ?? item.point.snowln_m ?? item.point.snow_level_m ?? null,
          wind10_kmh: item.point.wind_speed_10m_kmh ?? null,
          wind10_direction_deg: item.point.wind_direction_10m_deg ?? null,
          classification: item.scored ? item.scored.type : (Number.isFinite(item.rain) && item.rain >= 0.2
            ? "Yağmur (kar koşulu yok)" : "Yağış yok / eşik altı"),
          probability_level: item.scored?.level ?? null,
          score: item.scored?.score ?? null,
          reasons: item.scored?.reasons ?? []
        }));
      const aifsRaw = (latestAifs?.forecast_3_hourly || []).map(point => {
        const stamp = Date.parse(point?.valid_time_utc || "");
        const classified = evaluator.classifyAifsPoint(point);
        const slice = Number.isFinite(stamp) ? evaluator.aifsSliceAt(aifs, stamp) : null;
        const span = Number(point?.precipitation_interval_hours) || 6;
        return { point, stamp, classified, slice, span };
      }).filter(item => Number.isFinite(item.stamp) && targetDays.has(dateKey(item.stamp)))
        .map(item => ({
          valid_time_tsI: time(item.stamp),
          interval_end_tsI: item.slice?.window?.to ? time(item.slice.window.to) : null,
          forecast_hour: item.point.forecast_hour ?? null,
          precipitation_mm: item.classified?.precip ?? null,
          precipitation_interval_hours: item.span,
          t2m_c: item.classified?.temp2 ?? null,
          wet_bulb_c: item.classified?.wet ?? null,
          rh2m_percent: item.point.humidity_2m_percent ?? null,
          t850_c: item.classified?.t850 ?? null,
          snowline_m: item.classified?.snowline ?? null,
          classification: item.classified?.summary ?? "Veri yok"
        }));
      const uiDays = document.querySelector("#weather-alerts-snow-days")?.innerText || "";
      const status = document.querySelector("#weather-alerts-status")?.textContent || "";
      return {
        checked_at_local: time(Date.now()),
        gfs: {
          run_id_utc: gfs.run_id_utc,
          published_at_utc: gfs.published_at_utc ?? null,
          horizon_hours: gfs.forecast_horizon_hours ?? Math.max(0, ...(gfs.forecast_6_hourly || []).map(p => Number(p.forecast_hour) || 0)),
          sea_temperature_c: evaluation.seaTemperature,
          points_7_8_dec: gfsRaw
        },
        aifs: {
          run_id_utc: latestAifs?.run_id_utc ?? null,
          points_7_8_dec: aifsRaw
        },
        evaluator_output: {
          target_days: evaluation.days.filter(day => targetDays.has(day.key)).map(day => ({
            date: day.key,
            gfs_snowy_steps: day.steps.filter(step => step.cat === "snow" || step.cat === "mixed").length,
            aifs_snowy_steps: day.steps.filter(step => step.aifsCat === "snow" || step.aifsCat === "mixed").length,
            summary_html: evaluator.daySummary(day.steps)
          })),
          strongest_gfs_slices: evaluation.snowAlerts.filter(item => targetDays.has(item.key)).map(item => ({
            date: item.key, time_tsI: time(item.stamp), type: item.type, level: item.level,
            score: item.score, t2m_c: item.temp2, wet_bulb_c: item.wet,
            t850_c: item.temp850, snowline_m: item.snowline, precipitation_mm: item.rain
          }))
        },
        rendered_warning_text: uiDays,
        status
      };
    });
  } catch (error) {
    return { error: String(error), stack: error.stack };
  }
}

(async () => {
  let homepageDefaultModel = "gfs";
  const browser = await chromium.launch({ headless: true });
  try {
    for (const view of [
      { name: "desktop", width: 1440, height: 1000 },
      { name: "mobile", width: 390, height: 844 }
    ]) {
      const context = await browser.newContext({
        viewport: { width: view.width, height: view.height },
        deviceScaleFactor: view.name === "mobile" ? 2 : 1,
        isMobile: view.name === "mobile",
        hasTouch: view.name === "mobile",
        locale: "tr-TR",
        timezoneId: "Europe/Istanbul"
      });
      const page = await context.newPage();

      page.on("console", message => {
        if (message.type() === "error") report.console_errors.push({
          viewport: view.name, text: message.text()
        });
      });
      page.on("pageerror", error => report.page_errors.push({
        viewport: view.name, text: String(error)
      }));
      page.on("requestfailed", request => report.failed_requests.push({
        viewport: view.name,
        url: request.url(),
        error: request.failure()?.errorText || "failed"
      }));
      page.on("response", async response => {
        if (response.status() >= 400) report.bad_responses.push({
          viewport: view.name, status: response.status(), url: response.url()
        });
        if (view.name === "desktop" && /\/gfs\/latest(?:\?|$)/.test(response.url())) {
          try {
            const doc = await response.json();
            report.f180 = {
              status: response.status(),
              run_id_utc: doc.run_id_utc,
              horizon_hours: Math.max(0, ...(doc.forecast_6_hourly || []).map(p => Number(p.forecast_hour)).filter(Number.isFinite)),
              points: (doc.forecast_6_hourly || []).filter(p =>
                Number(p.forecast_hour) > 0 &&
                Number(p.forecast_hour) <= 180 &&
                Number(p.forecast_hour) % 3 === 0
              ).length,
              rh2m_numeric_points: (doc.forecast_6_hourly || []).filter(p =>
                Number(p.forecast_hour) > 0 &&
                Number(p.forecast_hour) <= 180 &&
                Number(p.forecast_hour) % 3 === 0 &&
                p.humidity_2m_percent !== null &&
                p.humidity_2m_percent !== undefined &&
                Number.isFinite(Number(p.humidity_2m_percent))
              ).length,
              snowln_numeric_points: (doc.forecast_6_hourly || []).filter(p =>
                Number(p.forecast_hour) > 0 &&
                Number(p.forecast_hour) <= 180 &&
                Number(p.forecast_hour) % 3 === 0 &&
                p.snowln !== null && p.snowln !== undefined &&
                Number.isFinite(Number(p.snowln))
              ).length,
              wind10_direction_points: (doc.forecast_6_hourly || []).filter(p =>
                Number(p.forecast_hour) > 0 && Number(p.forecast_hour) <= 180 &&
                Number(p.forecast_hour) % 3 === 0 &&
                p.wind_direction_10m_deg !== null && p.wind_direction_10m_deg !== undefined &&
                Number.isFinite(Number(p.wind_direction_10m_deg))
              ).length,
              wind850_direction_points: (doc.forecast_6_hourly || []).filter(p =>
                Number(p.forecast_hour) > 0 && Number(p.forecast_hour) <= 180 &&
                Number(p.forecast_hour) % 3 === 0 &&
                p.wind_direction_850hpa_deg !== null && p.wind_direction_850hpa_deg !== undefined &&
                Number.isFinite(Number(p.wind_direction_850hpa_deg))
              ).length
            };
          } catch (error) {
            report.f180 = { status: response.status(), parse_error: String(error) };
          }
        }
      });

      const response = await page.goto(base + "/?visual-check=" + Date.now(), {
        waitUntil: "domcontentloaded",
        timeout: 60000
      });
      if (!response || !response.ok()) {
        throw new Error("Homepage navigation failed: HTTP " + (response?.status() ?? "no response"));
      }
      await page.locator("#meteopt-table-status").waitFor({ state: "visible", timeout: 30000 });
      homepageDefaultModel = await page.locator("#meteopt-gfs-table").getAttribute("data-default-model") || "gfs";
      report.homepage_default_model = homepageDefaultModel;
      if (view.name === "desktop") report.snow_warning_audit = await captureSnowWarningAudit(page);
      await page.waitForFunction(expectedModel => {
        const status = document.querySelector("#meteopt-table-status")?.textContent || "";
        const rows = document.querySelectorAll("#meteopt-table-body tr").length;
        const activeModel = document.querySelector("#meteopt-table-model-buttons .ai-model-button.active")?.dataset.model;
        const heading = document.querySelector("#meteopt-table-heading")?.textContent || "";
        return status.includes("F180") && rows === 60 &&
          activeModel === expectedModel && heading.toUpperCase().includes(expectedModel.toUpperCase());
      }, homepageDefaultModel, { timeout: 60000 });

      const modelSwitches = [];
      for (const model of ["aifs", "aigfs", "gfs", "ecmwf"].filter(model => model !== homepageDefaultModel)) {
        await page.locator('#meteopt-table-model-buttons button[data-model="' + model + '"]').click();
        await page.waitForFunction(selected => {
          const status = document.querySelector("#meteopt-table-status")?.textContent || "";
          const rows = document.querySelectorAll("#meteopt-table-body tr").length;
          const active = document.querySelector("#meteopt-table-model-buttons .ai-model-button.active")?.dataset.model;
          const heading = document.querySelector("#meteopt-table-heading")?.textContent || "";
          return status.includes("F180") && rows === 60 && active === selected && heading.includes(selected.toUpperCase());
        }, model, { timeout: 45000 });
        modelSwitches.push(model);
      }
      await page.locator('#meteopt-table-model-buttons button[data-model="' + homepageDefaultModel + '"]').click();
      await page.waitForFunction(expectedModel =>
        document.querySelector("#meteopt-table-model-buttons .ai-model-button.active")?.dataset.model === expectedModel &&
        document.querySelectorAll("#meteopt-table-body tr").length === 60,
      homepageDefaultModel, { timeout: 45000 });

      // Exercise the climatology month selector against the production API.
      const previousMonthButton = page.locator("#climate-prev-month");
      await previousMonthButton.waitFor({ state: "visible", timeout: 30000 });
      // Verify the month summary stays left while the long-term climate panel fills the right column.
      const climateLayout = await page.evaluate(() => {
        const section = document.querySelector("#istanbul-climate");
        const layout = section?.querySelector(".koy-climate-layout");
        const summary = section?.querySelector(".koy-climate-panel");
        const longterm = section?.querySelector(".koy-climate-side-panel");
        const main = document.querySelector("main.shell");
        if (!section || !layout || !summary || !longterm || !main) return null;
        const sectionRect = section.getBoundingClientRect();
        const layoutRect = layout.getBoundingClientRect();
        const summaryRect = summary.getBoundingClientRect();
        const longtermRect = longterm.getBoundingClientRect();
        const mainRect = main.getBoundingClientRect();
        return {
          section_ratio: Number((sectionRect.width / mainRect.width).toFixed(3)),
          layout_ratio: Number((layoutRect.width / mainRect.width).toFixed(3)),
          summary_ratio: Number((summaryRect.width / mainRect.width).toFixed(3)),
          longterm_ratio: Number((longtermRect.width / mainRect.width).toFixed(3)),
          longterm_left_ratio: Number(((longtermRect.left - mainRect.left) / mainRect.width).toFixed(3)),
          summary_left_offset: Math.round(summaryRect.left - mainRect.left),
          longterm_left_offset: Math.round(longtermRect.left - mainRect.left),
          summary_width: Math.round(summaryRect.width),
          longterm_width: Math.round(longtermRect.width),
          main_width: Math.round(mainRect.width),
          grid_columns: getComputedStyle(layout).gridTemplateColumns
        };
      });
      if (!climateLayout) throw new Error("The Istanbul climate columns could not be measured.");
      if (view.name === "desktop" &&
          (climateLayout.layout_ratio < 0.98 ||
           climateLayout.summary_ratio < 0.46 || climateLayout.summary_ratio > 0.52 ||
           climateLayout.longterm_ratio < 0.46 || climateLayout.longterm_ratio > 0.52 ||
           climateLayout.summary_left_offset > 2 ||
           climateLayout.longterm_left_ratio < 0.48 ||
           climateLayout.longterm_left_ratio > 0.54)) {
        throw new Error("Desktop climatology must show the monthly summary on the left and long-term panel on the right: " +
          JSON.stringify(climateLayout));
      }
      if (view.name === "mobile" &&
          (climateLayout.layout_ratio < 0.95 ||
           climateLayout.summary_ratio < 0.95 ||
           climateLayout.longterm_ratio < 0.95 ||
           climateLayout.longterm_left_offset > 2)) {
        throw new Error("Mobile climatology panels must stack at full width: " + JSON.stringify(climateLayout));
      }
      report.climate_layout = report.climate_layout || {};
      report.climate_layout[view.name] = climateLayout;
      await page.waitForFunction(() => {
        const period = document.querySelector("#climate-period")?.textContent || "";
        const status = document.querySelector("#climate-status")?.textContent || "";
        return /ARALIK 2026/i.test(period) && /son kayıt/i.test(status);
      }, { timeout: 45000 });
      await previousMonthButton.click();
      await page.waitForFunction(() => {
        const period = document.querySelector("#climate-period")?.textContent || "";
        const button = document.querySelector("#climate-current-month");
        const average = document.querySelector("#climate-avg-temp")?.textContent || "";
        const high = document.querySelector("#climate-month-high")?.textContent || "";
        const low = document.querySelector("#climate-month-low")?.textContent || "";
        const precipitation = document.querySelector("#climate-month-precip")?.textContent || "";
        const status = document.querySelector("#climate-status")?.textContent || "";
        return /KASIM 2026/i.test(period) && /1–30/.test(period) &&
          button && !button.hidden && average !== "—°C" && high !== "—°C" &&
          low !== "—°C" && precipitation !== "— mm" &&
          status.includes("AY SONU SNAPSHOT") && !/alınamadı|yükleniyor/i.test(status);
      }, { timeout: 45000 });
      const historicalClimate = await page.evaluate(() => ({
        period: document.querySelector("#climate-period")?.textContent || "",
        status: document.querySelector("#climate-status")?.textContent || "",
        snapshot_label_visible: (document.querySelector("#climate-status")?.textContent || "").includes("AY SONU SNAPSHOT"),
        average_temperature: document.querySelector("#climate-avg-temp")?.textContent || "",
        high_temperature: document.querySelector("#climate-month-high")?.textContent || "",
        low_temperature: document.querySelector("#climate-month-low")?.textContent || "",
        precipitation: document.querySelector("#climate-month-precip")?.textContent || "",
        average_wind: document.querySelector("#climate-avg-wind")?.textContent || "",
        max_wind: document.querySelector("#climate-max-wind")?.textContent || "",
        today_mean_stays_live: document.querySelector("#climate-today-mean")?.textContent || "",
        previous_button_hidden: document.querySelector("#climate-prev-month")?.hidden ?? true,
        return_button_visible: !(document.querySelector("#climate-current-month")?.hidden ?? true),
        anomaly_hidden_for_historical_period: document.querySelector(".climate-anomaly")?.hidden ?? false
      }));
      if (historicalClimate.today_mean_stays_live === "— °C" ||
          !historicalClimate.return_button_visible ||
          !historicalClimate.anomaly_hidden_for_historical_period) {
        throw new Error("Historical climate selection did not keep the live-day separation and navigation state: " +
          JSON.stringify(historicalClimate));
      }
      await page.locator("#climate-current-month").click();
      await page.waitForFunction(() => {
        const period = document.querySelector("#climate-period")?.textContent || "";
        return /ARALIK 2026/i.test(period) &&
          document.querySelector("#climate-current-month")?.hidden === true &&
          document.querySelector("#climate-prev-month")?.hidden === false;
      }, { timeout: 45000 });
      report.climate_month_switch = { previous_month: historicalClimate, returned_to_current_month: true };

      // Verify the deployed Observation History panel is half-width, left-aligned and comfortably readable.
      // Mobile keeps full-width charts with its existing compact vertical treatment.
      const historyToggle = page.locator("#oh-toggle");
      await historyToggle.waitFor({ state: "visible", timeout: 30000 });
      await historyToggle.scrollIntoViewIfNeeded();
      await historyToggle.click();
      await page.waitForFunction(() => {
        const content = document.querySelector("#oh-content");
        return content && !content.hidden &&
          document.querySelectorAll("#oh-charts .oh-chart").length >= 2;
      }, { timeout: 45000 });
      const historyLayout = await page.evaluate(() => {
        const root = document.querySelector("#home-observation-history");
        const main = document.querySelector("main.shell");
        const graph = root?.querySelector(".oh-graph");
        if (!root || !main || !graph) return null;
        const rect = root.getBoundingClientRect();
        const mainRect = main.getBoundingClientRect();
        return {
          panel_width: Math.round(rect.width),
          main_width: Math.round(mainRect.width),
          width_ratio: Number((rect.width / mainRect.width).toFixed(3)),
          left_offset: Math.round(rect.left - mainRect.left),
          graph_height: Math.round(graph.getBoundingClientRect().height),
          chart_count: root.querySelectorAll(".oh-chart").length
        };
      });
      if (!historyLayout) throw new Error("Observation-history chart layout could not be measured.");
      if (view.name === "desktop" &&
          (historyLayout.width_ratio < 0.48 || historyLayout.width_ratio > 0.52 ||
           historyLayout.left_offset > 2 || historyLayout.graph_height < 185)) {
        throw new Error("Desktop observation history must be half-width, left-aligned and readable: " +
          JSON.stringify(historyLayout));
      }
      if (view.name === "mobile" &&
          (historyLayout.width_ratio < 0.95 || historyLayout.left_offset > 2)) {
        throw new Error("Mobile observation history must remain full-width: " +
          JSON.stringify(historyLayout));
      }
      report.history_layout = report.history_layout || {};
      report.history_layout[view.name] = historyLayout;

      const table = page.locator("#meteopt-gfs-table");
      await table.scrollIntoViewIfNeeded();
      await page.waitForTimeout(500);
      await table.screenshot({
        path: path.join(out, "meteopt-table-" + view.name + ".png"),
        animations: "disabled"
      });
      await page.screenshot({
        path: path.join(out, "homepage-" + view.name + ".png"),
        fullPage: true,
        animations: "disabled"
      });

      report.viewports[view.name] = await page.evaluate(() => {
        const rows = [...document.querySelectorAll("#meteopt-table-body tr")];
        const headers = [...document.querySelectorAll("#meteopt-gfs-table thead th")]
          .map(cell => cell.innerText.replace(/\s+/g, " ").trim());
        const humidityValues = rows.map(row => row.cells[7]?.innerText.trim() || "");
        const wetBulbs = rows.map(row => row.cells[8]?.innerText.trim() || "");
        const snowlines = rows.map(row => row.cells[9]?.innerText.trim() || "");
        const precipitationValues = rows.map(row => row.cells[3]?.innerText.trim() || "");
        const precipitationColours = rows.map(row => row.cells[3]?.querySelector(".meteopt-value")?.style.color || "");
        const hasInlineColour = cell => {
          const value = cell?.querySelector(".meteopt-value");
          return !!value && getComputedStyle(value).color.startsWith("rgb(");
        };
        return {
          title: document.title,
          headers,
          run: document.querySelector("#meteopt-table-run")?.textContent || "",
          status: document.querySelector("#meteopt-table-status")?.textContent || "",
          active_model: document.querySelector("#meteopt-table-model-buttons .ai-model-button.active")?.dataset.model || "",
          table_heading: document.querySelector("#meteopt-table-heading")?.textContent || "",
          model_switches: ["aigfs", "gfs", "ecmwf"],
          rows: rows.length,
          last_step: Number.parseInt((rows[rows.length - 1]?.cells[0]?.innerText || "").replace(/^F/i, ""), 10),
          columns: document.querySelectorAll("#meteopt-gfs-table thead th").length,
          humidity_values: humidityValues,
          precipitation_values: precipitationValues,
          precipitation_colours: precipitationColours,
          numeric_precipitation_count: precipitationValues.filter(value => value && value !== "—" && Number.isFinite(Number(value.replace(",", ".")))).length,
          coloured_precipitation_count: precipitationColours.filter(Boolean).length,
          numeric_humidity_count: humidityValues.filter(value => value && value !== "—" && Number.isFinite(Number(value.replace(",", ".")))).length,
          numeric_wet_bulb_count: wetBulbs.filter(value => value && value !== "—" && Number.isFinite(Number(value.replace(",", ".")))).length,
          numeric_snowln_count: snowlines.filter(value => value && value !== "—" && Number.isFinite(Number(value.replace(",", ".")))).length,
          coloured_humidity_count: rows.filter(row => hasInlineColour(row.cells[7])).length,
          coloured_wet_bulb_count: rows.filter(row => hasInlineColour(row.cells[8])).length,
          coloured_snowline_count: rows.filter(row => hasInlineColour(row.cells[9])).length,
          wind10_arrows_count: rows.filter(row => row.cells[4]?.querySelector(".meteopt-wind-arrow")).length,
          wind850_arrows_count: rows.filter(row => row.cells[6]?.querySelector(".meteopt-wind-arrow")).length,
          wind10_first_arrow_transform: rows.find(row => row.cells[4]?.querySelector(".meteopt-wind-arrow"))?.cells[4]?.querySelector(".meteopt-wind-arrow")?.style.getPropertyValue("--wind-angle") || "",
          wind850_first_arrow_transform: rows.find(row => row.cells[6]?.querySelector(".meteopt-wind-arrow"))?.cells[6]?.querySelector(".meteopt-wind-arrow")?.style.getPropertyValue("--wind-angle") || "",
          wet_bulb_values: wetBulbs,
          snowln_values: snowlines,
          humidity_scale_valid: rows.every(row => {
            const valueText = row.cells[7]?.querySelector(".meteopt-value")?.textContent.trim() || "";
            const value = Number(valueText.replace(",", "."));
            return Number.isFinite(value) && hasInlineColour(row.cells[7]);
          }),
          first_row: rows[0]?.innerText || "",
          first_time_cell: rows[0]?.cells[1]?.innerText || "",
          last_row: rows[rows.length - 1]?.innerText || "",
          viewport_width: window.innerWidth,
          document_width: document.documentElement.scrollWidth,
          horizontal_overflow_px: Math.max(0, document.documentElement.scrollWidth - window.innerWidth)
        };
      });
      assertF003Clock(report.viewports[view.name], "homepage " + view.name);

      // Check the dedicated AIFS ↔ AIGFS table separately from the
      // homepage and Köy table. AIGFS must carry RH.2m and Wet-bulb on all
      // 60 F003..F180 rows; a blank dependent column is a production failure.
      const aiPage = await context.newPage();
      aiPage.on("console", message => {
        if (message.type() === "error") report.console_errors.push({
          viewport: view.name + "-aifs-aigfs", text: message.text()
        });
      });
      aiPage.on("pageerror", error => report.page_errors.push({
        viewport: view.name + "-aifs-aigfs", text: String(error)
      }));
      aiPage.on("requestfailed", request => report.failed_requests.push({
        viewport: view.name + "-aifs-aigfs",
        url: request.url(),
        error: request.failure()?.errorText || "failed"
      }));
      const aiResponse = await aiPage.goto(base + "/aifs-aigfs/?visual-check=" + Date.now(), {
        waitUntil: "domcontentloaded",
        timeout: 60000
      });
      if (!aiResponse || !aiResponse.ok()) {
        throw new Error("AIFS/AIGFS page navigation failed: HTTP " + (aiResponse?.status() ?? "no response"));
      }
      await aiPage.locator("#ai-table-status").waitFor({ state: "visible", timeout: 30000 });
      await aiPage.waitForFunction(() =>
        (document.querySelector("#ai-table-status")?.textContent || "").includes("F+180") &&
        document.querySelectorAll("#ai-table-body tr").length === 60,
      { timeout: 120000 });
      await aiPage.locator('#ai-table-model-buttons button[data-model="aigfs"]').click();
      await aiPage.waitForFunction(() => {
        const status = document.querySelector("#ai-table-status")?.textContent || "";
        const rows = [...document.querySelectorAll("#ai-table-body tr")];
        const active = document.querySelector("#ai-table-model-buttons .ai-model-button.active")?.dataset.model;
        const numeric = index => rows.filter(row => {
          const value = row.cells[index]?.innerText.trim() || "";
          return value && value !== "—" && Number.isFinite(Number(value.replace(",", ".")));
        }).length;
        return status.includes("F+180") && rows.length === 60 && active === "aigfs" &&
          numeric(7) === 60 && numeric(8) === 60;
      }, { timeout: 120000 });
      await aiPage.locator("#meteopt-gfs-table").scrollIntoViewIfNeeded();
      await aiPage.waitForTimeout(300);
      await aiPage.locator("#meteopt-gfs-table").screenshot({
        path: path.join(out, "aifs-aigfs-table-" + view.name + ".png"),
        animations: "disabled"
      });
      report.ai_page_viewports[view.name] = await aiPage.evaluate(() => {
        const rows = [...document.querySelectorAll("#ai-table-body tr")];
        const valuesAt = index => rows.map(row => row.cells[index]?.innerText.trim() || "");
        const humidity = valuesAt(7);
        const wetBulbs = valuesAt(8);
        const numericCount = values => values.filter(value =>
          value && value !== "—" && Number.isFinite(Number(value.replace(",", ".")))
        ).length;
        return {
          title: document.title,
          run: document.querySelector("#ai-table-run")?.textContent || "",
          first_time_cell: rows[0]?.cells[1]?.innerText || "",
          status: document.querySelector("#ai-table-status")?.textContent || "",
          active_model: document.querySelector("#ai-table-model-buttons .ai-model-button.active")?.dataset.model || "",
          rows: rows.length,
          last_step: Number.parseInt((rows.at(-1)?.cells[0]?.innerText || "").replace(/^F/i, ""), 10),
          humidity_values: humidity,
          wet_bulb_values: wetBulbs,
          numeric_humidity_count: numericCount(humidity),
          numeric_wet_bulb_count: numericCount(wetBulbs),
          estimated_humidity_rows: rows.filter(row =>
            row.cells[7]?.querySelector(".meteopt-value[title*='yaklaşık yüzey nemi']")
          ).length,
          first_row: rows[0]?.innerText || "",
          last_row: rows.at(-1)?.innerText || "",
          viewport_width: window.innerWidth,
          document_width: document.documentElement.scrollWidth
        };
      });
      assertF003Clock(report.ai_page_viewports[view.name], "AIFS/AIGFS " + view.name);
      console.log("AIFS_AIGFS_VISUAL_RESULT", JSON.stringify(report.ai_page_viewports[view.name]));

      // The Köy page has its own MeteoPT table and must prove that the
      // Magnus dew-point column is populated across the complete F180 horizon.
      const koyPage = await context.newPage();
      koyPage.on("console", message => {
        if (message.type() === "error") report.console_errors.push({
          viewport: view.name + "-koy", text: message.text()
        });
      });
      koyPage.on("pageerror", error => report.page_errors.push({
        viewport: view.name + "-koy", text: String(error)
      }));
      koyPage.on("requestfailed", request => report.failed_requests.push({
        viewport: view.name + "-koy",
        url: request.url(),
        error: request.failure()?.errorText || "failed"
      }));
      const koyResponse = await koyPage.goto(base + "/koy?visual-check=" + Date.now(), {
        waitUntil: "domcontentloaded",
        timeout: 60000
      });
      if (!koyResponse || !koyResponse.ok()) {
        throw new Error("Köy page navigation failed: HTTP " + (koyResponse?.status() ?? "no response"));
      }
      await koyPage.locator("#meteopt-table-status").waitFor({ state: "visible", timeout: 30000 });
      await koyPage.waitForFunction(() => {
        const status = document.querySelector("#meteopt-table-status")?.textContent || "";
        const rows = document.querySelectorAll("#meteopt-table-body tr").length;
        const activeModel = document.querySelector("#meteopt-table-model-buttons .ai-model-button.active")?.dataset.model;
        const heading = document.querySelector("#meteopt-table-heading")?.textContent || "";
        return status.includes("F180") && rows === 60 &&
          activeModel === "aifs" && heading.includes("AIFS");
      }, { timeout: 90000 });
      const koyModelSwitches = [];
      for (const model of ["aigfs", "gfs", "ecmwf"]) {
        await koyPage.locator('#meteopt-table-model-buttons button[data-model="' + model + '"]').click();
        await koyPage.waitForFunction(selected => {
          const status = document.querySelector("#meteopt-table-status")?.textContent || "";
          const rows = document.querySelectorAll("#meteopt-table-body tr").length;
          const active = document.querySelector("#meteopt-table-model-buttons .ai-model-button.active")?.dataset.model;
          const heading = document.querySelector("#meteopt-table-heading")?.textContent || "";
          return status.includes("F180") && rows === 60 && active === selected && heading.includes(selected.toUpperCase());
        }, model, { timeout: 60000 });
        koyModelSwitches.push(model);
      }
      await koyPage.locator('#meteopt-table-model-buttons button[data-model="aifs"]').click();
      await koyPage.waitForFunction(() =>
        document.querySelector("#meteopt-table-model-buttons .ai-model-button.active")?.dataset.model === "aifs" &&
        document.querySelectorAll("#meteopt-table-body tr").length === 60,
      { timeout: 60000 });

      const koyTable = koyPage.locator("#meteopt-gfs-table");
      await koyTable.scrollIntoViewIfNeeded();
      await koyPage.waitForTimeout(500);
      await koyTable.screenshot({
        path: path.join(out, "koy-meteopt-table-" + view.name + ".png"),
        animations: "disabled"
      });
      await koyPage.screenshot({
        path: path.join(out, "koy-page-" + view.name + ".png"),
        fullPage: true,
        animations: "disabled"
      });
      report.koy_viewports[view.name] = await koyPage.evaluate(() => {
        const rows = [...document.querySelectorAll("#meteopt-table-body tr")];
        const headers = [...document.querySelectorAll("#meteopt-gfs-table thead th")]
          .map(cell => cell.innerText.replace(/\s+/g, " ").trim());
        const humidityValues = rows.map(row => row.cells[7]?.innerText.trim() || "");
        const wetBulbs = rows.map(row => row.cells[8]?.innerText.trim() || "");
        const precipitationValues = rows.map(row => row.cells[3]?.innerText.trim() || "");
        const precipitationColours = rows.map(row => row.cells[3]?.querySelector(".meteopt-value")?.style.color || "");
        const hasInlineColour = cell => {
          const value = cell?.querySelector(".meteopt-value");
          return !!value && getComputedStyle(value).color.startsWith("rgb(");
        };
        return {
          title: document.title,
          run: document.querySelector("#meteopt-table-run")?.textContent || "",
          first_time_cell: rows[0]?.cells[1]?.innerText || "",
          status: document.querySelector("#meteopt-table-status")?.textContent || "",
          active_model: document.querySelector("#meteopt-table-model-buttons .ai-model-button.active")?.dataset.model || "",
          table_heading: document.querySelector("#meteopt-table-heading")?.textContent || "",
          model_switches: ["aigfs", "gfs", "ecmwf"],
          rows: rows.length,
          last_step: Number.parseInt((rows[rows.length - 1]?.cells[0]?.innerText || "").replace(/^F/i, ""), 10),
          columns: document.querySelectorAll("#meteopt-gfs-table thead th").length,
          headers,
          humidity_values: humidityValues,
          precipitation_values: precipitationValues,
          precipitation_colours: precipitationColours,
          numeric_precipitation_count: precipitationValues.filter(value => value && value !== "—" && Number.isFinite(Number(value.replace(",", ".")))).length,
          coloured_precipitation_count: precipitationColours.filter(Boolean).length,
          numeric_humidity_count: humidityValues.filter(value => value && value !== "—" && Number.isFinite(Number(value.replace(",", ".")))).length,
          coloured_humidity_count: rows.filter(row => hasInlineColour(row.cells[7])).length,
          coloured_wet_bulb_count: rows.filter(row => hasInlineColour(row.cells[8])).length,
          humidity_scale_valid: rows.every(row => {
            const valueText = row.cells[7]?.querySelector(".meteopt-value")?.textContent.trim() || "";
            const value = Number(valueText.replace(",", "."));
            return Number.isFinite(value) && hasInlineColour(row.cells[7]);
          }),
          wet_bulb_values: wetBulbs,
          numeric_wet_bulb_count: wetBulbs.filter(value => value && value !== "—" && Number.isFinite(Number(value.replace(",", ".")))).length,
          wind10_arrows_count: rows.filter(row => row.cells[4]?.querySelector(".meteopt-wind-arrow")).length,
          wind850_arrows_count: rows.filter(row => row.cells[6]?.querySelector(".meteopt-wind-arrow")).length,
          wind10_first_arrow_transform: rows.find(row => row.cells[4]?.querySelector(".meteopt-wind-arrow"))?.cells[4]?.querySelector(".meteopt-wind-arrow")?.style.getPropertyValue("--wind-angle") || "",
          wind850_first_arrow_transform: rows.find(row => row.cells[6]?.querySelector(".meteopt-wind-arrow"))?.cells[6]?.querySelector(".meteopt-wind-arrow")?.style.getPropertyValue("--wind-angle") || "",
          snowln_first_row: rows[0]?.cells[9]?.innerText.trim() || "",
          viewport_width: window.innerWidth,
          document_width: document.documentElement.scrollWidth
        };
      });
      assertF003Clock(report.koy_viewports[view.name], "Köy " + view.name);
      await context.close();
    }

    if (report.viewports.desktop.rows !== 60 || report.viewports.mobile.rows !== 60 ||
        report.viewports.desktop.last_step !== 180 || report.viewports.mobile.last_step !== 180 ||
        report.viewports.desktop.active_model !== homepageDefaultModel ||
        report.viewports.mobile.active_model !== homepageDefaultModel) {
      throw new Error("The homepage must open on the complete 60-row " +
        homepageDefaultModel.toUpperCase() + " F180 table on desktop and mobile.");
    }
    const expectedIstanbulHeaders = [
      "Steps", "Date/Hour (TSİ)", "T.2m", "Prec.", "W.10m", "T.850",
      "W.850", "RH.2m (%)", "Wet-bulb (°C)", "Snowln (m)"
    ];
    const expectedKoyHeaders = [...expectedIstanbulHeaders];
    expectedKoyHeaders[3] = "Prec. (6h)";
    for (const viewport of ["desktop", "mobile"]) {
      const istanbul = report.viewports[viewport];
      if (!istanbul || istanbul.rows !== 60 || istanbul.last_step !== 180 || istanbul.columns !== 10 ||
          istanbul.active_model !== homepageDefaultModel ||
          !istanbul.table_heading.toUpperCase().includes(homepageDefaultModel.toUpperCase()) ||
          istanbul.numeric_humidity_count !== istanbul.rows || !istanbul.humidity_scale_valid ||
          istanbul.coloured_humidity_count !== istanbul.rows ||
          istanbul.coloured_wet_bulb_count !== istanbul.rows ||
          istanbul.coloured_snowline_count !== istanbul.rows ||
          istanbul.numeric_wet_bulb_count < Math.max(1, istanbul.rows - 1) || istanbul.numeric_snowln_count !== istanbul.rows ||
          istanbul.wind10_arrows_count < 1 || istanbul.wind850_arrows_count < 1 ||
          JSON.stringify(istanbul.headers) !== JSON.stringify(expectedIstanbulHeaders)) {
        throw new Error("The Istanbul table must open on the complete " + homepageDefaultModel.toUpperCase() + " F180 table with the 10-column design on " +
          viewport + ": " + JSON.stringify(istanbul));
      }
      const ai = report.ai_page_viewports[viewport];
      if (!ai || ai.rows !== 60 || ai.last_step !== 180 || ai.active_model !== "aigfs" ||
          ai.numeric_humidity_count !== 60 || ai.numeric_wet_bulb_count !== 60) {
        throw new Error("AIFS/AIGFS page must show 60 numeric AIGFS RH.2m and Wet-bulb values on " +
          viewport + ": " + JSON.stringify(ai));
      }
      const koy = report.koy_viewports[viewport];
      if (!koy || koy.rows !== 60 || koy.last_step !== 180 || koy.columns !== 10 ||
          koy.active_model !== "aifs" || !koy.table_heading.includes("AIFS") ||
          koy.numeric_humidity_count !== koy.rows || !koy.humidity_scale_valid ||
          koy.coloured_humidity_count !== koy.rows || koy.coloured_wet_bulb_count !== koy.rows ||
          koy.numeric_wet_bulb_count !== koy.rows ||
          koy.wind10_arrows_count < 1 || koy.wind850_arrows_count < 1 ||
          JSON.stringify(koy.headers) !== JSON.stringify(expectedKoyHeaders)) {
        throw new Error("The Köy table must open on the complete AIFS F180 table with the 10-column design on " +
          viewport + ": " + JSON.stringify(koy));
      }
    }
    if (!report.f180 || report.f180.status !== 200 || report.f180.points < 30 ||
        report.f180.rh2m_numeric_points !== report.f180.points ||
        report.f180.snowln_numeric_points !== report.f180.points ||
        report.f180.wind10_direction_points < 1 ||
        report.f180.wind850_direction_points < 1 ||
        !report.f180.run_id_utc || report.f180.horizon_hours < 180) {
      throw new Error("The browser did not receive a valid live F180 payload: " + JSON.stringify(report.f180));
    }
    if (report.page_errors.length) {
      throw new Error("The live site emitted JavaScript page errors: " + JSON.stringify(report.page_errors));
    }

    fs.writeFileSync(path.join(out, "diagnostics.json"), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({
      checked_at_utc: report.checked_at_utc,
      f180: report.f180,
      snow_warning_audit: report.snow_warning_audit,
      climate_month_switch: report.climate_month_switch,
      climate_layout: report.climate_layout,
      history_layout: report.history_layout,
      desktop: report.viewports.desktop,
      mobile: report.viewports.mobile,
      koy_desktop: report.koy_viewports.desktop,
      koy_mobile: report.koy_viewports.mobile,
      ai_page_desktop: report.ai_page_viewports.desktop,
      ai_page_mobile: report.ai_page_viewports.mobile,
      console_errors: report.console_errors.length,
      page_errors: report.page_errors.length,
      failed_requests: report.failed_requests.length,
      bad_responses: report.bad_responses.length
    }, null, 2));
  } finally {
    await browser.close();
  }
})().catch(error => {
  fs.writeFileSync(path.join(out, "diagnostics.json"), JSON.stringify({
    ...report, fatal_error: String(error), stack: error.stack
  }, null, 2));
  console.error(error);
  process.exitCode = 1;
});
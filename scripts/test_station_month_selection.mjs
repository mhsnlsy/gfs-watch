import fs from "node:fs";
import assert from "node:assert/strict";

const source = fs.readFileSync("station-worker/src/index.js", "utf8");
const match = source.match(/function resolveLocalMonthWindow\(requestedYear, requestedMonth, now = new Date\(\)\)\s*\{[\s\S]*?\n\}/);
assert.ok(match, "resolveLocalMonthWindow helper not found");
const resolve = new Function("MAX_HISTORY_HOURS", match[0] + "; return resolveLocalMonthWindow;")(8760);

const now = new Date("2026-12-01T04:55:00.000Z"); // 07:55 TSİ
const current = resolve(null, null, now);
assert.equal(current.year, 2026);
assert.equal(current.month, 12);
assert.equal(current.daysElapsed, 1);
assert.equal(current.isCurrentMonth, true);
assert.equal(current.periodDate, "2026-12-01");
assert.equal(current.monthStartUtc, "2026-11-30T21:00:00.000Z");

const november = resolve(2026, 11, now);
assert.equal(november.year, 2026);
assert.equal(november.month, 11);
assert.equal(november.daysElapsed, 30);
assert.equal(november.isCurrentMonth, false);
assert.equal(november.periodDate, "2026-11-30");
assert.equal(november.monthStartUtc, "2026-10-31T21:00:00.000Z");
assert.equal(november.monthEndUtc, "2026-11-30T21:00:00.000Z");

assert.throws(() => resolve(2026, 13, now), /invalid/i);
assert.throws(() => resolve(2027, 1, now), /future/i);
assert.throws(() => resolve(2025, 11, now), /retained/i);

const snapshotTargetMatch = source.match(/function getLocalMonthSnapshotTarget\(scheduledTime\)\s*\{[\s\S]*?\n\}/);
assert.ok(snapshotTargetMatch, "month-end snapshot cron target helper not found");
const getSnapshotTarget = new Function(snapshotTargetMatch[0] + "; return getLocalMonthSnapshotTarget;")();
assert.deepEqual(
  getSnapshotTarget(Date.parse("2026-11-30T20:59:00.000Z")),
  { year: 2026, month: 11 },
  "23:59 TSİ on the last calendar day must select the month being closed"
);
assert.equal(
  getSnapshotTarget(Date.parse("2026-12-01T20:59:00.000Z")),
  null,
  "the daily 23:59 trigger must not snapshot a month on any non-month-end day"
);
assert.equal(
  getSnapshotTarget(Date.parse("2026-02-28T20:59:00.000Z")).month,
  2,
  "month-end logic must support February in a non-leap year"
);
assert.ok(source.includes("INSERT OR IGNORE INTO station_monthly_climate_snapshots"),
  "monthly snapshots must be immutable and never overwrite an existing month");
assert.ok(source.includes("readMonthlyClimateSnapshot"),
  "closed-month API reads must use the stored snapshot");
assert.ok(source.includes("event.cron !== MONTH_END_SNAPSHOT_CRON"),
  "monthly snapshotting must be isolated from the regular two-minute collection cron");

const migration = fs.readFileSync("station-worker/migrations/0008_monthly_climate_snapshots.sql", "utf8");
assert.ok(migration.includes("PRIMARY KEY (station_key, year, month)"),
  "the D1 archive must store only one immutable snapshot per station and month");
const wrangler = JSON.parse(fs.readFileSync("station-worker/wrangler.jsonc", "utf8"));
assert.ok(wrangler.triggers?.crons?.includes("59 20 * * *"),
  "Cloudflare must schedule month-end snapshots at 20:59 UTC (23:59 TSİ)");

assert.ok(source.includes('url.searchParams.get("year")'), "month API must accept a requested year");
assert.ok(source.includes('url.searchParams.get("month")'), "month API must accept a requested month");
assert.ok(source.includes("monthEndUtcEffective"), "historical queries must stop at the selected month's exclusive end");
assert.ok(source.includes('const today = isCurrentMonth ? daily.find(row => row.date === periodDate) || null : null;'),
  "historical month summaries must not masquerade as today's metrics");

const html = fs.readFileSync("site/index.html", "utf8");
const ui = fs.readFileSync("site/koy-climate.js", "utf8");
assert.ok(html.includes('id="climate-prev-month"'), "homepage must render the previous-month button");
assert.ok(html.includes('id="climate-current-month"'), "homepage must render the return-to-current-month button");
assert.ok(ui.includes('$("climate-prev-month")?.addEventListener("click", selectPreviousMonth)'),
  "previous-month button must have a working click handler");
assert.ok(ui.includes("getJSON(monthlyEndpoint(target))"), "previous-month click must retrieve historical station data");
assert.ok(ui.includes("const todayMean = asNumber(view.today.mean_temp_c);") &&
  ui.includes("return { past: false, today: currentMonthData?.today || {}, current: currentMonthData?.current || {} };"),
  "today's live reading must remain tied to the current month while a historical month is selected");
assert.ok(html.includes('id="climate-prev-day"') && html.includes('id="climate-current-day"'), "homepage must render the previous-day buttons");
assert.ok(ui.includes('"&date=" + encodeURIComponent(selectedDay.date)'), "previous-day view must request the stored long-term snapshot of that date");

// The panel script is shared with the Köy page and falls back to its station name.
const climateSection = html.match(/<section[^>]*id="istanbul-climate"[^>]*>/)?.[0] || "";
assert.ok(climateSection.includes('data-station-label="MGM Eyüpsultan 18101"'),
  "the homepage climate panel must name its own station");
assert.ok(!ui.includes("ÖLÇÜMLERİ\\\\n"), "the period line must break with a real newline, not a printed \\n");
const app = fs.readFileSync("site/home-app.js", "utf8");
assert.ok(app.includes('section.querySelector(".koy-climate-layout")'),
  "the climate share image must include both this-month and long-term panels");

console.log("Station climate month selection: current-month default, previous-month window, date validation, and UI contracts passed.");

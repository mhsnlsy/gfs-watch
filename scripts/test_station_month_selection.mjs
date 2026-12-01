import fs from "node:fs";
import assert from "node:assert/strict";

const source = fs.readFileSync("station-worker/src/index.js", "utf8");
const match = source.match(/function resolveLocalMonthWindow\\(requestedYear, requestedMonth, now = new Date\\(\\)\\)\\s*\\{[\\s\\S]*?\\n\\}/);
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
assert.ok(ui.includes('getJSON(monthlyEndpoint(target))'), "previous-month click must retrieve historical station data");
assert.ok(ui.includes("const todayMean = asNumber(currentMonthData?.today?.mean_temp_c);"),
  "today's live reading must remain tied to the current month while a historical month is selected");

console.log("Station climate month selection: current-month default, previous-month window, date validation, and UI contracts passed.");

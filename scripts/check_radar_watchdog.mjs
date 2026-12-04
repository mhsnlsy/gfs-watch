// Outside check of the Cloudflare radar alert chain (run by .github/workflows/radar-watchdog.yml).
// The Worker reports its own problems on Telegram; this script covers the cases it cannot:
// the Worker is unreachable, its six-minute Cron has stopped, or its watchdog message
// could not be delivered. Exit code 1 makes the GitHub run fail, so GitHub e-mails the owner.
// Writes a Telegram text to $GITHUB_OUTPUT (message=...) for the workflow to send.
import fs from "node:fs";

const API = process.env.RADAR_API || "https://gfs-watch-radar-monitor.muhsin-ulusoy.workers.dev";
const CRON_DEAD_SEC = 30 * 60;      // Cron runs every 6 min
const UNSENT_SEC = 30 * 60;         // a problem the Worker could not report for 30 min

export function evaluate(health, nowSec) {
  const problems = [];
  if (!health || health.ok !== true) return ["Radar Worker /health yanıt vermiyor."];
  if (!health.telegram_configured) problems.push("Worker'da Telegram bilgileri tanımlı değil.");
  const wd = health.watchdog;
  if (!wd) {
    problems.push("Worker yanıtında watchdog bilgisi yok (eski sürüm çalışıyor olabilir).");
    return problems;
  }
  const age = nowSec - Number(wd.checked_at || 0);
  if (!wd.checked_at || age > CRON_DEAD_SEC)
    problems.push(`Radar taraması ${Math.round(age / 60)} dakikadır çalışmıyor (Cloudflare Cron durmuş olabilir).`);
  // Held back for quiet hours is fine; only a failed Telegram attempt counts.
  const unreported = wd.open_problems && wd.open_problems !== wd.notified_problems && wd.last_send_error;
  if (unreported && wd.problem_since && nowSec - wd.problem_since > UNSENT_SEC)
    problems.push(`Worker arızayı (${wd.open_problems}) Telegram'a bildiremedi` +
      (wd.last_send_status ? ` (HTTP ${wd.last_send_status})` : "") + ".");
  return problems;
}

async function main() {
  let health = null, fetchError = "";
  for (let attempt = 1; attempt <= 3 && !health; attempt++) {
    try {
      const r = await fetch(`${API}/health?watchdog=${Date.now()}`, { signal: AbortSignal.timeout(15000) });
      if (r.ok) health = await r.json(); else fetchError = "HTTP " + r.status;
    } catch (e) { fetchError = String(e.message || e); }
    if (!health && attempt < 3) await new Promise(res => setTimeout(res, 10000));
  }
  const problems = evaluate(health, Math.floor(Date.now() / 1000));
  if (!health && fetchError) problems[0] += ` (${fetchError})`;
  console.log(JSON.stringify({ problems, watchdog: health && health.watchdog }, null, 2));
  if (!problems.length) return;
  const text = "🚨 Radar uyarı sistemi — dış denetim\n" + problems.map(p => "• " + p).join("\n") +
    "\nYaklaşan yağış için uyarı gelmeyebilir.";
  if (process.env.GITHUB_OUTPUT)
    fs.appendFileSync(process.env.GITHUB_OUTPUT, "message<<__RADAR_EOF__\n" + text + "\n__RADAR_EOF__\n");
  for (const p of problems) console.log("::error::" + p);
  process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();

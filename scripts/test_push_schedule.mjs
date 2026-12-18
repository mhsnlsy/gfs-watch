import assert from "node:assert/strict";
import fs from "node:fs";

const config = JSON.parse(fs.readFileSync("push-worker/wrangler.jsonc", "utf8"));
assert.deepEqual(config.triggers.crons, ["45 16 * * *", "0 17 * * *", "15 17 * * *"]);

const source = fs.readFileSync("push-worker/src/index.js", "utf8");
assert.match(source, /async scheduled\(event, env, ctx\)/);
assert.match(source, /sendScheduledTomorrowWeatherPush\(env\)/);
assert.match(source, /claimScheduledPush\(env, weather\.id\)/);
assert.match(source, /status = 'sending'/);
assert.match(source, /status != 'sent'/);
assert.match(source, /already_sent_or_in_progress/);
assert.match(source, /weather\.id/);
assert.match(source, /event\?\.cron/);

const migration = fs.readFileSync("push-worker/migrations/0002_scheduled_push_notifications.sql", "utf8");
assert.match(migration, /notification_id TEXT PRIMARY KEY/);
assert.match(migration, /CHECK \(status IN \('sending', 'sent', 'failed'\)\)/);

console.log("Web Push schedule contract passed: 19:45 TSİ send, two retry windows, duplicate suppression and D1 ledger.");

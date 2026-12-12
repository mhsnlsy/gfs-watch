// Evin yerel yapay zekâsı (station-worker/src/home-ai.js): yönlendirme, kuyruk, telefon uçları.
import assert from "node:assert/strict";
import {
  routeAiMessage, fallbackCommand, offlineReason, buildJobRequest, formatAnswer, enqueueAiQuestion,
  handleAiNext, handleAiResult, expireAiJobs, homeAiHealth, CONTEXT_PLACEHOLDER, SPANISH_START
} from "../station-worker/src/home-ai.js";
import { handleTelegramWebhook, webhookSecret, buildStatusText } from "../station-worker/src/home-bot.js";

const now = Date.parse("2026-12-12T15:00:00Z");

// ---- Yönlendirme ----
const bot = { id: 123, is_bot: true };
assert.deepEqual(routeAiMessage({ text: "Yarın şemsiye alayım mı?" }), { kind: "ask", text: "Yarın şemsiye alayım mı?", parentAnswerId: null });
assert.equal(routeAiMessage({ text: "akşam yemeği ne?" }, { isGroup: true }), null, "grupta düz soruya karışmaz");
assert.equal(routeAiMessage({ text: "akşam yemeği ne" }, { isGroup: true }), null);
assert.deepEqual(routeAiMessage({ text: "/sor@EvBot hava nasıl" }, { isGroup: true }), { kind: "ask", text: "hava nasıl", parentAnswerId: null });
assert.deepEqual(routeAiMessage({ text: "/sor" }), { kind: "usage" });
assert.deepEqual(routeAiMessage({ text: "/es" }), { kind: "spanish", text: SPANISH_START, parentAnswerId: null });
assert.deepEqual(routeAiMessage({ text: "es: Hola, ¿qué tal?" }, { isGroup: true }), { kind: "spanish", text: "Hola, ¿qué tal?", parentAnswerId: null });
assert.equal(routeAiMessage({ text: "/foto" }), null, "bilinmeyen komut yardım listesine kalır");
assert.deepEqual(routeAiMessage({ text: "neden?", reply_to_message: { message_id: 77, from: bot } }, { botId: "123", isGroup: true }),
  { kind: "reply", text: "neden?", parentAnswerId: 77 });
assert.equal(routeAiMessage({ text: "evet", reply_to_message: { message_id: 77, from: { id: 9, is_bot: true } } }, { botId: "123", isGroup: true }), null,
  "başka botun mesajına yanıt sayılmaz");

assert.equal(fallbackCommand("Yarın şemsiye alayım mı?"), "rain");
assert.equal(fallbackCommand("Evin içi kaç derece?"), "status");
assert.equal(fallbackCommand("dışarısı soğuk mu"), "balkon");
assert.equal(fallbackCommand("film öner"), null);

assert.match(offlineReason(null, now), /henüz açılmadı/);
assert.match(offlineReason({ seen_at_utc: new Date(now - 20 * 60000).toISOString(), ready: true }, now), /20 dakikadır çevrimdışı/);
assert.match(offlineReason({ seen_at_utc: new Date(now - 10000).toISOString(), ready: false, state: "model indiriliyor" }, now), /hazır değil: model indiriliyor/);
assert.equal(offlineReason({ seen_at_utc: new Date(now - 10000).toISOString(), ready: true }, now), null);

// ---- İş isteği ----
const ask = buildJobRequest("ask", "Yarın şemsiye alayım mı?");
assert.ok(ask.system.includes(CONTEXT_PLACEHOLDER));
assert.equal(ask.context_url, "https://istanbulunhavasi.com/api/ai/context");
assert.deepEqual(ask.messages, [{ role: "user", content: "Yarın şemsiye alayım mı?" }]);
const follow = buildJobRequest("spanish", "Sí, fui a Kadıköy.", { request: { messages: [{ role: "user", content: "Hola" }] }, result_text: "¡Hola! ¿Qué hiciste hoy?" });
assert.equal(follow.context_url, null);
assert.deepEqual(follow.messages.map(m => m.role), ["user", "assistant", "user"]);
assert.match(formatAnswer("ask", "Evet, al.", { seconds: 12.4 }), /^Evet, al\.\n\n🤖 evdeki telefon · 12 sn$/);

// ---- Sahte D1 (yalnızca bu modülün sorguları) ve sahte Telegram ----
function makeEnv() {
  const state = new Map();
  const jobs = [];
  let nextId = 1;
  const db = {
    prepare(sql) {
      const exec = (args) => ({
        async first() {
          if (/FROM home_bot_state/.test(sql)) return state.has(args[0]) ? { value_json: state.get(args[0]) } : null;
          if (/COUNT\(\*\)/.test(sql)) return { n: jobs.filter(j => j.status === "pending" || j.status === "running").length };
          if (/WHERE status = 'pending' ORDER BY id/.test(sql)) return jobs.find(j => j.status === "pending") || null;
          if (/WHERE answer_message_id = \?/.test(sql)) return [...jobs].reverse().find(j => j.answer_message_id === args[0]) || null;
          if (/FROM home_ai_jobs WHERE id = \?/.test(sql)) return jobs.find(j => j.id === args[0]) || null;
          throw new Error("beklenmeyen sorgu: " + sql);
        },
        async all() {
          if (/status = 'pending' AND created_at_utc < \?/.test(sql)) {
            return { results: jobs.filter(j => (j.status === "pending" && j.created_at_utc < args[0]) || (j.status === "running" && j.claimed_at_utc < args[1])) };
          }
          throw new Error("beklenmeyen sorgu: " + sql);
        },
        async run() {
          if (/INSERT INTO home_bot_state/.test(sql)) { state.set(args[0], args[1]); return { meta: { changes: 1 } }; }
          if (/INSERT INTO home_ai_jobs/.test(sql)) {
            const job = { id: nextId++, kind: args[0], status: "pending", created_at_utc: args[1], thread_id: args[2], user_message_id: args[3], request_json: args[4] };
            jobs.push(job);
            return { meta: { changes: 1, last_row_id: job.id } };
          }
          if (/SET placeholder_message_id/.test(sql)) { jobs.find(j => j.id === args[1]).placeholder_message_id = args[0]; return { meta: { changes: 1 } }; }
          if (/SET status = 'running'/.test(sql)) {
            const j = jobs.find(x => x.id === args[1] && x.status === "pending");
            if (!j) return { meta: { changes: 0 } };
            j.status = "running"; j.claimed_at_utc = args[0];
            return { meta: { changes: 1 } };
          }
          if (/SET status = 'done'/.test(sql)) {
            Object.assign(jobs.find(j => j.id === args[4]), { status: "done", finished_at_utc: args[0], result_text: args[1], stats_json: args[2], answer_message_id: args[3] });
            return { meta: { changes: 1 } };
          }
          if (/SET status = 'failed'/.test(sql)) {
            Object.assign(jobs.find(j => j.id === args[3]), { status: "failed", error: args[1] });
            return { meta: { changes: 1 } };
          }
          if (/SET status = 'expired'/.test(sql)) {
            const j = jobs.find(x => x.id === args[1] && x.status === args[2]);
            if (!j) return { meta: { changes: 0 } };
            j.status = "expired";
            return { meta: { changes: 1 } };
          }
          if (/DELETE FROM home_ai_jobs/.test(sql)) return { meta: { changes: 0 } };
          throw new Error("beklenmeyen sorgu: " + sql);
        }
      });
      return { bind: (...args) => exec(args), ...exec([]) };
    }
  };
  return { state, jobs, env: { TELEGRAM_TOKEN: "123:abc", CHAT_ID: "555", STATIONS_DB: db, INDOOR_INGEST_TOKEN: "phone-token" } };
}
function makeFetch() {
  const calls = [];
  let mid = 1000;
  const fn = async (url, init) => {
    calls.push({ url, method: url.split("/").pop(), body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ ok: true, result: { message_id: mid++ } }), { status: 200 });
  };
  return { calls, fn };
}
const phone = (path, body, token = "phone-token") => new Request("https://x" + path, {
  method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body: JSON.stringify(body)
});

{
  // Telefon kapalıyken: soru kuyruğa yazılmaz, neden + ilgili komutun cevabı gider.
  const { env, jobs } = makeEnv();
  const tg = makeFetch();
  const commands = [];
  const r = await enqueueAiQuestion(env, routeAiMessage({ text: "Yarın şemsiye alayım mı?" }), { message_id: 5, text: "Yarın şemsiye alayım mı?" },
    { fetchFn: tg.fn, nowMs: now, sendFallback: async c => commands.push(c) });
  assert.equal(r.queued, false);
  assert.equal(jobs.length, 0);
  assert.match(tg.calls[0].body.text, /henüz açılmadı.*elimdeki ölçümü/);
  assert.deepEqual(commands, ["rain"]);
}

{
  // Tam akış: telefon hazır → soru kuyruğa → telefon alır → cevap Telegram'a, bekleme mesajı silinir.
  const { env, jobs, state } = makeEnv();
  const tg = makeFetch();
  let t = now;
  // Yetkisiz telefon
  assert.equal((await handleAiNext(env, phone("/api/home-ai/next", { ready: true }, "bad"), { nowFn: () => t })).status, 401);
  // Hazır sinyali, iş yok: bekler ve boş döner
  let slept = 0;
  let r = await handleAiNext(env, phone("/api/home-ai/next", { ready: true, model: "Qwen3-4B", wait: 3 }),
    { nowFn: () => t, sleepFn: async ms => { slept += ms; t += ms; } });
  assert.equal(r.body.job, null);
  assert.ok(r.body.warm.system.includes(CONTEXT_PLACEHOLDER));
  assert.ok(slept >= 3000);
  assert.equal(JSON.parse(state.get("ai_heartbeat")).model, "Qwen3-4B");

  const secret = await webhookSecret("123:abc");
  const hook = body => new Request("https://x/api/home-bot/telegram", {
    method: "POST", headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": secret }, body: JSON.stringify(body)
  });
  r = await handleTelegramWebhook(env, hook({ message: { message_id: 7, chat: { id: 555, type: "private" }, from: { id: 1 }, text: "Yarın şemsiye alayım mı?" } }),
    { getStatusData: async () => ({}), fetchFn: tg.fn, nowMs: t });
  assert.equal(r.body.command, "ai");
  assert.equal(jobs.length, 1);
  assert.match(tg.calls[0].body.text, /Düşünüyorum/);
  assert.equal(tg.calls[0].body.reply_parameters.message_id, 7);
  assert.equal(jobs[0].placeholder_message_id, 1000);

  r = await handleAiNext(env, phone("/api/home-ai/next", { ready: true }), { nowFn: () => t, sleepFn: async () => {} });
  const job = r.body.job;
  assert.equal(job.id, 1);
  assert.equal(job.kind, "ask");
  assert.ok(job.system.includes(CONTEXT_PLACEHOLDER));
  assert.equal(jobs[0].status, "running");
  // Aynı iş ikinci kez verilmez
  r = await handleAiNext(env, phone("/api/home-ai/next", { ready: true, wait: 0 }), { nowFn: () => t, sleepFn: async () => {} });
  assert.equal(r.body.job, null);

  tg.calls.length = 0;
  r = await handleAiResult(env, phone("/api/home-ai/result", { id: 1, text: "Evet, yarın sabah 06–15 arası yağmur var, şemsiyeni al.", stats: { seconds: 11 } }),
    { fetchFn: tg.fn, nowMs: t });
  assert.equal(r.body.sent, true);
  assert.equal(tg.calls[0].method, "sendMessage");
  assert.match(tg.calls[0].body.text, /şemsiyeni al\.\n\n🤖 evdeki telefon · 11 sn/);
  assert.equal(tg.calls[1].method, "deleteMessage");
  assert.equal(tg.calls[1].body.message_id, 1000);
  assert.equal(jobs[0].status, "done");
  assert.equal(jobs[0].answer_message_id, 1001);
  // Tekrar gelen sonuç yok sayılır
  r = await handleAiResult(env, phone("/api/home-ai/result", { id: 1, text: "tekrar" }), { fetchFn: tg.fn, nowMs: t });
  assert.equal(r.body.ignored, "done");

  // Cevaba yanıt: sohbet geçmişiyle yeni iş
  tg.calls.length = 0;
  r = await handleTelegramWebhook(env, hook({ message: { message_id: 9, chat: { id: 555, type: "supergroup" }, from: { id: 1 }, text: "Kaç mm peki?",
    reply_to_message: { message_id: 1001, from: { id: 123, is_bot: true } } } }), { getStatusData: async () => ({}), fetchFn: tg.fn, nowMs: t });
  assert.equal(jobs.length, 2);
  const req2 = JSON.parse(jobs[1].request_json);
  assert.deepEqual(req2.messages.map(m => m.role), ["user", "assistant", "user"]);
  assert.equal(req2.messages[2].content, "Kaç mm peki?");

  // "ev" cevabında yapay zekâ satırı
  const statusText = buildStatusText({ indoor: null, balkon: null, home: null, heartbeat: null, aiHeartbeat: JSON.parse(state.get("ai_heartbeat")) }, t);
  assert.match(statusText, /🤖 Yapay zekâ: hazır\./);

  // Takılan iş zaman aşımına uğrar ve kullanıcıya söylenir
  tg.calls.length = 0;
  const e = await expireAiJobs(env, { fetchFn: tg.fn, nowMs: t + 10 * 60000 });
  assert.equal(e.expired, 1);
  assert.equal(jobs[1].status, "expired");
  assert.match(tg.calls[0].body.text, /zamanında cevap veremedi/);

  // Sağlık ucu soru ya da cevap göstermez
  const h = await homeAiHealth(env, t);
  assert.deepEqual(Object.keys(h).sort(), ["app_version", "configured", "model", "ok", "phone_online"]);
  assert.equal(h.phone_online, true);
}

{
  // Telefon hata bildirirse bekleme mesajı düzenlenir
  const { env, jobs } = makeEnv();
  const tg = makeFetch();
  await handleAiNext(env, phone("/api/home-ai/next", { ready: true, wait: 0 }), { nowFn: () => now, sleepFn: async () => {} });
  await enqueueAiQuestion(env, { kind: "spanish", text: "Hola", parentAnswerId: null }, { message_id: 3 }, { fetchFn: tg.fn, nowMs: now });
  await handleAiNext(env, phone("/api/home-ai/next", { ready: true, wait: 0 }), { nowFn: () => now, sleepFn: async () => {} });
  tg.calls.length = 0;
  await handleAiResult(env, phone("/api/home-ai/result", { id: 1, error: "bellek yetmedi" }), { fetchFn: tg.fn, nowMs: now });
  assert.equal(jobs[0].status, "failed");
  assert.equal(tg.calls[0].method, "editMessageText");
  assert.match(tg.calls[0].body.text, /cevap üretemedi \(bellek yetmedi\)/);
}

console.log("home ai tests passed");

// Evin yerel yapay zekâsı: Telegram'daki düz Türkçe soruları ve İspanyolca sohbeti, evdeki telefonda
// (Sensör Köprüsü) internetsiz çalışan küçük bir dil modeline iletir.
//
// Bu modül de istasyon toplamadan AYRI tutulur: yalnızca home_ai_jobs ve home_bot_state tablolarına yazar.
//
// Akış:
//  - Telegram → /api/home-bot/telegram. Tanınan komutlar (ev, balkon, …) eskisi gibi hemen cevaplanır.
//    Düz soru (özel sohbette her yazı; grupta /sor ya da bot mesajına yanıt) ya da
//    İspanyolca (/es, "es:", İspanyolca cevaba yanıt) bir iş olarak kuyruğa yazılır ve "Düşünüyorum…" gider.
//  - Telefon POST /api/home-ai/next ile uzun yoklama yapar (≤25 sn açık kalır). İş gelince model cevabı üretir,
//    POST /api/home-ai/result ile gönderir; sunucu cevabı Telegram'a yazar.
//  - Telefon çevrimdışıysa ya da model hazır değilse soru kuyruğa yazılmaz: eski davranışa dönülür
//    (anahtar kelimeye göre ilgili komutun cevabı ya da komut listesi) ve bunun nedeni söylenir.
//  - Takılan işler 2 dakikalık zamanlanmış görevde zaman aşımına uğrar ve kullanıcıya söylenir.

import { tokenMatches, bearerToken } from "./indoor-sensor.js";

export const AI_FRESH_SEC = 75;          // telefon en son bu kadar önce yokladıysa çevrimiçi sayılır
export const AI_LONG_POLL_SEC = 25;      // tek yoklamanın en uzun açık kalma süresi
export const AI_PENDING_TIMEOUT_SEC = 180;
export const AI_RUNNING_TIMEOUT_SEC = 300;
export const AI_MAX_QUEUE = 3;
const MAX_HISTORY_MESSAGES = 6;
const MAX_MESSAGE_CHARS = 700;
const MAX_INPUT_CHARS = 600;
const TELEGRAM_LIMIT = 3800;

// Telefon bağlamı bu adresten kendisi alır (site → İstanbul GFS Worker'ı, tahmin + Balkon + iç sensör).
export const CONTEXT_URL = "https://istanbulunhavasi.com/api/ai/context";
export const CONTEXT_PLACEHOLDER = "{{context}}";

export const ASK_SYSTEM =
  "Sen Muhsin'in evindeki telefonda çalışan yardımcı yapay zekâsın. Telegram'dan gelen sorulara kısa, samimi ve doğal Türkçeyle cevap ver. " +
  "Hava, ev ve sıcaklık sorularında yalnızca aşağıdaki verilere dayan: verideki saatleri ve sayıları aynen kullan, veride olmayan bir sayı ya da bilgi uydurma; " +
  "veride yoksa bilmediğini açıkça söyle. Genel sorularda kısa ve dikkatli cevap ver, emin değilsen söyle. " +
  "En fazla 3 kısa cümle yaz; liste, başlık ve emoji kullanma.\n\nVeriler:\n" + CONTEXT_PLACEHOLDER;

export const SPANISH_SYSTEM =
  "Sen Muhsin'in İspanyolca sohbet arkadaşısın. Muhsin İstanbul'da turist rehberi ve İspanyolca öğreniyor (başlangıç-orta seviye). " +
  "Her zaman İspanyolca, sade ve kısa (2-3 cümle) cevap ver ve sohbeti sürdürmek için bir soru sor. " +
  "Muhsin'in son mesajında dil bilgisi ya da kelime hatası varsa, cevabının sonuna ayrı bir satırda \"✏️\" ile başlayıp hatayı ve doğrusunu kısaca Türkçe açıkla. " +
  "Hata yoksa düzeltme satırı yazma.";

export const SPANISH_START = "¡Hola! Quiero practicar español contigo. Empieza tú la conversación, por favor.";

function num(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function iso(ms) { return new Date(ms).toISOString(); }

function ageSec(isoText, nowMs) {
  const t = Date.parse(isoText || "");
  return Number.isFinite(t) ? (nowMs - t) / 1000 : null;
}

export function homeAiConfigured(env) {
  return Boolean(env && env.TELEGRAM_TOKEN && env.CHAT_ID && env.STATIONS_DB && env.INDOOR_INGEST_TOKEN);
}

export function botIdFromToken(token) {
  const id = String(token || "").split(":")[0];
  return /^\d+$/.test(id) ? id : null;
}

// ---- Mesajı yapay zekâya yönlendirme kararı (saf fonksiyon) ----

function stripCommand(text, names) {
  const m = String(text || "").trim().match(/^\/([A-Za-z]+)(?:@[A-Za-z0-9_]+)?(?:\s+([\s\S]*))?$/);
  if (!m || !names.includes(m[1].toLowerCase())) return null;
  return (m[2] || "").trim();
}

/**
 * Tanınmayan bir yazının yapay zekâya gidip gitmeyeceğine karar verir.
 * @returns {{kind: "ask"|"spanish", text: string, parentAnswerId: number|null} | {kind: "usage"} | null}
 */
export function routeAiMessage(msg, { botId = null, isGroup = false } = {}) {
  const raw = String(msg && msg.text || "").trim();
  if (!raw) return null;
  const replyTo = msg.reply_to_message;
  const replyToBot = Boolean(replyTo && replyTo.from && replyTo.from.is_bot &&
    (!botId || String(replyTo.from.id) === String(botId)));
  const parentAnswerId = replyToBot && Number.isInteger(replyTo.message_id) ? replyTo.message_id : null;

  const sor = stripCommand(raw, ["sor", "ai", "yz"]);
  if (sor !== null) return sor ? { kind: "ask", text: sor, parentAnswerId: null } : { kind: "usage" };
  const es = stripCommand(raw, ["es", "espanol", "ispanyolca"]);
  if (es !== null) return { kind: "spanish", text: es || SPANISH_START, parentAnswerId: null };
  const esPrefix = raw.match(/^(?:es|esp|ispanyolca|İspanyolca|español|espanol)\s*:\s*([\s\S]+)$/i);
  if (esPrefix) return { kind: "spanish", text: esPrefix[1].trim(), parentAnswerId: null };
  if (raw.startsWith("/")) return null; // bilinmeyen başka bir komut: eskisi gibi yardım listesi
  if (parentAnswerId !== null) return { kind: "reply", text: raw, parentAnswerId };
  // Grupta insanlar birbirine de soru sorar: bot yalnızca /sor ya da kendi mesajına yanıtla karışır.
  if (!isGroup) return { kind: "ask", text: raw, parentAnswerId: null };
  return null;
}

// ---- Telefon çevrimdışıyken eski davranış: anahtar kelimeye göre komut ----

export function fallbackCommand(text) {
  const t = String(text || "").toLocaleLowerCase("tr-TR");
  if (/şemsiye|semsiye|yağ|yag[ıi]|yagmur|yağmur|kar\b|kar yağ|ıslan|islan/.test(t)) return "rain";
  if (/elektrik|evin içi|evin ici|ev içi|içerisi|iceri|içeri|salon|evde|ev nasıl|ev durumu/.test(t)) return "status";
  if (/köy|koy\b|çanakçı|canakci/.test(t)) return "koy";
  if (/balkon|dışarı|disari|hava|sıcak|sicak|soğuk|soguk|derece|nem|rüzgâr|rüzgar|ruzgar|basınç|basinc|mont|giy/.test(t)) return "balkon";
  return null;
}

export function offlineReason(heartbeat, nowMs) {
  if (!heartbeat || !heartbeat.seen_at_utc) return "Evdeki telefonda yapay zekâ henüz açılmadı (Sensör Köprüsü 1.6.0 gerekli).";
  const age = ageSec(heartbeat.seen_at_utc, nowMs);
  if (age === null || age > AI_FRESH_SEC) {
    const m = age === null ? null : Math.max(1, Math.round(age / 60));
    return "Evdeki telefonun yapay zekâsı " + (m === null ? "uzun süredir" : m < 60 ? m + " dakikadır" : Math.floor(m / 60) + " saattir") + " çevrimdışı.";
  }
  if (heartbeat.ready !== true) {
    return heartbeat.state ? "Evdeki telefonun yapay zekâsı hazır değil: " + String(heartbeat.state).slice(0, 80) + "."
      : "Evdeki telefonun yapay zekâsı hazır değil.";
  }
  return null;
}

export function aiStatusLine(heartbeat, nowMs) {
  if (!heartbeat || !heartbeat.seen_at_utc) return null;
  const reason = offlineReason(heartbeat, nowMs);
  if (reason) return "🤖 Yapay zekâ: kapalı. " + reason;
  return "🤖 Yapay zekâ: hazır" + (heartbeat.model ? " (" + String(heartbeat.model).slice(0, 40) + ")" : "") + ".";
}

// ---- İş isteği (saf fonksiyon) ----

function clip(text, max) {
  const s = String(text || "").trim();
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

/** parent: { request, result_text } — yanıtlanan önceki cevabın işi (sohbeti sürdürmek için). */
export function buildJobRequest(kind, text, parent = null) {
  const history = [];
  if (parent && parent.request && Array.isArray(parent.request.messages)) {
    for (const m of parent.request.messages) {
      if ((m.role === "user" || m.role === "assistant") && typeof m.content === "string") history.push({ role: m.role, content: m.content });
    }
    if (parent.result_text) history.push({ role: "assistant", content: clip(parent.result_text, MAX_MESSAGE_CHARS) });
  }
  const messages = [...history.slice(-MAX_HISTORY_MESSAGES), { role: "user", content: clip(text, MAX_INPUT_CHARS) }];
  if (kind === "spanish") {
    return { kind, system: SPANISH_SYSTEM, context_url: null, messages, max_tokens: 220, temperature: 0.7 };
  }
  return { kind: "ask", system: ASK_SYSTEM, context_url: CONTEXT_URL, messages, max_tokens: 200, temperature: 0.4 };
}

export function formatAnswer(kind, text, stats) {
  let body = String(text || "").replace(/<\/?think>/g, "").trim();
  if (body.length > TELEGRAM_LIMIT) body = body.slice(0, TELEGRAM_LIMIT - 1) + "…";
  const seconds = num(stats && stats.seconds);
  const tag = kind === "spanish" ? "🇪🇸" : "🤖";
  return body + "\n\n" + tag + (seconds === null ? " evdeki telefon" : " evdeki telefon · " + Math.max(1, Math.round(seconds)) + " sn");
}

// ---- Depolama ----

async function readState(env, key) {
  const row = await env.STATIONS_DB.prepare("SELECT value_json FROM home_bot_state WHERE key = ?").bind(key).first();
  if (!row || !row.value_json) return null;
  try { return JSON.parse(row.value_json); } catch (_) { return null; }
}

async function writeState(env, key, value, nowMs) {
  await env.STATIONS_DB.prepare(
    "INSERT INTO home_bot_state (key, value_json, updated_at_utc) VALUES (?, ?, ?) " +
    "ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at_utc = excluded.updated_at_utc"
  ).bind(key, JSON.stringify(value), iso(nowMs)).run();
}

export async function readAiHeartbeat(env) {
  try { return await readState(env, "ai_heartbeat"); } catch (_) { return null; }
}

function parseJson(text) {
  try { return JSON.parse(text); } catch (_) { return null; }
}

async function jobByAnswerId(env, answerId) {
  const row = await env.STATIONS_DB.prepare(
    "SELECT id, kind, request_json, result_text FROM home_ai_jobs WHERE answer_message_id = ? ORDER BY id DESC LIMIT 1"
  ).bind(answerId).first();
  if (!row) return null;
  return { id: row.id, kind: row.kind, request: parseJson(row.request_json), result_text: row.result_text };
}

// ---- Telegram ----

async function tg(env, method, payload, fetchFn = fetch) {
  const r = await fetchFn(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload)
  });
  const text = await r.text().catch(() => "");
  return { ok: r.ok, status: r.status, json: parseJson(text) };
}

function basePayload(env, threadId) {
  const p = { chat_id: String(env.CHAT_ID).trim(), disable_web_page_preview: true };
  if (Number.isInteger(threadId) && threadId > 0) p.message_thread_id = threadId;
  return p;
}

function replyParams(messageId) {
  return Number.isInteger(messageId) && messageId > 0 ? { reply_parameters: { message_id: messageId, allow_sending_without_reply: true } } : {};
}

// ---- Telegram tarafı: soruyu kuyruğa yaz ----

/**
 * Webhook'tan çağrılır. route: routeAiMessage sonucu (kind "usage" dışında).
 * fallback: async (command) => void — telefon kapalıyken eski komut cevabını gönderir.
 */
export async function enqueueAiQuestion(env, route, msg, { fetchFn = fetch, nowMs = Date.now(), threadId = null, sendFallback } = {}) {
  let kind = route.kind;
  let parent = null;
  if (route.parentAnswerId !== null && route.parentAnswerId !== undefined) {
    parent = await jobByAnswerId(env, route.parentAnswerId).catch(() => null);
    // Botun yapay zekâ cevabına yanıt sohbeti sürdürür; başka bir bot mesajına yanıt yeni bir sorudur.
    if (kind === "reply") kind = parent && parent.kind === "spanish" ? "spanish" : "ask";
  }
  if (kind === "reply") kind = "ask";
  const userMessageId = Number.isInteger(msg && msg.message_id) ? msg.message_id : null;

  const heartbeat = await readAiHeartbeat(env);
  const reason = offlineReason(heartbeat, nowMs);
  if (reason) {
    const command = kind === "ask" ? fallbackCommand(route.text) : null;
    const note = kind === "spanish"
      ? "🇪🇸 " + reason + " İspanyolca sohbet telefon açılınca çalışır."
      : "🤖 " + reason + (command ? " Şimdilik elimdeki ölçümü gönderiyorum." : " Şimdilik yalnızca komutlara cevap verebiliyorum.");
    await tg(env, "sendMessage", { ...basePayload(env, threadId), text: note, ...replyParams(userMessageId) }, fetchFn);
    if (sendFallback) await sendFallback(command || "help");
    return { handled: true, queued: false, reason };
  }

  const busy = await env.STATIONS_DB.prepare(
    "SELECT COUNT(*) AS n FROM home_ai_jobs WHERE status IN ('pending', 'running')"
  ).first();
  if (num(busy && busy.n) >= AI_MAX_QUEUE) {
    await tg(env, "sendMessage", { ...basePayload(env, threadId),
      text: "⏳ Evdeki telefon şu an başka sorularla meşgul. Bir dakika sonra tekrar sorar mısın?", ...replyParams(userMessageId) }, fetchFn);
    return { handled: true, queued: false, reason: "busy" };
  }

  const request = buildJobRequest(kind, route.text, parent);
  const inserted = await env.STATIONS_DB.prepare(
    "INSERT INTO home_ai_jobs (kind, status, created_at_utc, thread_id, user_message_id, request_json) VALUES (?, 'pending', ?, ?, ?, ?)"
  ).bind(kind, iso(nowMs), Number.isInteger(threadId) ? threadId : null, userMessageId, JSON.stringify(request)).run();
  const jobId = inserted && inserted.meta ? inserted.meta.last_row_id : null;

  const waitText = kind === "spanish" ? "🇪🇸 Pensando… (evdeki telefon yazıyor)" : "🤔 Düşünüyorum… evdeki telefon cevaplıyor, yarım dakika kadar sürebilir.";
  const sent = await tg(env, "sendMessage", { ...basePayload(env, threadId), text: waitText, ...replyParams(userMessageId) }, fetchFn).catch(() => null);
  const placeholderId = sent && sent.json && sent.json.result ? sent.json.result.message_id : null;
  if (jobId && Number.isInteger(placeholderId)) {
    await env.STATIONS_DB.prepare("UPDATE home_ai_jobs SET placeholder_message_id = ? WHERE id = ?").bind(placeholderId, jobId).run();
  }
  return { handled: true, queued: true, jobId };
}

// ---- Telefon tarafı ----

async function authorize(env, request) {
  if (!homeAiConfigured(env)) return { status: 404, body: { ok: false, error: "Yapay zekâ yapılandırılmadı" } };
  if (!(await tokenMatches(bearerToken(request), env.INDOOR_INGEST_TOKEN))) return { status: 401, body: { ok: false, error: "Yetkisiz" } };
  return null;
}

async function readBody(request) {
  try {
    const b = await request.json();
    return b && typeof b === "object" && !Array.isArray(b) ? b : {};
  } catch (_) { return {}; }
}

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

async function claimNextJob(env, nowMs) {
  const row = await env.STATIONS_DB.prepare(
    "SELECT id, kind, request_json FROM home_ai_jobs WHERE status = 'pending' ORDER BY id LIMIT 1"
  ).first();
  if (!row) return null;
  const claimed = await env.STATIONS_DB.prepare(
    "UPDATE home_ai_jobs SET status = 'running', claimed_at_utc = ? WHERE id = ? AND status = 'pending'"
  ).bind(iso(nowMs), row.id).run();
  if (!claimed || !claimed.meta || claimed.meta.changes !== 1) return null;
  const request = parseJson(row.request_json) || {};
  return { id: row.id, kind: row.kind, ...request };
}

/** Telefonun uzun yoklaması: sinyal + (hazırsa) sıradaki iş. */
export async function handleAiNext(env, request, { nowFn = Date.now, sleepFn = sleep, maxWaitSec = AI_LONG_POLL_SEC } = {}) {
  const denied = await authorize(env, request);
  if (denied) return denied;
  const body = await readBody(request);
  const ready = body.ready === true;
  const heartbeat = {
    seen_at_utc: iso(nowFn()),
    ready,
    model: typeof body.model === "string" ? body.model.slice(0, 60) : null,
    state: typeof body.state === "string" ? body.state.slice(0, 120) : null,
    app_version: typeof body.app_version === "string" ? body.app_version.slice(0, 16) : null
  };
  await writeState(env, "ai_heartbeat", heartbeat, nowFn());
  if (!ready) return { status: 200, body: { ok: true, job: null, wait_seconds: 60 } };
  const requested = num(body.wait);
  const waitSec = Math.max(0, Math.min(maxWaitSec, requested === null ? maxWaitSec : requested));
  const deadline = nowFn() + waitSec * 1000;
  while (true) {
    const job = await claimNextJob(env, nowFn());
    if (job) return { status: 200, body: { ok: true, job } };
    if (nowFn() >= deadline) break;
    await sleepFn(1500);
  }
  // İş yoksa telefon boş vaktinde soru isteminin başını önceden işler (cevap süresi kısalır).
  return { status: 200, body: { ok: true, job: null, warm: { system: ASK_SYSTEM, context_url: CONTEXT_URL } } };
}

/** Telefonun cevabı: Telegram'a yazılır, "Düşünüyorum…" silinir. */
export async function handleAiResult(env, request, { fetchFn = fetch, nowMs = Date.now() } = {}) {
  const denied = await authorize(env, request);
  if (denied) return denied;
  const body = await readBody(request);
  const id = num(body.id);
  if (id === null) return { status: 400, body: { ok: false, error: "id gerekli" } };
  const row = await env.STATIONS_DB.prepare(
    "SELECT id, kind, status, thread_id, user_message_id, placeholder_message_id FROM home_ai_jobs WHERE id = ?"
  ).bind(id).first();
  if (!row) return { status: 404, body: { ok: false, error: "İş bulunamadı" } };
  if (row.status !== "running") return { status: 200, body: { ok: true, ignored: row.status } };
  const text = typeof body.text === "string" ? body.text.trim() : "";
  const error = typeof body.error === "string" ? body.error.slice(0, 200) : null;
  const stats = body.stats && typeof body.stats === "object" ? body.stats : null;
  const threadId = num(row.thread_id);
  const payload = basePayload(env, threadId);

  if (!text) {
    await env.STATIONS_DB.prepare(
      "UPDATE home_ai_jobs SET status = 'failed', finished_at_utc = ?, error = ?, stats_json = ? WHERE id = ?"
    ).bind(iso(nowMs), error || "boş cevap", stats ? JSON.stringify(stats) : null, id).run();
    const msg = "⚠️ Evdeki telefon bu soruya cevap üretemedi" + (error ? " (" + error.slice(0, 80) + ")" : "") + ". Biraz sonra tekrar dener misin?";
    if (num(row.placeholder_message_id) !== null) {
      await tg(env, "editMessageText", { chat_id: payload.chat_id, message_id: row.placeholder_message_id, text: msg }, fetchFn).catch(() => {});
    } else {
      await tg(env, "sendMessage", { ...payload, text: msg, ...replyParams(num(row.user_message_id)) }, fetchFn).catch(() => {});
    }
    return { status: 200, body: { ok: true, sent: false } };
  }

  // Yeni mesaj olarak gönder (düzenleme bildirim düşürmez), sonra bekleme mesajını sil.
  const sent = await tg(env, "sendMessage", { ...payload, text: formatAnswer(row.kind, text, stats), ...replyParams(num(row.user_message_id)) }, fetchFn);
  const answerId = sent && sent.json && sent.json.result ? sent.json.result.message_id : null;
  await env.STATIONS_DB.prepare(
    "UPDATE home_ai_jobs SET status = 'done', finished_at_utc = ?, result_text = ?, stats_json = ?, answer_message_id = ? WHERE id = ?"
  ).bind(iso(nowMs), text.slice(0, 4000), stats ? JSON.stringify(stats) : null, Number.isInteger(answerId) ? answerId : null, id).run();
  if (num(row.placeholder_message_id) !== null) {
    await tg(env, "deleteMessage", { chat_id: payload.chat_id, message_id: row.placeholder_message_id }, fetchFn).catch(() => {});
  }
  return { status: 200, body: { ok: true, sent: Boolean(sent && sent.ok) } };
}

/** Zamanlanmış görev: takılan işleri kapat, kullanıcıya söyle, eski kayıtları temizle. */
export async function expireAiJobs(env, { fetchFn = fetch, nowMs = Date.now() } = {}) {
  if (!homeAiConfigured(env)) return { expired: 0 };
  const pendingBefore = iso(nowMs - AI_PENDING_TIMEOUT_SEC * 1000);
  const runningBefore = iso(nowMs - AI_RUNNING_TIMEOUT_SEC * 1000);
  const rows = await env.STATIONS_DB.prepare(
    "SELECT id, status, placeholder_message_id FROM home_ai_jobs WHERE (status = 'pending' AND created_at_utc < ?) " +
    "OR (status = 'running' AND claimed_at_utc < ?) LIMIT 20"
  ).bind(pendingBefore, runningBefore).all();
  let expired = 0;
  for (const row of (rows && rows.results) || []) {
    const res = await env.STATIONS_DB.prepare(
      "UPDATE home_ai_jobs SET status = 'expired', finished_at_utc = ? WHERE id = ? AND status = ?"
    ).bind(iso(nowMs), row.id, row.status).run();
    if (!res || !res.meta || res.meta.changes !== 1) continue;
    expired++;
    if (num(row.placeholder_message_id) !== null) {
      await tg(env, "editMessageText", {
        chat_id: String(env.CHAT_ID).trim(), message_id: row.placeholder_message_id,
        text: "⌛ Evdeki telefon zamanında cevap veremedi. Biraz sonra tekrar sorar mısın?"
      }, fetchFn).catch(() => {});
    }
  }
  // Sohbet geçmişi için son 14 günü tut.
  await env.STATIONS_DB.prepare("DELETE FROM home_ai_jobs WHERE created_at_utc < ?").bind(iso(nowMs - 14 * 86400000)).run();
  return { expired };
}

/** Herkese açık sağlık: soru, cevap ya da ev bilgisi göstermez. */
export async function homeAiHealth(env, nowMs = Date.now()) {
  const heartbeat = homeAiConfigured(env) ? await readAiHeartbeat(env) : null;
  return {
    ok: true,
    configured: homeAiConfigured(env),
    phone_online: Boolean(heartbeat && !offlineReason(heartbeat, nowMs)),
    model: heartbeat && heartbeat.model ? heartbeat.model : null,
    app_version: heartbeat && heartbeat.app_version ? heartbeat.app_version : null
  };
}

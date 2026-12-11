// Telegram ev botu: kullanıcı kendi Telegram sohbetinden "ev" yazınca evin durumunu,
// "foto" yazınca evdeki telefondan çekilen bir fotoğrafı gönderir.
//
// Bu modül bilerek istasyon toplamadan AYRI tutulur:
//  - yalnızca kendi tablosuna (home_bot_state) yazar,
//  - bozulursa istasyon toplama, Balkon, iç sensör ve basınç uçları etkilenmez.
//
// Akış:
//  - Telegram → POST /api/home-bot/telegram (webhook). İstek, bot anahtarından türetilen gizli başlıkla
//    doğrulanır; yalnızca CHAT_ID sohbetinden gelen mesajlara cevap verilir, diğerleri sessizce yok sayılır.
//  - Evdeki telefon (Sensör Köprüsü) ~30 sn'de bir POST /api/home-bot/poll çağırır (iç sensörle aynı
//    anahtar). Bu çağrı aynı zamanda "hayattayım" sinyalidir: şarj durumu ve pil yüzdesi buradan gelir.
//    Bekleyen bir fotoğraf isteği varsa cevapta döner.
//  - Telefon fotoğrafı POST /api/home-bot/photo?id=… ile yükler; Worker onu Telegram'a iletir, saklamaz.

import { tokenMatches, bearerToken } from "./indoor-sensor.js";

// Telefon 30 sn'de bir yoklar; birkaç tur kaçsa da "haber var" sayılsın diye pay bırakılır.
export const HEARTBEAT_FRESH_SEC = 180;
// Fotoğraf isteği bu süre sonra telefona artık verilmez.
export const PHOTO_REQUEST_TTL_SEC = 10 * 60;
// Bu süre içinde fotoğraf gelmezse kullanıcıya bir kez haber verilir.
export const PHOTO_LATE_SEC = 3 * 60;
// Art arda iki "foto" isteği tek isteğe sayılır.
const PHOTO_DEDUP_SEC = 2 * 60;
const MAX_PHOTO_BYTES = 9 * 1024 * 1024;
export const POLL_SECONDS = 30;

export function homeBotConfigured(env) {
  return Boolean(env && env.TELEGRAM_TOKEN && env.CHAT_ID && env.STATIONS_DB);
}

async function sha256Hex(text) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(digest, b => b.toString(16).padStart(2, "0")).join("");
}

// Webhook gizli başlığı bot anahtarından türetilir: ayrıca bir gizli değer saklamak gerekmez.
// Deploy iş akışı aynı değeri `printf '%s' "gfs-watch-home-bot:$TOKEN" | sha256sum` ile hesaplar.
export async function webhookSecret(token) {
  return sha256Hex("gfs-watch-home-bot:" + String(token || ""));
}

// ---- Komutlar ----

const STATUS_WORDS = new Set(["ev", "durum", "start", "ev durum", "ev durumu", "evde durum", "eve bak", "evi göster", "nasıl", "ev nasıl"]);
const PHOTO_WORDS = new Set(["foto", "fotoğraf", "fotograf", "resim", "kamera", "çek", "ev foto", "ev fotoğraf", "ev fotograf", "ev resim", "foto çek", "fotoğraf çek"]);
const HELP_WORDS = new Set(["yardım", "yardim", "help", "?", "komutlar"]);

export function normalizeCommand(text) {
  let t = String(text || "").trim();
  if (t.startsWith("/")) t = t.slice(1);
  t = t.replace(/@[A-Za-z0-9_]+/, "");
  t = t.toLocaleLowerCase("tr-TR").replace(/[.!,]+$/g, "").replace(/\s+/g, " ").trim();
  return t;
}

export function parseCommand(text) {
  const t = normalizeCommand(text);
  if (!t) return "unknown";
  if (STATUS_WORDS.has(t)) return "status";
  if (PHOTO_WORDS.has(t)) return "photo";
  if (HELP_WORDS.has(t)) return "help";
  return "unknown";
}

export const HELP_TEXT =
  "Komutlar:\n" +
  "ev: evin durumu (içerisi, Balkon, elektrik)\n" +
  "foto: evdeki telefondan fotoğraf\n" +
  "yardım: bu liste";

// ---- Metin yardımcıları ----

function num(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function dec(value, digits = 1) {
  const n = num(value);
  if (n === null) return "—";
  return n.toFixed(digits).replace(".", ",");
}

export function clockTr(ms) {
  return new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ms));
}

export function agoTr(seconds) {
  if (seconds === null || !Number.isFinite(seconds)) return "zamanı bilinmiyor";
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return "az önce";
  const m = Math.round(s / 60);
  if (m < 60) return m + " dk önce";
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (h < 24) return rest ? `${h} sa ${rest} dk önce` : `${h} sa önce`;
  return Math.floor(h / 24) + " gün önce";
}

// "12 dakikadır", "3 saattir", "2 gündür" (haber yok cümleleri için).
export function sinceTr(seconds) {
  if (seconds === null || !Number.isFinite(seconds)) return "uzun süredir";
  const m = Math.max(1, Math.round(seconds / 60));
  if (m < 60) return m + " dakikadır";
  const h = Math.floor(m / 60);
  if (h < 24) return h + " saattir";
  return Math.floor(h / 24) + " gündür";
}

function ageSec(iso, nowMs) {
  const t = Date.parse(iso || "");
  return Number.isFinite(t) ? (nowMs - t) / 1000 : null;
}

// Saf fonksiyon: telefon sinyali (+ Tuya çevrimiçi bilgisi) → elektrik/internet satırları.
export function powerLines(heartbeat, nowMs, { homeOnline = null } = {}) {
  const lines = [];
  const tuyaOff = homeOnline === false ? " Balkon sensörü de çevrimdışı görünüyor." : "";
  if (!heartbeat || !heartbeat.seen_at_utc) {
    lines.push("Elektrik: evdeki telefon henüz durum göndermiyor (Sensör Köprüsü 1.3.0 gerekli)." + tuyaOff);
    return lines;
  }
  const age = ageSec(heartbeat.seen_at_utc, nowMs);
  const battery = num(heartbeat.battery_percent);
  const batteryText = battery === null ? "" : ` (pil %${Math.round(battery)})`;
  const plugged = heartbeat.charging === true;
  if (age !== null && age <= HEARTBEAT_FRESH_SEC) {
    if (plugged) lines.push(`⚡ Elektrik ve internet var: telefon şarjda${batteryText}.` + tuyaOff);
    else lines.push(`⚠️ Telefon şarjda değil${batteryText}. Elektrik kesik olabilir ya da şarj kablosu çıkmış olabilir.` + tuyaOff);
  } else {
    lines.push(`⚠️ Evdeki telefondan ${sinceTr(age)} haber yok. Elektrik ya da internet kesik olabilir.` + tuyaOff);
    lines.push(`Son haberde telefon ${plugged ? "şarjdaydı" : "şarjda değildi"}${batteryText}.`);
  }
  return lines;
}

// Saf fonksiyon: toplanan veriler → "ev" cevabı.
export function buildStatusText({ indoor, balkon, home, heartbeat }, nowMs = Date.now()) {
  const lines = [`🏠 Ev · ${clockTr(nowMs)}`];
  if (indoor && indoor.has_data) {
    const age = num(indoor.age_minutes);
    lines.push(`İçeride: ${dec(indoor.temperature_c)} °C · nem %${dec(indoor.humidity_percent, 0)} (${agoTr(age === null ? null : age * 60)})`);
  } else {
    lines.push("İçeride: henüz iç sensör verisi yok.");
  }
  if (balkon) {
    const age = num(balkon.age_minutes);
    const feels = num(balkon.feels_like_c);
    lines.push(`Dışarıda (Balkon): ${dec(balkon.temperature_2m_c)} °C · nem %${dec(balkon.humidity_percent, 0)}` +
      (feels === null ? "" : ` · hissedilen ${dec(feels)} °C`) + ` (${agoTr(age === null ? null : age * 60)})`);
    const p = num(balkon.actual_station_pressure_hpa ?? balkon.pressure_hpa);
    if (p !== null) lines.push(`Basınç: ${dec(p)} hPa`);
  } else if (home && home.has_data) {
    const age = num(home.age_minutes);
    lines.push(`Dışarıda (Balkon): ${dec(home.temperature_c)} °C · nem %${dec(home.humidity_percent, 0)} (${agoTr(age === null ? null : age * 60)})`);
  } else {
    lines.push("Dışarıda (Balkon): veri yok.");
  }
  lines.push(...powerLines(heartbeat, nowMs, { homeOnline: home && home.has_data ? home.online : null }));
  return lines.join("\n");
}

// ---- Durum tablosu ----

async function readState(env, key) {
  const row = await env.STATIONS_DB.prepare("SELECT value_json FROM home_bot_state WHERE key = ?").bind(key).first();
  if (!row || !row.value_json) return null;
  try { return JSON.parse(row.value_json); } catch (_) { return null; }
}

async function writeState(env, key, value, nowMs = Date.now()) {
  await env.STATIONS_DB.prepare(
    "INSERT INTO home_bot_state (key, value_json, updated_at_utc) VALUES (?, ?, ?) " +
    "ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at_utc = excluded.updated_at_utc"
  ).bind(key, JSON.stringify(value), new Date(nowMs).toISOString()).run();
}

// ---- Telegram ----

async function tg(env, method, payload, fetchFn = fetch) {
  const r = await fetchFn(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload)
  });
  const body = await r.text().catch(() => "");
  return { ok: r.ok, status: r.status, body: body.slice(0, 300) };
}

const STATUS_KEYBOARD = { inline_keyboard: [[{ text: "📷 Fotoğraf çek", callback_data: "photo" }, { text: "🔄 Yenile", callback_data: "status" }]] };

function threadIdOf(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function sendText(env, text, { keyboard = false, fetchFn = fetch, threadId = null } = {}) {
  const payload = { chat_id: String(env.CHAT_ID).trim(), text, disable_web_page_preview: true };
  if (keyboard) payload.reply_markup = STATUS_KEYBOARD;
  if (threadIdOf(threadId)) payload.message_thread_id = threadIdOf(threadId);
  return tg(env, "sendMessage", payload, fetchFn);
}

async function sendPhoto(env, bytes, caption, fetchFn = fetch, threadId = null) {
  const fd = new FormData();
  fd.append("chat_id", String(env.CHAT_ID).trim());
  if (threadIdOf(threadId)) fd.append("message_thread_id", String(threadIdOf(threadId)));
  fd.append("caption", caption);
  fd.append("photo", new Blob([bytes], { type: "image/jpeg" }), "ev.jpg");
  const r = await fetchFn(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendPhoto`, { method: "POST", body: fd });
  const body = await r.text().catch(() => "");
  return { ok: r.ok, status: r.status, body: body.slice(0, 300) };
}

function isOwnChat(env, chat) {
  return Boolean(chat && chat.id !== undefined && String(chat.id) === String(env.CHAT_ID).trim());
}

// ---- Fotoğraf isteği ----

export async function requestPhoto(env, nowMs = Date.now(), threadId = null) {
  const existing = await readState(env, "photo_request");
  if (existing && existing.status === "pending" && (ageSec(existing.requested_at_utc, nowMs) ?? 1e9) < PHOTO_DEDUP_SEC) {
    return { request: existing, text: "📷 Fotoğraf zaten istendi, telefonun göndermesi bekleniyor." };
  }
  const request = { id: crypto.randomUUID(), requested_at_utc: new Date(nowMs).toISOString(), status: "pending" };
  if (threadIdOf(threadId)) request.thread_id = threadIdOf(threadId);
  await writeState(env, "photo_request", request, nowMs);
  const hb = await readState(env, "heartbeat");
  const hbAge = hb ? ageSec(hb.seen_at_utc, nowMs) : null;
  let text;
  if (hbAge !== null && hbAge <= HEARTBEAT_FRESH_SEC) {
    text = `📷 Fotoğraf istendi. Evdeki telefon yaklaşık ${POLL_SECONDS} saniye içinde çekip gönderecek.`;
  } else if (hb) {
    text = `📷 Fotoğraf istendi, ama evdeki telefondan ${sinceTr(hbAge)} haber yok. Telefon 10 dakika içinde bağlanırsa gönderir.`;
  } else {
    text = "📷 Fotoğraf istendi, ama evdeki telefon henüz bu özelliği kullanmıyor (Sensör Köprüsü 1.3.0 gerekli).";
  }
  return { request, text };
}

function pendingForPhone(request, nowMs) {
  if (!request || (request.status !== "pending" && request.status !== "late")) return null;
  const age = ageSec(request.requested_at_utc, nowMs);
  if (age === null || age > PHOTO_REQUEST_TTL_SEC) return null;
  return { id: request.id, requested_at_utc: request.requested_at_utc };
}

// ---- Uçlar ----

// Telegram webhook. getStatusData: () => Promise<{indoor, balkon, home}> (index.js sağlar).
export async function handleTelegramWebhook(env, request, { getStatusData, fetchFn = fetch, nowMs = Date.now() } = {}) {
  if (!homeBotConfigured(env)) return { status: 404, body: { ok: false, error: "Ev botu yapılandırılmadı" } };
  const provided = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
  if (!(await tokenMatches(provided, await webhookSecret(env.TELEGRAM_TOKEN)))) {
    return { status: 401, body: { ok: false, error: "Yetkisiz" } };
  }
  let update;
  try { update = await request.json(); } catch (_) { return { status: 200, body: { ok: true, ignored: "json" } }; }

  let command = null;
  let callbackId = null;
  let threadId = null;
  if (update && update.message && typeof update.message.text === "string") {
    const msg = update.message;
    if (!isOwnChat(env, msg.chat)) return { status: 200, body: { ok: true, ignored: "chat" } };
    if (msg.from && msg.from.is_bot) return { status: 200, body: { ok: true, ignored: "bot" } };
    command = parseCommand(msg.text);
    threadId = msg.is_topic_message ? threadIdOf(msg.message_thread_id) : null;
    // Grupta sıradan sohbete karışma: tanınmayan yazıya yalnızca "/" ile başlıyorsa yanıt ver.
    const isGroup = msg.chat && (msg.chat.type === "group" || msg.chat.type === "supergroup");
    if (isGroup && command === "unknown" && !String(msg.text).trim().startsWith("/")) {
      return { status: 200, body: { ok: true, ignored: "chatter" } };
    }
  } else if (update && update.callback_query) {
    const cq = update.callback_query;
    callbackId = cq.id;
    if (!isOwnChat(env, cq.message && cq.message.chat)) {
      // Yabancı sohbetteki düğmeye yalnızca boş onay verilir; bilgi gönderilmez.
      if (callbackId) await tg(env, "answerCallbackQuery", { callback_query_id: callbackId }, fetchFn).catch(() => {});
      return { status: 200, body: { ok: true, ignored: "chat" } };
    }
    command = cq.data === "photo" ? "photo" : cq.data === "status" ? "status" : "unknown";
    threadId = cq.message && cq.message.is_topic_message ? threadIdOf(cq.message.message_thread_id) : null;
  } else {
    return { status: 200, body: { ok: true, ignored: "type" } };
  }

  try {
    if (callbackId) await tg(env, "answerCallbackQuery", { callback_query_id: callbackId }, fetchFn).catch(() => {});
    if (command === "status") {
      const [data, heartbeat] = await Promise.all([getStatusData(), readState(env, "heartbeat")]);
      await sendText(env, buildStatusText({ ...data, heartbeat }, nowMs), { keyboard: true, fetchFn, threadId });
    } else if (command === "photo") {
      const { text } = await requestPhoto(env, nowMs, threadId);
      await sendText(env, text, { fetchFn, threadId });
    } else if (command === "help") {
      await sendText(env, HELP_TEXT, { fetchFn, threadId });
    } else {
      await sendText(env, "Bunu anlamadım. " + HELP_TEXT, { fetchFn, threadId });
    }
  } catch (error) {
    console.error("[HOME BOT] command failed:", error?.message || error);
    try { await sendText(env, "Ev durumu şu an okunamadı, birazdan tekrar dener misin?", { fetchFn, threadId }); } catch (_) {}
  }
  // Telegram'a her durumda 200: aksi halde aynı mesajı tekrar tekrar gönderir.
  return { status: 200, body: { ok: true, command } };
}

// Telefon yoklaması: sinyal kaydı + bekleyen fotoğraf isteği.
export async function handlePhonePoll(env, request, { nowMs = Date.now() } = {}) {
  if (!homeBotConfigured(env) || !env.INDOOR_INGEST_TOKEN) return { status: 404, body: { ok: false, error: "Ev botu yapılandırılmadı" } };
  if (!(await tokenMatches(bearerToken(request), env.INDOOR_INGEST_TOKEN))) return { status: 401, body: { ok: false, error: "Yetkisiz" } };
  let body = {};
  try { body = await request.json(); } catch (_) { body = {}; }
  if (!body || typeof body !== "object" || Array.isArray(body)) body = {};
  let battery = num(body.battery_percent);
  if (battery !== null && (battery < 0 || battery > 100)) battery = null;
  const heartbeat = {
    seen_at_utc: new Date(nowMs).toISOString(),
    charging: body.charging === true,
    plug: typeof body.plug === "string" ? body.plug.slice(0, 16) : null,
    battery_percent: battery === null ? null : Math.round(battery),
    camera_ready: body.camera_ready === true,
    app_version: typeof body.app_version === "string" ? body.app_version.slice(0, 16) : null
  };
  await writeState(env, "heartbeat", heartbeat, nowMs);
  const request_ = pendingForPhone(await readState(env, "photo_request"), nowMs);
  return { status: 200, body: { ok: true, poll_seconds: POLL_SECONDS, photo_request: request_ } };
}

// Telefonun fotoğraf yüklemesi (gövde: JPEG) ya da hata bildirimi (gövde: {"error": "..."}).
export async function handlePhonePhoto(env, request, { fetchFn = fetch, nowMs = Date.now() } = {}) {
  if (!homeBotConfigured(env) || !env.INDOOR_INGEST_TOKEN) return { status: 404, body: { ok: false, error: "Ev botu yapılandırılmadı" } };
  if (!(await tokenMatches(bearerToken(request), env.INDOOR_INGEST_TOKEN))) return { status: 401, body: { ok: false, error: "Yetkisiz" } };
  const id = new URL(request.url).searchParams.get("id") || "";
  const current = await readState(env, "photo_request");
  if (!current || current.id !== id || current.status === "done" || current.status === "failed") {
    return { status: 409, body: { ok: false, error: "Bu fotoğraf isteği geçerli değil" } };
  }
  const type = (request.headers.get("Content-Type") || "").toLowerCase();
  if (type.startsWith("application/json")) {
    let payload = {};
    try { payload = await request.json(); } catch (_) {}
    const reason = String(payload && payload.error || "bilinmeyen hata").replace(/\s+/g, " ").slice(0, 200);
    await writeState(env, "photo_request", { ...current, status: "failed", finished_at_utc: new Date(nowMs).toISOString() }, nowMs);
    const sent = await sendText(env, "📷 Fotoğraf çekilemedi: " + reason, { fetchFn, threadId: current.thread_id });
    return { status: 200, body: { ok: true, reported: true, telegram_ok: sent.ok } };
  }
  if (!type.startsWith("image/jpeg")) return { status: 400, body: { ok: false, error: "image/jpeg gerekli" } };
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length < 1000 || bytes.length > MAX_PHOTO_BYTES || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return { status: 400, body: { ok: false, error: "Geçersiz JPEG" } };
  }
  const sent = await sendPhoto(env, bytes, `🏠 Ev · ${clockTr(nowMs)}`, fetchFn, current.thread_id);
  if (!sent.ok) return { status: 502, body: { ok: false, error: "Telegram fotoğrafı kabul etmedi (HTTP " + sent.status + ")" } };
  await writeState(env, "photo_request", { ...current, status: "done", finished_at_utc: new Date(nowMs).toISOString() }, nowMs);
  return { status: 200, body: { ok: true, sent: true } };
}

// Cron (2 dk): gecikmiş fotoğraf isteği için kullanıcıya bir kez haber.
export async function checkLatePhoto(env, { fetchFn = fetch, nowMs = Date.now() } = {}) {
  if (!homeBotConfigured(env)) return { checked: false };
  const current = await readState(env, "photo_request");
  if (!current || current.status !== "pending") return { checked: true, late: false };
  const age = ageSec(current.requested_at_utc, nowMs);
  if (age === null || age < PHOTO_LATE_SEC) return { checked: true, late: false };
  await writeState(env, "photo_request", { ...current, status: "late" }, nowMs);
  await sendText(env, "📷 Evdeki telefon fotoğraf isteğine 3 dakikadır yanıt vermedi. Telefon kapalı, internetsiz ya da uygulama durmuş olabilir. Bağlanırsa 10 dakika içinde yine gönderir.", { fetchFn, threadId: current.thread_id });
  return { checked: true, late: true };
}

// Herkese açık sağlık ucu: evin durumunu ASLA göstermez, yalnızca kurulumun var olup olmadığını.
export async function homeBotHealth(env) {
  return {
    ok: true,
    configured: homeBotConfigured(env),
    phone_token_configured: Boolean(env && env.INDOOR_INGEST_TOKEN)
  };
}

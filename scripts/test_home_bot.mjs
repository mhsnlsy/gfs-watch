import assert from "node:assert/strict";
import {
  parseCommand, normalizeCommand, powerLines, buildStatusText, webhookSecret, agoTr, sinceTr,
  handleTelegramWebhook, handlePhonePoll, handlePhonePhoto, checkLatePhoto, homeBotHealth, HEARTBEAT_FRESH_SEC
} from "../station-worker/src/home-bot.js";

// Komutlar
assert.equal(parseCommand("ev"), "status");
assert.equal(parseCommand("/ev"), "status");
assert.equal(parseCommand("/ev@IstanbulBot"), "status");
assert.equal(parseCommand("  EV  "), "status");
assert.equal(parseCommand("/start"), "status");
assert.equal(parseCommand("Durum"), "status");
assert.equal(parseCommand("foto"), "photo");
assert.equal(parseCommand("FOTOĞRAF"), "photo");
assert.equal(parseCommand("ev foto"), "photo");
assert.equal(parseCommand("yardım"), "help");
assert.equal(parseCommand("merhaba"), "unknown");
assert.equal(parseCommand(""), "unknown");
assert.equal(normalizeCommand("İÇERİ"), "içeri");

// Süre metinleri
assert.equal(agoTr(20), "az önce");
assert.equal(agoTr(12 * 60), "12 dk önce");
assert.equal(agoTr(125 * 60), "2 sa 5 dk önce");
assert.equal(sinceTr(12 * 60), "12 dakikadır");
assert.equal(sinceTr(3 * 3600), "3 saattir");

const now = Date.parse("2026-12-11T22:00:00.000Z");
const iso = sec => new Date(now - sec * 1000).toISOString();

// Elektrik satırı
assert.match(powerLines(null, now)[0], /1\.3\.0/);
assert.match(powerLines({ seen_at_utc: iso(20), charging: true, battery_percent: 100 }, now)[0], /^⚡ Elektrik ve internet var: telefon şarjda \(pil %100\)\.$/);
assert.match(powerLines({ seen_at_utc: iso(20), charging: false, battery_percent: 81 }, now)[0], /şarjda değil \(pil %81\)/);
let lines = powerLines({ seen_at_utc: iso(HEARTBEAT_FRESH_SEC + 600), charging: true, battery_percent: 99 }, now, { homeOnline: false });
assert.match(lines[0], /dakikadır haber yok/);
assert.match(lines[0], /Balkon sensörü de çevrimdışı/);
assert.match(lines[1], /şarjdaydı/);

// Durum metni
const text = buildStatusText({
  indoor: { has_data: true, temperature_c: 21.36, humidity_percent: 48.4, age_minutes: 12 },
  balkon: { temperature_2m_c: 6.3, humidity_percent: 81, feels_like_c: 4.1, age_minutes: 3, actual_station_pressure_hpa: 1016.24 },
  home: { has_data: true, online: true },
  heartbeat: { seen_at_utc: iso(10), charging: true, battery_percent: 100 }
}, now);
assert.match(text, /^🏠 Ev · 01:00/);
assert.match(text, /İçeride: 21,4 °C · nem %48 \(12 dk önce\)/);
assert.match(text, /Dışarıda \(Balkon\): 6,3 °C · nem %81 · hissedilen 4,1 °C \(3 dk önce\)/);
assert.match(text, /Basınç: 1016,2 hPa/);
assert.match(text, /⚡ Elektrik ve internet var/);
const empty = buildStatusText({ indoor: null, balkon: null, home: null, heartbeat: null }, now);
assert.match(empty, /henüz iç sensör verisi yok/);
assert.match(empty, /Balkon\): veri yok/);

// Sahte D1 (anahtar/değer) ve sahte Telegram
function makeEnv() {
  const kv = new Map();
  const db = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() { return kv.has(args[0]) ? { value_json: kv.get(args[0]) } : null; },
            async run() { if (/INSERT INTO home_bot_state/.test(sql)) kv.set(args[0], args[1]); return { meta: { changes: 1 } }; }
          };
        }
      };
    }
  };
  return { kv, env: { TELEGRAM_TOKEN: "123:abc", CHAT_ID: "555", STATIONS_DB: db, INDOOR_INGEST_TOKEN: "phone-token" } };
}
function makeFetch() {
  const calls = [];
  const fn = async (url, init) => { calls.push({ url, init }); return new Response('{"ok":true}', { status: 200 }); };
  return { calls, fn };
}
const secret = await webhookSecret("123:abc");
assert.match(secret, /^[0-9a-f]{64}$/);
const hook = (body, s = secret) => new Request("https://x/api/home-bot/telegram", {
  method: "POST", headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": s }, body: JSON.stringify(body)
});
const statusData = async () => ({ indoor: null, balkon: null, home: null });

{
  const { env } = makeEnv();
  const tg = makeFetch();
  // Yanlış gizli başlık → 401, Telegram'a hiçbir şey gitmez
  let r = await handleTelegramWebhook(env, hook({ message: { chat: { id: 555 }, text: "ev" } }, "bad"), { getStatusData: statusData, fetchFn: tg.fn, nowMs: now });
  assert.equal(r.status, 401);
  assert.equal(tg.calls.length, 0);
  // Başka sohbetten "ev" → sessizce yok sayılır
  r = await handleTelegramWebhook(env, hook({ message: { chat: { id: 999 }, text: "ev" } }), { getStatusData: statusData, fetchFn: tg.fn, nowMs: now });
  assert.equal(r.status, 200);
  assert.equal(r.body.ignored, "chat");
  assert.equal(tg.calls.length, 0);
  r = await handleTelegramWebhook(env, hook({ message: { chat: { id: 999 }, text: "foto" } }), { getStatusData: statusData, fetchFn: tg.fn, nowMs: now });
  assert.equal(tg.calls.length, 0);
  // Başka sohbetin düğmesi: yalnızca boş onay
  r = await handleTelegramWebhook(env, hook({ callback_query: { id: "q1", data: "photo", message: { chat: { id: 999 } } } }), { getStatusData: statusData, fetchFn: tg.fn, nowMs: now });
  assert.equal(tg.calls.length, 1);
  assert.match(tg.calls[0].url, /answerCallbackQuery$/);
  assert.equal(JSON.parse(tg.calls[0].init.body).text, undefined);
  tg.calls.length = 0;
  // Kendi sohbetinden "ev" → durum mesajı + düğmeler
  r = await handleTelegramWebhook(env, hook({ message: { chat: { id: 555 }, text: "ev" } }), { getStatusData: statusData, fetchFn: tg.fn, nowMs: now });
  assert.equal(r.body.command, "status");
  assert.equal(tg.calls.length, 1);
  let sent = JSON.parse(tg.calls[0].init.body);
  assert.equal(sent.chat_id, "555");
  assert.match(sent.text, /🏠 Ev/);
  assert.ok(sent.reply_markup.inline_keyboard[0].length === 2);
}

{
  // Fotoğraf akışı: istek → telefon yoklaması → yükleme → Telegram
  const { env, kv } = makeEnv();
  const tg = makeFetch();
  const poll = (body = {}, token = "phone-token", t = now) => handlePhonePoll(env, new Request("https://x/api/home-bot/poll", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body: JSON.stringify(body)
  }), { nowMs: t });
  assert.equal((await poll({}, "wrong")).status, 401);
  let r = await poll({ battery_percent: 97, charging: true, plug: "ac", app_version: "1.3.0", camera_ready: true });
  assert.equal(r.status, 200);
  assert.equal(r.body.photo_request, null);
  const hb = JSON.parse(kv.get("heartbeat"));
  assert.equal(hb.charging, true);
  assert.equal(hb.battery_percent, 97);

  r = await handleTelegramWebhook(env, hook({ message: { chat: { id: 555 }, text: "foto" } }), { getStatusData: statusData, fetchFn: tg.fn, nowMs: now + 5000 });
  assert.equal(r.body.command, "photo");
  assert.match(JSON.parse(tg.calls[0].init.body).text, /30 saniye içinde/);
  // İkinci istek yeni istek açmaz
  const firstId = JSON.parse(kv.get("photo_request")).id;
  await handleTelegramWebhook(env, hook({ message: { chat: { id: 555 }, text: "foto" } }), { getStatusData: statusData, fetchFn: tg.fn, nowMs: now + 15000 });
  assert.equal(JSON.parse(kv.get("photo_request")).id, firstId);
  assert.match(JSON.parse(tg.calls[1].init.body).text, /zaten istendi/);

  r = await poll({ charging: true }, "phone-token", now + 30000);
  assert.equal(r.body.photo_request.id, firstId);

  const photo = (id, bytes, type = "image/jpeg", token = "phone-token") => handlePhonePhoto(env, new Request("https://x/api/home-bot/photo?id=" + id, {
    method: "POST", headers: { "Content-Type": type, Authorization: "Bearer " + token }, body: bytes
  }), { fetchFn: tg.fn, nowMs: now + 35000 });
  const jpeg = new Uint8Array(5000); jpeg[0] = 0xff; jpeg[1] = 0xd8;
  assert.equal((await photo(firstId, jpeg, "image/jpeg", "bad")).status, 401);
  assert.equal((await photo("other-id", jpeg)).status, 409);
  assert.equal((await photo(firstId, new Uint8Array(5000))).status, 400);
  tg.calls.length = 0;
  r = await photo(firstId, jpeg);
  assert.equal(r.status, 200);
  assert.match(tg.calls[0].url, /sendPhoto$/);
  assert.equal(JSON.parse(kv.get("photo_request")).status, "done");
  // Bitmiş istek tekrar kullanılamaz, yoklamada da dönmez
  assert.equal((await photo(firstId, jpeg)).status, 409);
  assert.equal((await poll({}, "phone-token", now + 40000)).body.photo_request, null);
}

{
  // Hata bildirimi ve gecikme uyarısı
  const { env, kv } = makeEnv();
  const tg = makeFetch();
  await handleTelegramWebhook(env, hook({ message: { chat: { id: 555 }, text: "foto" } }), { getStatusData: statusData, fetchFn: tg.fn, nowMs: now });
  assert.match(JSON.parse(tg.calls[0].init.body).text, /1\.3\.0 gerekli/);
  const id = JSON.parse(kv.get("photo_request")).id;
  let late = await checkLatePhoto(env, { fetchFn: tg.fn, nowMs: now + 60000 });
  assert.equal(late.late, false);
  late = await checkLatePhoto(env, { fetchFn: tg.fn, nowMs: now + 200000 });
  assert.equal(late.late, true);
  assert.match(JSON.parse(tg.calls.at(-1).init.body).text, /3 dakikadır yanıt vermedi/);
  late = await checkLatePhoto(env, { fetchFn: tg.fn, nowMs: now + 320000 });
  assert.equal(late.late, false, "late warning is sent once");
  // Geç kalan istek yine de telefona verilir (10 dk içinde) ve hata bildirilebilir
  const r = await handlePhonePhoto(env, new Request("https://x/api/home-bot/photo?id=" + id, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer phone-token" }, body: JSON.stringify({ error: "Kamera izni yok" })
  }), { fetchFn: tg.fn, nowMs: now + 330000 });
  assert.equal(r.status, 200);
  assert.match(JSON.parse(tg.calls.at(-1).init.body).text, /Fotoğraf çekilemedi: Kamera izni yok/);
  assert.equal(JSON.parse(kv.get("photo_request")).status, "failed");
}

{
  // Grup sohbeti: sıradan yazıya karışmaz, komutlara konu (topic) içinde yanıt verir
  const { env, kv } = makeEnv();
  const tg = makeFetch();
  const g = (text, extra = {}) => hook({ message: { chat: { id: 555, type: "supergroup" }, from: { id: 1, is_bot: false }, text, ...extra } });
  let r = await handleTelegramWebhook(env, g("akşam yemeği ne?"), { getStatusData: statusData, fetchFn: tg.fn, nowMs: now });
  assert.equal(r.body.ignored, "chatter");
  assert.equal(tg.calls.length, 0);
  r = await handleTelegramWebhook(env, hook({ message: { chat: { id: 555, type: "supergroup" }, from: { id: 2, is_bot: true }, text: "ev" } }), { getStatusData: statusData, fetchFn: tg.fn, nowMs: now });
  assert.equal(r.body.ignored, "bot");
  assert.equal(tg.calls.length, 0);
  r = await handleTelegramWebhook(env, g("/bilmem"), { getStatusData: statusData, fetchFn: tg.fn, nowMs: now });
  assert.match(JSON.parse(tg.calls[0].init.body).text, /Bunu anlamadım/);
  tg.calls.length = 0;
  r = await handleTelegramWebhook(env, g("ev", { is_topic_message: true, message_thread_id: 42 }), { getStatusData: statusData, fetchFn: tg.fn, nowMs: now });
  assert.equal(r.body.command, "status");
  assert.equal(JSON.parse(tg.calls[0].init.body).message_thread_id, 42);
  tg.calls.length = 0;
  await handleTelegramWebhook(env, g("foto", { is_topic_message: true, message_thread_id: 42 }), { getStatusData: statusData, fetchFn: tg.fn, nowMs: now });
  assert.equal(JSON.parse(kv.get("photo_request")).thread_id, 42);
  assert.equal(JSON.parse(tg.calls[0].init.body).message_thread_id, 42);
  // Konusuz grupta konu numarası gönderilmez
  tg.calls.length = 0;
  await handleTelegramWebhook(env, g("ev"), { getStatusData: statusData, fetchFn: tg.fn, nowMs: now });
  assert.equal(JSON.parse(tg.calls[0].init.body).message_thread_id, undefined);
}

{
  // Yapılandırma yoksa uçlar kapalı; sağlık ucu evin durumunu göstermez
  const r = await handlePhonePoll({}, new Request("https://x", { method: "POST" }));
  assert.equal(r.status, 404);
  const { env } = makeEnv();
  const health = await homeBotHealth(env);
  assert.deepEqual(Object.keys(health).sort(), ["configured", "ok", "phone_token_configured"]);
}

console.log("home bot tests passed");

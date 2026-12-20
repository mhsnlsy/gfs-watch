import assert from "node:assert/strict";
import {
  parseCommand, normalizeCommand, powerLines, buildStatusText, webhookSecret, agoTr, sinceTr,
  handleTelegramWebhook, handlePhonePoll, homeBotHealth, checkIndoorBatteryAlert, HEARTBEAT_FRESH_SEC,
  windLine, rainSummary, buildStationText, buildBalkonText, buildRainText, keyboardFor
} from "../station-worker/src/home-bot.js";

// Komutlar
assert.equal(parseCommand("ev"), "status");
assert.equal(parseCommand("/ev"), "status");
assert.equal(parseCommand("/ev@IstanbulBot"), "status");
assert.equal(parseCommand("  EV  "), "status");
assert.equal(parseCommand("/start"), "status");
assert.equal(parseCommand("Durum"), "status");
assert.equal(parseCommand("foto"), "unknown", "kamera özelliği kaldırıldı");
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


// Yeni hava komutları
assert.equal(parseCommand("balkon"), "balkon");
assert.equal(parseCommand("/balkon"), "balkon");
assert.equal(parseCommand("Eyüp"), "eyup");
assert.equal(parseCommand("/eyup"), "eyup");
assert.equal(parseCommand("eyüpsultan"), "eyup");
assert.equal(parseCommand("KÖY"), "koy");
assert.equal(parseCommand("/koy"), "koy");
assert.equal(parseCommand("yağış"), "rain");
assert.equal(parseCommand("/yagis"), "rain");
assert.equal(parseCommand("yağıyor mu?"), "rain");
assert.equal(parseCommand("?"), "help");
assert.equal(parseCommand("köyde kar var mı acaba"), "unknown", "grupta sıradan cümleye karışmaz");

assert.equal(windLine({ wind_speed_10m_kmh: 1 }), "Rüzgâr: sakin");
assert.equal(windLine({ wind_speed_10m_kmh: 18.4, wind_direction_degrees: 40 }), "Rüzgâr: kuzeydoğudan (poyraz) 18 km/sa, orta");
assert.equal(windLine({ wind_speed_10m_kmh: 55, wind_direction_degrees: 225 }), "Rüzgâr: güneybatıdan (lodos) 55 km/sa, fırtına");
assert.equal(windLine({}), null);

let rs = rainSummary({ precipitation_10m_mm: 0.3, precipitation_1h_mm: 1.2, precipitation_6h_mm: 2, precipitation_24h_mm: 5.4, temperature_2m_c: 8 });
assert.equal(rs.state, "raining");
assert.equal(rs.text, "🌧 Şu an yağıyor, hafif (son 10 dk 0,3 mm).");
assert.equal(rs.totalsText, "Toplam: son 1 sa 1,2 mm · 6 sa 2,0 mm · 24 sa 5,4 mm");
rs = rainSummary({ precipitation_10m_mm: 1.5, precipitation_1h_mm: 4, temperature_2m_c: 1 });
assert.match(rs.text, /kuvvetli/);
assert.match(rs.text, /kar ya da karla karışık/);
rs = rainSummary({ precipitation_10m_mm: 0, precipitation_1h_mm: 0.6, precipitation_24h_mm: 3 });
assert.equal(rs.state, "stopped");
assert.match(rs.text, /Son bir saatte 0,6 mm yağdı/);
assert.equal(rainSummary({ precipitation_10m_mm: 0, precipitation_1h_mm: 0, precipitation_24h_mm: 0 }).state, "dry");
assert.equal(rainSummary({}).state, "unknown");
assert.equal(rainSummary(null).state, "unknown");

const eyupObs = {
  temperature_2m_c: 7.2, feels_like_c: 5, humidity_percent: 85, wind_speed_10m_kmh: 18, wind_direction_degrees: 45,
  pressure_hpa: 1016.24, precipitation_10m_mm: 0, precipitation_1h_mm: 0, precipitation_6h_mm: 0, precipitation_24h_mm: 0.4,
  age_minutes: 10, status: "live", is_stale: false
};
let st = buildStationText(eyupObs, "📍 MGM Eyüpsultan", now);
assert.match(st, /^📍 MGM Eyüpsultan · 01:00/);
assert.match(st, /Sıcaklık 7,2 °C · hissedilen 5,0 °C · nem %85/);
assert.match(st, /Rüzgâr: kuzeydoğudan \(poyraz\) 18 km\/sa, orta/);
assert.match(st, /Basınç: 1016,2 hPa/);
assert.match(st, /✅ Şu an yağış yok\./);
assert.match(st, /24 sa 0,4 mm/);
assert.match(st, /Ölçüm: 10 dk önce/);
st = buildStationText({ ...eyupObs, age_minutes: 50, status: "stale", is_stale: true }, "🏡 Köy Ev", now);
assert.match(st, /⚠️ Ölçüm 50 dk önce, yeni veri gelmiyor/);
assert.match(buildStationText(null, "🏡 Köy Ev", now), /veri alınamıyor/);

const balkonObs = { ...eyupObs, temperature_2m_c: 3.4, humidity_percent: 90, feels_like_c: 1.1, wet_bulb_c: 0.9,
  pressure_source: "phone", actual_station_pressure_hpa: 1015.8, sensor_battery_percent: 15, age_minutes: 3 };
let bt = buildBalkonText({ balkon: balkonObs, home: { has_data: true }, eyup: eyupObs }, now);
assert.match(bt, /^🌿 Balkon · 01:00/);
assert.match(bt, /MGM Eyüpsultan'dan 3,8 °C daha soğuk/);
assert.match(bt, /Yaş termometre 0,9 °C: yağış olursa kar olabilir/);
assert.match(bt, /Basınç: 1015,8 hPa \(evdeki telefon\)/);
assert.match(bt, /✅ Şu an yağış yok\.\nRüzgâr ve yağış MGM Eyüpsultan ölçümüdür\./);
assert.match(bt, /pili azaldı \(%15\)/);
assert.match(buildBalkonText({ balkon: null, home: null, eyup: null }, now), /veri alınamıyor/);

const rt = buildRainText({ eyup: { ...eyupObs, precipitation_10m_mm: 0.2, precipitation_1h_mm: 0.8 }, koy: null }, now);
assert.match(rt, /^🌧 Anlık yağış · 01:00/);
assert.match(rt, /İstanbul \(MGM Eyüpsultan, Balkon da buradan\):\n🌧 Şu an yağıyor, hafif/);
assert.match(rt, /Köy Ev:\nVeri alınamıyor\./);

// "ev" cevabına yağış satırı yalnızca yağarken eklenir
assert.ok(!text.includes("yağıyor"));
assert.match(buildStatusText({ indoor: null, balkon: { ...balkonObs, precipitation_10m_mm: 0.4 }, home: null, heartbeat: null }, now), /Eyüpsultan'da şu an yağıyor/);

const kb = keyboardFor("koy");
assert.deepEqual(kb.inline_keyboard[0].map(b => b.callback_data), ["koy"]);
assert.deepEqual(kb.inline_keyboard[1].map(b => b.callback_data), ["status", "balkon", "eyup", "rain"]);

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
  // Başka sohbetin düğmesi: yalnızca boş onay
  r = await handleTelegramWebhook(env, hook({ callback_query: { id: "q1", data: "status", message: { chat: { id: 999 } } } }), { getStatusData: statusData, fetchFn: tg.fn, nowMs: now });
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
  assert.deepEqual(sent.reply_markup.inline_keyboard[0].map(b => b.callback_data), ["status"]);
  assert.ok(!JSON.stringify(sent).includes("photo"));
  // "foto" artık tanınmaz: yardım listesi döner, fotoğraf istenmez
  tg.calls.length = 0;
  r = await handleTelegramWebhook(env, hook({ message: { chat: { id: 555 }, text: "foto" } }), { getStatusData: statusData, fetchFn: tg.fn, nowMs: now });
  assert.equal(r.body.command, "unknown");
  assert.match(JSON.parse(tg.calls[0].init.body).text, /Bunu anlamadım/);
  assert.ok(!JSON.parse(tg.calls[0].init.body).text.includes("foto"));
}

{
  // Telefon yoklaması: yalnızca sinyal (şarj durumu), fotoğraf isteği yok
  const { env, kv } = makeEnv();
  const poll = (body = {}, token = "phone-token", t = now) => handlePhonePoll(env, new Request("https://x/api/home-bot/poll", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body: JSON.stringify(body)
  }), { nowMs: t });
  assert.equal((await poll({}, "wrong")).status, 401);
  const r = await poll({ battery_percent: 97, charging: true, plug: "ac", app_version: "1.3.1" });
  assert.equal(r.status, 200);
  assert.equal(r.body.poll_seconds, 30);
  assert.equal("photo_request" in r.body, false);
  const hb = JSON.parse(kv.get("heartbeat"));
  assert.equal(hb.charging, true);
  assert.equal(hb.battery_percent, 97);
  assert.equal("camera_ready" in hb, false);
}

{
  // İç mekân sensörü pil alarmı: %30 altında tek bildirim, %35'te yeniden kurulum.
  const { env, kv } = makeEnv();
  const tg = makeFetch();
  const reading = { has_data: true, battery_percent: 29, observed_at_utc: iso(5 * 60), age_minutes: 5, status: "live" };
  let result = await checkIndoorBatteryAlert(env, { ...reading, battery_percent: 30 }, { fetchFn: tg.fn, nowMs: now - 60000 });
  assert.equal(result.reason, "above_threshold", "tam %30 alarm üretmez");
  assert.equal(tg.calls.length, 0);
  result = await checkIndoorBatteryAlert(env, reading, { fetchFn: tg.fn, nowMs: now });
  assert.deepEqual(result, { sent: true, battery_percent: 29 });
  assert.equal(tg.calls.length, 1);
  let sent = JSON.parse(tg.calls[0].init.body);
  assert.equal(sent.chat_id, "555");
  assert.match(sent.text, /pili %29 seviyesine düştü/);
  assert.match(sent.text, /Uyarı eşiği: %30 altı/);
  assert.match(sent.text, /ev2342552/);

  result = await checkIndoorBatteryAlert(env, { ...reading, battery_percent: 18 }, { fetchFn: tg.fn, nowMs: now + 30 * 60000 });
  assert.equal(result.reason, "already_alerted");
  assert.equal(tg.calls.length, 1, "düşük pilde tekrarlayan mesaj gönderilmez");

  result = await checkIndoorBatteryAlert(env, { ...reading, battery_percent: 34 }, { fetchFn: tg.fn, nowMs: now + 60 * 60000 });
  assert.equal(result.reason, "already_alerted", "%35'in altı alarm durumunu açık tutar");
  result = await checkIndoorBatteryAlert(env, { ...reading, battery_percent: 35 }, { fetchFn: tg.fn, nowMs: now + 90 * 60000 });
  assert.equal(result.reason, "rearmed");
  assert.equal(tg.calls.length, 1);

  result = await checkIndoorBatteryAlert(env, { ...reading, battery_percent: 29 }, { fetchFn: tg.fn, nowMs: now + 120 * 60000 });
  assert.deepEqual(result, { sent: true, battery_percent: 29 });
  assert.equal(tg.calls.length, 2, "pil toparlandıktan sonra yeni düşüş yeni alarm üretir");

  const stored = JSON.parse(kv.get("indoor_battery_alert"));
  assert.equal(stored.below_threshold, true);
  assert.equal(stored.last_battery_percent, 29);
}

{
  // Veri yoksa veya pil alanı boşsa gereksiz bildirim gönderilmez.
  const { env } = makeEnv();
  const tg = makeFetch();
  assert.equal((await checkIndoorBatteryAlert(env, null, { fetchFn: tg.fn, nowMs: now })).reason, "unavailable");
  assert.equal((await checkIndoorBatteryAlert(env, { has_data: true, battery_percent: null }, { fetchFn: tg.fn, nowMs: now })).reason, "missing_battery");
  assert.equal(tg.calls.length, 0);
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


{
  // Hava komutları: yazıyla ve düğmeyle, doğru veriyle
  const { env } = makeEnv();
  const tg = makeFetch();
  const weatherData = async () => ({ indoor: null, home: null, balkon: null,
    eyup: { temperature_2m_c: 7, precipitation_10m_mm: 0, precipitation_1h_mm: 0, age_minutes: 5 },
    koy: { temperature_2m_c: 1.5, precipitation_10m_mm: 0.5, precipitation_1h_mm: 2, age_minutes: 5 } });
  let r = await handleTelegramWebhook(env, hook({ message: { chat: { id: 555, type: "supergroup" }, from: { id: 1 }, text: "köy" } }), { getStatusData: weatherData, fetchFn: tg.fn, nowMs: now });
  assert.equal(r.body.command, "koy");
  let sent = JSON.parse(tg.calls[0].init.body);
  assert.match(sent.text, /^🏡 Köy Ev · /);
  assert.match(sent.text, /Sanal istasyon: MGM Çanakçı ölçümü, Köy Ev'in 363 m rakımına göre düzeltildi\./);
  assert.match(sent.text, /kar ya da karla karışık/);
  assert.equal(sent.reply_markup.inline_keyboard[0][0].callback_data, "koy");
  tg.calls.length = 0;
  r = await handleTelegramWebhook(env, hook({ callback_query: { id: "q2", data: "rain", message: { chat: { id: 555 } } } }), { getStatusData: weatherData, fetchFn: tg.fn, nowMs: now });
  assert.equal(r.body.command, "rain");
  assert.match(tg.calls[0].url, /answerCallbackQuery$/);
  sent = JSON.parse(tg.calls[1].init.body);
  assert.match(sent.text, /Anlık yağış/);
  tg.calls.length = 0;
  // Bilinmeyen düğme verisi
  r = await handleTelegramWebhook(env, hook({ callback_query: { id: "q3", data: "photo", message: { chat: { id: 555 } } } }), { getStatusData: weatherData, fetchFn: tg.fn, nowMs: now });
  assert.equal(r.body.command, "unknown");
  // Yabancı sohbetten hava komutu da yok sayılır
  tg.calls.length = 0;
  r = await handleTelegramWebhook(env, hook({ message: { chat: { id: 999 }, text: "balkon" } }), { getStatusData: weatherData, fetchFn: tg.fn, nowMs: now });
  assert.equal(r.body.ignored, "chat");
  assert.equal(tg.calls.length, 0);
}


// Köy Ev sanal istasyonu: site/koy.js ile aynı hesap
{
  const { buildKoyEvObservation } = await import("../station-worker/src/koy-ev.js");
  const { feelsLike } = await import("../station-worker/src/feels-like.js");
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../site/koy.js", import.meta.url), "utf8");
  const pick = (start, end) => src.slice(src.indexOf(start), src.indexOf(end, src.indexOf(start)));
  const siteCode = pick("const HOME_ELEVATION_M", "function buildVirtualHomeHistory") +
    pick("function feelsLike(", "/* feels-like:end */") +
    "const num=v=>{if(v===null||v===undefined||v==='')return null;const n=Number(v);return Number.isFinite(n)?n:null};" +
    "return buildVirtualHomeObservation;";
  const siteBuild = new Function(siteCode)();
  for (const sample of [
    { temperature_2m_c: 5, humidity_percent: 90, wind_speed_10m_kmh: 12, pressure_hpa: 1018.4 },
    { temperature_2m_c: -2.3, humidity_percent: 70, wind_speed_10m_kmh: 3, pressure_hpa: 1025 },
    { temperature_2m_c: 18, humidity_percent: 55, wind_speed_10m_kmh: 20, pressure_hpa: null }
  ]) {
    const a = buildKoyEvObservation(sample, feelsLike);
    const b = siteBuild(sample);
    assert.equal(a.temperature_2m_c, b.temperature_2m_c);
    assert.equal(a.pressure_hpa, b.pressure_hpa);
    assert.equal(a.feels_like_c, b.feels_like_c);
  }
  assert.equal(buildKoyEvObservation({ temperature_2m_c: 5 }, feelsLike).temperature_2m_c, 3.6);
  assert.equal(buildKoyEvObservation(null, feelsLike), null);
  assert.equal(buildKoyEvObservation({ temperature_2m_c: null }, feelsLike), null);
}

console.log("home bot tests passed");

// Telegram ev botu: kullanıcı kendi Telegram sohbetinden "ev" yazınca evin durumunu gönderir.
// (Kamera/fotoğraf özelliği kullanıcının isteğiyle kaldırıldı.)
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

import { tokenMatches, bearerToken } from "./indoor-sensor.js";

// Telefon 30 sn'de bir yoklar; birkaç tur kaçsa da "haber var" sayılsın diye pay bırakılır.
export const HEARTBEAT_FRESH_SEC = 180;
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
const HELP_WORDS = new Set(["yardım", "yardim", "help", "?", "komutlar"]);
const BALKON_WORDS = new Set(["balkon", "balkon durumu", "dışarı", "dışarısı", "dışarıda", "disari"]);
const EYUP_WORDS = new Set(["eyüp", "eyup", "eyüpsultan", "eyupsultan", "eyüp sultan", "eyup sultan", "mgm"]);
const KOY_WORDS = new Set(["köy", "koy", "köy evi", "koy evi", "köyde", "çanakçı", "canakci"]);
const RAIN_WORDS = new Set(["yağış", "yagis", "yağmur", "yagmur", "yağıyor mu", "yagiyor mu", "yağmur var mı", "yagmur var mi",
  "yağış var mı", "yagis var mi", "yağmur yağıyor mu", "yagmur yagiyor mu"]);

// Düğmelerin callback_data değerleri komut adlarıyla aynıdır.
export const COMMANDS = ["status", "balkon", "eyup", "koy", "rain"];

export function normalizeCommand(text) {
  let t = String(text || "").trim();
  if (t.startsWith("/")) t = t.slice(1);
  t = t.replace(/@[A-Za-z0-9_]+/, "");
  t = t.toLocaleLowerCase("tr-TR").replace(/[.!,?]+$/g, "").replace(/\s+/g, " ").trim();
  return t;
}

export function parseCommand(text) {
  const raw = String(text || "").trim();
  if (raw === "?") return "help";
  const t = normalizeCommand(text);
  if (!t) return "unknown";
  if (STATUS_WORDS.has(t)) return "status";
  if (HELP_WORDS.has(t)) return "help";
  if (BALKON_WORDS.has(t)) return "balkon";
  if (EYUP_WORDS.has(t)) return "eyup";
  if (KOY_WORDS.has(t)) return "koy";
  if (RAIN_WORDS.has(t)) return "rain";
  return "unknown";
}

export const HELP_TEXT =
  "Komutlar:\n" +
  "ev: evin durumu (içerisi, Balkon, elektrik)\n" +
  "balkon: Balkon'un anlık ölçümü\n" +
  "eyüp: MGM Eyüpsultan anlık ölçüm\n" +
  "köy: Köy Ev sanal istasyonu anlık ölçüm\n" +
  "yağış: hepsi için anlık yağış\n" +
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

// ---- Hava ölçümü metinleri ----

// Rüzgârın estiği yön (8 yön) ve İstanbul'da bilinen adı.
const WIND_FROM_TR = [
  "kuzeyden (yıldız)", "kuzeydoğudan (poyraz)", "doğudan (gündoğusu)", "güneydoğudan (keşişleme)",
  "güneyden (kıble)", "güneybatıdan (lodos)", "batıdan (günbatısı)", "kuzeybatıdan (karayel)"
];

export function windLine(obs) {
  const kmh = num(obs && obs.wind_speed_10m_kmh);
  if (kmh === null) return null;
  if (kmh < 2) return "Rüzgâr: sakin";
  const deg = num(obs.wind_direction_degrees);
  const from = deg === null ? "" : WIND_FROM_TR[Math.round((((deg % 360) + 360) % 360) / 45) % 8] + " ";
  const strength = kmh < 12 ? "hafif" : kmh < 29 ? "orta" : kmh < 50 ? "kuvvetli" : "fırtına";
  return `Rüzgâr: ${from}${Math.round(kmh)} km/sa, ${strength}`;
}

function mm(value) {
  return dec(value) + " mm";
}

// Saf fonksiyon: MGM yağış alanları → anlık yağış durumu.
//  state: "raining" | "stopped" | "dry" | "unknown"
export function rainSummary(obs) {
  const r10 = num(obs && obs.precipitation_10m_mm);
  const r1 = num(obs && obs.precipitation_1h_mm);
  const r6 = num(obs && obs.precipitation_6h_mm);
  const r24 = num(obs && obs.precipitation_24h_mm);
  const temp = num(obs && obs.temperature_2m_c);
  const totals = [];
  if (r1 !== null) totals.push(`son 1 sa ${mm(r1)}`);
  if (r6 !== null) totals.push(`6 sa ${mm(r6)}`);
  if (r24 !== null) totals.push(`24 sa ${mm(r24)}`);
  const totalsText = totals.length ? "Toplam: " + totals.join(" · ") : null;
  if (!obs || (r10 === null && r1 === null && r24 === null)) {
    return { state: "unknown", text: "Yağış bilgisi yok.", totalsText: null };
  }
  const snowy = temp !== null && temp <= 2 ? ` Sıcaklık ${dec(temp)} °C, kar ya da karla karışık olabilir.` : "";
  if ((r10 !== null && r10 > 0) || (r10 === null && r1 !== null && r1 > 0)) {
    const rate = r10 !== null && r10 > 0 ? r10 * 6 : r1;
    const level = rate < 2.5 ? "hafif" : rate < 7.6 ? "orta" : "kuvvetli";
    const detail = r10 !== null && r10 > 0 ? ` (son 10 dk ${mm(r10)})` : "";
    return { state: "raining", text: `🌧 Şu an yağıyor, ${level}${detail}.${snowy}`, totalsText };
  }
  if (r1 !== null && r1 > 0) {
    return { state: "stopped", text: `🌦 Son bir saatte ${mm(r1)} yağdı, şu an durmuş görünüyor.`, totalsText };
  }
  return { state: "dry", text: "✅ Şu an yağış yok.", totalsText };
}

function ageLine(obs, nowMs) {
  const age = num(obs && obs.age_minutes);
  const seconds = age !== null ? age * 60 : ageSec(obs && obs.observed_at_utc, nowMs);
  const stale = Boolean(obs && (obs.is_stale === true || obs.status === "stale"));
  return stale ? `⚠️ Ölçüm ${agoTr(seconds)}, yeni veri gelmiyor.` : `Ölçüm: ${agoTr(seconds)}`;
}

function tempLine(obs) {
  const feels = num(obs.feels_like_c);
  const hum = num(obs.humidity_percent);
  return `Sıcaklık ${dec(obs.temperature_2m_c)} °C` +
    (feels === null ? "" : ` · hissedilen ${dec(feels)} °C`) +
    (hum === null ? "" : ` · nem %${dec(hum, 0)}`);
}

// Saf fonksiyon: bir MGM istasyonunun anlık ölçümü.
export function buildStationText(obs, title, nowMs = Date.now(), { note = null } = {}) {
  const lines = [`${title} · ${clockTr(nowMs)}`];
  if (!obs || num(obs.temperature_2m_c) === null) {
    lines.push("Bu istasyondan şu an veri alınamıyor.");
    return lines.join("\n");
  }
  lines.push(tempLine(obs));
  const wind = windLine(obs);
  if (wind) lines.push(wind);
  const p = num(obs.pressure_hpa ?? obs.actual_station_pressure_hpa);
  if (p !== null) lines.push(`Basınç: ${dec(p)} hPa`);
  const rain = rainSummary(obs);
  lines.push(rain.text);
  if (rain.totalsText) lines.push(rain.totalsText);
  if (note) lines.push(note);
  lines.push(ageLine(obs, nowMs));
  return lines.join("\n");
}

export const KOY_EV_NOTE = "Sanal istasyon: MGM Çanakçı ölçümü, Köy Ev'in 363 m rakımına göre düzeltildi.";

// Saf fonksiyon: Balkon'un anlık ölçümü (sıcaklık/nem sensörden, rüzgâr ve yağış MGM Eyüpsultan'dan).
export function buildBalkonText({ balkon, home, eyup }, nowMs = Date.now()) {
  const lines = [`🌿 Balkon · ${clockTr(nowMs)}`];
  if (!balkon) {
    if (home && home.has_data) {
      lines.push(`Sıcaklık ${dec(home.temperature_c)} °C · nem %${dec(home.humidity_percent, 0)}`);
      lines.push(ageLine(home, nowMs));
    } else {
      lines.push("Balkon sensöründen şu an veri alınamıyor.");
    }
    return lines.join("\n");
  }
  lines.push(tempLine(balkon));
  const t = num(balkon.temperature_2m_c);
  const eyupT = num(eyup && eyup.temperature_2m_c);
  if (t !== null && eyupT !== null) {
    const diff = Math.round((t - eyupT) * 10) / 10;
    lines.push(Math.abs(diff) < 0.3 ? "MGM Eyüpsultan ile aynı sıcaklıkta."
      : `MGM Eyüpsultan'dan ${dec(Math.abs(diff))} °C daha ${diff > 0 ? "sıcak" : "soğuk"}.`);
  }
  const wb = num(balkon.wet_bulb_c);
  if (wb !== null && t !== null && t <= 4) {
    lines.push(`Yaş termometre ${dec(wb)} °C` + (wb <= 1 ? ": yağış olursa kar olabilir." : "."));
  }
  const wind = windLine(balkon);
  if (wind) lines.push(wind);
  const p = num(balkon.actual_station_pressure_hpa ?? balkon.pressure_hpa);
  if (p !== null) lines.push(`Basınç: ${dec(p)} hPa (${balkon.pressure_source === "phone" ? "evdeki telefon" : "MGM Eyüpsultan"})`);
  const rain = rainSummary(balkon);
  lines.push(rain.text);
  lines.push("Rüzgâr ve yağış MGM Eyüpsultan ölçümüdür.");
  const battery = num(balkon.sensor_battery_percent);
  if (battery !== null && battery <= 20) lines.push(`⚠️ Balkon sensörünün pili azaldı (%${Math.round(battery)}).`);
  lines.push(ageLine(balkon, nowMs));
  return lines.join("\n");
}

// Saf fonksiyon: hepsi için anlık yağış.
export function buildRainText({ eyup, koy }, nowMs = Date.now()) {
  const lines = [`🌧 Anlık yağış · ${clockTr(nowMs)}`];
  const block = (label, obs) => {
    lines.push("");
    lines.push(label);
    if (!obs) { lines.push("Veri alınamıyor."); return; }
    const rain = rainSummary(obs);
    lines.push(rain.text);
    if (rain.totalsText) lines.push(rain.totalsText);
    if (obs.is_stale === true || obs.status === "stale") lines.push(ageLine(obs, nowMs));
  };
  block("İstanbul (MGM Eyüpsultan, Balkon da buradan):", eyup);
  block("Köy Ev:", koy);
  return lines.join("\n");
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
  if (balkon && rainSummary(balkon).state === "raining") lines.push("🌧 Eyüpsultan'da şu an yağıyor.");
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

const COMMAND_BUTTONS = [
  { text: "🏠 Ev", callback_data: "status" },
  { text: "🌿 Balkon", callback_data: "balkon" },
  { text: "📍 Eyüp", callback_data: "eyup" },
  { text: "🏡 Köy", callback_data: "koy" },
  { text: "🌧 Yağış", callback_data: "rain" }
];

// İlk satır: aynı cevabı yenile. İkinci satır: diğer komutlar.
export function keyboardFor(command) {
  const cmd = COMMANDS.includes(command) ? command : "status";
  return { inline_keyboard: [
    [{ text: "🔄 Yenile", callback_data: cmd }],
    COMMAND_BUTTONS.filter(b => b.callback_data !== cmd)
  ] };
}

function threadIdOf(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function sendText(env, text, { keyboard = false, fetchFn = fetch, threadId = null } = {}) {
  const payload = { chat_id: String(env.CHAT_ID).trim(), text, disable_web_page_preview: true };
  if (keyboard) payload.reply_markup = keyboardFor(keyboard === true ? "status" : keyboard);
  if (threadIdOf(threadId)) payload.message_thread_id = threadIdOf(threadId);
  return tg(env, "sendMessage", payload, fetchFn);
}

export const INDOOR_BATTERY_ALERT_THRESHOLD = 30;
export const INDOOR_BATTERY_ALERT_RESET = 35;

// Son kaydedilen iç mekân sensörü pilini kontrol eder. Aynı düşük pil durumu için
// yalnızca bir mesaj gönderir; pil %35'e ulaşınca bir sonraki düşüş için yeniden kurulur.
export async function checkIndoorBatteryAlert(env, indoor, { fetchFn = fetch, nowMs = Date.now() } = {}) {
  if (!homeBotConfigured(env) || !indoor || indoor.has_data !== true) {
    return { sent: false, reason: "unavailable" };
  }

  const battery = num(indoor.battery_percent);
  if (battery === null) return { sent: false, reason: "missing_battery" };

  const key = "indoor_battery_alert";
  const state = await readState(env, key);
  const alreadyLow = Boolean(state && state.below_threshold === true);

  // %35 toparlanma eşiği, pil yüzdesindeki küçük dalgalanmaların tekrar alarm üretmesini önler.
  if (battery >= INDOOR_BATTERY_ALERT_RESET) {
    if (alreadyLow) {
      await writeState(env, key, {
        below_threshold: false,
        last_battery_percent: Math.round(battery),
        reset_at_utc: new Date(nowMs).toISOString()
      }, nowMs);
    }
    return { sent: false, reason: "rearmed" };
  }

  if (battery > INDOOR_BATTERY_ALERT_THRESHOLD || alreadyLow) {
    return { sent: false, reason: alreadyLow ? "already_alerted" : "above_threshold" };
  }

  const observedMs = Date.parse(indoor.observed_at_utc || "");
  const observedText = Number.isFinite(observedMs)
    ? new Intl.DateTimeFormat("tr-TR", {
        timeZone: "Europe/Istanbul", dateStyle: "short", timeStyle: "short"
      }).format(new Date(observedMs)) + " TSİ"
    : "zaman bilgisi yok";
  const age = num(indoor.age_minutes);
  const ageText = age === null ? "" : " · " + agoTr(age * 60);
  const staleNote = indoor.status === "stale"
    ? "\\nNot: Bu, son kaydedilen pil değeridir; sensörden yeni veri gelmiyor."
    : "";

  const message =
    "🪫 Ev iç mekân sensörünün pili %"+ Math.round(battery) + " seviyesine düştü.\\n" +
    "Uyarı eşiği: %30 ve altı.\\n" +
    "Son ölçüm: " + observedText + ageText + "." + staleNote + "\\n" +
    "Sensör: Xiaomi LYWSD03MMC\\n" +
    "https://istanbulunhavasi.com/ev2342552";
  const delivery = await sendText(env, message, { fetchFn });
  if (!delivery.ok) {
    throw new Error("Indoor battery Telegram notification failed (HTTP " + delivery.status + ")");
  }

  await writeState(env, key, {
    below_threshold: true,
    last_battery_percent: Math.round(battery),
    alerted_at_utc: new Date(nowMs).toISOString(),
    observed_at_utc: indoor.observed_at_utc || null
  }, nowMs);

  return { sent: true, battery_percent: Math.round(battery) };
}

function isOwnChat(env, chat) {
  return Boolean(chat && chat.id !== undefined && String(chat.id) === String(env.CHAT_ID).trim());
}

// ---- Uçlar ----

// Telegram webhook. getStatusData: () => Promise<{indoor, balkon, home, eyup, koy}> (index.js sağlar).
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
    command = COMMANDS.includes(cq.data) ? cq.data : "unknown";
    threadId = cq.message && cq.message.is_topic_message ? threadIdOf(cq.message.message_thread_id) : null;
  } else {
    return { status: 200, body: { ok: true, ignored: "type" } };
  }

  try {
    if (callbackId) await tg(env, "answerCallbackQuery", { callback_query_id: callbackId }, fetchFn).catch(() => {});
    if (command === "status") {
      const [data, heartbeat] = await Promise.all([getStatusData(), readState(env, "heartbeat")]);
      await sendText(env, buildStatusText({ ...data, heartbeat }, nowMs), { keyboard: "status", fetchFn, threadId });
    } else if (command === "balkon" || command === "eyup" || command === "koy" || command === "rain") {
      const data = (await getStatusData()) || {};
      const text = command === "balkon" ? buildBalkonText(data, nowMs)
        : command === "eyup" ? buildStationText(data.eyup, "📍 MGM Eyüpsultan", nowMs)
        : command === "koy" ? buildStationText(data.koy, "🏡 Köy Ev", nowMs, { note: KOY_EV_NOTE })
        : buildRainText(data, nowMs);
      await sendText(env, text, { keyboard: command, fetchFn, threadId });
    } else if (command === "help") {
      await sendText(env, HELP_TEXT, { fetchFn, threadId });
    } else {
      await sendText(env, "Bunu anlamadım. " + HELP_TEXT, { fetchFn, threadId });
    }
  } catch (error) {
    console.error("[HOME BOT] command failed:", error?.message || error);
    try { await sendText(env, "Veriler şu an okunamadı, birazdan tekrar dener misin?", { fetchFn, threadId }); } catch (_) {}
  }
  // Telegram'a her durumda 200: aksi halde aynı mesajı tekrar tekrar gönderir.
  return { status: 200, body: { ok: true, command } };
}

// Telefon yoklaması: sinyal kaydı (şarj durumu = elektrik bilgisi).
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
    app_version: typeof body.app_version === "string" ? body.app_version.slice(0, 16) : null
  };
  await writeState(env, "heartbeat", heartbeat, nowMs);
  return { status: 200, body: { ok: true, poll_seconds: POLL_SECONDS } };
}

// Herkese açık sağlık ucu: evin durumunu ASLA göstermez, yalnızca kurulumun var olup olmadığını.
export async function homeBotHealth(env) {
  return {
    ok: true,
    configured: homeBotConfigured(env),
    phone_token_configured: Boolean(env && env.INDOOR_INGEST_TOKEN)
  };
}

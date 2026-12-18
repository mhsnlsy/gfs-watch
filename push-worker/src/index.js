import webPush from "web-push";
import { tomorrowLocalWind } from "../../shared/tomorrow-local-wind.js";
import { isAllowedOrigin } from "./origins.js";

const DEFAULT_ORIGIN = "https://gfs-watch-web.muhsin-ulusoy.workers.dev";
const GFS_12Z_URL = "https://api.meteopt.com/gfs/json?lat=41.014&lon=28.95&run=12&lang=en";
const ISTANBUL_TZ = "Europe/Istanbul"; // Istanbul local time for daily push — verified test path

function corsHeaders(request, env) {
  const headers = new Headers({
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400"
  });
  const origin = request.headers.get("Origin");
  if (isAllowedOrigin(origin, env)) {
    headers.set("Access-Control-Allow-Origin", origin);
  }
  return headers;
}

function json(data, status = 200, headers = new Headers()) {
  const out = new Headers(headers);
  out.set("Content-Type", "application/json; charset=utf-8");
  out.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(data), { status, headers: out });
}

async function readJson(request, maxBytes = 16_384) {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > maxBytes) throw new Error("Request body too large");
  const text = await request.text();
  if (text.length > maxBytes) throw new Error("Request body too large");
  return JSON.parse(text);
}

function toNumber(value) {
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

function formatTemperature(value) {
  return String(Math.round(Math.abs(value) * 10) / 10).replace(".", ",");
}

function dateKey(date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: ISTANBUL_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
}

function localHour(date) {
  return Number(new Intl.DateTimeFormat("en-GB", {
    timeZone: ISTANBUL_TZ,
    hour: "2-digit",
    hourCycle: "h23"
  }).format(date));
}

function cloudLabel(value) {
  return value < 40 ? "güneşli" : value < 70 ? "parçalı bulutlu" : "bulutlu";
}

async function buildTomorrowWeather() {
  const response = await fetch(GFS_12Z_URL, {
    headers: {
      "User-Agent": "IstanbulunHavasi-CloudflareTomorrowPush/1.0",
      "Cache-Control": "no-cache"
    },
    signal: AbortSignal.timeout(45_000)
  });

  if (!response.ok) throw new Error("MeteoPT HTTP " + response.status);

  const doc = await response.json();
  const digits = String(doc.run || "").replace(/\D/g, "").slice(0, 10);

  if (digits.length !== 10 || Number(digits.slice(8, 10)) !== 12) {
    throw new Error("Expected 12Z GFS, received: " + doc.run);
  }

  const cycle = new Date(Date.UTC(
    Number(digits.slice(0, 4)),
    Number(digits.slice(4, 6)) - 1,
    Number(digits.slice(6, 8)),
    12
  ));

  const steps = doc.steps?.values || [];
  const temps = doc.data?.tmp2m?.values || [];
  const precip = doc.data?.apcp?.values || [];
  const clouds = doc.data?.clouds?.values || [];
  const wind = doc.data?.wind10m?.values || [];
  const windDir = doc.data?.wind10mdir?.values || doc.data?.winddir10m?.values || [];
  const points = [];

  for (let i = 0; i < steps.length; i++) {
    const lead = toNumber(steps[i]);
    if (lead === null || lead < 0) continue;

    const valid = new Date(cycle.getTime() + lead * 3_600_000);
    points.push({
      date: dateKey(valid),
      hour: localHour(valid),
      temp: toNumber(temps[i]),
      precip: toNumber(precip[i]),
      clouds: toNumber(clouds[i]),
      wind: toNumber(wind[i]),
      windDir: toNumber(windDir[i])
    });
  }

  const today = dateKey(new Date());
  const tomorrow = dateKey(new Date(Date.now() + 86_400_000));

  const todayPoints = points.filter(p => p.date === today && p.temp !== null);
  const tomorrowPoints = points.filter(p => p.date === tomorrow && p.temp !== null);

  if (!todayPoints.length || !tomorrowPoints.length) {
    throw new Error("12Z GFS lacks today/tomorrow temperature data.");
  }

  const todayMax = Math.max(...todayPoints.map(p => p.temp));
  const tomorrowMax = Math.max(...tomorrowPoints.map(p => p.temp));

  const cloudPoint = tomorrowPoints
    .filter(p => p.clouds !== null)
    .sort((a, b) => Math.abs(a.hour - 15) - Math.abs(b.hour - 15))[0];

  const rainy = tomorrowPoints.some(
    p => p.precip !== null && p.precip > 0
  );

  // Clouds is optional in some MeteoPT 12Z payloads. Rain is authoritative;
  // if cloud coverage is missing, use a neutral "bulutlu" fallback instead
  // of aborting the entire notification.
  const weather = rainy
    ? "yağmurlu"
    : cloudPoint && cloudPoint.clouds !== null
      ? cloudLabel(cloudPoint.clouds)
      : "bulutlu";
  const delta = tomorrowMax - todayMax;

  const comparison = Math.abs(delta) < 0.05
    ? "bugünle aynı sıcaklıkta"
    : "bugünden " + formatTemperature(delta) + "°C daha " + (delta > 0 ? "sıcak" : "soğuk");

  const localWind = tomorrowLocalWind(points.filter(p => p.date === tomorrow).map(p => ({ speed: p.wind, direction: p.windDir })));
  const body = "Yarın hava " + formatTemperature(tomorrowMax) + "°C, " + comparison + ", " + weather + (localWind ? ", " + localWind.phrase : "") + ".";

  return {
    run: digits + "Z",
    tomorrow,
    id: "tomorrow-weather-" + digits + "Z-" + tomorrow,
    body
  };
}

async function sendTomorrowWeatherPush(env, weather = null) {
  weather = weather || await buildTomorrowWeather();

  const rows = await env.DB
    .prepare("SELECT subscription_json FROM push_subscriptions LIMIT 500")
    .all();

  const subscriptions = (rows.results || [])
    .map(row => {
      try { return JSON.parse(row.subscription_json); } catch (_) { return null; }
    })
    .filter(Boolean);

  if (!subscriptions.length) {
    console.log("19:45 push: no subscriptions");
    return { ok: true, delivered: 0, reason: "no-subscriptions", ...weather };
  }

  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
    throw new Error("VAPID keys not configured.");
  }

  webPush.setVapidDetails(
    env.VAPID_SUBJECT || DEFAULT_ORIGIN + "/",
    env.VAPID_PUBLIC_KEY,
    env.VAPID_PRIVATE_KEY
  );

  const payload = JSON.stringify({
    title: "İstanbul · Yarın hava nasıl?",
    body: weather.body,
    tag: "gfs-tomorrow-weather",
    url: "https://istanbulunhavasi.com/#bildirimler"
  });

  let delivered = 0;

  for (const sub of subscriptions) {
    try {
      await webPush.sendNotification(sub, payload, {
        TTL: 86_400,
        urgency: "normal"
      });
      delivered++;
    } catch (error) {
      const status = Number(error.statusCode || 0);
      console.error("Web push failed:", status || error.message);

      if (status === 404 || status === 410) {
        await env.DB
          .prepare("DELETE FROM push_subscriptions WHERE endpoint = ?")
          .bind(sub.endpoint)
          .run();
      }
    }
  }

  console.log(
    "19:45 push:",
    JSON.stringify({
      run: weather.run,
      tomorrow: weather.tomorrow,
      body: weather.body,
      delivered,
      subscriptions: subscriptions.length
    })
  );

  return {
    ok: true,
    delivered,
    subscriptions: subscriptions.length,
    ...weather
  };
}
const SCHEDULED_PUSH_CRONS = new Set(["45 16 * * *", "0 17 * * *", "15 17 * * *"]);
const SCHEDULED_PUSH_LEASE_MS = 10 * 60 * 1000;

async function claimScheduledPush(env, notificationId, now = new Date()) {
  const stamp = now.toISOString();
  const leaseExpiredBefore = new Date(now.getTime() - SCHEDULED_PUSH_LEASE_MS).toISOString();
  const result = await env.DB.prepare(
    "INSERT INTO scheduled_push_notifications (notification_id, status, updated_at_utc) VALUES (?, 'sending', ?) " +
    "ON CONFLICT(notification_id) DO UPDATE SET status = 'sending', updated_at_utc = excluded.updated_at_utc, error = NULL " +
    "WHERE scheduled_push_notifications.status != 'sent' AND scheduled_push_notifications.updated_at_utc < ?"
  ).bind(notificationId, stamp, leaseExpiredBefore).run();
  return Number(result?.meta?.changes || 0) > 0;
}

async function finishScheduledPush(env, notificationId, result, error = null) {
  const stamp = new Date().toISOString();
  await env.DB.prepare(
    "UPDATE scheduled_push_notifications SET status = ?, updated_at_utc = ?, sent_at_utc = ?, delivered_count = ?, error = ? WHERE notification_id = ?"
  ).bind(
    error ? "failed" : "sent",
    stamp,
    error ? null : stamp,
    Number(result?.delivered || 0),
    error ? String(error.message || error).slice(0, 500) : null,
    notificationId
  ).run();
}

async function sendScheduledTomorrowWeatherPush(env) {
  const weather = await buildTomorrowWeather();
  const claimed = await claimScheduledPush(env, weather.id);
  if (!claimed) {
    return { ok: true, status: "already_sent_or_in_progress", notification_id: weather.id };
  }
  try {
    const result = await sendTomorrowWeatherPush(env, weather);
    await finishScheduledPush(env, weather.id, result);
    return { ...result, status: "sent", scheduled: true };
  } catch (error) {
    await finishScheduledPush(env, weather.id, null, error);
    throw error;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const headers = corsHeaders(request, env);
    const origin = request.headers.get("Origin");

    if (request.method === "OPTIONS") {
      if (!isAllowedOrigin(origin, env)) return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers });
    }

    try {
      if (url.pathname === "/health" && request.method === "GET") {
        return json({ ok: true, service: "gfs-watch-push", crons: [...SCHEDULED_PUSH_CRONS] }, 200, headers);
      }

      if (url.pathname === "/vapid-public-key" && request.method === "GET") {
        if (!env.VAPID_PUBLIC_KEY) {
          return json({ error: "Push service is not configured" }, 503, headers);
        }
        return json({ publicKey: env.VAPID_PUBLIC_KEY }, 200, headers);
      }

      if (url.pathname === "/admin/send-tomorrow-weather" && request.method === "POST") {
        const token = env.PUSH_ADMIN_TOKEN;
        if (!token || request.headers.get("Authorization") !== "Bearer " + token) {
          return json({ error: "Unauthorized" }, 401, headers);
        }
        try {
          const result = await sendTomorrowWeatherPush(env);
          return json({ ...result, manual: true }, 200, headers);
        } catch (error) {
          console.error("Manual push failed:", error && error.stack ? error.stack : error);
          return json({
            error: "Manual push failed",
            detail: error && error.message ? error.message : String(error),
            manual: true
          }, 500, headers);
        }
      }

      if (url.pathname === "/subscribe" && request.method === "POST") {
        if (!isAllowedOrigin(origin, env)) {
          return json({ error: "Origin not allowed" }, 403, headers);
        }

        const subscription = await readJson(request);
        const endpoint = subscription && subscription.endpoint;
        const keys = subscription && subscription.keys;

        if (
          typeof endpoint !== "string" ||
          !endpoint.startsWith("https://") ||
          !keys ||
          typeof keys.p256dh !== "string" ||
          typeof keys.auth !== "string"
        ) {
          return json({ error: "Invalid push subscription" }, 400, headers);
        }

        const now = new Date().toISOString();

        await env.DB
          .prepare(
            "INSERT INTO push_subscriptions (endpoint, subscription_json, created_at, updated_at) VALUES (?, ?, ?, ?) " +
            "ON CONFLICT(endpoint) DO UPDATE SET subscription_json = excluded.subscription_json, updated_at = excluded.updated_at"
          )
          .bind(endpoint, JSON.stringify(subscription), now, now)
          .run();

        return json({ ok: true, subscribed: true }, 201, headers);
      }


      if (url.pathname === "/unsubscribe" && request.method === "POST") {
        if (!isAllowedOrigin(origin, env)) {
          return json({ error: "Origin not allowed" }, 403, headers);
        }
        const body = await readJson(request);
        const endpoint = body && body.endpoint;
        if (typeof endpoint !== "string" || !endpoint.startsWith("https://")) {
          return json({ error: "Invalid endpoint" }, 400, headers);
        }
        await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(endpoint).run();
        return json({ ok: true, subscribed: false }, 200, headers);
      }

      return json({ error: "Not found" }, 404, headers);
    } catch (error) {
      console.error(
        "Push API error:",
        error && error.message ? error.message : error
      );
      return json({ error: "Internal server error" }, 500, headers);
    }
  },
  async scheduled(event, env, ctx) {
    if (!SCHEDULED_PUSH_CRONS.has(String(event?.cron || ""))) return;
    ctx.waitUntil(
      sendScheduledTomorrowWeatherPush(env)
        .then(result => console.log("Scheduled Web Push:", JSON.stringify(result)))
        .catch(error => console.error("Scheduled Web Push failed:", String(error?.stack || error?.message || error)))
    );
  }

};

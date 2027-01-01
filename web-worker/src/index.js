import { readKoyCoordinates } from "../../shared/koy-config.js";
import { redactKoyResponse } from "../../shared/koy-redact.js";
import ESKI_HARITA_PAGE from "./eski-harita-page.js";

const STATION_SHARE_ROUTES = {
  "/enka": "enka",
  "/eyupsultan": "eyupsultan",
  "/sisli": "sisli",
};

const SERVICES = {
  istanbul: "gfs-watch-istanbul-gfs",
  koy: "gfs-watch-koy-gfs",
  stations: "gfs-watch-stations",
};

function responseJson(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
      "Access-Control-Allow-Origin": "*",
    },
  });
}


const AIR_QUALITY_STATIONS = {
  besiktas: { lat: 41.0428465, lon: 29.0075283 },
  eyupsultan: { lat: 41.070, lon: 28.945 },
  sisli: { lat: 41.0604600, lon: 28.9871700 },
};

function parseCsvLine(line) {
  const fields = [];
  let value = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') { value += '"'; i++; }
      else quoted = !quoted;
    } else if (ch === "," && !quoted) {
      fields.push(value);
      value = "";
    } else value += ch;
  }
  fields.push(value);
  return fields;
}

function parseFmiTime(value) {
  if (value === null || value === undefined || value === "") return null;
  const numeric = Number(value);
  if (Number.isFinite(numeric)) {
    if (numeric > 1e12) return numeric;
    if (numeric > 1e9) return numeric * 1000;
  }
  const text = String(value).trim();
  const compact = text.match(/^(\d{4})(\d{2})(\d{2})T?(\d{2})(\d{2})(\d{2})?$/);
  if (compact) {
    return Date.UTC(
      Number(compact[1]), Number(compact[2]) - 1, Number(compact[3]),
      Number(compact[4]), Number(compact[5]), Number(compact[6] || 0)
    );
  }
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseFmiPm25Csv(text) {
  const lines = String(text || "").replace(/^\uFEFF/, "").trim().split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]).map(value => value.trim().replace(/^"|"$/g, "").toLowerCase());
  const timeIndex = headers.findIndex(value => ["epochtime", "utctime", "time", "isotime"].includes(value));
  const pmIndex = headers.findIndex(value => ["pm25concentration", "pm2_5", "pm2.5", "pm25"].includes(value));
  if (timeIndex < 0 || pmIndex < 0) return [];
  const rows = [];
  for (const line of lines.slice(1)) {
    const cells = parseCsvLine(line);
    const timeMs = parseFmiTime(cells[timeIndex]);
    const raw = String(cells[pmIndex] ?? "").trim();
    const value = raw === "" || /^(-|nan|null|na)$/i.test(raw) ? null : Number(raw);
    if (timeMs !== null && Number.isFinite(value) && value >= 0) rows.push({ time_ms: timeMs, value });
  }
  return rows.sort((a, b) => a.time_ms - b.time_ms);
}

async function fetchFmiSilamPoint(stationKey, point) {
  const endpoint = new URL("https://opendata.fmi.fi/timeseries");
  const params = {
    producer: "silamaq_europe_surface",
    latlon: point.lat + "," + point.lon,
    param: "epochtime,PM25Concentration",
    starttime: "-3h",
    endtime: "+3h",
    timestep: "data",
    maxdistance: "30km",
    format: "csv",
    precision: "double",
    tz: "UTC",
  };
  for (const [key, value] of Object.entries(params)) endpoint.searchParams.set(key, value);

  const response = await fetch(endpoint.toString(), {
    headers: { Accept: "text/csv", "User-Agent": "IstanbulHavasi/1.0 (air-quality; FMI SILAM)" },
    cf: { cacheTtl: 300, cacheEverything: true },
  });
  if (!response.ok) throw new Error("FMI SILAM HTTP " + response.status);
  const rows = parseFmiPm25Csv(await response.text());
  if (!rows.length) throw new Error("FMI SILAM CSV did not contain epochtime and PM25Concentration");
  const now = Date.now();
  const past = rows.filter(row => row.time_ms <= now).slice(-1)[0];
  const future = rows.find(row => row.time_ms > now);
  const current = past || future;
  if (!current) throw new Error("FMI SILAM has no value near the current time");
  return {
    station: stationKey,
    latitude: point.lat,
    longitude: point.lon,
    current: { value: current.value, time_ms: current.time_ms },
    rows,
    source: "FMI SILAM Europe",
    unit: "µg/m³",
  };
}

async function serveFmiSilamAirQuality() {
  const entries = await Promise.all(Object.entries(AIR_QUALITY_STATIONS).map(async ([key, point]) => {
    try { return [key, await fetchFmiSilamPoint(key, point)]; }
    catch (error) {
      console.error("FMI SILAM PM2.5 failed for " + key + ":", String(error?.message || error));
      return [key, { station: key, current: null, error: String(error?.message || error), source: "FMI SILAM Europe", unit: "µg/m³" }];
    }
  }));
  const points = Object.fromEntries(entries);
  const successful = Object.values(points).filter(point => point.current).length;
  const response = responseJson({
    ok: successful > 0,
    model: "SILAM",
    provider: "Finnish Meteorological Institute",
    source: "FMI SILAM Europe",
    unit: "µg/m³",
    points,
    checked_at: new Date().toISOString(),
  }, successful > 0 ? 200 : 502);
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "public, max-age=120, s-maxage=300");
  headers.set("X-Air-Quality-Source", "FMI-SILAM");
  return new Response(response.body, { status: response.status, headers });
}

function internalRequest(request, path) {
  const incoming = new URL(request.url);
  const target = new URL(path, "https://gfs-watch-internal.invalid");
  target.search = incoming.search;
  return new Request(target, request);
}

async function fetchArchiveObject(request, env, assetPath) {
  if (!env.LIVE_ARCHIVE) return null;
  const key = String(assetPath || "").replace(/^\/+/, "");
  if (!key || key.split("/").some(segment => segment === "." || segment === "..")) return null;

  let object;
  try {
    object = await env.LIVE_ARCHIVE.get(key);
  } catch (error) {
    console.error("R2 archive read failed:", String(error?.message || error));
    return null;
  }
  if (!object) return null;

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("ETag", object.httpEtag);
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("X-GFS-Archive-Source", "R2");
  headers.set(
    "Cache-Control",
    key.endsWith("/latest.json") || key.endsWith("latest.json")
      ? "no-store, max-age=0"
      : key === "data/gfs-pressure-centers.json" || key === "data/istanbul-north-sst.json" || /^data\/model-realization-(?:\d{4}-\d{2}-\d{2}-)?scores\.json$/.test(key)
        ? "no-store, max-age=0"
        : "public, max-age=3600, s-maxage=86400"
  );

  return new Response(request.method === "HEAD" ? null : object.body, {
    status: 200,
    headers,
  });
}

// R2-first archive routes include model, radar, marine SST and observational archives.
function isArchivePath(path) {
  return path === "/data/gfs-pressure-centers.json" ||
    path === "/data/istanbul-north-sst.json" ||
    path.startsWith("/data/notifications/") ||
    path.startsWith("/data/ecmwf/") ||
    path === "/data/istanbul-gfs-latest.json" ||
    path === "/data/istanbul-gfs-comparison.json" ||
    /^\/data\/model-realization-(?:\d{4}-\d{2}-\d{2}-)?scores\.json$/.test(path) ||
    path.startsWith("/koy-data/gfs/");
}

async function callKoyService(binding, request, path) {
  // The public Köy API must remain same-origin. Prefer the Cloudflare Service
  // Binding, but keep a direct Worker fallback so a transient binding 404/5xx
  // cannot blank the entire Köy page.
  if (binding && typeof binding.fetch === "function") {
    try {
      const response = await binding.fetch(internalRequest(request, path));
      if (response.ok || (response.status >= 400 && response.status < 500 && response.status !== 404)) {
        const headers = new Headers(response.headers);
        headers.set("Cache-Control", "no-store, max-age=0");
        headers.set("Access-Control-Allow-Origin", "*");
        headers.set("X-GFS-Watch-Gateway", "service-binding");
        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        });
      }
      console.warn("Köy Service Binding fallback:", response.status, path);
    } catch (error) {
      console.warn("Köy Service Binding error:", String(error?.message || error), path);
    }
  }

  const incoming = new URL(request.url);
  const direct = new URL("https://gfs-watch-koy-gfs.muhsin-ulusoy.workers.dev" + path);
  direct.search = incoming.search;
  const response = await fetch(new Request(direct, request), {
    cf: { cacheTtl: 0, cacheEverything: false },
  });
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store, max-age=0");
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("X-GFS-Watch-Gateway", "direct-koy-worker-fallback");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function callService(binding, request, path, fallbackBase = null) {
  // The custom-domain gateway must not go dark just because a Service
  // Binding is stale, temporarily unavailable, or returns a 5xx. The
  // dedicated Workers are also public canonical endpoints, so use them as
  // a last-resort data-path fallback.
  let response = null;
  let bindingError = null;

  if (binding && typeof binding.fetch === "function") {
    try {
      response = await binding.fetch(internalRequest(request, path));
      if (response.ok || (response.status >= 400 && response.status < 500 && response.status !== 404)) {
        const headers = new Headers(response.headers);
        headers.set("Cache-Control", "no-store, max-age=0");
        headers.set("Access-Control-Allow-Origin", "*");
        headers.set("X-GFS-Watch-Gateway", "service-binding");
        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        });
      }
      bindingError = "Service Binding HTTP " + response.status;
    } catch (error) {
      bindingError = String(error?.message || error);
    }
  } else {
    bindingError = "Cloudflare service binding is not configured";
  }

  if (fallbackBase) {
    try {
      const incoming = new URL(request.url);
      const direct = new URL(fallbackBase.replace(/\/$/, "") + path);
      direct.search = incoming.search;
      const fallbackResponse = await fetch(new Request(direct, request), {
        cf: { cacheTtl: 0, cacheEverything: false },
      });
      const headers = new Headers(fallbackResponse.headers);
      headers.set("Cache-Control", "no-store, max-age=0");
      headers.set("Access-Control-Allow-Origin", "*");
      headers.set("X-GFS-Watch-Gateway", "direct-worker-fallback");
      if (bindingError) headers.set("X-GFS-Watch-Binding-Error", bindingError.slice(0, 180));
      return new Response(fallbackResponse.body, {
        status: fallbackResponse.status,
        statusText: fallbackResponse.statusText,
        headers,
      });
    } catch (error) {
      return responseJson({
        ok: false,
        error: "Service Binding and direct Worker fallback failed",
        binding_error: bindingError,
        fallback_error: String(error?.message || error),
      }, 503);
    }
  }

  return responseJson({ ok: false, error: bindingError || "Service unavailable" }, 503);
}

async function fetchD1PublicationAsset(request, env, key) {
  const normalized = String(key || "").replace(/^\/+/, "");
  if (!normalized || normalized.split("/").some(part => part === "." || part === "..")) return null;
  const response = await callService(
    env.ISTANBUL_GFS,
    request,
    "/gfs/publication-asset/" + normalized
  );
  return response.ok ? response : null;
}


const WEATHER_SHARE_PREFIX = "weather-shares/";
const WEATHER_SHARE_MAX_BYTES = 12 * 1024 * 1024;
const WEATHER_SHARE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
function validWeatherShareId(value) { return /^[a-f0-9]{32}$/i.test(String(value || "")); }
function weatherShareKey(id) { return WEATHER_SHARE_PREFIX + id + ".png"; }

async function createWeatherShareImage(request, env, url) {
  if (!env.LIVE_ARCHIVE) return responseJson({ ok: false, error: "share_storage_unavailable" }, 503);
  const contentType = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
  if (contentType !== "image/png") return responseJson({ ok: false, error: "png_required" }, 415);
  const declaredSize = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(declaredSize) && declaredSize > WEATHER_SHARE_MAX_BYTES)
    return responseJson({ ok: false, error: "image_too_large" }, 413);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length < 24 || bytes.length > WEATHER_SHARE_MAX_BYTES)
    return responseJson({ ok: false, error: "invalid_image_size" }, 413);
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (!signature.every((value, index) => bytes[index] === value))
    return responseJson({ ok: false, error: "invalid_png" }, 415);

  const id = crypto.randomUUID().replace(/-/g, "").toLowerCase();
  const target = url.searchParams.get("page") === "koy" ? "koy" : "home";
  await env.LIVE_ARCHIVE.put(weatherShareKey(id), bytes, {
    httpMetadata: { contentType: "image/png", cacheControl: "public, max-age=86400, stale-while-revalidate=604800" },
    customMetadata: { kind: "weather-alert-share", createdAt: new Date().toISOString(), target }
  });
  const directPage = new URL(target === "koy" ? "/koy" : "/", url.origin);
  directPage.searchParams.set("share", id);
  directPage.hash = "weather-alerts";
  return responseJson({
    ok: true,
    share_url: directPage.href,
    image_url: url.origin + "/api/weather-share-images/" + id + ".png",
    expires_in_days: 30
  }, 201);
}

async function getWeatherShareObject(env, id) {
  if (!env.LIVE_ARCHIVE || !validWeatherShareId(id)) return null;
  try { return await env.LIVE_ARCHIVE.get(weatherShareKey(id)); }
  catch (error) { console.warn("Weather share image read failed:", String(error?.message || error)); return null; }
}

async function serveWeatherShareImage(request, env, id) {
  const object = await getWeatherShareObject(env, id);
  if (!object) return new Response("Share image not found", { status: 404 });
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("Content-Type", "image/png");
  headers.set("Content-Disposition", 'inline; filename="weather-alerts.png"');
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
  return new Response(request.method === "HEAD" ? null : object.body, { status: 200, headers });
}


async function serveDirectAlertSharePage(request, env, url, id, target) {
  const object = await getWeatherShareObject(env, id);
  if (!object) return new Response("Paylaşım görseli bulunamadı veya süresi doldu.", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }
  });
  const storedTarget = object.customMetadata?.target === "koy" ? "koy" : "home";
  if (storedTarget !== target) return new Response("Share target mismatch", { status: 404 });

  const assetPath = target === "koy" ? "/koy.html" : "/";
  const asset = await env.ASSETS.fetch(new Request(new URL(assetPath, url.origin), {
    method: "GET", headers: request.headers
  }));
  if (!asset.ok) return asset;

  const title = target === "koy" ? "Köy Evi · 7 günlük kar uyarısı"
    : "İstanbul Havası · 14 günlük kar uyarısı";
  const description = target === "koy" ? "GFS ve AIFS modellerinin 7 günlük kar ve sulu kar tahmini."
    : "ECMWF ve AIFS modellerinin 14 günlük kar ve sulu kar tahmini.";
  const imageUrl = url.origin + "/api/weather-share-images/" + id + ".png";
  const canonical = new URL(target === "koy" ? "/koy" : "/", url.origin);
  canonical.searchParams.set("share", id);
  canonical.hash = "weather-alerts";
  const esc = value => String(value).replace(/[&<>"']/g, ch => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
  })[ch]);
  const t=esc(title), d=esc(description), img=esc(imageUrl), canonicalUrl=esc(canonical.href);
  const meta = '<meta property="og:type" content="website">' +
    '<meta property="og:site_name" content="İstanbul Havası">' +
    '<meta property="og:title" content="' + t + '">' +
    '<meta property="og:description" content="' + d + '">' +
    '<meta property="og:url" content="' + canonicalUrl + '">' +
    '<meta property="og:image" content="' + img + '">' +
    '<meta property="og:image:secure_url" content="' + img + '">' +
    '<meta property="og:image:type" content="image/png">' +
    '<meta name="twitter:card" content="summary_large_image">' +
    '<meta name="twitter:title" content="' + t + '">' +
    '<meta name="twitter:description" content="' + d + '">' +
    '<meta name="twitter:image" content="' + img + '">';
  const html = await asset.text();
  const patched = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, meta + "</head>") : meta + html;
  const headers = new Headers(asset.headers);
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "no-store, max-age=0");
  headers.set("CDN-Cache-Control", "no-store");
  headers.delete("Content-Length");
  headers.delete("Content-Encoding");
  headers.delete("ETag");
  headers.delete("Last-Modified");
  if (target === "koy") headers.set(KOY_INJECT_HEADER, "1");
  return new Response(request.method === "HEAD" ? null : patched, { status: 200, headers });
}

async function serveWeatherSharePage(request, env, id, url) {
  const object = await getWeatherShareObject(env, id);
  if (!object) return new Response("Paylaşım görseli bulunamadı veya süresi doldu.", {
    status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }
  });
  const target = object.customMetadata?.target === "koy" ? "koy" : "home";
  const title = target === "koy" ? "Köy Evi · 7 günlük kar uyarısı" : "İstanbul Havası · 14 günlük kar uyarısı";
  const description = target === "koy" ? "GFS ve AIFS modellerinin 7 günlük kar ve sulu kar tahmini."
    : "ECMWF ve AIFS modellerinin 14 günlük kar ve sulu kar tahmini.";
  const alertUrl = url.origin + (target === "koy" ? "/koy" : "/") + "#weather-alerts";
  const imageUrl = url.origin + "/api/weather-share-images/" + id + ".png";
  const pageUrl = url.origin + "/share/" + id;
  const esc = value => String(value).replace(/[&<>"']/g, ch => ({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
  })[ch]);
  const t=esc(title), d=esc(description), img=esc(imageUrl), page=esc(pageUrl), targetUrl=esc(alertUrl);
  const html='<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>'+t+'</title><meta name="description" content="'+d+'">'+
    '<meta property="og:type" content="website"><meta property="og:site_name" content="İstanbul Havası">'+
    '<meta property="og:title" content="'+t+'"><meta property="og:description" content="'+d+'">'+
    '<meta property="og:url" content="'+page+'"><meta property="og:image" content="'+img+'">'+
    '<meta property="og:image:secure_url" content="'+img+'"><meta property="og:image:type" content="image/png">'+
    '<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="'+t+'">'+
    '<meta name="twitter:description" content="'+d+'"><meta name="twitter:image" content="'+img+'">'+
    '<style>html{background:#081827;color:#e8f1f6;font:16px system-ui,sans-serif}body{margin:0;padding:24px;display:grid;justify-items:center}main{width:min(100%,1100px)}img{display:block;width:100%;height:auto;border-radius:16px}a{display:inline-block;margin-top:18px;color:#bfeaff;background:#153246;padding:12px 18px;border-radius:10px;text-decoration:none;font-weight:700}</style>'+
    '</head><body><main><img src="'+img+'" alt="'+t+'"><a href="'+targetUrl+'">Tahminleri görüntüle</a></main></body></html>';
  return new Response(request.method === "HEAD" ? null : html, {
    status: 200, headers: { "Content-Type":"text/html; charset=utf-8", "Cache-Control":"public, max-age=300, s-maxage=1800", "X-Content-Type-Options":"nosniff" }
  });
}

async function cleanupWeatherShareImages(env) {
  if (!env.LIVE_ARCHIVE) return;
  const cutoff = Date.now() - WEATHER_SHARE_TTL_MS;
  let cursor;
  try {
    do {
      const page = await env.LIVE_ARCHIVE.list({ prefix: WEATHER_SHARE_PREFIX, limit: 1000, ...(cursor ? { cursor } : {}) });
      const expired = (page.objects || []).filter(o => o.uploaded && new Date(o.uploaded).getTime() < cutoff).map(o => o.key);
      if (expired.length) await env.LIVE_ARCHIVE.delete(expired);
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
  } catch (error) { console.warn("Weather share cleanup failed:", String(error?.message || error)); }
}

const HOME_STATION_TIMEOUT_MS = 600;
const HOME_STATION_MAX_AGE_MS = 90 * 60000; // same limit as stationObservationIsFresh in home-app.js

// Last station reading for the first paint. Never delays the page by more than the timeout; null on any problem.
async function readHomeStation(env, stationKey) {
  if (!env.STATIONS || typeof env.STATIONS.fetch !== "function") return null;
  let timer;
  try {
    const load = (async () => {
      const response = await env.STATIONS.fetch(new Request("https://gfs-watch-internal.invalid/api/stations/" + stationKey));
      return response.ok ? (await response.json()).station || null : null;
    })();
    load.catch(() => {});
    const station = await Promise.race([load, new Promise(resolve => { timer = setTimeout(() => resolve(null), HOME_STATION_TIMEOUT_MS); })]);
    if (!station) return null;
    const temperature = station.temperature_2m_c ?? station.temperature_c;
    const age = Date.now() - Date.parse(station.observed_at_utc || "");
    if (typeof temperature !== "number" || !Number.isFinite(temperature) || !(age <= HOME_STATION_MAX_AGE_MS)) return null;
    return { station, text: temperature.toFixed(1).replace("-", "−").replace(".", ",") + "°" };
  } catch (_) {
    return null;
  } finally { clearTimeout(timer); }
}

const HOME_SHARE_META = [
  ["property", "og:type", "website"], ["property", "og:site_name", "İstanbul Havası"], ["property", "og:locale", "tr_TR"],
  ["property", "og:title", "İstanbul Havası · canlı ölçüm ve tahmin"],
  ["property", "og:description", "İstanbul için canlı istasyon ölçümleri, yağış saatleri ve 5 günlük sıcaklık."],
  ["property", "og:url", "https://istanbulunhavasi.com/"],
  ["property", "og:image", "https://istanbulunhavasi.com/gfs/share-card.png"],
  ["property", "og:image:type", "image/png"], ["property", "og:image:width", "1200"], ["property", "og:image:height", "630"],
  ["name", "twitter:card", "summary_large_image"],
].map(([kind, name, content]) => `<meta ${kind}="${name}" content="${content}">`).join("");

// Homepage only: share tags in <head> (alert-share pages write their own) and the last reading in the card.
function decorateHome(response, env, url, method) {
  const contentType = response.headers.get("content-type") || "";
  if (method !== "GET" || !response.ok || !contentType.toLowerCase().includes("text/html")) return response;
  const routed = STATION_SHARE_ROUTES[url.pathname.replace(/\/+$/, "")];
  const asked = url.searchParams.get("station");
  const key = routed || (Object.values(STATION_SHARE_ROUTES).includes(asked) ? asked : "eyupsultan");
  const reading = readHomeStation(env, key);
  return new HTMLRewriter()
    .on("head", { element(element) { element.append(HOME_SHARE_META, { html: true }); } })
    .on("#temperature", {
      async element(element) {
        const value = await reading;
        if (!value) return;
        element.setInnerContent(value.text);
        element.setAttribute("data-initial-station", JSON.stringify(value.station));
      }
    })
    .transform(response);
}

function stripStrayLiteralNewlineText(response, requestPath = "") {
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("text/html")) return response;

  let rewriter = new HTMLRewriter().on("*", {
    text(text) {
      if (text.text.trim() === "\\n") text.remove();
    },
  });

  if (!requestPath.startsWith("/admin")) {
    rewriter = rewriter.on("body", {
      element(element) {
        element.append('<script src="/analytics.js?v=2" defer></script>', { html: true });
        element.append('<script data-goatcounter="https://muhsin.goatcounter.com/count" async src="//gc.zgo.at/count.js"></script>', { html: true });
      }
    });
  }

  return rewriter.transform(response);
}

function basicAuthOk(request, env) {
  const header = request.headers.get("Authorization") || "";  if (!env.ADMIN_PASSWORD || !header.startsWith("Basic ")) return false;
  try {
    const decoded = atob(header.slice(6));
    const separator = decoded.indexOf(":");
    return separator > 0 &&
      decoded.slice(0, separator) === "admin" &&
      decoded.slice(separator + 1) === env.ADMIN_PASSWORD;
  } catch (_) {
    return false;
  }
}

function adminUnauthorized() {
  return new Response("Authentication required", {
    status: 401,
    headers: {
      "WWW-Authenticate": 'Basic realm="Istanbul Havası Admin", charset="UTF-8"',
      "Cache-Control": "no-store"
    }
  });
}

function parseAnalyticsUserAgent(ua) {
  const s = String(ua || "");
  const device = /iPad|Tablet/i.test(s) ? "Tablet" : (/Mobi|Android/i.test(s) ? "Mobil" : "Masaüstü");
  const os = /iPhone|iPad|iPod/i.test(s) ? "iOS" :
    (/Android/i.test(s) ? "Android" :
    (/Windows/i.test(s) ? "Windows" :
    (/Mac OS X/i.test(s) ? "macOS" :
    (/Linux/i.test(s) ? "Linux" : "Diğer"))));
  const browser = /SamsungBrowser/i.test(s) ? "Samsung Internet" :
    (/Edg\//i.test(s) ? "Edge" :
    (/OPR\//i.test(s) ? "Opera" :
    (/Chrome\//i.test(s) ? "Chrome" :
    (/Safari\//i.test(s) && !/Chrome\//i.test(s) ? "Safari" :
    (/Firefox\//i.test(s) ? "Firefox" : "Diğer")))));
  return { device, os, browser };
}

function analyticsMeta(request) {
  const parsed = parseAnalyticsUserAgent(request.headers.get("User-Agent") || "");
  const cf = request.cf || {};
  return {
    city: cf.city || null,
    country: cf.country || request.headers.get("CF-IPCountry") || null,
    device: parsed.device,
    os: parsed.os,
    browser: parsed.browser,
    referrer: (request.headers.get("Referer") || "").slice(0, 500) || null
  };
}

function analyticsDayStartUtc(daysAgo) {
  const local = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Istanbul",
    year: "numeric", month: "2-digit", day: "2-digit"
  }).format(new Date());
  const [y, m, d] = local.split("-").map(Number);
  const start = new Date(Date.UTC(y, m - 1, d) - 3 * 60 * 60 * 1000);
  start.setUTCDate(start.getUTCDate() - Number(daysAgo || 0));
  return start.toISOString();
}

function classifySource(referrer) {
  const r = String(referrer || "").toLowerCase();
  if (!r) return "Direkt";
  if (/google\.|bing\.|yahoo\.|duckduckgo\./.test(r)) return "Arama";
  if (/instagram\.com/.test(r)) return "Instagram";
  if (/t\.me|telegram\./.test(r)) return "Telegram";
  if (/x\.com|twitter\.com/.test(r)) return "X";
  if (/facebook\.com/.test(r)) return "Facebook";
  if (/youtube\.com|youtu\.be/.test(r)) return "YouTube";
  return "Diğer";
}

function analyticsSessionId(request, body) {
  const fromBody = String(body?.session_id || "").trim();
  if (fromBody) return fromBody.slice(0, 120);
  const cookie = request.headers.get("Cookie") || "";
  const match = cookie.match(/(?:^|;\s*)ih_session=([^;]+)/);
  return match ? decodeURIComponent(match[1]).slice(0, 120) : crypto.randomUUID();
}

async function recordAnalyticsEvent(request, env) {
  if (!env.ANALYTICS_DB) return null;
  const body = await request.json().catch(() => ({}));
  const type = body.type === "heartbeat" ? "heartbeat" : "pageview";
  const sessionId = analyticsSessionId(request, body);
  const path = String(body.path || "/").slice(0, 500);
  const now = new Date().toISOString();
  const meta = analyticsMeta(request);

  await env.ANALYTICS_DB.prepare(
    `INSERT INTO analytics_sessions
      (session_id, first_seen_utc, last_seen_utc, last_path, city, country, device, os, browser, referrer)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(session_id) DO UPDATE SET
      last_seen_utc=excluded.last_seen_utc,
      last_path=excluded.last_path,
      city=excluded.city,
      country=excluded.country,
      device=excluded.device,
      os=excluded.os,
      browser=excluded.browser,
      referrer=COALESCE(analytics_sessions.referrer, excluded.referrer)`
  ).bind(sessionId, now, now, path, meta.city, meta.country, meta.device, meta.os, meta.browser, meta.referrer).run();

  if (type === "pageview") {
    await env.ANALYTICS_DB.prepare(
      `INSERT INTO analytics_events
       (session_id, ts_utc, event_type, path, city, country, device, os, browser, referrer)
       VALUES (?, ?, 'pageview', ?, ?, ?, ?, ?, ?, ?)`
    ).bind(sessionId, now, path, meta.city, meta.country, meta.device, meta.os, meta.browser, meta.referrer).run();
  }
  return sessionId;
}

async function analyticsStats(env) {
  const db = env.ANALYTICS_DB;
  if (!db) return { ok: false, error: "analytics_db_missing" };
  const todayStart = analyticsDayStartUtc(0);
  const weekStart = analyticsDayStartUtc(6);
  const monthStart = analyticsDayStartUtc(29);
  const activeCutoff = new Date(Date.now() - 90000).toISOString();

  const q = async (sql, ...args) => (await db.prepare(sql).bind(...args).all()).results || [];
  const one = async (sql, ...args) => (await db.prepare(sql).bind(...args).first()) || {};

  const live = await one(
    "SELECT COUNT(*) AS n FROM analytics_sessions WHERE last_seen_utc >= ?",
    activeCutoff
  );
  const livePages = await q(
    "SELECT last_path AS path, COUNT(*) AS count FROM analytics_sessions WHERE last_seen_utc >= ? GROUP BY last_path ORDER BY count DESC LIMIT 10",
    activeCutoff
  );

  const uniqueToday = Number((await one(
    "SELECT COUNT(DISTINCT session_id) AS n FROM analytics_events WHERE ts_utc >= ?",
    todayStart
  )).n || 0);
  const pageviewsToday = Number((await one(
    "SELECT COUNT(*) AS n FROM analytics_events WHERE ts_utc >= ?",
    todayStart
  )).n || 0);
  const newToday = Number((await one(
    "SELECT COUNT(*) AS n FROM analytics_events e JOIN analytics_sessions s ON s.session_id=e.session_id WHERE e.ts_utc >= ? AND s.first_seen_utc >= ?",
    todayStart, todayStart
  )).n || 0);
  const returningToday = Math.max(0, uniqueToday - newToday);

  const group = async (field) => q(
    `SELECT COALESCE(${field}, 'Bilinmiyor') AS label, COUNT(*) AS count
     FROM analytics_events WHERE ts_utc >= ?
     GROUP BY ${field} ORDER BY count DESC LIMIT 10`,
    todayStart
  );
  const pages = await q(
    "SELECT path AS label, COUNT(*) AS count FROM analytics_events WHERE ts_utc >= ? GROUP BY path ORDER BY count DESC LIMIT 10",
    todayStart
  );
  const sourceRows = await q(
    "SELECT referrer, COUNT(*) AS count FROM analytics_events WHERE ts_utc >= ? GROUP BY referrer ORDER BY count DESC LIMIT 30",
    todayStart
  );
  const sourceMap = {};
  sourceRows.forEach(row => {
    const label = classifySource(row.referrer);
    sourceMap[label] = (sourceMap[label] || 0) + Number(row.count || 0);
  });

  const recent = await q(
    "SELECT ts_utc, city, device, browser, path FROM analytics_events WHERE event_type='pageview' ORDER BY id DESC LIMIT 12"
  );
  const dayRows = await q(
    "SELECT substr(ts_utc,1,10) AS day, COUNT(DISTINCT session_id) AS visitors, COUNT(*) AS pageviews FROM analytics_events WHERE ts_utc >= ? GROUP BY day ORDER BY day DESC",
    weekStart
  );
  const monthRows = await q(
    "SELECT substr(ts_utc,1,10) AS day, COUNT(DISTINCT session_id) AS visitors, COUNT(*) AS pageviews FROM analytics_events WHERE ts_utc >= ? GROUP BY day ORDER BY day DESC",
    monthStart
  );

  const makeGroups = async (field) => (await group(field)).map(r => [r.label, Number(r.count || 0), pageviewsToday]);

  return {
    ok: true,
    live: {
      active_visitors: Number(live.n || 0),
      pages: livePages.map(r => ({ path: r.path, count: Number(r.count || 0) }))
    },
    today: {
      unique_visitors: uniqueToday,
      pageviews: pageviewsToday,
      new_visitors: newToday,
      returning_visitors: returningToday,
      devices: await makeGroups("device"),
      os: await makeGroups("os"),
      browsers: await makeGroups("browser"),
      cities: await makeGroups("city"),      sources: Object.entries(sourceMap).sort((a,b) => b[1] - a[1]).map(r => [r[0], r[1], pageviewsToday]),
      pages: pages.map(r => [r.label, Number(r.count || 0), pageviewsToday]),
      recent: recent.map(r => ({
        time: new Date(r.ts_utc).toLocaleTimeString("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit" }),
        city: r.city,
        device: r.device,
        browser: r.browser,
        path: r.path
      }))
    },
    days: dayRows.map(r => ({ day: r.day, visitors: Number(r.visitors || 0), pageviews: Number(r.pageviews || 0) })),
    month: monthRows.map(r => ({ day: r.day, visitors: Number(r.visitors || 0), pageviews: Number(r.pageviews || 0) }))
  };
}

async function snapshotAnalyticsDay(env, day) {
  const db = env.ANALYTICS_DB;
  if (!db) return;

  // Analytics days are Istanbul calendar days (UTC+03:00), not UTC dates.
  const startDate = new Date(day + "T00:00:00+03:00");
  const endDate = new Date(startDate.getTime() + 24 * 60 * 60 * 1000);
  const start = startDate.toISOString();
  const end = endDate.toISOString();

  const q = async (sql, ...args) => (await db.prepare(sql).bind(...args).all()).results || [];
  const one = async (sql, ...args) => (await db.prepare(sql).bind(...args).first()) || {};

  const unique = Number((await one(
    "SELECT COUNT(DISTINCT session_id) AS n FROM analytics_events WHERE ts_utc BETWEEN ? AND ?",
    start, end
  )).n || 0);
  const pageviews = Number((await one(
    "SELECT COUNT(*) AS n FROM analytics_events WHERE ts_utc BETWEEN ? AND ?",
    start, end
  )).n || 0);
  const newVisitors = Number((await one(
    "SELECT COUNT(*) AS n FROM analytics_events e JOIN analytics_sessions s ON s.session_id=e.session_id WHERE e.ts_utc BETWEEN ? AND ? AND s.first_seen_utc BETWEEN ? AND ?",
    start, end, start, end
  )).n || 0);

  const group = async (field) => q(
    `SELECT COALESCE(${field}, 'Bilinmiyor') AS label, COUNT(*) AS count
     FROM analytics_events WHERE ts_utc BETWEEN ? AND ?
     GROUP BY ${field} ORDER BY count DESC LIMIT 10`,
    start, end
  );

  const pages = await q(
    "SELECT path AS label, COUNT(*) AS count FROM analytics_events WHERE ts_utc BETWEEN ? AND ? GROUP BY path ORDER BY count DESC LIMIT 10",
    start, end
  );
  const sourceRows = await q(
    "SELECT referrer, COUNT(*) AS count FROM analytics_events WHERE ts_utc BETWEEN ? AND ? GROUP BY referrer ORDER BY count DESC LIMIT 30",
    start, end
  );
  const sourceMap = {};
  sourceRows.forEach(row => {
    const label = classifySource(row.referrer);
    sourceMap[label] = (sourceMap[label] || 0) + Number(row.count || 0);
  });

  const jsonGroups = async (field) => (await group(field)).map(r => [r.label, Number(r.count || 0)]);

  await db.prepare(
    `INSERT INTO analytics_daily
      (day, unique_visitors, pageviews, new_visitors, returning_visitors,
       devices_json, os_json, browsers_json, cities_json, sources_json, pages_json, created_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(day) DO UPDATE SET
       unique_visitors=excluded.unique_visitors,
       pageviews=excluded.pageviews,
       new_visitors=excluded.new_visitors,
       returning_visitors=excluded.returning_visitors,
       devices_json=excluded.devices_json,
       os_json=excluded.os_json,
       browsers_json=excluded.browsers_json,
       cities_json=excluded.cities_json,
       sources_json=excluded.sources_json,
       pages_json=excluded.pages_json,
       created_at_utc=excluded.created_at_utc`
  ).bind(
    day, unique, pageviews, newVisitors, Math.max(0, unique - newVisitors),
    JSON.stringify(await jsonGroups("device")),
    JSON.stringify(await jsonGroups("os")),
    JSON.stringify(await jsonGroups("browser")),
    JSON.stringify(await jsonGroups("city")),
    JSON.stringify(Object.entries(sourceMap).sort((a,b) => b[1] - a[1])),
    JSON.stringify(pages.map(r => [r.label, Number(r.count || 0)])),
    new Date().toISOString()
  ).run();

  await db.prepare("DELETE FROM analytics_daily WHERE day < date(?, '-29 days')").bind(day).run();
  await db.prepare("DELETE FROM analytics_events WHERE ts_utc < ?").bind(start).run();
  await db.prepare("DELETE FROM analytics_sessions WHERE last_seen_utc < ?").bind(start).run();
}

const BASIT_HOST = "basit.istanbulunhavasi.com";

// /koy sayfası gizlidir: yalnızca KOY_KEY secret'ı ile üretilen çerezi taşıyan
// cihazlar görür. Kalıcı link: /koy?k=<KOY_KEY> (ilk girişte çerez bırakır).
// KOY_KEY tanımlı değilse kapı devre dışıdır (sayfa kesintisiz açık kalır).
const KOY_COOKIE = "koy_access";
const KOY_COOKIE_MAX_AGE = 60 * 60 * 24 * 365 * 20;

// Koordinat depoda ve herkese açık yanıtlarda yer almaz. Yalnızca geçerli çerezi olan
// /koy isteklerine ve geçerli paylaşım bağlantılarına, koy.html içindeki yer tutucuların
// yerine sunucu tarafından yazılır (yanıt redaksiyondan SONRA işlenir).
const KOY_INJECT_HEADER = "X-Koy-Inject";

async function injectKoyCoordinates(response, env) {
  const headers = new Headers(response.headers);
  headers.delete(KOY_INJECT_HEADER);
  const coordinates = readKoyCoordinates(env);
  if (!coordinates || response.body === null || !/html/i.test(headers.get("content-type") || "")) {
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }
  const text = (await response.text())
    .replaceAll("__KOY_LATITUDE__", String(coordinates.latitude))
    .replaceAll("__KOY_LONGITUDE__", String(coordinates.longitude))
    .replaceAll("__KOY_COORDS_TEXT__", coordinates.latitude.toFixed(6) + "°N, " + coordinates.longitude.toFixed(6) + "°E");
  headers.set("Cache-Control", "no-store, max-age=0");
  headers.set("CDN-Cache-Control", "no-store");
  headers.delete("content-length");
  headers.delete("content-encoding");
  headers.delete("etag");
  return new Response(text, { status: response.status, statusText: response.statusText, headers });
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}

async function safeEqual(a, b) {
  const [ha, hb] = await Promise.all([sha256Hex(String(a)), sha256Hex(String(b))]);
  let diff = 0;
  for (let i = 0; i < ha.length; i++) diff |= ha.charCodeAt(i) ^ hb.charCodeAt(i);
  return diff === 0;
}

function koyCookieHeader(token) {
  return `${KOY_COOKIE}=${token}; Path=/; Max-Age=${KOY_COOKIE_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`;
}

async function koyHasValidCookie(request, env) {
  if (!env.KOY_KEY) return null;
  const token = await sha256Hex("koy-access:" + env.KOY_KEY);
  const cookies = request.headers.get("Cookie") || "";
  const match = cookies.match(new RegExp("(?:^|;\\s*)" + KOY_COOKIE + "=([a-f0-9]{64})"));
  return match && await safeEqual(match[1], token) ? token : null;
}

async function koyGate(request, env, url) {
  if (!env.KOY_KEY) return null;
  const token = await sha256Hex("koy-access:" + env.KOY_KEY);
  if (await koyHasValidCookie(request, env)) return null;

  const key = url.searchParams.get("k");
  if (key && await safeEqual(key, env.KOY_KEY)) {
    const clean = new URL(url);
    clean.searchParams.delete("k");
    clean.pathname = "/koy";
    return new Response(null, {
      status: 302,
      headers: {
        Location: clean.pathname + clean.search + clean.hash,
        "Set-Cookie": koyCookieHeader(token),
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  }

  return new Response("Not found", {
    status: 404,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "CDN-Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}


// /eski-harita yalnızca sahibine açıktır. Anahtarın kendisi depoda yoktur; burada yalnızca
// sha256("eski-harita:" + anahtar) durur. İlk giriş: /eski-harita?k=<anahtar> çerez bırakır.
// Anahtar kaybolursa yenisi üretilip bu özet değiştirilir.
const ESKI_HARITA_COOKIE = "eh_access";
const ESKI_HARITA_KEY_SHA256 = "f5d184edcff6958b1fe32f01dac06a9420583cf646b7cc45acc8c6b1557b1975";
const ESKI_HARITA_PRIVATE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  "CDN-Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

async function eskiHaritaKeyValid(key) {
  if (!key || !/^[A-Za-z0-9_-]{16,128}$/.test(key)) return false;
  return safeEqual(await sha256Hex("eski-harita:" + key), ESKI_HARITA_KEY_SHA256);
}

async function serveEskiHarita(request, url) {
  const key = url.searchParams.get("k");
  if (key && await eskiHaritaKeyValid(key)) {
    return new Response(null, {
      status: 302,
      headers: {
        ...ESKI_HARITA_PRIVATE_HEADERS,
        Location: "/eski-harita",
        "Set-Cookie": ESKI_HARITA_COOKIE + "=" + key + "; Path=/eski-harita; Max-Age=" + KOY_COOKIE_MAX_AGE + "; HttpOnly; Secure; SameSite=Lax",
      },
    });
  }
  const cookies = request.headers.get("Cookie") || "";
  const match = cookies.match(new RegExp("(?:^|;\\s*)" + ESKI_HARITA_COOKIE + "=([A-Za-z0-9_-]{16,128})"));
  if (!match || !(await eskiHaritaKeyValid(match[1]))) {
    return new Response("Not found", {
      status: 404,
      headers: { ...ESKI_HARITA_PRIVATE_HEADERS, "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  return new Response(request.method === "HEAD" ? null : ESKI_HARITA_PAGE, {
    status: 200,
    headers: { ...ESKI_HARITA_PRIVATE_HEADERS, "Content-Type": "text/html; charset=utf-8" },
  });
}

const worker = {
  async scheduled(controller, env, ctx) {
    const now = new Date(controller.scheduledTime || Date.now());
    const day = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Istanbul",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(new Date(now.getTime() - 24 * 60 * 60 * 1000));
    ctx.waitUntil(snapshotAnalyticsDay(env, day));
    ctx.waitUntil(cleanupWeatherShareImages(env));
  },

  // /koy çerezi her başarılı ziyarette yenilenir; düzenli kullanılan cihazlarda süre dolmaz.
  async fetch(request, env) {
    let response = await worker.handle(request, env);
    const isRead = request.method === "GET" || request.method === "HEAD";
    const path = new URL(request.url).pathname.replace(/\/+$/, "") || "/";
    const isKoyPage = isRead && (path === "/koy" || path === "/koy.html");
    const shareInject = response.headers.get(KOY_INJECT_HEADER) === "1";

    // Her yanıttan Köy koordinatı silinir; sonra yalnızca yetkili sayfaya yeniden yazılır.
    response = await redactKoyResponse(response, env);

    let renewToken = null;
    let inject = shareInject;
    if (isKoyPage && response.status === 200 && env.KOY_KEY) {
      renewToken = await koyHasValidCookie(request, env);
      if (renewToken) inject = true;
    }
    if (inject) response = await injectKoyCoordinates(response, env);
    else if (shareInject) response.headers.delete(KOY_INJECT_HEADER);

    if (renewToken) {
      const headers = new Headers(response.headers);
      headers.append("Set-Cookie", koyCookieHeader(renewToken));
      response = new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }
    return response;
  },

  async handle(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization",
          "Access-Control-Max-Age": "86400",
        },
      });
    }

    // Basit hava sayfası kendi alt alan adında yayınlanır: basit.istanbulunhavasi.com
    if (request.method === "GET" || request.method === "HEAD") {
      if (url.hostname === BASIT_HOST && path === "/") {
        const asset = await env.ASSETS.fetch(new Request(new URL("/basit-hava/", url), request));
        const headers = new Headers(asset.headers);
        headers.set("Cache-Control", "no-store, max-age=0");
        headers.set("CDN-Cache-Control", "no-store");
        return new Response(asset.body, { status: asset.status, statusText: asset.statusText, headers });
      }
      if (url.hostname !== BASIT_HOST && path === "/basit-hava") {
        return Response.redirect("https://" + BASIT_HOST + "/", 301);
      }
    }

    if (path === "/api/weather-share-images" && request.method === "POST") {
      return createWeatherShareImage(request, env, url);
    }
    const imageMatch = path.match(/^\/api\/weather-share-images\/([a-f0-9]{32})\.png$/i);
    if (imageMatch && (request.method === "GET" || request.method === "HEAD"))
      return serveWeatherShareImage(request, env, imageMatch[1]);

    if (request.method === "GET" || request.method === "HEAD") {
      const shareId = url.searchParams.get("share") || "";
      const target = path === "/koy" || path === "/koy.html" ? "koy" : (path === "/" ? "home" : null);
      if (target && validWeatherShareId(shareId)) {
        return serveDirectAlertSharePage(request, env, url, shareId, target);
      }
    }

    // Unlisted experimental Beta dashboard. Deliberately not added to the main navigation.
    if ((request.method === "GET" || request.method === "HEAD") &&
        (path === "/beta" || path === "/beta.html")) {
      const asset = await env.ASSETS.fetch(new Request(new URL("/beta.html", url), request));
      const headers = new Headers(asset.headers);
      headers.set("Content-Type", "text/html; charset=utf-8");
      headers.set("Cache-Control", "no-store, max-age=0");
      headers.set("CDN-Cache-Control", "no-store");
      return new Response(request.method === "HEAD" ? null : asset.body, {
        status: asset.status,
        statusText: asset.statusText,
        headers,
      });
    }

    if (path === "/eski-harita" || path === "/eski-harita/" || path === "/eski-harita.html") {
      if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
      return serveEskiHarita(request, url);
    }

    if ((request.method === "GET" || request.method === "HEAD") && (path === "/koy" || path === "/koy.html")) {
      const blocked = await koyGate(request, env, url);
      if (blocked) return blocked;
    }

    const pageMatch = path.match(/^\/share\/([a-f0-9]{32})$/i);
    if (pageMatch && (request.method === "GET" || request.method === "HEAD"))
      return serveWeatherSharePage(request, env, pageMatch[1], url);

    // Clean station-share URLs are real homepage routes. Keep the browser URL
    // as /enka, /eyupsultan or /sisli while serving the homepage document.
    const sharedStation = STATION_SHARE_ROUTES[path];
    if (sharedStation && (request.method === "GET" || request.method === "HEAD")) {
      const assetRequest = new Request(new URL("/", url), {
        method: request.method,
        headers: request.headers,
      });
      const asset = await env.ASSETS.fetch(assetRequest);
      if (!asset.ok) return asset;
      const headers = new Headers(asset.headers);
      headers.set("Content-Type", "text/html; charset=utf-8");
      headers.set("Cache-Control", "no-store, max-age=0");
      headers.set("CDN-Cache-Control", "no-store");
      return stripStrayLiteralNewlineText(
        decorateHome(new Response(request.method === "HEAD" ? null : asset.body, {
          status: 200,
          headers,
        }), env, url, request.method),
        "/"
      );
    }

    if (path.startsWith("/admin")) {
      if (!basicAuthOk(request, env)) return adminUnauthorized();

      // Serve the admin document directly from the asset binding. Do not let
      // the static-assets router issue directory/index redirects (307).
      // Keep the admin document at a root-level asset. Cloudflare's static
      // asset router treats /admin/* as a directory namespace and may emit
      // a canonical 307 even for /admin/index.html.
      const assetPath = path === "/admin" || path === "/admin/" || path === "/admin/index.html"
        ? "/admin-panel.html"
        : path;
      // The Cloudflare static asset binding applies its own canonical redirects
      // to paths beneath /admin. The HTML is bundled as /admin-panel.html, so
      // read the asset through a synthetic root-level request and return the
      // response under /admin without forwarding redirect metadata.
      if (path === "/admin" || path === "/admin/" || path === "/admin/index.html") {
        const response = await env.ASSETS.fetch(new Request("https://assets.internal/admin-panel.html", {
          method: "GET",
          headers: { "Accept": "text/html" }
        }));
        if (!response.ok) return new Response("Admin document unavailable", { status: 500 });
        const headers = new Headers(response.headers);
        headers.set("Content-Type", "text/html; charset=utf-8");
        headers.set("Cache-Control", "no-store, max-age=0");
        headers.delete("Location");
        return new Response(response.body, { status: 200, headers });
      }

      const response = await env.ASSETS.fetch(new Request(new URL(assetPath, url.origin), request));
      const headers = new Headers(response.headers);
      headers.set("Cache-Control", "no-store, max-age=0");
      headers.delete("Location");
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }

    if (path === "/api/analytics/event" && request.method === "POST") {
      const sessionId = await recordAnalyticsEvent(request, env);
      const headers = new Headers({
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store"
      });
      if (!request.headers.get("Cookie")?.match(/(?:^|;\s*)ih_session=/) && sessionId) {
        headers.append("Set-Cookie", "ih_session=" + encodeURIComponent(sessionId) + "; Max-Age=31536000; Path=/; SameSite=Lax; Secure");
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
    }

    if (path === "/api/air-quality" && (request.method === "GET" || request.method === "HEAD")) {
      return serveFmiSilamAirQuality();
    }

    if (path === "/api/admin/analytics") {
      if (!basicAuthOk(request, env)) return adminUnauthorized();
      return responseJson(await analyticsStats(env));
    }

    if (path === "/favicon.svg" || path === "/favicon.ico") {
      const asset = await env.ASSETS.fetch(new Request(new URL(path, url), request));
      if (!asset.ok) return asset;
      const headers = new Headers(asset.headers);
      headers.set("Content-Type", path === "/favicon.svg" ? "image/svg+xml; charset=utf-8" : "image/x-icon");
      headers.set("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
      return new Response(request.method === "HEAD" ? null : asset.body, { status: asset.status, headers });
    }

    if (path === "/__health") {
      const bindings = {
        istanbul: Boolean(env.ISTANBUL_GFS?.fetch),
        koy: Boolean(env.KOY_GFS?.fetch),
        stations: Boolean(env.STATIONS?.fetch),
      };

      async function probe(binding, targetPath) {
        const started = Date.now();
        if (!binding || typeof binding.fetch !== "function") {
          return { ok: false, status: 503, latency_ms: 0, error: "binding_missing" };
        }
        try {
          const response = await binding.fetch(internalRequest(request, targetPath));
          const body = await response.clone().json().catch(() => null);
          return {
            ok: response.ok,
            status: response.status,
            latency_ms: Date.now() - started,
            payload_ok: body?.ok === true,
            error: body?.error || null,
            latest_run_id_utc: body?.latest_run_id_utc || body?.station?.last_success_utc || null,
          };
        } catch (error) {
          return {
            ok: false,
            status: 503,
            latency_ms: Date.now() - started,
            error: String(error?.message || error),
          };
        }
      }

      async function probeWithFallback(binding, targetPath, fallbackBase) {
        const primary = await probe(binding, targetPath);
        if (primary.ok) return primary;
        const started = Date.now();
        try {
          const incoming = new URL(request.url);
          const direct = new URL(fallbackBase.replace(/\\\/$/, "") + targetPath);
          direct.search = incoming.search;
          const response = await fetch(new Request(direct, request), {
            cf: { cacheTtl: 0, cacheEverything: false },
          });
          const body = await response.clone().json().catch(() => null);
          return {
            ok: response.ok,
            status: response.status,
            latency_ms: Date.now() - started,
            payload_ok: body?.ok === true,
            error: body?.error || null,
            latest_run_id_utc: body?.latest_run_id_utc || body?.station?.last_success_utc || null,
            source: "direct-worker-fallback",
          };
        } catch (error) {
          return {
            ok: false,
            status: 503,
            latency_ms: Date.now() - started,
            payload_ok: false,
            error: String(error?.message || error),
            source: "direct-worker-fallback",
          };
        }
      }

      const [istanbul, stations] = await Promise.all([
        probeWithFallback(env.ISTANBUL_GFS, "/api/health", "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev"),
        probeWithFallback(env.STATIONS, "/api/health", "https://gfs-watch-stations.muhsin-ulusoy.workers.dev"),
      ]);
      const ok = istanbul.ok && stations.ok;

      return responseJson({
        ok,
        service: "gfs-watch-web",
        delivery: "Cloudflare Workers Static Assets",
        api_gateway: "Cloudflare Service Bindings",
        services: SERVICES,
        bindings,
        probes: { istanbul_gfs: istanbul, stations },
        archive_storage: env.LIVE_ARCHIVE ? "R2" : "Static Assets fallback",
        checked_at_utc: new Date().toISOString(),
      }, ok ? 200 : 503);
    }

    if (path === "/gfs/notification-latest") {
      // Ask the Istanbul service for its native D1 publication manifest first.
      // This also rebuilds the manifest from gfs_report_publications when the
      // mutable notifications/latest.json publication asset is missing.
      const nativeManifest = await callService(
        env.ISTANBUL_GFS,
        request,
        "/gfs/notification-latest",
        "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev"
      );
      if (nativeManifest.ok) return nativeManifest;

      // The latest manifest is mutable: D1 is authoritative so a delayed R2
      // archive sync can never overwrite a newer native Worker publication.
      const published = await fetchD1PublicationAsset(request, env, "notifications/latest.json");
      if (published) return published;
      const archived = await fetchArchiveObject(request, env, "/data/notifications/latest.json");
      if (archived) return archived;
      const assetUrl = new URL("/data/notifications/latest.json", url);
      const asset = await env.ASSETS.fetch(new Request(assetUrl, request));
      if (!asset.ok) {
        return responseJson({ ok: false, error: "Notification archive not published" }, 404);
      }
      const headers = new Headers(asset.headers);
      headers.set("Cache-Control", "no-store, max-age=0");
      headers.set("Access-Control-Allow-Origin", "*");
      return new Response(asset.body, { status: asset.status, headers });
    }

    // Immutable archives are served from R2 first. Mutable notification
    // manifests keep D1 first; all other stores are fallback layers.
    if (isArchivePath(path)) {
      const isMutableNotificationManifest = path === "/data/notifications/latest.json";
      const isLiveEcmwfLatest = path === "/data/ecmwf/latest.json";

      if (isMutableNotificationManifest) {
        const published = await fetchD1PublicationAsset(request, env, "notifications/latest.json");
        if (published) return published;
      }

      // ECMWF latest is a live model payload, not a static archive. The
      // Istanbul GFS service is authoritative because it refreshes directly
      // from the canonical MeteoPT ECMWF source and rejects partial cycles.
      // R2 remains the fallback for outage resilience.
      if (isLiveEcmwfLatest) {
        const published = await callService(
          env.ISTANBUL_GFS,
          request,          "/ecmwf/latest",
          "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev"
        );
        if (published) return published;
      }

      const archived = await fetchArchiveObject(request, env, path);
      if (archived) return archived;

      if (path.startsWith("/data/notifications/") && !isMutableNotificationManifest) {
        const published = await fetchD1PublicationAsset(request, env, path.slice("/data/".length));
        if (published) return published;
      }
      if (path.startsWith("/data/ecmwf/")) {
        const published = await fetchD1PublicationAsset(request, env, path.slice(1));
        if (published) return published;
      }
      if (path.startsWith("/koy-data/gfs/")) {
        const assetKey = path.slice("/koy-data/gfs/".length);
        const published = await callService(
          env.KOY_GFS,
          request,
          "/api/publication-asset/" + assetKey
        );
        if (published.ok) return published;
      }

      const isStaticAssetFallback = await env.ASSETS.fetch(new Request(new URL(path, url), request));
      if (isStaticAssetFallback.ok) {
        const headers = new Headers(isStaticAssetFallback.headers);
        headers.set("X-GFS-Archive-Source", "Static-Assets-Fallback");
        return new Response(isStaticAssetFallback.body, {
          status: isStaticAssetFallback.status,
          statusText: isStaticAssetFallback.statusText,
          headers,
        });
      }
      return isStaticAssetFallback;
    }

    // Direct, canonical D1 publication-asset routes used by the live homepage charts.
    // These must be Worker-first on the custom domain; otherwise Static Assets returns 404.
    if (path.startsWith("/gfs/publication-asset/")) {
      return callService(
        env.ISTANBUL_GFS,
        request,
        path,
        "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev"
      );
    }

    if (path.startsWith("/api/publication-asset/")) {
      return callKoyService(env.KOY_GFS, request, path);
    }

    // Link-preview image (WhatsApp, X…). Rendered by the GFS Worker; the site icon stands in if that fails.
    if (path === "/gfs/share-card.png") {
      const card = await callService(env.ISTANBUL_GFS, request, path, "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev");
      if (!card.ok) return Response.redirect("https://istanbulunhavasi.com/favicon-512x512.png", 302);
      const headers = new Headers(card.headers);
      headers.set("Cache-Control", "public, max-age=600");
      return new Response(card.body, { status: 200, headers });
    }

    if (path === "/gfs/latest" || path === "/api/latest" ||
        path === "/gfs/f72" || path === "/api/f72" ||
        path === "/ecmwf/latest" || path === "/api/ecmwf/latest" ||
        path === "/api/health" || path === "/gfs/verification" || path === "/ecmwf/verification" ||
        path === "/ai/verification" || path === "/ai/koy-verification" || path === "/ai/comparison.svg" ||
        path === "/gfs/comparison" || path === "/api/comparison" ||
        path === "/ecmwf/comparison" || path === "/api/ecmwf/comparison" ||
        path === "/api/bulletin") {
      const targetPath = path.startsWith("/gfs/") ? path : path;
      return callService(
        env.ISTANBUL_GFS,
        request,
        targetPath,
        "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev"
      );
    }

    if (path.startsWith("/api/koy-gfs/")) {
      const suffix = path.slice("/api/koy-gfs".length);
      return callKoyService(env.KOY_GFS, request, "/api" + suffix);
    }

    if (path === "/api/koy-gfs") {
      return callKoyService(env.KOY_GFS, request, "/api/health");
    }

    if (path === "/api/stations/health") {
      return callService(
        env.STATIONS,
        request,
        "/api/health",
        "https://gfs-watch-stations.muhsin-ulusoy.workers.dev"
      );
    }

    if (path === "/api/stations" || path.startsWith("/api/stations/")) {
      return callService(
        env.STATIONS,
        request,
        path,
        "https://gfs-watch-stations.muhsin-ulusoy.workers.dev"
      );
    }

    if (path.startsWith("/api/history/")) {
      return callService(
        env.STATIONS,
        request,
        path,
        "https://gfs-watch-stations.muhsin-ulusoy.workers.dev"
      );
    }

    // Telegram ev botu webhook'u: Telegram workers.dev adını çözemediği için
    // istek sitenin kendi alan adından istasyon Worker'ına aktarılır.
    // Gizli başlık ve sohbet kontrolü istasyon Worker'ında yapılır.
    if (path === "/api/home-bot/telegram") {
      return callService(
        env.STATIONS,
        request,
        path,
        "https://gfs-watch-stations.muhsin-ulusoy.workers.dev"
      );
    }

    // Uydu ölçümü (ISTA): IGS İstanbul istasyonundan su buharı ve iyonosfer, istasyon Worker'ında.
    if (path === "/api/gnss/ista") {
      return callService(
        env.STATIONS,
        request,
        path,
        "https://gfs-watch-stations.muhsin-ulusoy.workers.dev"
      );
    }

    // Uydu testi (Sensör Köprüsü): telefonun ham GNSS ölçümü özeti istasyon Worker'ında.
    if (path === "/api/gnss/probe") {
      return callService(
        env.STATIONS,
        request,
        path,
        "https://gfs-watch-stations.muhsin-ulusoy.workers.dev"
      );
    }

    if (path.startsWith("/api/")) {
      return responseJson({ ok: false, error: "Unknown API route", path }, 404);
    }

    const assetResponse = await env.ASSETS.fetch(request);
    const contentType = assetResponse.headers.get("content-type") || "";
    if (contentType.toLowerCase().includes("text/html")) {
      const headers = new Headers(assetResponse.headers);
      headers.set("Cache-Control", "no-store, max-age=0");
      headers.set("CDN-Cache-Control", "no-store");
      const page = new Response(assetResponse.body, { status: assetResponse.status, statusText: assetResponse.statusText, headers });
      return stripStrayLiteralNewlineText(path === "/" ? decorateHome(page, env, url, request.method) : page, path);
    }
    return stripStrayLiteralNewlineText(assetResponse, path);
  },
};

export default worker;

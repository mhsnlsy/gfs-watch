import assert from "node:assert/strict";
import {
  homeSensorConfigured,
  homeStatusFromAge,
  parseHomeStatus,
  shouldPollNow,
  homeFlatPayload,
  tuyaSignature,
  windyFieldsFromBalkon
} from "../station-worker/src/home-sensor.js";

// Yapılandırma yoksa ev sensörü tamamen devre dışı kalır.
assert.equal(homeSensorConfigured({}), false);
assert.equal(homeSensorConfigured({ TUYA_CLIENT_ID: "a", TUYA_CLIENT_SECRET: "b" }), false);
assert.equal(homeSensorConfigured({ TUYA_CLIENT_ID: "a", TUYA_CLIENT_SECRET: "b", TUYA_DEVICE_ID: "c" }), true);

// Ölçekli değerler (spesifikasyondan): 234 / 10^1 = 23.4 °C
let r = parseHomeStatus(
  [{ code: "va_temperature", value: 234 }, { code: "va_humidity", value: 56 }, { code: "battery_percentage", value: 88 }],
  { va_temperature: 1, va_humidity: 0 }
);
assert.deepEqual(r, { temperature_c: 23.4, humidity_percent: 56, battery_percent: 88, battery_state: null });

// Novato sensörü pili yüzde değil battery_state (low/middle/high) olarak bildirir.
r = parseHomeStatus(
  [{ code: "va_temperature", value: 245 }, { code: "va_humidity", value: 41 }, { code: "battery_state", value: "low" }],
  { va_temperature: 1, va_humidity: 0 }
);
assert.equal(r.battery_state, "low");
assert.equal(r.battery_percent, null);
assert.equal(parseHomeStatus([{ code: "va_temperature", value: 245 }, { code: "va_humidity", value: 41 }, { code: "battery_state", value: "weird" }]).battery_state, null);

// Spesifikasyon yoksa varsayılan: sıcaklık /10, nem olduğu gibi.
r = parseHomeStatus([{ code: "va_temperature", value: -15 }, { code: "va_humidity", value: 71 }]);
assert.equal(r.temperature_c, -1.5);
assert.equal(r.humidity_percent, 71);
assert.equal(r.battery_percent, null);

// temp_current / humidity_value kodları ve metin batarya durumu.
r = parseHomeStatus(
  [{ code: "temp_current", value: 198 }, { code: "humidity_value", value: 480 }, { code: "battery_state_value", value: "middle" }],
  { temp_current: 1, humidity_value: 1 }
);
assert.equal(r.temperature_c, 19.8);
assert.equal(r.humidity_percent, 48);
assert.equal(r.battery_percent, null);

// Ölçek bilinmeyen ve nem 10 kat gelirse düzeltilir; makul aralık dışı reddedilir.
assert.equal(parseHomeStatus([{ code: "va_temperature", value: 200 }, { code: "va_humidity", value: 550 }]).humidity_percent, 55);
assert.throws(() => parseHomeStatus([{ code: "va_temperature", value: 9999 }, { code: "va_humidity", value: 50 }]), /sıcaklığı geçersiz/);
assert.throws(() => parseHomeStatus([{ code: "va_temperature", value: 200 }, { code: "va_humidity", value: 150 }], { va_humidity: 0 }), /nemi geçersiz/);
assert.throws(() => parseHomeStatus([{ code: "foo", value: 1 }]), /bulunamadı/);
// °F gösteren cihaz sessizce yanlış sayı üretmesin.
assert.throws(
  () => parseHomeStatus([{ code: "va_temperature", value: 700 }, { code: "va_humidity", value: 50 }, { code: "temp_unit_convert", value: "f" }]),
  /°F/
);

// Bayatlık: değişim yoksa en geç saatte bir bildirim gelir.
assert.equal(homeStatusFromAge(10, true), "live");
assert.equal(homeStatusFromAge(70, true), "live");
// Tuya damgası iki bildirimde bir ilerler: değer değişmezse 131 dk normaldir.
assert.equal(homeStatusFromAge(131, true), "live");
assert.equal(homeStatusFromAge(160, true), "stale");
assert.equal(homeStatusFromAge(5, false), "stale");
assert.equal(homeStatusFromAge(null, true), "unknown");

// Sorgu sıklığı: Worker cron'unun her çalışmasında (2 dakikada bir).
assert.equal(shouldPollNow(Date.parse("2026-12-06T10:10:00Z")), true);
assert.equal(shouldPollNow(Date.parse("2026-12-06T10:12:00Z")), true);
assert.equal(shouldPollNow(Date.parse("2026-12-06T20:59:00Z")), true);

// Balkon API -> Windy API v2: both the endpoint envelope and raw MGM source are supported.
{
  const now = Date.parse("2026-12-09T20:56:20.741Z");
  const fields = windyFieldsFromBalkon({
    status: "live",
    is_stale: false,
    observed_at_utc: "2026-12-09T20:53:00.000Z",
    companion_observed_at_utc: "2026-12-09T20:54:00.000Z",
    actual_station_pressure_hpa: 1014.4,
    station_pressure_hpa: 1014.4,
    wind_speed_10m_kmh: 2.52,
    wind_direction_degrees: 24,
    precipitation_1h_mm: 0
  }, now);
  assert.deepEqual(fields, {
    pressure_pa: 101440,
    wind_speed_ms: 0.7,
    wind_direction_degrees: 24,
    precipitation_1h_mm: 0,
    windy_ts: Math.floor(Date.parse("2026-12-09T20:54:00.000Z") / 1000),
    windy_source_observed_at_utc: "2026-12-09T20:54:00.000Z",
    windy_source_age_minutes: 2.3
  });
  assert.equal(windyFieldsFromBalkon({
    status: "stale", is_stale: true, observed_at_utc: "2026-12-09T20:54:00.000Z",
    pressure_hpa: 1014, wind_speed_10m_kmh: 10, precipitation_1h_mm: 1
  }, now), null);
  assert.equal(windyFieldsFromBalkon({
    status: "live", is_stale: false, observed_at_utc: "2026-12-09T20:00:00.000Z",
    pressure_hpa: 1014, wind_speed_10m_kmh: 10, precipitation_1h_mm: 1
  }, now), null);
  const apiEnvelope = windyFieldsFromBalkon({
    ok: true,
    station: {
      status: "live",
      is_stale: false,
      observed_at_utc: "2026-12-09T20:50:00.000Z",
      companion_observed_at_utc: "2026-12-09T20:54:00.000Z",
      pressure_hpa: 1014.4,
      wind_speed_kmh: 2.52,
      wind_direction_degrees: 24,
      precipitation_1h_mm: 0
    }
  }, now);
  assert.equal(apiEnvelope.pressure_pa, 101440);
  assert.equal(apiEnvelope.wind_speed_ms, 0.7);
  assert.equal(apiEnvelope.precipitation_1h_mm, 0);
  const northWind = windyFieldsFromBalkon({
    status: "live", is_stale: false,
    observed_at_utc: "2026-12-09T20:54:00.000Z",
    pressure_hpa: 1014.4, wind_speed_10m_kmh: 2.52,
    wind_direction_degrees: 360, precipitation_1h_mm: 0
  }, now);
  assert.equal(northWind.wind_direction_degrees, 0, "360° north must be sent as 0°");
  const slightlyFuture = windyFieldsFromBalkon({
    status: "live", is_stale: false,
    observed_at_utc: "2026-12-09T20:58:00.000Z",
    pressure_hpa: 1014.4, wind_speed_10m_kmh: 2.52,
    wind_direction_degrees: 24, precipitation_1h_mm: 0
  }, now);
  assert.equal(slightlyFuture.windy_ts, Math.floor(now / 1000));
}

// Homebridge düz çıktı.
assert.equal(homeFlatPayload({ has_data: false }), null);
assert.equal(homeFlatPayload(null), null);
const flat = homeFlatPayload({ has_data: true, temperature_c: 3.7, humidity_percent: 61, status: "live", observed_at_utc: "2026-12-07T07:42:23.471Z", wet_bulb_c: 0.4 });
assert.deepEqual(flat, { temperature: 3.7, humidity: 61, status: "live", observed_at_utc: "2026-12-07T07:42:23.471Z" });

// İmza: Tuya'nın belgelenmiş şemasıyla bağımsız hesaplanan değer.
import crypto from "node:crypto";
const empty = crypto.createHash("sha256").update("").digest("hex");
const t = "1700000000000";
const nonce = "n-1";
const expected = crypto
  .createHmac("sha256", "secret")
  .update("cid" + "tok" + t + nonce + ["GET", empty, "", "/v1.0/devices/abc"].join("\n"))
  .digest("hex")
  .toUpperCase();
assert.equal(
  await tuyaSignature({ clientId: "cid", secret: "secret", accessToken: "tok", t, nonce, method: "GET", pathWithQuery: "/v1.0/devices/abc" }),
  expected
);
const tokenExpected = crypto
  .createHmac("sha256", "secret")
  .update("cid" + t + nonce + ["GET", empty, "", "/v1.0/token?grant_type=1"].join("\n"))
  .digest("hex")
  .toUpperCase();
assert.equal(
  await tuyaSignature({ clientId: "cid", secret: "secret", t, nonce, method: "GET", pathWithQuery: "/v1.0/token?grant_type=1" }),
  tokenExpected
);

console.log("home sensor tests passed");

// wstatmap.com gönderimi (Wunderground protokolü)
{
  const { buildWstatmapUrl, wstatmapConfigured, dewPointC, pushToWstatmap } = await import("../station-worker/src/wstatmap.js");
  assert.equal(wstatmapConfigured({}), false);
  assert.equal(wstatmapConfigured({ WSTATMAP_KEY: "k" }), true);
  const url = new URL(buildWstatmapUrl({ WSTATMAP_KEY: "k" }, { temperature_c: 3.3, humidity_percent: 80 }));
  assert.equal(url.origin + url.pathname, "https://api.wstatmap.com/pws/wu-data.php");
  assert.equal(url.searchParams.get("ID"), "PWSTR891706");
  assert.equal(url.searchParams.get("PASSWORD"), "k");
  assert.equal(url.searchParams.get("action"), "updateraw");
  assert.equal(url.searchParams.get("dateutc"), "now");
  assert.equal(url.searchParams.get("tempf"), "37.9");
  assert.equal(url.searchParams.get("humidity"), "80");
  assert.ok(Math.abs(dewPointC(20, 50) - 9.3) < 0.1);
  // Yapılandırma yoksa ağa hiç çıkılmaz ve fırlatılmaz.
  assert.deepEqual(await pushToWstatmap({}, { temperature_c: 1, humidity_percent: 50 }), { ok: false, skipped: true });
  // Ağ hatası fırlatmaz.
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("ağ yok"); };
  const failed = await pushToWstatmap({ WSTATMAP_KEY: "k" }, { temperature_c: 1, humidity_percent: 50 });
  globalThis.fetch = realFetch;
  assert.equal(failed.ok, false);
}

// Windy PWS gönderimi (API v2)
{
  const { buildWindyUrl, windyConfigured, pushToWindy } = await import("../station-worker/src/windy.js");
  assert.equal(windyConfigured({}), false);
  assert.equal(windyConfigured({ WINDY_STATION_PASSWORD: "p" }), true);
  const url = new URL(buildWindyUrl({ WINDY_STATION_PASSWORD: "secret" }, {
    temperature_c: 3.3, humidity_percent: 80, pressure_pa: 101440,
    wind_speed_ms: 0.7, wind_direction_degrees: 24, precipitation_1h_mm: 0,
    windy_ts: 1765313640
  }));
  assert.equal(url.origin + url.pathname, "https://stations.windy.com/api/v2/observation/update");
  assert.equal(url.searchParams.get("id"), "ZYb7ydS");
  assert.equal(url.searchParams.has("time"), false);
  assert.equal(url.searchParams.get("ts"), "1765313640");
  assert.equal(url.searchParams.get("temp"), "3.3");
  assert.equal(url.searchParams.get("humidity"), "80");
  assert.equal(url.searchParams.has("rh"), false);
  assert.equal(url.searchParams.get("pressure"), "101440");
  assert.equal(url.searchParams.get("wind"), "0.7");
  assert.equal(url.searchParams.get("winddir"), "24");
  assert.equal(url.searchParams.get("precip"), "0");
  assert.ok(!url.toString().includes("secret"), "şifre URL'de olmamalı");
  assert.deepEqual(await pushToWindy({}, { temperature_c: 1, humidity_percent: 50 }), { ok: false, skipped: true });
  const realFetch = globalThis.fetch;
  let seen;
  globalThis.fetch = async (u, o) => { seen = o; return new Response("ok", { status: 200 }); };
  const good = await pushToWindy({ WINDY_STATION_PASSWORD: "secret" }, { temperature_c: 1, humidity_percent: 50 });
  assert.equal(good.ok, true);
  assert.equal(seen.headers.Authorization, "Bearer secret");
  globalThis.fetch = async () => { throw new Error("ağ yok"); };
  const failed = await pushToWindy({ WINDY_STATION_PASSWORD: "secret" }, { temperature_c: 1, humidity_percent: 50 });
  globalThis.fetch = realFetch;
  assert.equal(failed.ok, false);
  console.log("windy tests passed");
}

import assert from "node:assert/strict";
import {
  parsePhonePressurePayload, computeCalibration, phonePressureStatusFromAge, ingestPhonePressure,
  getPhonePressureCurrent, usablePhonePressure, CALIBRATION_MIN_PAIRS
} from "../station-worker/src/phone-barometer.js";
import { buildBalkonCurrent, buildBalkonHistory } from "../station-worker/src/balkon.js";
import { readFileSync } from "node:fs";

const now = Date.parse("2026-12-11T21:00:00.000Z");
const iso = ms => new Date(ms).toISOString();

// ---- Gövde doğrulama ----
let r = parsePhonePressurePayload({ pressure_hpa: 996.437, sample_count: 12 }, now);
assert.deepEqual(r.record, { observed_at_utc: iso(now), received_at_utc: iso(now), raw_hpa: 996.44, sample_count: 12 });
assert.equal(parsePhonePressurePayload({ pressure_hpa: "1001.2" }, now).record.sample_count, null);
for (const bad of [null, [], "x", {}, { pressure_hpa: 700 }, { pressure_hpa: 1200 }, { pressure_hpa: "abc" }, { pressure_hpa: null }]) {
  assert.ok(parsePhonePressurePayload(bad, now).error, "should reject " + JSON.stringify(bad));
}
assert.equal(parsePhonePressurePayload({ pressure_hpa: 990, observed_at_utc: iso(now - 20 * 60000) }, now).record.observed_at_utc, iso(now - 20 * 60000));
assert.equal(parsePhonePressurePayload({ pressure_hpa: 990, observed_at_utc: iso(now + 3600000) }, now).record.observed_at_utc, iso(now));
assert.equal(parsePhonePressurePayload({ pressure_hpa: 990, observed_at_utc: iso(now - 7 * 3600000) }, now).record.observed_at_utc, iso(now));

// ---- Ayar (kalibrasyon) ----
// Telefon ~150 m yükseklikte: ham basınç MGM deniz seviyesinden ~17,8 hPa düşük, üstüne ±0,1 gürültü.
const mgm = [];
const phone = [];
for (let i = 0; i < 12; i++) {
  const t = now - (12 - i) * 30 * 60000;
  const msl = 1012 + i * 0.2;
  mgm.push({ observed_at_utc: iso(t - 4 * 60000), pressure_hpa: msl });
  phone.push({ observed_at_utc: iso(t), raw_hpa: msl - 17.8 + (i % 2 ? 0.1 : -0.1) });
}
let cal = computeCalibration(phone, mgm);
assert.equal(cal.ok, true);
assert.equal(cal.pairs, 12);
assert.ok(Math.abs(cal.offset_hpa - 17.8) <= 0.11, "offset " + cal.offset_hpa);

// Yeterli eşleşme yoksa ayar yok
cal = computeCalibration(phone.slice(0, CALIBRATION_MIN_PAIRS - 1), mgm);
assert.equal(cal.ok, false);
assert.equal(cal.reason, "not_enough_pairs");
// 15 dakikadan uzak MGM ölçümleriyle eşleşme yapılmaz (MGM yalnızca saatlik, telefon başka dakikalarda)
const farMgm = phone.filter((_, i) => i % 2 === 0)
  .map(p => ({ observed_at_utc: iso(Date.parse(p.observed_at_utc) - 20 * 60000), pressure_hpa: 1012 }));
cal = computeCalibration(phone, farMgm);
assert.equal(cal.ok, false);
// Tek bir uç değer ortancayı bozmaz
cal = computeCalibration([...phone, { observed_at_utc: iso(now - 15 * 60000), raw_hpa: 950 }],
  [...mgm, { observed_at_utc: iso(now - 15 * 60000), pressure_hpa: 1014 }]);
assert.equal(cal.ok, true);
assert.ok(Math.abs(cal.offset_hpa - 17.8) <= 0.11);
// Tutarsız eşleşmeler (dağınık farklar) güvenilmez sayılır
cal = computeCalibration(phone.map((p, i) => ({ ...p, raw_hpa: p.raw_hpa + (i % 2 ? 6 : -6) })), mgm);
assert.equal(cal.ok, false);
assert.equal(cal.reason, "inconsistent");
// Akla yatkın olmayan fark (ör. birim hatası) reddedilir
cal = computeCalibration(phone.map(p => ({ ...p, raw_hpa: p.raw_hpa - 100 })), mgm);
assert.equal(cal.ok, false);
assert.equal(cal.reason, "implausible_offset");

assert.equal(phonePressureStatusFromAge(75), "live");
assert.equal(phonePressureStatusFromAge(75.1), "stale");
assert.equal(phonePressureStatusFromAge(null), "unknown");

// ---- Uç: sahte D1 ile kayıt ----
function fakeDb({ phoneRows = [], mgmRows = [] } = {}) {
  const inserted = [];
  return {
    inserted,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async all() {
              if (sql.includes("FROM phone_pressure_history")) return { results: phoneRows };
              if (sql.includes("FROM station_poll_history")) {
                assert.ok(sql.includes("station_key = 'eyupsultan'"));
                return { results: mgmRows };
              }
              throw new Error("unexpected " + sql);
            },
            async run() {
              assert.ok(sql.startsWith("INSERT OR IGNORE INTO phone_pressure_history"));
              inserted.push(args);
              return { meta: { changes: 1 } };
            }
          };
        },
        async first() {
          const last = inserted[inserted.length - 1];
          if (!last) return null;
          const [observed_at_utc, received_at_utc, raw_hpa, offset_hpa, msl_hpa, calibration_pairs] = last;
          return { observed_at_utc, received_at_utc, raw_hpa, offset_hpa, msl_hpa, calibration_pairs };
        }
      };
    }
  };
}
const req = (body, token = "sir") => new Request("https://x/api/pressure/ingest", {
  method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(body)
});

assert.equal((await ingestPhonePressure({ STATIONS_DB: fakeDb() }, req({ pressure_hpa: 995 }), now)).status, 404);
const db = fakeDb({ phoneRows: phone.slice(0, 11), mgmRows: mgm });
const env = { STATIONS_DB: db, INDOOR_INGEST_TOKEN: "sir" };
assert.equal((await ingestPhonePressure(env, req({ pressure_hpa: 995 }, "yanlis"), now)).status, 401);
assert.equal((await ingestPhonePressure(env, req({ pressure_hpa: 5 }), now)).status, 400);
const ok = await ingestPhonePressure(env, req({ pressure_hpa: 996.4, observed_at_utc: iso(now) }), now);
assert.equal(ok.status, 200);
assert.equal(ok.body.calibration.ok, true);
assert.ok(Math.abs(ok.body.stored.msl_hpa - 1014.2) <= 0.15, "msl " + ok.body.stored.msl_hpa);
assert.equal(db.inserted.length, 1);

// İlk günlerde ayar yoksa msl NULL saklanır ve Balkon MGM'de kalır
const fresh = fakeDb();
const first = await ingestPhonePressure({ STATIONS_DB: fresh, INDOOR_INGEST_TOKEN: "sir" }, req({ pressure_hpa: 996.4 }), now);
assert.equal(first.status, 200);
assert.equal(first.body.stored.msl_hpa, null);
const freshCurrent = await getPhonePressureCurrent({ STATIONS_DB: fresh, INDOOR_INGEST_TOKEN: "sir" }, now);
assert.equal(freshCurrent.calibrated, false);
assert.equal(usablePhonePressure(freshCurrent), null);

const current = await getPhonePressureCurrent(env, now + 10 * 60000);
assert.equal(current.status, "live");
assert.equal(current.calibrated, true);
assert.equal(usablePhonePressure(current), current.msl_hpa);
assert.equal(usablePhonePressure({ ...current, status: "stale" }), null);

// ---- Balkon ----
const feelsLike = (t, h, w) => (t === null ? null : Math.round((t - (w || 0) * 0.1) * 10) / 10);
const eyup = {
  station_id: "18101", observed_at_utc: iso(now - 5 * 60000), status: "live", temperature_2m_c: 9, humidity_percent: 80,
  wind_speed_10m_kmh: 10, pressure_hpa: 1014.0, station_pressure_hpa: 1014.0, actual_station_pressure_hpa: 1014.0, precipitation_1h_mm: 0
};
const home = { configured: true, has_data: true, status: "live", observed_at_utc: iso(now - 8 * 60000), age_minutes: 8,
  temperature_c: 8.4, humidity_percent: 77, wet_bulb_c: 6.9 };

let balkon = buildBalkonCurrent(eyup, home, { feelsLike, phonePressure: current });
assert.equal(balkon.pressure_source, "phone");
assert.equal(balkon.actual_station_pressure_hpa, Math.round(current.msl_hpa * 10) / 10);
assert.equal(balkon.station_pressure_hpa, balkon.actual_station_pressure_hpa);
assert.equal(balkon.pressure_hpa, balkon.actual_station_pressure_hpa);
assert.equal(balkon.mgm_pressure_hpa, 1014.0);
assert.ok(balkon.source.includes("Telefon barometresi"));
// Sıcaklık/nem/rüzgâr/yağış değişmez
assert.equal(balkon.temperature_2m_c, 8.4);
assert.equal(balkon.wind_speed_10m_kmh, 10);
assert.equal(balkon.precipitation_1h_mm, 0);

// Telefon yok, eski ya da ayarsızsa MGM basıncı aynen kalır
for (const phonePressure of [null, { ...current, status: "stale" }, freshCurrent, { has_data: false }]) {
  balkon = buildBalkonCurrent(eyup, home, { feelsLike, phonePressure });
  assert.equal(balkon.pressure_source, "mgm");
  assert.equal(balkon.actual_station_pressure_hpa, 1014.0);
  assert.equal(balkon.pressure_hpa, 1014.0);
  assert.ok(!balkon.source.includes("Telefon"));
}
assert.equal(eyup.actual_station_pressure_hpa, 1014.0);

// Geçmiş: telefon ölçümü 75 dakikaya kadar taşınır, sonrasında MGM basıncı kalır
const eyupRows = [
  { observed_at_utc: iso(now - 180 * 60000), pressure_hpa: 1013 },
  { observed_at_utc: iso(now - 60 * 60000), pressure_hpa: 1013.5 },
  { observed_at_utc: iso(now - 10 * 60000), pressure_hpa: 1014 }
];
const hist = buildBalkonHistory(eyupRows, [], { feelsLike, pressureSamples: [
  { observed_at_utc: iso(now - 100 * 60000), msl_hpa: 1013.7 },
  { observed_at_utc: iso(now - 300 * 60000), msl_hpa: null }
] });
assert.equal(hist[0].pressure_hpa, 1013);      // telefon ölçümünden önce
assert.equal(hist[0].pressure_source, undefined);
assert.equal(hist[1].pressure_hpa, 1013.7);    // 40 dk önceki telefon ölçümü
assert.equal(hist[1].pressure_source, "phone");
assert.equal(hist[2].pressure_hpa, 1014);      // 90 dk: taşıma süresi doldu
// pressureSamples verilmezse eski davranış aynen sürer
assert.equal(buildBalkonHistory(eyupRows, [], { feelsLike })[1].pressure_hpa, 1013.5);


// ---- Site: Balkon kartı basınç kaynağını kaybetmemeli ----
{
  const src = readFileSync(new URL("../site/home-app.js", import.meta.url), "utf8");
  const start = src.indexOf("function workerStationToPageStation(row)");
  assert.ok(start > 0, "workerStationToPageStation bulunamadı");
  let depth = 0, end = -1;
  for (let i = src.indexOf("{", start); i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) { end = i + 1; break; }
  }
  const toPage = new Function(src.slice(start, end) + "; return workerStationToPageStation;")();
  const page = toPage({ station_id: "BALKON-NOVATO-SHT40", pressure_hpa: 1000.1, pressure_source: "phone",
    pressure_source_label: "Telefon barometresi", mgm_pressure_hpa: 999.9, phone_pressure_age_minutes: 12 });
  assert.equal(page.pressure_source, "phone");
  assert.equal(page.actual_station_pressure_hpa, 1000.1);
  assert.equal(page.mgm_pressure_hpa, 999.9);
  assert.equal(toPage({ phone_pressure_raw_hpa: 997.13, pressure_source: "phone" }).phone_pressure_raw_hpa, 997.13);
  assert.match(src, /"Telefon: "\+fmt\(phoneRaw,1\)/);
  assert.equal(toPage({ station_id: "18101", pressure_hpa: 1000 }).pressure_source, null);
}

console.log("phone pressure tests passed");

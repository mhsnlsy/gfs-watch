-- Preserve every successful two-minute station poll, even when the upstream
-- station repeats the same source observation timestamp between polls.
CREATE TABLE IF NOT EXISTS station_poll_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  station_key TEXT NOT NULL,
  station_id TEXT NOT NULL,
  station_name TEXT NOT NULL,
  observed_at_utc TEXT,
  fetched_at_utc TEXT NOT NULL,
  temperature_c REAL,
  humidity_percent REAL,
  pressure_hpa REAL,
  wind_speed_kmh REAL,
  wind_direction REAL,
  rain_1h_mm REAL,
  rain_10m_mm REAL,
  rain_6h_mm REAL,
  rain_12h_mm REAL,
  rain_24h_mm REAL,
  rain_00_now_mm REAL,
  feels_like_c REAL,
  is_stale INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_station_poll_history_key_fetched
  ON station_poll_history(station_key, fetched_at_utc);

CREATE INDEX IF NOT EXISTS idx_station_poll_history_fetched
  ON station_poll_history(fetched_at_utc);

-- Seed the new append-only archive with all preserved observations. Runtime
-- polling appends a fresh row for every successful two-minute collection.
INSERT INTO station_poll_history (
  station_key, station_id, station_name, observed_at_utc, fetched_at_utc,
  temperature_c, humidity_percent, pressure_hpa, wind_speed_kmh, wind_direction,
  rain_1h_mm, rain_10m_mm, rain_6h_mm, rain_12h_mm, rain_24h_mm, rain_00_now_mm,
  feels_like_c, is_stale
)
SELECT
  station_key, COALESCE(station_id, station_key), COALESCE(station_name, station_key),
  observed_at_utc, fetched_at_utc,
  temperature_c, humidity_percent, pressure_hpa, wind_speed_kmh, wind_direction,
  rain_1h_mm, rain_10m_mm, rain_6h_mm, rain_12h_mm, rain_24h_mm, rain_00_now_mm,
  feels_like_c,
  COALESCE(CAST(json_extract(payload_json, '$.is_stale') AS INTEGER), 0)
FROM station_history
WHERE fetched_at_utc IS NOT NULL;

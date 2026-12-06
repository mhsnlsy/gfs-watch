-- Başarısız toplama denemelerinin kalıcı günlüğü. station_collection_diagnostics yalnızca
-- son hatayı tuttuğu için geçmiş boşlukların nedeni sonradan görülemiyordu.
CREATE TABLE IF NOT EXISTS station_collection_failures (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  station_key TEXT NOT NULL,
  attempted_at_utc TEXT NOT NULL,
  trigger_source TEXT,
  error TEXT,
  duration_ms INTEGER
);
CREATE INDEX IF NOT EXISTS idx_station_collection_failures_time
  ON station_collection_failures (attempted_at_utc);

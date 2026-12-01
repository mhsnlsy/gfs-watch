-- Immutable month-end summaries for the actual MGM station observations.
-- Each station/month pair is written once and read directly by historical climate views.
CREATE TABLE IF NOT EXISTS station_monthly_climate_snapshots (
  station_key TEXT NOT NULL,
  year INTEGER NOT NULL,
  month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  period_end_local TEXT NOT NULL,
  captured_at_utc TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  PRIMARY KEY (station_key, year, month)
);

CREATE INDEX IF NOT EXISTS idx_station_monthly_climate_snapshots_period
  ON station_monthly_climate_snapshots(year DESC, month DESC, station_key);

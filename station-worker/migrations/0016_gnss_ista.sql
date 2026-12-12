-- Uydu ölçümü (ISTA): IGS İstanbul istasyonundan 15 dakikalık ZTD ve VTEC.
CREATE TABLE IF NOT EXISTS gnss_ista (
  slot_utc TEXT PRIMARY KEY,
  ztd_m REAL,
  ztd_sigma_m REAL,
  ztd_quality TEXT,
  vtec_tecu REAL,
  vtec_quality TEXT,
  updated_at_utc TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gnss_ista_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  received_at_utc TEXT NOT NULL,
  quality TEXT NOT NULL,
  orbit_source TEXT,
  point_count INTEGER NOT NULL,
  meta_json TEXT
);

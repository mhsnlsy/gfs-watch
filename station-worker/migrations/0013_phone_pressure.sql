-- Telefon barometresi (evdeki Android telefon, İç Sensör uygulamasıyla ~30 dakikada bir gelir).
-- raw_hpa: telefonun kendi yüksekliğindeki ham basınç. offset_hpa: o anki MGM Eyüpsultan'a göre ayar farkı.
-- msl_hpa: deniz seviyesi basıncı (raw + offset); ayar henüz yoksa NULL ve Balkon MGM basıncını kullanır.
CREATE TABLE IF NOT EXISTS phone_pressure_history (
  observed_at_utc TEXT PRIMARY KEY,
  received_at_utc TEXT NOT NULL,
  raw_hpa REAL NOT NULL,
  offset_hpa REAL,
  msl_hpa REAL,
  calibration_pairs INTEGER,
  sample_count INTEGER
);

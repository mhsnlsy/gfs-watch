-- Uydu testi (Sensör Köprüsü 1.5.0+): telefonun ham GNSS ölçümlerinden çıkan özet.
-- Ham ölçümler saklanmaz; yalnızca özet JSON ve kısa karar alanları. Son 50 test tutulur.
CREATE TABLE IF NOT EXISTS gnss_probe (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  received_at_utc TEXT NOT NULL,
  device_model TEXT,
  app_version TEXT,
  payload_json TEXT NOT NULL
);

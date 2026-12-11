-- İç mekân sensörü (Xiaomi LYWSD03MMC, Android telefon köprüsüyle ~30 dakikada bir gelir).
-- Tuya "ev istasyonu" tablolarından (home_sensor_*) ve MGM/ENKA tablolarından bağımsızdır.
-- Gözlem zamanı PRIMARY KEY: aynı ölçüm iki kez gönderilirse çift satır oluşmaz.
CREATE TABLE IF NOT EXISTS indoor_sensor_history (
  observed_at_utc TEXT PRIMARY KEY,
  received_at_utc TEXT NOT NULL,
  temperature_c REAL NOT NULL,
  humidity_percent REAL NOT NULL,
  battery_percent REAL,
  battery_mv INTEGER
);

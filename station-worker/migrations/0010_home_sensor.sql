-- Ev istasyonu (Tuya/Smart Life sıcaklık-nem sensörü). MGM/ENKA tablolarından bağımsızdır.
-- Sensör değişim olunca (0,5 °C / %5) en geç saatte bir bildirir; gözlem zamanı PRIMARY KEY
-- olduğu için aynı bildirim tekrar sorgulansa da çift satır oluşmaz.
CREATE TABLE IF NOT EXISTS home_sensor_history (
  observed_at_utc TEXT PRIMARY KEY,
  fetched_at_utc TEXT NOT NULL,
  temperature_c REAL NOT NULL,
  humidity_percent REAL NOT NULL,
  battery_percent REAL
);

-- Erişim jetonu, ölçek bilgisi ve son durum/hata gibi küçük anahtar-değer kayıtları.
CREATE TABLE IF NOT EXISTS home_sensor_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);

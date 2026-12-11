-- Telegram ev botu: evdeki telefonun son sinyali (şarj, pil) ve bekleyen fotoğraf isteği.
-- Anahtar/değer tablosu; satırlar: "heartbeat", "photo_request". Fotoğraflar saklanmaz.
CREATE TABLE IF NOT EXISTS home_bot_state (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);

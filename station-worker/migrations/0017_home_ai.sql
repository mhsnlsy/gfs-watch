-- Evin yerel yapay zekâsı: Telegram'dan gelen sorular, evdeki telefonun (Sensör Köprüsü) işlemesi için kuyruğa yazılır.
-- Telefon /api/home-ai/next ile işi alır, /api/home-ai/result ile cevabı gönderir. Kayıtlar 14 gün tutulur
-- (yanıtlanan cevaptan sohbeti sürdürmek için). Telefonun yapay zekâ sinyali home_bot_state'te "ai_heartbeat" satırıdır.
CREATE TABLE IF NOT EXISTS home_ai_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,                 -- ask | spanish
  status TEXT NOT NULL,               -- pending | running | done | failed | expired
  created_at_utc TEXT NOT NULL,
  claimed_at_utc TEXT,
  finished_at_utc TEXT,
  thread_id INTEGER,
  user_message_id INTEGER,
  placeholder_message_id INTEGER,
  answer_message_id INTEGER,
  request_json TEXT NOT NULL,
  result_text TEXT,
  error TEXT,
  stats_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_home_ai_jobs_status ON home_ai_jobs (status, id);
CREATE INDEX IF NOT EXISTS idx_home_ai_jobs_answer ON home_ai_jobs (answer_message_id);

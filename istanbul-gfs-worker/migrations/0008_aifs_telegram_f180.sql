CREATE TABLE IF NOT EXISTS ai_report_publications (
  run_id_utc TEXT PRIMARY KEY,
  svg_asset_key TEXT NOT NULL,
  png_asset_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_until_utc TEXT,
  telegram_message_id TEXT,
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL,
  sent_at_utc TEXT,
  last_error TEXT
);

CREATE INDEX IF NOT EXISTS idx_ai_report_publications_pending
  ON ai_report_publications(status, created_at_utc);

CREATE INDEX IF NOT EXISTS idx_ai_report_publications_lease
  ON ai_report_publications(status, lease_until_utc);

-- Stop retrying unsent legacy GFS Telegram reports; the AIFS F180 queue is now authoritative.
UPDATE gfs_report_publications
SET status = 'archived',
    last_error = 'GFS Telegram image delivery replaced by AIFS F180 comparison'
WHERE status IN ('pending', 'partial', 'sending')
  AND sent_at_utc IS NULL;

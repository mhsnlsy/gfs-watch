CREATE TABLE IF NOT EXISTS scheduled_push_notifications (
  notification_id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('sending', 'sent', 'failed')),
  updated_at_utc TEXT NOT NULL,
  sent_at_utc TEXT,
  delivered_count INTEGER NOT NULL DEFAULT 0,
  error TEXT
);

CREATE INDEX IF NOT EXISTS idx_scheduled_push_notifications_status
  ON scheduled_push_notifications(status, updated_at_utc);

CREATE TABLE IF NOT EXISTS radar_watchdog (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  fail_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  open_keys TEXT NOT NULL DEFAULT '',
  notified_keys TEXT NOT NULL DEFAULT '',
  since_ts INTEGER NOT NULL DEFAULT 0,
  last_notify_ts INTEGER NOT NULL DEFAULT 0,
  last_send_status INTEGER NOT NULL DEFAULT 0,
  last_send_error TEXT NOT NULL DEFAULT '',
  checked_at INTEGER NOT NULL DEFAULT 0
);

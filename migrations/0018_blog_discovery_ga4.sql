-- One aggregate per completed 28-day reporting window. Missing data stays NULL.
CREATE TABLE IF NOT EXISTS blog_discovery_ga4 (
  report_end TEXT PRIMARY KEY,
  report_start TEXT NOT NULL,
  checked_at TEXT NOT NULL,
  state TEXT NOT NULL,
  sessions INTEGER,
  key_events REAL,
  limited INTEGER NOT NULL DEFAULT 0,
  property_id TEXT,
  stream_id TEXT
);

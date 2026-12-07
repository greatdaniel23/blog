CREATE TABLE IF NOT EXISTS content_board_actions (
  request_id TEXT PRIMARY KEY,
  work_item_id INTEGER NOT NULL REFERENCES content_work_items(id),
  expected_version INTEGER NOT NULL,
  actor TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  action TEXT NOT NULL CHECK(action IN ('recheck','consolidate','adopted','resume','discard')),
  reason TEXT NOT NULL,
  target_id INTEGER REFERENCES content_work_items(id),
  revision_id INTEGER REFERENCES content_work_items(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS content_board_actions_revision
  ON content_board_actions(revision_id, created_at);

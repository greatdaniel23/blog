CREATE TABLE IF NOT EXISTS content_board_resolutions (
  request_id TEXT PRIMARY KEY REFERENCES content_board_actions(request_id),
  blocker_code TEXT,
  problem TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','needs_input','awaiting_revision','verified','cancelled')),
  input_json TEXT,
  evidence_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS content_board_actions_item
  ON content_board_actions(work_item_id, created_at);

CREATE TABLE IF NOT EXISTS content_daniel_rewrites (
  id TEXT PRIMARY KEY,
  work_item_id INTEGER NOT NULL REFERENCES content_work_items(id),
  post_id INTEGER NOT NULL REFERENCES posts(id),
  source_version INTEGER NOT NULL,
  source_hash TEXT NOT NULL,
  context TEXT NOT NULL,
  requested_links TEXT NOT NULL,
  added_links TEXT NOT NULL,
  preserved_links INTEGER NOT NULL,
  revised_content TEXT NOT NULL,
  experience_excerpt TEXT NOT NULL,
  result_hash TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  applied_by TEXT,
  applied_at TEXT,
  qc_status TEXT CHECK(qc_status IN ('pending','pass','fail')),
  last_qc_attempt TEXT,
  CHECK(source_hash<>result_hash)
);
CREATE INDEX IF NOT EXISTS daniel_rewrite_source ON content_daniel_rewrites(work_item_id,source_hash,source_version);
CREATE INDEX IF NOT EXISTS daniel_rewrite_result ON content_daniel_rewrites(work_item_id,result_hash) WHERE applied_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS daniel_rewrite_qc ON content_daniel_rewrites(last_qc_attempt,applied_at) WHERE qc_status='pending';

-- The reviewed experience travels in the rewritten body and its translation.
-- Keep the separate public note only for approvals made under the previous workflow.
DROP TRIGGER IF EXISTS content_daniel_experience_publish;
CREATE TRIGGER IF NOT EXISTS content_daniel_experience_publish AFTER UPDATE OF stage ON content_work_items
WHEN OLD.stage='READY_TO_PUBLISH' AND NEW.stage='PUBLISHED' AND NEW.last_action='publish_twins'
BEGIN
  SELECT CASE WHEN EXISTS(SELECT 1 FROM content_daniel_experiences WHERE work_item_id=NEW.id)
    AND NOT EXISTS(SELECT 1 FROM content_daniel_experiences e WHERE e.work_item_id=NEW.id
      AND e.source_version=(SELECT MAX(source_version) FROM content_daniel_experiences WHERE work_item_id=NEW.id)
      AND e.source_hash=NEW.id_content_hash AND e.source_post_id=NEW.id_post_id)
    THEN RAISE(ABORT,'DANIEL_EXPERIENCE_SOURCE_CHANGED') END;
  DELETE FROM post_daniel_experiences WHERE post_id IN (NEW.id_post_id,NEW.en_post_id);
  INSERT INTO post_daniel_experiences(post_id,experience_id)
    SELECT p.id,e.id FROM posts p JOIN content_daniel_experiences e ON e.work_item_id=NEW.id
    JOIN content_audit_events a ON a.request_id=e.request_id AND a.work_item_id=e.work_item_id
      AND a.event_type='daniel_approve' AND a.actor_id=e.recorded_by
    WHERE p.id IN (NEW.id_post_id,NEW.en_post_id) AND p.is_published=1
      AND e.source_hash=NEW.id_content_hash AND e.source_post_id=NEW.id_post_id
      AND e.source_version=(SELECT MAX(source_version) FROM content_daniel_experiences WHERE work_item_id=NEW.id)
      AND NOT EXISTS (SELECT 1 FROM content_daniel_rewrites r WHERE r.work_item_id=e.work_item_id
        AND r.result_hash=e.source_hash AND r.applied_at IS NOT NULL);
END;

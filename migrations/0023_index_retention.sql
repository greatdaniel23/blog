CREATE TABLE IF NOT EXISTS blog_retention_policy (
  id INTEGER PRIMARY KEY CHECK(id=1),
  daily_limit INTEGER NOT NULL DEFAULT 1 CHECK(daily_limit>=1),
  normal_hours INTEGER NOT NULL DEFAULT 48 CHECK(normal_hours BETWEEN 6 AND 168),
  required_days INTEGER NOT NULL DEFAULT 3 CHECK(required_days BETWEEN 1 AND 14),
  level_since INTEGER NOT NULL DEFAULT (unixepoch()),
  last_raise_day TEXT,
  evaluated_at INTEGER,
  reason TEXT NOT NULL DEFAULT 'collecting',
  healthy_days INTEGER NOT NULL DEFAULT 0,
  overdue_urls INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO blog_retention_policy(id) VALUES(1);

CREATE TABLE IF NOT EXISTS blog_retention_sync (
  id INTEGER PRIMARY KEY CHECK(id=1),
  owner TEXT, lease_until INTEGER, retry_at INTEGER,
  status TEXT NOT NULL DEFAULT 'waiting', property TEXT, last_attempt INTEGER, last_success INTEGER,
  probe_slug TEXT, probe_result TEXT, probe_at INTEGER
);
INSERT OR IGNORE INTO blog_retention_sync(id) VALUES(1);

CREATE TABLE IF NOT EXISTS blog_retention_releases (
  story_id INTEGER PRIMARY KEY,
  work_item_id INTEGER,
  published_at INTEGER NOT NULL,
  local_day TEXT NOT NULL,
  level INTEGER NOT NULL,
  eligible INTEGER NOT NULL DEFAULT 1 CHECK(eligible IN (0,1))
);
CREATE INDEX IF NOT EXISTS blog_retention_release_day ON blog_retention_releases(local_day,level);
CREATE TABLE IF NOT EXISTS blog_retention_urls (
  post_id INTEGER PRIMARY KEY,
  story_id INTEGER NOT NULL REFERENCES blog_retention_releases(story_id),
  slug TEXT NOT NULL,
  first_indexed INTEGER, last_negative INTEGER, last_checked INTEGER,
  result TEXT, next_check INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS blog_retention_due ON blog_retention_urls(next_check) WHERE first_indexed IS NULL;
CREATE INDEX IF NOT EXISTS blog_retention_story_urls ON blog_retention_urls(story_id);

-- Import only witnessed releases, once per story. They count against today's capacity if
-- applicable. Historic URLs have no prospective inspection timestamps for measuring latency.
INSERT OR IGNORE INTO blog_retention_releases(story_id,work_item_id,published_at,local_day,level,eligible)
SELECT w.id_post_id,min(w.id),min(unixepoch(a.created_at)),
       date(min(unixepoch(a.created_at)),'unixepoch','+8 hours'),0,0
FROM content_audit_events a JOIN content_work_items w ON w.id=a.work_item_id
WHERE a.event_type='publish_twins' AND a.to_stage='PUBLISHED' AND w.id_post_id IS NOT NULL
  AND unixepoch(a.created_at) IS NOT NULL
GROUP BY w.id_post_id;

CREATE VIEW IF NOT EXISTS blog_retention_ready_posts AS
SELECT w.id AS work_item_id,w.id_post_id AS story_id,w.id_post_id AS post_id FROM content_work_items w
WHERE w.stage='READY_TO_PUBLISH' AND w.id_post_id IS NOT NULL
UNION ALL
SELECT w.id,w.id_post_id,w.en_post_id FROM content_work_items w
WHERE w.stage='READY_TO_PUBLISH' AND w.id_post_id IS NOT NULL AND w.en_post_id IS NOT NULL;

CREATE TRIGGER IF NOT EXISTS blog_retention_capacity BEFORE INSERT ON blog_retention_releases
WHEN NEW.level>0 AND NOT EXISTS(SELECT 1 FROM blog_retention_releases WHERE story_id=NEW.story_id)
  AND (SELECT count(*) FROM blog_retention_releases WHERE local_day=NEW.local_day)>=(SELECT daily_limit FROM blog_retention_policy WHERE id=1)
BEGIN SELECT RAISE(ABORT,'BLOG_RETENTION_DAILY_LIMIT'); END;

-- D1 serializes the slot claim and publication. The second language shares the first slot.
CREATE TRIGGER IF NOT EXISTS blog_retention_observe_release AFTER UPDATE OF is_published ON posts
WHEN OLD.is_published=0 AND NEW.is_published=1
BEGIN
  INSERT OR IGNORE INTO blog_retention_releases(story_id,work_item_id,published_at,local_day,level)
  SELECT coalesce(w.story_id,NEW.id),w.work_item_id,unixepoch(),date('now','+8 hours'),p.daily_limit
  FROM blog_retention_policy p LEFT JOIN blog_retention_ready_posts w ON w.post_id=NEW.id
  WHERE p.id=1 ORDER BY w.work_item_id DESC LIMIT 1;
  INSERT OR IGNORE INTO blog_retention_urls(post_id,story_id,slug)
  SELECT NEW.id,r.story_id,NEW.slug FROM blog_retention_releases r
  WHERE r.eligible=1 AND r.story_id=coalesce((SELECT story_id FROM blog_retention_ready_posts WHERE post_id=NEW.id ORDER BY work_item_id DESC LIMIT 1),NEW.id);
END;

CREATE TRIGGER IF NOT EXISTS blog_retention_changed_url AFTER UPDATE OF slug,is_published ON posts
WHEN (OLD.slug IS NOT NEW.slug OR (OLD.is_published=1 AND NEW.is_published=0))
BEGIN
  UPDATE blog_retention_releases SET eligible=0 WHERE story_id=(SELECT story_id FROM blog_retention_urls WHERE post_id=NEW.id);
END;

CREATE TABLE IF NOT EXISTS blog_retention_queue (
  request_id TEXT PRIMARY KEY,
  work_item_id INTEGER NOT NULL REFERENCES content_work_items(id),
  expected_version INTEGER NOT NULL,
  id_post_id INTEGER NOT NULL, en_post_id INTEGER NOT NULL, id_hash TEXT NOT NULL, en_hash TEXT NOT NULL,
  id_slug TEXT NOT NULL, en_slug TEXT NOT NULL, id_hero TEXT, en_hero TEXT,
  approved_by TEXT NOT NULL, reason TEXT, evidence_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','released','needs_review')),
  note TEXT, retry_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE UNIQUE INDEX IF NOT EXISTS blog_retention_one_pending ON blog_retention_queue(work_item_id) WHERE status='pending';
CREATE INDEX IF NOT EXISTS blog_retention_queue_due ON blog_retention_queue(status,retry_at,created_at);
CREATE TRIGGER IF NOT EXISTS blog_retention_stale_request AFTER UPDATE OF stage,version ON content_work_items
WHEN NEW.stage IS NOT OLD.stage OR NEW.version IS NOT OLD.version
BEGIN
  UPDATE blog_retention_queue SET status='needs_review',note='Versi atau tahap kartu berubah. Periksa kembali sebelum menjadwalkan.'
  WHERE work_item_id=NEW.id AND status='pending' AND (NEW.last_request_id IS NOT request_id OR NEW.stage<>'PUBLISHED');
END;

CREATE TABLE IF NOT EXISTS blog_retention_draft_slots (
  local_day TEXT NOT NULL, slot INTEGER NOT NULL, daily_limit INTEGER NOT NULL,
  PRIMARY KEY(local_day,slot)
);

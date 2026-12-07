-- The blog author is a person. The agency remains a separate publisher entity.
INSERT INTO authors(name,website)
SELECT 'Daniel Santoso','https://alphadigitalagency.id/daniel-santoso'
WHERE NOT EXISTS (SELECT 1 FROM authors WHERE name='Daniel Santoso');

CREATE VIEW IF NOT EXISTS blog_daniel_byline_candidates AS
SELECT p.id, d.id AS daniel_id FROM posts p
LEFT JOIN authors a ON a.id=p.author_id
JOIN authors d ON d.id=(SELECT MIN(id) FROM authors WHERE name='Daniel Santoso')
WHERE (p.author IS NOT 'Daniel Santoso' OR p.author_id IS NOT d.id)
  AND (a.id IS NULL OR lower(trim(a.name)) IN ('alpha digital agency','daniel santoso'))
  AND lower(trim(coalesce(p.author,''))) IN (
    '','alpha digital agency','alpha digital agent','alpha digital editorial',
    'alpha digital translator','hotel editorial team','daniel santoso'
  );

UPDATE posts SET author='Daniel Santoso',author_id=(SELECT MIN(id) FROM authors WHERE name='Daniel Santoso')
WHERE id IN (SELECT id FROM blog_daniel_byline_candidates);

CREATE TRIGGER IF NOT EXISTS blog_daniel_byline_insert AFTER INSERT ON posts
WHEN EXISTS(SELECT 1 FROM blog_daniel_byline_candidates WHERE id=NEW.id)
BEGIN
  UPDATE posts SET author='Daniel Santoso',author_id=(SELECT daniel_id FROM blog_daniel_byline_candidates WHERE id=NEW.id) WHERE id=NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS blog_daniel_byline_update AFTER UPDATE OF author,author_id ON posts
WHEN EXISTS(SELECT 1 FROM blog_daniel_byline_candidates WHERE id=NEW.id)
BEGIN
  UPDATE posts SET author='Daniel Santoso',author_id=(SELECT daniel_id FROM blog_daniel_byline_candidates WHERE id=NEW.id) WHERE id=NEW.id;
END;

CREATE TABLE IF NOT EXISTS content_daniel_experiences (
  id INTEGER PRIMARY KEY,
  work_item_id INTEGER NOT NULL REFERENCES content_work_items(id),
  source_version INTEGER NOT NULL CHECK(source_version>0),
  source_post_id INTEGER NOT NULL REFERENCES posts(id),
  source_hash TEXT NOT NULL CHECK(length(source_hash)=64),
  point_of_view_id TEXT NOT NULL CHECK(length(trim(point_of_view_id)) BETWEEN 1 AND 4000),
  point_of_view_en TEXT CHECK(point_of_view_en IS NULL OR length(trim(point_of_view_en)) BETWEEN 1 AND 4000),
  recorded_by TEXT NOT NULL,
  request_id TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(work_item_id,source_version)
);

CREATE TABLE IF NOT EXISTS post_daniel_experiences (
  post_id INTEGER PRIMARY KEY REFERENCES posts(id),
  experience_id INTEGER NOT NULL REFERENCES content_daniel_experiences(id)
);

CREATE TRIGGER IF NOT EXISTS content_daniel_experience_no_edit BEFORE UPDATE ON content_daniel_experiences
BEGIN SELECT RAISE(ABORT,'DANIEL_EXPERIENCE_IMMUTABLE'); END;

CREATE TRIGGER IF NOT EXISTS content_daniel_experience_no_delete BEFORE DELETE ON content_daniel_experiences
BEGIN SELECT RAISE(ABORT,'DANIEL_EXPERIENCE_IMMUTABLE'); END;

CREATE TRIGGER IF NOT EXISTS content_daniel_experience_approval BEFORE UPDATE OF stage ON content_work_items
WHEN OLD.stage='DANIEL_REVIEW' AND NEW.last_action='daniel_approve' AND NEW.stage='TWIN_BUILDING'
  AND NOT EXISTS(SELECT 1 FROM content_daniel_experiences e WHERE e.work_item_id=OLD.id
    AND e.source_version=OLD.version AND e.source_post_id=OLD.id_post_id AND e.source_hash=OLD.id_content_hash
    AND e.recorded_by=NEW.last_actor_id AND e.request_id=NEW.last_request_id)
BEGIN SELECT RAISE(ABORT,'DANIEL_EXPERIENCE_REQUIRED'); END;

-- Attach the approved note to both public posts in the same transaction as publication.
-- Cards approved before this feature have no note to attach.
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
      AND e.source_version=(SELECT MAX(source_version) FROM content_daniel_experiences WHERE work_item_id=NEW.id);
END;

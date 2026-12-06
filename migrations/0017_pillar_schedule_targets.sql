-- Feed the blog agent from the keywords saved on active pillars. Manually
-- imported targets, editorial skips, and queue history retain precedence.
CREATE VIEW IF NOT EXISTS pillar_schedule_keywords AS
WITH lists AS (
  SELECT pillar_id, target_keywords AS items, 0 AS is_example FROM core_seo_pillars
  UNION ALL
  SELECT pillar_id, example_topics, 1 FROM core_seo_pillars
), configured AS (
  SELECT p.pillar_id, trim(j.value) AS keyword, p.is_example, j.key AS position
  FROM lists AS p
  JOIN pillar_config AS c USING (pillar_id)
  JOIN json_each(CASE WHEN json_valid(p.items) THEN
    CASE WHEN json_type(p.items) = 'array' THEN p.items END
  END) AS j
  WHERE c.is_active = 1 AND c.posts_per_week > 0
    AND j.type = 'text' AND trim(j.value) <> ''
), distinct_terms AS (
  SELECT min(pillar_id) AS pillar_id, min(keyword) AS keyword, lower(keyword) AS term,
         min(is_example) AS is_example, min(position) AS position
  FROM configured GROUP BY lower(keyword)
  HAVING count(DISTINCT pillar_id) = 1
), available AS (
  SELECT d.* FROM distinct_terms AS d
  WHERE NOT EXISTS (
    SELECT 1 FROM static_node_keywords AS s
    WHERE lower(trim(s.primary_keyword)) = d.term
       OR (s.keyword_group = 'primary' AND instr(d.term, lower(s.primary_keyword)) > 0)
  ) AND NOT EXISTS (
    SELECT 1 FROM posts AS p
    WHERE instr(lower(p.title), d.term) > 0 OR lower(p.slug) = replace(d.term, ' ', '-')
  ) AND NOT EXISTS (
    SELECT 1 FROM keyword_queue AS q WHERE lower(trim(q.keyword)) = d.term
  )
)
-- Use the saved article topics as a fallback when all the pillar keywords
-- are reserved, queued, already covered, or explicitly skipped.
SELECT a.pillar_id, a.keyword, a.position FROM available AS a
WHERE a.is_example = 0 OR NOT EXISTS (
  SELECT 1 FROM available AS k WHERE k.pillar_id = a.pillar_id AND k.is_example = 0
    AND NOT EXISTS (
      SELECT 1 FROM keyword_targets AS t
      WHERE lower(trim(t.keyword)) = k.term AND t.status IN ('skipped', 'promoted')
    )
);

-- One sync serves the initial backfill and subsequent edits. Only untouched,
-- scheduler-sourced targets can be withdrawn when their configuration changes.
CREATE VIEW IF NOT EXISTS pillar_schedule_sync AS SELECT NULL AS refresh WHERE 0;
CREATE TRIGGER IF NOT EXISTS refresh_pillar_schedule
INSTEAD OF INSERT ON pillar_schedule_sync BEGIN
  DELETE FROM keyword_targets
  WHERE import_batch = 'pillar-schedule' AND status = 'new' AND promoted_at IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM pillar_schedule_keywords AS s
      WHERE s.pillar_id = keyword_targets.pillar_id AND s.keyword = keyword_targets.keyword
    ) AND NOT EXISTS (
      SELECT 1 FROM keyword_queue AS q WHERE lower(trim(q.keyword)) = lower(trim(keyword_targets.keyword))
    );

  INSERT INTO keyword_targets (keyword, pillar_id, import_batch, avg_monthly_searches,
                               competition, top_of_page_bid_low, top_of_page_bid_high)
  -- The Keywords screen renders competition as text. An empty string denotes
  -- an unmeasured value and is accepted by its edit form.
  SELECT s.keyword, s.pillar_id, 'pillar-schedule', NULL, '', NULL, NULL
  FROM pillar_schedule_keywords AS s
  WHERE NOT EXISTS (
    SELECT 1 FROM keyword_targets AS t WHERE lower(trim(t.keyword)) = lower(s.keyword)
  )
  ORDER BY s.pillar_id, s.position;
END;

CREATE TRIGGER IF NOT EXISTS pillar_keywords_changed
AFTER UPDATE OF target_keywords, example_topics ON core_seo_pillars
WHEN NEW.target_keywords IS NOT OLD.target_keywords OR NEW.example_topics IS NOT OLD.example_topics BEGIN
  INSERT INTO pillar_schedule_sync (refresh) VALUES (1);
END;

CREATE TRIGGER IF NOT EXISTS pillar_schedule_added
AFTER INSERT ON pillar_config BEGIN
  INSERT INTO pillar_schedule_sync (refresh) VALUES (1);
END;

CREATE TRIGGER IF NOT EXISTS pillar_schedule_changed
AFTER UPDATE OF is_active, posts_per_week ON pillar_config
WHEN NEW.is_active IS NOT OLD.is_active OR NEW.posts_per_week IS NOT OLD.posts_per_week BEGIN
  INSERT INTO pillar_schedule_sync (refresh) VALUES (1);
END;

CREATE TRIGGER IF NOT EXISTS retain_edited_pillar_target
AFTER UPDATE OF keyword, pillar_id ON keyword_targets
WHEN OLD.import_batch = 'pillar-schedule'
  AND (NEW.keyword IS NOT OLD.keyword OR NEW.pillar_id IS NOT OLD.pillar_id) BEGIN
  UPDATE keyword_targets SET import_batch = 'pillar-schedule (edited)' WHERE id = NEW.id;
END;

-- The old promoter only examines the first quota-sized batch. A target already
-- consumed by that same queue entry must not occupy one of those slots again.
CREATE VIEW IF NOT EXISTS queued_keyword_targets AS
SELECT t.id FROM keyword_targets AS t
WHERE t.status = 'new' AND EXISTS (
  SELECT 1 FROM keyword_queue AS q
  WHERE q.pillar_id = t.pillar_id AND lower(trim(q.keyword)) = lower(trim(t.keyword))
    AND instr(lower(q.scout_notes), 'keyword_targets id=' || t.id || '.') > 0
);

CREATE TRIGGER IF NOT EXISTS pillar_target_status_changed
AFTER UPDATE OF status ON keyword_targets
WHEN NEW.status IS NOT OLD.status BEGIN
  UPDATE keyword_targets SET status = 'promoted'
  WHERE id = NEW.id AND id IN (SELECT id FROM queued_keyword_targets WHERE id = NEW.id);
  INSERT INTO pillar_schedule_sync (refresh) VALUES (1);
END;

UPDATE keyword_targets SET status = 'promoted' WHERE id IN (SELECT id FROM queued_keyword_targets);
INSERT INTO pillar_schedule_sync (refresh) VALUES (1);

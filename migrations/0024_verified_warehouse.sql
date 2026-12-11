-- The final editorial decision stocks the existing bilingual receipt. Only a
-- distribution transaction can use that receipt to make the two posts public.
CREATE VIEW IF NOT EXISTS blog_warehouse_missing_checks AS
WITH required(step,label,kind,gate) AS (VALUES
  (1,'Outline QC','gate','outline_qc'), (2,'QC otomatis','gate','automated_qc'),
  (3,'HERALD Review','approval','herald'), (4,'ATELIER Review','approval','atelier'),
  (5,'Persetujuan Daniel','approval','daniel'), (6,'Daniel Experience','experience','daniel'),
  (7,'QC pasangan ID dan EN','gate','twin_qc'),
  (8,'Validasi bahasa Indonesia','language','id'),(9,'Validasi bahasa Inggris','language','en'))
SELECT w.id AS work_item_id,r.step,r.label
FROM content_work_items w CROSS JOIN required r
WHERE w.stage='READY_TO_PUBLISH'
  AND (r.gate<>'outline_qc' OR w.cycle_kind='new' OR w.outline_hash IS NOT NULL)
  AND NOT coalesce(CASE r.kind
    WHEN 'gate' THEN (SELECT g.result='pass' AND g.artifact_hash=CASE r.gate
      WHEN 'outline_qc' THEN w.outline_hash WHEN 'twin_qc' THEN w.id_content_hash||':'||w.en_content_hash ELSE w.id_content_hash END
      FROM content_gate_results g WHERE g.work_item_id=w.id AND g.gate_key=r.gate ORDER BY g.id DESC LIMIT 1)
    WHEN 'approval' THEN (SELECT a.decision='pass' AND a.artifact_hash=w.id_content_hash FROM content_approvals a
      WHERE a.work_item_id=w.id AND a.gate=r.gate ORDER BY a.id DESC LIMIT 1)
      AND (SELECT g.result='pass' AND g.artifact_hash=w.id_content_hash FROM content_gate_results g
        WHERE g.work_item_id=w.id AND g.gate_key=r.gate ORDER BY g.id DESC LIMIT 1)
    WHEN 'experience' THEN (SELECT e.source_post_id=w.id_post_id AND e.source_hash=w.id_content_hash
      AND a.event_type='daniel_approve' AND a.actor_id=e.recorded_by
      FROM content_daniel_experiences e LEFT JOIN content_audit_events a ON a.request_id=e.request_id AND a.work_item_id=e.work_item_id
      WHERE e.work_item_id=w.id ORDER BY e.source_version DESC LIMIT 1)
    WHEN 'language' THEN (SELECT v.result='pass' AND v.declared_language=r.gate AND v.detected_language=r.gate
      FROM post_language_validations v WHERE v.post_id=CASE r.gate WHEN 'id' THEN w.id_post_id ELSE w.en_post_id END
      AND v.artifact_hash=CASE r.gate WHEN 'id' THEN w.id_content_hash ELSE w.en_content_hash END ORDER BY v.id DESC LIMIT 1)
  END,0);

CREATE INDEX IF NOT EXISTS blog_warehouse_recent_release ON blog_retention_releases(published_at DESC);
CREATE VIEW IF NOT EXISTS blog_warehouse_clock AS
WITH budget AS (SELECT p.daily_limit,date('now','+8 hours') AS local_day,unixepoch() AS observed_at,
  (SELECT max(published_at) FROM blog_retention_releases) AS last_release,
  (SELECT count(*) FROM blog_retention_releases WHERE local_day=date('now','+8 hours')) AS used
  FROM blog_retention_policy p WHERE p.id=1),
timing AS (SELECT *,max(600,((144+daily_limit-1)/daily_limit)*600) AS interval_seconds FROM budget),
due AS (SELECT *,max(coalesce((last_release/600)*600+interval_seconds,0),
  CASE WHEN used>=daily_limit THEN unixepoch(local_day,'+1 day','-8 hours') ELSE 0 END) AS due_at FROM timing)
SELECT *,observed_at>=due_at AS available,max((observed_at/600+1)*600,due_at) AS next_tick_at FROM due;

CREATE TABLE IF NOT EXISTS blog_warehouse_dispatch (
  request_id TEXT PRIMARY KEY REFERENCES blog_retention_queue(request_id),
  dispatched_at INTEGER NOT NULL DEFAULT (unixepoch()),
  tick INTEGER NOT NULL UNIQUE DEFAULT (unixepoch()/600)
);

CREATE TRIGGER IF NOT EXISTS blog_warehouse_stock_evidence BEFORE INSERT ON blog_retention_queue
WHEN NOT EXISTS(SELECT 1 FROM content_work_items w WHERE w.id=NEW.work_item_id AND w.stage='READY_TO_PUBLISH'
  AND w.version=NEW.expected_version AND w.id_post_id=NEW.id_post_id AND w.en_post_id=NEW.en_post_id
  AND w.id_content_hash=NEW.id_hash AND w.en_content_hash=NEW.en_hash)
  OR EXISTS(SELECT 1 FROM blog_warehouse_missing_checks WHERE work_item_id=NEW.work_item_id)
BEGIN SELECT RAISE(ABORT,'BLOG_WAREHOUSE_EVIDENCE_CHANGED'); END;

CREATE TRIGGER IF NOT EXISTS blog_warehouse_claim BEFORE INSERT ON blog_warehouse_dispatch
BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM blog_warehouse_clock WHERE available AND NEW.tick=observed_at/600)
    OR EXISTS(SELECT 1 FROM blog_warehouse_dispatch WHERE tick=NEW.tick)
    THEN RAISE(ABORT,'BLOG_WAREHOUSE_NOT_DUE') END;
  SELECT CASE WHEN NEW.request_id IS NOT (SELECT request_id FROM blog_retention_queue
    WHERE status='pending' AND retry_at<=unixepoch() ORDER BY created_at,rowid LIMIT 1)
    OR EXISTS(SELECT 1 FROM blog_retention_queue q JOIN blog_warehouse_missing_checks c USING(work_item_id) WHERE q.request_id=NEW.request_id)
    THEN RAISE(ABORT,'BLOG_WAREHOUSE_EVIDENCE_CHANGED') END;
END;

CREATE TRIGGER IF NOT EXISTS blog_warehouse_private_until_dispatch BEFORE UPDATE OF is_published ON posts
WHEN coalesce(OLD.is_published,0)=0 AND NEW.is_published=1 AND NOT EXISTS(
  SELECT 1 FROM blog_warehouse_dispatch d JOIN blog_retention_queue q USING(request_id)
  JOIN content_work_items w ON w.id=q.work_item_id
  WHERE q.status='pending' AND w.stage='READY_TO_PUBLISH' AND w.version=q.expected_version
    AND w.id_post_id=q.id_post_id AND w.en_post_id=q.en_post_id AND w.id_content_hash=q.id_hash
    AND w.en_content_hash=q.en_hash AND NEW.id IN(q.id_post_id,q.en_post_id))
BEGIN SELECT RAISE(ABORT,'BLOG_WAREHOUSE_DISPATCH_REQUIRED'); END;

CREATE TRIGGER IF NOT EXISTS blog_warehouse_published_pair BEFORE UPDATE OF stage ON content_work_items
WHEN OLD.stage='READY_TO_PUBLISH' AND NEW.stage='PUBLISHED' AND NOT EXISTS(
  SELECT 1 FROM blog_warehouse_dispatch d JOIN blog_retention_queue q USING(request_id)
    JOIN posts i ON i.id=q.id_post_id JOIN posts e ON e.id=q.en_post_id
    WHERE q.work_item_id=NEW.id AND q.request_id=NEW.last_request_id AND q.status='pending'
      AND i.is_published=1 AND e.is_published=1)
BEGIN SELECT RAISE(ABORT,'BLOG_WAREHOUSE_DISPATCH_REQUIRED'); END;

CREATE TRIGGER IF NOT EXISTS blog_warehouse_draft_changed AFTER UPDATE OF
  title,description,content,faq,howto_steps,hero_image,hero_alt,slug,language ON posts
WHEN OLD.title IS NOT NEW.title OR OLD.description IS NOT NEW.description OR OLD.content IS NOT NEW.content
  OR OLD.faq IS NOT NEW.faq OR OLD.howto_steps IS NOT NEW.howto_steps OR OLD.hero_image IS NOT NEW.hero_image
  OR OLD.hero_alt IS NOT NEW.hero_alt OR OLD.slug IS NOT NEW.slug OR OLD.language IS NOT NEW.language
BEGIN
  UPDATE blog_retention_queue SET status='needs_review',note='Draf berubah setelah verifikasi. Periksa kembali kedua versi.'
  WHERE status='pending' AND NEW.id IN(id_post_id,en_post_id);
END;

CREATE TRIGGER IF NOT EXISTS blog_warehouse_metadata_changed AFTER UPDATE OF
  author,author_id,pillar_id,excerpt,node_type,upward_links,pub_date ON posts
WHEN OLD.is_published=0 AND NEW.is_published=0 AND (
  OLD.author IS NOT NEW.author OR OLD.author_id IS NOT NEW.author_id OR OLD.pillar_id IS NOT NEW.pillar_id OR
  OLD.excerpt IS NOT NEW.excerpt OR OLD.node_type IS NOT NEW.node_type OR OLD.upward_links IS NOT NEW.upward_links OR OLD.pub_date IS NOT NEW.pub_date)
BEGIN
  UPDATE blog_retention_queue SET status='needs_review',note='Metadata artikel berubah. Periksa kembali artikel sebelum distribusi.'
  WHERE status='pending' AND NEW.id IN(id_post_id,en_post_id);
END;

CREATE TRIGGER IF NOT EXISTS blog_warehouse_new_gate AFTER INSERT ON content_gate_results
WHEN NEW.gate_key IN ('outline_qc','automated_qc','twin_qc','herald','atelier','daniel')
BEGIN
  UPDATE blog_retention_queue SET status='needs_review',note='Hasil pemeriksaan editorial berubah. Periksa kembali kartu.'
  WHERE status='pending' AND work_item_id=NEW.work_item_id AND (NEW.result<>'pass'
    OR EXISTS(SELECT 1 FROM blog_warehouse_missing_checks WHERE work_item_id=NEW.work_item_id));
END;
CREATE TRIGGER IF NOT EXISTS blog_warehouse_new_approval AFTER INSERT ON content_approvals
WHEN NEW.gate IN ('herald','atelier','daniel')
BEGIN
  UPDATE blog_retention_queue SET status='needs_review',note='Persetujuan editorial berubah. Periksa kembali kartu.'
  WHERE status='pending' AND work_item_id=NEW.work_item_id AND (NEW.decision<>'pass' OR NEW.artifact_hash IS NOT id_hash);
END;
CREATE TRIGGER IF NOT EXISTS blog_warehouse_new_validation AFTER INSERT ON post_language_validations
BEGIN
  UPDATE blog_retention_queue SET status='needs_review',note='Validasi bahasa berubah. Periksa kembali kedua versi.'
  WHERE status='pending' AND NEW.post_id IN(id_post_id,en_post_id) AND
    EXISTS(SELECT 1 FROM blog_warehouse_missing_checks c WHERE c.work_item_id=blog_retention_queue.work_item_id);
END;
CREATE TRIGGER IF NOT EXISTS blog_warehouse_new_media AFTER INSERT ON content_media_packages
BEGIN
  UPDATE blog_retention_queue SET status='needs_review',note='Paket media ditambahkan. Periksa kembali media kedua versi.'
  WHERE status='pending' AND work_item_id=NEW.work_item_id;
END;
CREATE TRIGGER IF NOT EXISTS blog_warehouse_changed_media AFTER UPDATE ON content_media_packages
WHEN OLD.revision IS NOT NEW.revision OR OLD.state IS NOT NEW.state OR OLD.assignment_hash IS NOT NEW.assignment_hash
  OR OLD.asset_sha256 IS NOT NEW.asset_sha256 OR OLD.id_metadata_json IS NOT NEW.id_metadata_json
  OR OLD.en_metadata_json IS NOT NEW.en_metadata_json
BEGIN
  UPDATE blog_retention_queue SET status='needs_review',note='Paket media berubah. Periksa kembali media kedua versi.'
  WHERE status='pending' AND work_item_id=NEW.work_item_id;
END;

-- Older receipts retain their FIFO position when their review trail still verifies.
UPDATE blog_retention_queue SET status='needs_review',note='Bukti editorial belum lengkap. Periksa kembali kartu.'
WHERE status='pending' AND EXISTS(SELECT 1 FROM blog_warehouse_missing_checks c WHERE c.work_item_id=blog_retention_queue.work_item_id);


CREATE VIEW IF NOT EXISTS blog_warehouse_inventory AS
SELECT w.id AS work_item_id,coalesce(p.title,w.primary_query) AS title,w.stage,
  coalesce(q.status,'awaiting') AS state,q.created_at,q.note,q.retry_at,q.rowid AS queue_order
FROM content_work_items w LEFT JOIN posts p ON p.id=w.id_post_id
LEFT JOIN blog_retention_queue q ON q.rowid=(SELECT t.rowid FROM blog_retention_queue t WHERE t.work_item_id=w.id ORDER BY t.rowid DESC LIMIT 1)
WHERE (w.stage='READY_TO_PUBLISH' AND coalesce(q.status,'awaiting')<>'released')
   OR (q.status='needs_review' AND w.stage NOT IN ('READY_TO_PUBLISH','PUBLISHED','MEASURING','REJECTED'));
CREATE INDEX IF NOT EXISTS blog_warehouse_item_receipts ON blog_retention_queue(work_item_id);

-- Existing public URLs provide an indexing sample even before the first warehouse release.
-- Their unknown historic indexing latency is never used as evidence for a quota increase.
CREATE TABLE IF NOT EXISTS blog_warehouse_gsc_sample (
  post_id INTEGER PRIMARY KEY,slug TEXT NOT NULL,result TEXT NOT NULL,checked_at INTEGER NOT NULL,property TEXT NOT NULL
);
INSERT OR IGNORE INTO blog_warehouse_gsc_sample(post_id,slug,result,checked_at,property)
SELECT p.id,p.slug,s.probe_result,s.probe_at,s.property FROM blog_retention_sync s
JOIN posts p ON p.slug=s.probe_slug AND p.is_published=1
WHERE s.probe_at IS NOT NULL AND s.probe_result IS NOT NULL AND s.property IS NOT NULL;

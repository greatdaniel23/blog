import { guard, samePost } from './content-board-actions.mjs';

const fifo = "SELECT request_id FROM blog_retention_queue WHERE status='pending' AND retry_at<=unixepoch() ORDER BY created_at,rowid LIMIT 1";
const capacity = 'EXISTS(SELECT 1 FROM blog_warehouse_clock WHERE available)';
const badVersion = 'Versi artikel atau bukti QC berubah. Periksa kedua draf dan ajukan publikasi kembali.';
class ReviewRequired extends Error {}
const requireReview = (ok, reason) => { if (!ok) throw new ReviewRequired(reason); };

async function checkedTwins(db, item, hooks) {
  requireReview(item?.stage === 'READY_TO_PUBLISH' && item.twin_state === 'validated', badVersion);
  const [id, en, qc, missing] = await Promise.all([
    db.prepare('SELECT * FROM posts WHERE id=?').bind(item.id_post_id).first(),
    db.prepare('SELECT * FROM posts WHERE id=?').bind(item.en_post_id).first(),
    db.prepare("SELECT id,result,artifact_hash FROM content_gate_results WHERE work_item_id=? AND gate_key='twin_qc' ORDER BY id DESC LIMIT 1").bind(item.id).first(),
    db.prepare('SELECT label FROM blog_warehouse_missing_checks WHERE work_item_id=? ORDER BY step').bind(item.id).all()
  ]);
  requireReview(!missing.results.length, 'Perlu verifikasi untuk versi ini · ' + missing.results.map(check => check.label).join(', '));
  requireReview(id && en && !id.is_published && !en.is_published, badVersion);
  const [idHash, enHash] = await Promise.all([hooks.hash(id), hooks.hash(en)]);
  requireReview(idHash === item.id_content_hash && enHash === item.en_content_hash &&
    qc?.result === 'pass' && qc.artifact_hash === idHash + ':' + enHash, badVersion);
  const media = await hooks.media(item);
  return { id, en, qc, media };
}

function authorizationGuards(db, item, snapshot) {
  return [
    guard(db, `EXISTS(SELECT 1 FROM content_work_items WHERE id=? AND version=? AND stage='READY_TO_PUBLISH'
      AND id_post_id=? AND en_post_id=? AND id_content_hash=? AND en_content_hash=?)`,
      item.id, item.version, item.id_post_id, item.en_post_id, item.id_content_hash, item.en_content_hash),
    guard(db, "(SELECT id FROM content_gate_results WHERE work_item_id=? AND gate_key='twin_qc' ORDER BY id DESC LIMIT 1)=?", item.id, snapshot.qc.id),
    ...[snapshot.id, snapshot.en].flatMap(post => [
      samePost(db, post),
      guard(db, `EXISTS(SELECT 1 FROM posts WHERE id=? AND hero_image IS ?) AND EXISTS(
        SELECT 1 FROM post_language_validations WHERE post_id=? AND artifact_hash=? AND result='pass'
          AND declared_language=? AND detected_language=?)`, post.id, post.hero_image,
        post.id, item[post.language + '_content_hash'], post.language, post.language)
    ])
  ];
}

async function mark(db, receipt, status, note, delay = 0) {
  await db.prepare("UPDATE blog_retention_queue SET status=?,note=?,retry_at=unixepoch()+? WHERE request_id=? AND status='pending'")
    .bind(status, note, delay, receipt.request_id).run();
}
function needsReview(error) {
  return error instanceof ReviewRequired || /BLOG_WAREHOUSE_EVIDENCE_CHANGED|MEDIA_PACKAGE_(?!R2_READER_UNAVAILABLE)|GATE_PREREQUISITE|PUBLISH_REQUIRES|DANIEL_EXPERIENCE_|LIVE_EDIT_REQUIRES/.test(error.message);
}

async function release(db, receipt, hooks) {
  try {
    requireReview(hooks.canPublish(receipt.approved_by), 'Izin penerbit berubah. Minta persetujuan penerbit aktif.');
    const item = await hooks.item(receipt.work_item_id);
    requireReview(item && item.version === receipt.expected_version && item.id_post_id === receipt.id_post_id &&
      item.en_post_id === receipt.en_post_id && item.id_content_hash === receipt.id_hash &&
      item.en_content_hash === receipt.en_hash, badVersion);
    const snapshot = await checkedTwins(db, item, hooks);
    requireReview(snapshot.id.slug === receipt.id_slug && snapshot.en.slug === receipt.en_slug &&
      snapshot.id.hero_image === receipt.id_hero && snapshot.en.hero_image === receipt.en_hero, badVersion);
    await db.batch([
      db.prepare('INSERT INTO blog_warehouse_dispatch(request_id) VALUES(?)').bind(receipt.request_id),
      ...authorizationGuards(db, item, snapshot),
      ...snapshot.media,
      db.prepare(`INSERT INTO content_gate_results(work_item_id,gate_key,result,reason,artifact_hash,evidence_json,actor_type,actor_id,validator_version)
        VALUES(?,'publish','pass',?,?,?,'user',?,'content-board-v1')`)
        .bind(item.id, receipt.reason, item.id_content_hash, receipt.evidence_json, receipt.approved_by),
      db.prepare("UPDATE posts SET is_published=1,pub_date=datetime('now'),updated_at=datetime('now') WHERE id IN (?,?)").bind(item.id_post_id, item.en_post_id),
      db.prepare(`UPDATE content_work_items SET stage='PUBLISHED',blocker_code=NULL,blocker_reason=NULL,
        version=version+1,last_action='publish_twins',last_actor_type='user',last_actor_id=?,last_reason=?,
        last_evidence_refs=?,last_request_id=?,published_at=datetime('now'),updated_at=datetime('now') WHERE id=?`)
        .bind(receipt.approved_by, receipt.reason, receipt.evidence_json, receipt.request_id, item.id),
      db.prepare("UPDATE blog_retention_queue SET status='released',note=NULL WHERE request_id=?").bind(receipt.request_id)
    ]);
    return true;
  } catch (error) {
    if (/BLOG_RETENTION_DAILY_LIMIT|BLOG_WAREHOUSE_NOT_DUE/.test(error.message)) return false;
    if (needsReview(error)) {
      await mark(db, receipt, 'needs_review', error instanceof ReviewRequired ? error.message : 'Bukti publikasi perlu diperiksa kembali. ' + error.message.slice(0, 200));
    } else {
      await mark(db, receipt, 'pending', 'Pemeriksaan akan diulang otomatis.', 600);
    }
    return false;
  }
}

// Only an authenticated publish_twins request can put an item in this queue.
export async function dispatchPublications(db, hooks, maximum = 4) {
  for (let i = 0; i < maximum; i++) {
    const receipt = await db.prepare('SELECT * FROM blog_retention_queue WHERE request_id=(' + fifo + ') AND ' + capacity).first();
    if (!receipt) break;
    if (await release(db, receipt, hooks)) break;
    const current = await db.prepare('SELECT status,retry_at FROM blog_retention_queue WHERE request_id=?').bind(receipt.request_id).first();
    if (current?.status === 'pending' && !current.retry_at) break;
  }
}

export async function authorizePublication(db, hooks, item, actor, key, reason, evidence) {
  let snapshot;
  try { snapshot = await checkedTwins(db, item, hooks); }
  catch (error) {
    if (needsReview(error)) return { error: error.message, status: 422 };
    throw error;
  }
  try {
    await db.batch([
      ...authorizationGuards(db, item, snapshot),
      ...snapshot.media.slice(0, -1), // At intake verify the media revision. Only distribution stamps its release check.
      db.prepare(`INSERT INTO blog_retention_queue(request_id,work_item_id,expected_version,id_post_id,en_post_id,id_hash,en_hash,
        id_slug,en_slug,id_hero,en_hero,approved_by,reason,evidence_json)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(key, item.id, item.version, item.id_post_id, item.en_post_id,
          item.id_content_hash, item.en_content_hash, snapshot.id.slug, snapshot.en.slug, snapshot.id.hero_image,
          snapshot.en.hero_image, actor, reason, evidence)
    ]);
  } catch (error) {
    if (error.message.includes('BLOG_WAREHOUSE_EVIDENCE_CHANGED')) return { error: badVersion, status: 409 };
    if (!/UNIQUE|CHECK constraint/i.test(error.message)) throw error;
    const existing = await db.prepare("SELECT * FROM blog_retention_queue WHERE request_id=? OR (work_item_id=? AND status='pending') ORDER BY (request_id=?) DESC LIMIT 1")
      .bind(key, item.id, key).first();
    if (!existing || existing.work_item_id !== item.id || existing.approved_by !== actor ||
        existing.expected_version !== item.version || existing.reason !== reason || existing.evidence_json !== evidence)
      return { error: 'Pengajuan atau versi artikel berubah. Muat ulang kartu.', status: 409 };
    key = existing.request_id;
  }
  return db.prepare('SELECT request_id,status,note FROM blog_retention_queue WHERE request_id=?').bind(key).first();
}

export function matchesReceipt(receipt, id, actor, body) {
  const refs = Array.isArray(body.evidence_refs) ? body.evidence_refs.filter(v => typeof v === 'string' && v.trim()).map(v => v.trim()) : [];
  return receipt.work_item_id === id && body.action === 'publish_twins' && body.expected_version === receipt.expected_version &&
    receipt.approved_by === actor && (typeof body.reason === 'string' && body.reason.trim() || null) === receipt.reason && JSON.stringify(refs) === receipt.evidence_json;
}

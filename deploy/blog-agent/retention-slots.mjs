const START = 6 * 60 + 30;
const MINUTES = 24 * 60;

export function draftSlot(scheduledTime, limit) {
  const bali = new Date(scheduledTime + 8 * 3600_000);
  const minute = bali.getUTCHours() * 60 + bali.getUTCMinutes();
  if (!Number.isSafeInteger(limit) || limit < 1 || minute < START || minute % 5) return null;
  const slot = Math.floor((minute - START) * limit / (MINUTES - START));
  const due = START + Math.ceil(slot * (MINUTES - START) / limit / 5) * 5;
  return due === minute ? { localDay: bali.toISOString().slice(0, 10), slot } : null;
}

export async function claimDraftSlot(db, event, baseline) {
  const { weekly } = await db.prepare('SELECT coalesce(sum(posts_per_week),0) AS weekly FROM pillar_config WHERE is_active=1 AND posts_per_week>0').first();
  const runs = Math.ceil(weekly / 7);
  const due = draftSlot(event.scheduledTime, runs);
  if (!due || (due.slot === 0) !== baseline) return false;
  const claimed = await db.prepare(`INSERT INTO blog_retention_draft_slots(local_day,slot,daily_limit)
    VALUES(?,?,?) ON CONFLICT(local_day,slot) DO NOTHING RETURNING slot`).bind(due.localDay, due.slot, runs).first();
  return claimed != null;
}

// One editorial story can produce two posts. Standalone articles still count in their own right.
export function countPillarDrafts(db, pillar, weekStart) {
  return db.prepare(`SELECT count(*) AS c FROM posts p WHERE p.pillar_id=? AND p.created_at>=?
    AND NOT EXISTS(SELECT 1 FROM content_work_items w WHERE w.id_post_id=p.id AND w.cycle_kind='legacy'
      AND w.blocker_code='LEGACY_DRAFT_SOURCE_REVIEW')
    AND NOT EXISTS(SELECT 1 FROM content_work_items w WHERE w.en_post_id=p.id)
    AND NOT (coalesce(p.language,'')='en' AND p.slug LIKE '%-en' AND EXISTS(
      SELECT 1 FROM posts original WHERE original.slug=substr(p.slug,1,length(p.slug)-3) AND original.language='id'))`)
    .bind(pillar,weekStart).first();
}

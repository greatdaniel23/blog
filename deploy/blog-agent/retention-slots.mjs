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
  const policy = await db.prepare('SELECT daily_limit FROM blog_retention_policy WHERE id=1').first();
  const due = draftSlot(event.scheduledTime, policy?.daily_limit);
  if (!due || (due.slot === 0) !== baseline) return false;
  const claimed = await db.prepare(`INSERT INTO blog_retention_draft_slots(local_day,slot,daily_limit)
    VALUES(?,?,?) ON CONFLICT(local_day,slot) DO NOTHING RETURNING slot`).bind(due.localDay, due.slot, policy.daily_limit).first();
  return claimed != null;
}

const HOUR = 3600;
const DAY = 24 * HOUR;
const PREFIX = 'https://alphadigitalagency.id/';
const DOMAIN = 'sc-domain:alphadigitalagency.id';
const INSPECT = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';
const epoch = () => Math.floor(Date.now() / 1000);
export const baliDay = seconds => new Date((seconds + 8 * HOUR) * 1000).toISOString().slice(0, 10);

export function evaluatePace(policy, rows, now, signal) {
  const today = baliDay(now);
  const stories = new Map();
  for (const row of rows) {
    if (!stories.has(row.story_id)) stories.set(row.story_id, { ...row, urls: [] });
    if (row.post_id != null) stories.get(row.story_id).urls.push(row);
  }
  let overdue = 0;
  let confirmedDelay = false;
  const days = new Map();
  for (const story of stories.values()) {
    const deadline = story.published_at + policy.normal_hours * HOUR;
    const unresolved = story.urls.filter(url => url.first_indexed == null);
    const missing = Math.max(0, story.expected_urls - story.urls.length);
    if (story.eligible && now >= deadline) {
      overdue += unresolved.length + missing;
      confirmedDelay ||= unresolved.some(url => url.last_negative >= deadline);
    }
    if (story.level !== policy.daily_limit || story.published_at < policy.level_since ||
        story.published_at < now - 28 * DAY || story.local_day === today) continue;
    const day = days.get(story.local_day) || { used: 0, timely: 0, late: false };
    day.used++;
    if (story.eligible && !missing && story.urls.length && !unresolved.length &&
        story.urls.every(url => url.first_indexed >= story.published_at && url.first_indexed <= deadline)) day.timely++;
    else if (now >= deadline || !story.eligible) day.late = true;
    days.set(story.local_day, day);
  }
  let healthy = 0;
  let late = false;
  for (const [, day] of [...days].sort(([a], [b]) => a.localeCompare(b))) {
    if (day.late) { healthy = 0; late = true; }
    else if (day.timely === policy.daily_limit && day.used === policy.daily_limit) healthy++;
  }
  let reason = 'collecting';
  if (signal.status !== 'ready' || !signal.last_success || signal.last_success < now - 30 * HOUR) {
    reason = signal.status === 'waiting' ? 'awaiting_inspection' : 'signal_unavailable';
  } else if (overdue) reason = confirmedDelay ? 'index_delayed' : 'unconfirmed';
  else if (healthy >= policy.required_days && policy.last_raise_day !== today) reason = 'raised';
  else if (late && healthy < policy.required_days) reason = 'recovering';
  return { reason, overdue, healthy, raise: reason === 'raised' };
}

function canonical(value) {
  try {
    const url = new URL(value);
    return url.origin + url.pathname.replace(/\/$/, '') + url.search;
  } catch { return null; }
}

export function inspectionVerdict(result, expectedUrl) {
  if (result?.verdict === 'PASS') {
    if (!result.googleCanonical) return 'unknown';
    return canonical(result.googleCanonical) === canonical(expectedUrl) ? 'indexed' : 'other_canonical';
  }
  if (result?.verdict === 'FAIL' || result?.verdict === 'NEUTRAL') return 'not_indexed';
  return 'unknown';
}

class InspectionError extends Error {}
async function inspect(token, property, slug, fetcher) {
  const inspectionUrl = PREFIX + 'blog/' + encodeURIComponent(slug);
  const response = await fetcher(INSPECT, {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ inspectionUrl, siteUrl: property, languageCode: 'en-US' })
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    const reasons = error?.error?.errors?.map(entry => entry.reason) || [];
    if (response.status === 429 || reasons.some(r => /quota|rateLimit|dailyLimit/i.test(r))) throw new InspectionError('rate_limited');
    if (response.status === 403 || response.status === 401) throw new InspectionError('access_denied');
    throw new InspectionError('provider_error');
  }
  const data = await response.json();
  return inspectionVerdict(data?.inspectionResult?.indexStatusResult, inspectionUrl);
}

async function evaluate(db, now, owner) {
  const [policy, signal, result] = await Promise.all([
    db.prepare('SELECT * FROM blog_retention_policy WHERE id=1').first(),
    db.prepare('SELECT status,last_success FROM blog_retention_sync WHERE id=1').first(),
    db.prepare(`SELECT r.*,CASE WHEN w.en_post_id IS NULL THEN 1 ELSE 2 END AS expected_urls,
      u.post_id,u.first_indexed,u.last_negative FROM blog_retention_releases r
      LEFT JOIN content_work_items w ON w.id=r.work_item_id LEFT JOIN blog_retention_urls u USING(story_id)
      WHERE r.level>0 AND (r.published_at>=? OR (r.eligible=1 AND
        EXISTS(SELECT 1 FROM blog_retention_urls pending WHERE pending.story_id=r.story_id AND pending.first_indexed IS NULL))
        OR (r.eligible=1 AND w.en_post_id IS NOT NULL AND
          (SELECT count(*) FROM blog_retention_urls x WHERE x.story_id=r.story_id)<2))`).bind(now - 28 * DAY).all()
  ]);
  const { reason, overdue, healthy, raise } = evaluatePace(policy, result.results, now, signal);
  await db.prepare(`UPDATE blog_retention_policy SET reason=?,overdue_urls=?,healthy_days=?,evaluated_at=?,
    daily_limit=daily_limit+?,level_since=CASE WHEN ? THEN ? ELSE level_since END,
    last_raise_day=CASE WHEN ? THEN ? ELSE last_raise_day END
    WHERE id=1 AND daily_limit=? AND level_since=? AND normal_hours=? AND required_days=?
    AND EXISTS(SELECT 1 FROM blog_retention_sync WHERE id=1 AND owner=?)`)
    .bind(reason, overdue, raise ? 0 : healthy, now, +raise, +raise, now, +raise, baliDay(now),
      policy.daily_limit, policy.level_since, policy.normal_hours, policy.required_days, owner).run();
}

export async function syncIndexRetention(env, getToken, fetcher = fetch) {
  const db = env.BLOG_DB;
  const now = epoch();
  const owner = crypto.randomUUID();
  const state = await db.prepare(`UPDATE blog_retention_sync SET owner=?,lease_until=?
    WHERE id=1 AND coalesce(lease_until,0)<=? AND coalesce(retry_at,0)<=? RETURNING *`).bind(owner, now + 300, now, now).first();
  if (!state) return;
  let property = [PREFIX, DOMAIN].includes(state.property) ? state.property : PREFIX;
  try {
    const due = await db.prepare(`SELECT u.*,r.published_at FROM blog_retention_urls u JOIN blog_retention_releases r USING(story_id)
      WHERE r.eligible=1 AND u.first_indexed IS NULL AND u.next_check<=? ORDER BY u.next_check,u.post_id LIMIT 6`).bind(now).all();
    const urls = [...due.results];
    if (!urls.length) {
      const samples = await db.prepare(`WITH anchor AS (
        SELECT p.slug FROM posts p WHERE p.is_published=1 AND p.language='id'
          AND NOT EXISTS(SELECT 1 FROM blog_retention_urls u WHERE u.post_id=p.id)
        ORDER BY p.pub_date DESC,p.id DESC LIMIT 1)
        SELECT p.id AS sample_id,p.slug,p.language FROM anchor JOIN posts p ON p.slug IN(anchor.slug,anchor.slug||'-en')
        LEFT JOIN blog_warehouse_gsc_sample s ON s.post_id=p.id
        WHERE p.is_published=1 AND (s.checked_at IS NULL OR s.slug<>p.slug OR s.checked_at<=? OR ?<>'ready')
        ORDER BY p.language DESC`).bind(now - DAY, state.status).all();
      urls.push(...samples.results);
    }
    if (urls.length) {
      await db.prepare('UPDATE blog_retention_sync SET last_attempt=? WHERE id=1 AND owner=?').bind(now, owner).run();
      let token;
      try { token = await getToken(env); } catch { throw new InspectionError('auth_unavailable'); }
      let known = 0;
      for (const url of urls) {
        let result;
        try { result = await inspect(token, property, url.slug, fetcher); }
        catch (error) {
          if (error.message !== 'access_denied') throw error;
          const alternate = property === PREFIX ? DOMAIN : PREFIX;
          result = await inspect(token, alternate, url.slug, fetcher);
          property = alternate;
        }
        const checked = epoch();
        if (result !== 'unknown') known++;
        if (url.post_id != null) {
          const interval = checked - url.published_at > 7 * DAY ? DAY : 4 * HOUR;
          await db.prepare(`UPDATE blog_retention_urls SET last_checked=?,result=?,next_check=?,
            first_indexed=CASE WHEN ?='indexed' THEN coalesce(first_indexed,?) ELSE first_indexed END,
            last_negative=CASE WHEN ? IN ('not_indexed','other_canonical') THEN ? ELSE last_negative END
            WHERE post_id=? AND slug=? AND first_indexed IS NULL AND EXISTS(SELECT 1 FROM blog_retention_sync WHERE owner=?)`)
            .bind(checked, result, checked + interval, result, checked, result, checked, url.post_id, url.slug, owner).run();
        } else {
          await db.prepare(`INSERT INTO blog_warehouse_gsc_sample(post_id,slug,result,checked_at,property)
            SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM blog_retention_sync WHERE owner=?)
            ON CONFLICT(post_id) DO UPDATE SET slug=excluded.slug,result=excluded.result,checked_at=excluded.checked_at,property=excluded.property`)
            .bind(url.sample_id, url.slug, result, checked, property, owner).run();
          if (url.language === 'id') await db.prepare('UPDATE blog_retention_sync SET probe_slug=?,probe_at=?,probe_result=? WHERE id=1 AND owner=?')
            .bind(url.slug, checked, result, owner).run();
        }
      }
      await db.prepare(`UPDATE blog_retention_sync SET status=?,property=?,retry_at=?,
        last_success=CASE WHEN ?>0 THEN ? ELSE last_success END WHERE id=1 AND owner=?`)
        .bind(known ? 'ready' : 'inconclusive', property, known ? 0 : now + HOUR, known, epoch(), owner).run();
    }
  } catch (error) {
    const code = error instanceof InspectionError ? error.message : 'provider_error';
    await db.prepare('UPDATE blog_retention_sync SET status=?,retry_at=? WHERE id=1 AND owner=?')
      .bind(code, now + (code === 'rate_limited' ? 4 : 1) * HOUR, owner).run();
  } finally {
    try { await evaluate(db, epoch(), owner); }
    finally { await db.prepare('UPDATE blog_retention_sync SET owner=NULL,lease_until=NULL WHERE id=1 AND owner=?').bind(owner).run(); }
  }
}

const connectionTasks = {
  waiting: ['Tunggu pemeriksaan pertama', 'Scheduler memeriksa antrean URL setiap 10 menit. Lihat waktu respons Google setelah pemeriksaan selesai.'],
  auth_unavailable: ['Pulihkan otorisasi Google', 'Minta pengelola integrasi memperbarui otorisasi akun Google yang terhubung ke dashboard. Setelah itu, pastikan waktu respons GSC ikut diperbarui.'],
  access_denied: ['Periksa akses ke properti Alpha', 'Buka Setelan → Pengguna dan izin di Search Console. Pastikan akun Google yang dipakai dashboard memiliki akses ke properti Alpha.'],
  rate_limited: ['Tunggu percobaan ulang otomatis', 'Kuota API inspeksi Google sedang terbatas. Scheduler akan mencoba lagi setelah jeda.'],
  provider_error: ['Pantau percobaan ulang', 'Pemeriksaan terakhir gagal. Jika kembali gagal sesudah percobaan berikutnya, minta pengelola memeriksa integrasi URL Inspection.'],
  inconclusive: ['Periksa hasil di Inspeksi URL', 'Google belum memberi hasil yang pasti. Periksa URL terakhir di Search Console dan pantau percobaan ulang otomatis.']
};

export function indexingTasks({ policy, sync, gsc, stock, today, observedAt, canPublish }) {
  const tasks = [];
  if (!gsc.fresh) {
    const [title,text] = connectionTasks[sync.status] || ['Periksa jadwal sinkronisasi', 'Minta pengelola memeriksa riwayat scheduler GSC dan waktu respons terakhir. Kuota akan dievaluasi kembali setelah ada data baru.'];
    const task = { title, text };
    if (['access_denied','inconclusive'].includes(sync.status)) task.action = 'console';
    if (sync.retry_at > observedAt) task.next_at = sync.retry_at;
    tasks.push(task);
  }

  if (!gsc.tracked) {
    if (stock.stocked) {
      tasks.push({ title:'Pantau distribusi pertama', text:'Pasangan artikel sudah siap di gudang. Kedua URL mulai diukur setelah scheduler menerbitkannya.',
        action:'distribution', next_at:stock.next_at });
    } else if (stock.awaiting) {
      tasks.push({ title:'Selesaikan verifikasi akhir', text:canPublish ? 'Buka kartu yang menunggu verifikasi akhir di Gudang. Periksa kedua bahasa, lalu pilih “Verifikasi dan simpan ke gudang”.' :
        'Minta editor yang berwenang memeriksa kedua bahasa dan menyimpan pasangan artikel ke gudang.', action:'warehouse',state:'awaiting' });
    } else if (stock.review) {
      tasks.push({ title:'Tinjau ulang artikel di gudang', text:'Buka kartu yang perlu ditinjau ulang, periksa alasan yang tercatat, lalu verifikasi versi yang telah diperbaiki.', action:'warehouse',state:'needs_review' });
    } else {
      tasks.push({ title:'Siapkan artikel pertama untuk dipantau', text:'Buka papan Produksi & QC. Selesaikan QC dan ulasan editorial untuk satu pasangan Indonesia–Inggris, lalu simpan ke gudang. Pengukuran dimulai saat artikel terbit.', action:'board' });
    }
  }
  if (!gsc.fresh) return tasks;

  const canonical = gsc.urls.find(row => row.result === 'other_canonical' && row.first_indexed == null);
  if (canonical) {
    const version = ['id','en'].includes(canonical.language) ? ' versi '+canonical.language.toUpperCase() : '';
    tasks.push({ title:'Periksa URL kanonis pilihan Google', text:'Di Inspeksi URL, bandingkan URL kanonis pilihan Google dengan URL artikel'+version+'. Jika berbeda dari tujuan artikel, periksa tag kanonis dan tautan internal versi tersebut.',
      action:'console', slug:canonical.slug });
  }
  const row = gsc.urls.find(url => url.result !== 'other_canonical' && url.first_indexed == null && url.published_at + policy.normal_hours*HOUR <= observedAt);
  if (gsc.overdue && (row || !canonical)) {
    tasks.push({ title:'Periksa URL yang melewati '+policy.normal_hours+' jam', text:'Buka URL yang belum terkonfirmasi di Inspeksi URL. Lihat alasan pada bagian Pengindeksan halaman, lalu perbaiki kendala yang dilaporkan, misalnya noindex atau halaman yang tidak dapat diakses Google.',
      action:'console', slug:row?.slug });
  }
  if (canonical || gsc.overdue) return tasks;

  if (!gsc.tracked) {
    const sample = gsc.samples.find(row => ['not_indexed','other_canonical'].includes(row.result));
    if (sample) tasks.push({ title:'Periksa sampel artikel lama', text:'Buka Inspeksi URL untuk sampel ini dan tinjau status pengindeksan serta URL kanonis yang dipilih Google.',
      action:'console', slug:sample.slug });
    return tasks;
  }
  if (policy.reason === 'unconfirmed' && policy.overdue_urls > gsc.overdue) {
    return [{ title:'Periksa kelengkapan URL pasangan', text:'Cocokkan kedua URL artikel yang terbit dari gudang dengan hasil inspeksi per bahasa. Jika satu versi belum tercatat, minta pengelola memeriksa pencatatan publikasinya.', action:'distribution' }];
  }
  if (gsc.indexed < gsc.tracked) {
    return [{ title:'Pantau URL yang masih dalam target waktu', text:'Periksa kembali hasil per bahasa setelah pemeriksaan otomatis berikutnya. Target konfirmasi untuk setiap URL adalah '+policy.normal_hours+' jam sejak terbit.' }];
  }
  if (policy.last_raise_day === today || policy.reason === 'raised') {
    return [{ title:'Siapkan stok sesuai kuota baru', text:'Kuota sekarang '+policy.daily_limit+' artikel per hari. Periksa kesiapan gudang dan pantau waktu indeks kedua bahasa pada tingkat ini.', action:'warehouse' }];
  }
  return [{ title:'Lanjutkan distribusi sesuai kuota', text:'Jalankan jadwal '+policy.daily_limit+' artikel per hari. Saat ini '+policy.healthy_days+' dari '+policy.required_days+' hari kuota penuh memenuhi target indeks '+policy.normal_hours+' jam. Scheduler mengevaluasi kenaikan secara otomatis.' }];
}

const json = (value, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });
async function workflowOverview(db) {
  const [production, recent] = await Promise.all([
    db.prepare(`SELECT count(*) AS active, count(*) FILTER (WHERE stage='BLOCKED') AS blocked,
      min(id) FILTER (WHERE stage='BLOCKED') AS blocked_id
      FROM content_work_items WHERE stage NOT IN ('PUBLISHED','MEASURING','REJECTED','READY_TO_PUBLISH')`).first(),
    db.prepare(`SELECT title,slug,language,date(pub_date,'+8 hours') AS pub_date FROM posts p WHERE is_published=1
      ORDER BY p.pub_date DESC,id DESC LIMIT 5`).all()
  ]);
  return { ...production, recent:recent.results };
}

async function dispatchHistory(db, limit, offset) {
  const [count, rows] = await Promise.all([
    db.prepare("SELECT count(*) AS total FROM blog_warehouse_dispatch d JOIN blog_retention_queue q USING(request_id) WHERE q.status='released'").first(),
    db.prepare(`SELECT q.work_item_id,d.dispatched_at,coalesce(p.title,w.primary_query) AS title,
      CASE WHEN p.is_published=1 THEN p.slug END AS id_slug,
      CASE WHEN twin.is_published=1 THEN twin.slug END AS en_slug
      FROM blog_warehouse_dispatch d JOIN blog_retention_queue q USING(request_id)
      JOIN content_work_items w ON w.id=q.work_item_id
      LEFT JOIN posts p ON p.id=q.id_post_id LEFT JOIN posts twin ON twin.id=q.en_post_id
      WHERE q.status='released' ORDER BY d.dispatched_at DESC,d.tick DESC LIMIT ? OFFSET ?`).bind(limit,offset).all()
  ]);
  return { ...count, items:rows.results, page_size:limit, offset };
}

export async function retentionStatus(request, env, authenticate) {
  const edit = request.method === 'PUT';
  if (!edit && request.method !== 'GET') return json({ error: 'Metode tidak tersedia.' }, 405);
  const auth = authenticate(request, env, edit ? 'publish:editorial' : 'read:editorial');
  if (!auth.authorized) return auth.response;
  const db = env.BLOG_DB;
  if (edit) {
    if (request.headers.get('Origin') !== new URL(request.url).origin ||
        !request.headers.get('Content-Type')?.includes('application/json')) return json({ error: 'Permintaan tidak valid.' }, 403);
    const config = await request.json().catch(() => null);
    const hours = config?.normal_hours, days = config?.required_days;
    if (!Number.isInteger(hours) || hours < 6 || hours > 168 || !Number.isInteger(days) || days < 1 || days > 14)
      return json({ error: 'Gunakan 6–168 jam dan 1–14 hari.' }, 422);
    await db.prepare(`UPDATE blog_retention_policy SET normal_hours=?,required_days=?,evaluated_at=NULL,
      reason='collecting',healthy_days=0 WHERE id=1 AND (normal_hours<>? OR required_days<>?)`).bind(hours, days, hours, days).run();
  }
  const params = new URL(request.url).searchParams;
  const id = Number(params.get('item_id'));
  const offset = Math.max(0, Math.min(1000000, Math.floor(Number(params.get('offset'))) || 0));
  const screen = params.get('screen');
  const state = ['pending','awaiting','needs_review'].includes(params.get('state')) ? params.get('state') : null;
  const [policy, sync, clock, item] = await Promise.all([
    db.prepare('SELECT * FROM blog_retention_policy WHERE id=1').first(),
    db.prepare('SELECT status,property,last_attempt,last_success,retry_at,probe_slug,probe_result,probe_at FROM blog_retention_sync WHERE id=1').first(),
    db.prepare('SELECT * FROM blog_warehouse_clock').first(),
    id > 0 && Number.isSafeInteger(id) ? db.prepare('SELECT status,note,created_at FROM blog_retention_queue WHERE work_item_id=? ORDER BY rowid DESC LIMIT 1').bind(id).first() : null
  ]);
  const canConfigure = authenticate(request, env, 'publish:editorial').authorized;
  if (id > 0) return json({ data: { policy, sync, today: { day: clock.local_day, used: clock.used }, item, can_configure: canConfigure } });
  if (screen==='settings') {
    const [usage, pending] = await Promise.all([
      db.prepare(`SELECT max(unixepoch(created_at)) AS last_preview, count(*) AS previews,
        count(applied_at) AS applied FROM content_daniel_rewrites`).first(),
      db.prepare("SELECT count(*) AS waiting,min(id) AS next_id FROM content_work_items WHERE stage='DANIEL_REVIEW'").first()
    ]);
    return json({ data: { ai:{ bound:Boolean(env.AI),...usage,...pending },can_configure:canConfigure } });
  }
  const pageSize = 12;
  const [counts, inventory, production, totals, signals, samples, overview, distribution] = await Promise.all([
    db.prepare(`SELECT count(*) AS total,count(*) FILTER(WHERE state='pending') AS stocked,
      count(*) FILTER(WHERE state='awaiting') AS awaiting,count(*) FILTER(WHERE state='needs_review') AS review,
      min(retry_at) FILTER(WHERE state='pending') AS earliest_retry FROM blog_warehouse_inventory`).first(),
    db.prepare(`SELECT work_item_id,title,state,created_at,note,retry_at FROM blog_warehouse_inventory
      WHERE (? IS NULL OR state=?)
      ORDER BY CASE state WHEN 'pending' THEN 0 WHEN 'needs_review' THEN 1 ELSE 2 END,created_at,queue_order,work_item_id LIMIT ? OFFSET ?`)
      .bind(state,state,pageSize,screen==='distribution' ? 0 : offset).all(),
    db.prepare('SELECT coalesce(sum(posts_per_week),0) AS weekly_target FROM pillar_config WHERE is_active=1 AND posts_per_week>0').first(),
    db.prepare(`SELECT count(*) AS tracked,count(u.first_indexed) AS indexed,
      count(*) FILTER(WHERE u.first_indexed IS NULL AND r.published_at+?<=?) AS overdue
      FROM blog_retention_urls u JOIN blog_retention_releases r USING(story_id) WHERE r.eligible=1`).bind(policy.normal_hours*HOUR,clock.observed_at).first(),
    db.prepare(`SELECT p.language,u.slug,r.published_at,u.result,u.first_indexed,u.last_checked
      FROM blog_retention_urls u JOIN blog_retention_releases r USING(story_id) JOIN posts p ON p.id=u.post_id
      WHERE r.eligible=1 ORDER BY (u.first_indexed IS NULL AND r.published_at+?<=?) DESC,r.published_at DESC,r.story_id,p.language DESC LIMIT 12`)
      .bind(policy.normal_hours*HOUR,clock.observed_at).all(),
    db.prepare(`SELECT p.language,s.slug,s.result,s.checked_at,s.property FROM blog_warehouse_gsc_sample s JOIN posts p ON p.id=s.post_id
      WHERE p.is_published=1 AND p.slug=s.slug ORDER BY s.checked_at DESC,p.language DESC LIMIT 6`).all(),
    screen==='overview' ? workflowOverview(db) : null,
    screen==='distribution' ? dispatchHistory(db,pageSize,offset) : null
  ]);
  const { earliest_retry, ...inventoryCounts } = counts;
  const warehouse = { ...inventoryCounts,...production,items:inventory.results,offset:screen==='distribution' ? 0 : offset,
    page_size:pageSize,interval_seconds:clock.interval_seconds,
    next_at:counts.stocked ? Math.max(clock.next_tick_at,Math.ceil((earliest_retry || 0)/600)*600) : null };
  const gsc = { ...totals,fresh:sync.status==='ready' && sync.last_success>=clock.observed_at-30*HOUR,urls:signals.results,samples:samples.results };
  gsc.tasks = indexingTasks({ policy, sync, gsc, stock:warehouse, today:clock.local_day, observedAt:clock.observed_at, canPublish:canConfigure });
  return json({ data: { policy, sync, today: { day:clock.local_day, used:clock.used, queued:counts.stocked }, item, can_configure:canConfigure,
    warehouse, gsc, ...(overview && {overview}), ...(distribution && {distribution}) } });
}

import { checkCoverage, verifyRecordedGate } from "./verify-blocker.mjs";
const CONSOLIDATE = new Set(['TOPIC_OVERLAP_SOURCE_UNPROVEN', 'OPTIMIZE_EXISTING_PUBLIC_PAGE', 'LEGACY_DRAFT_ADOPTED']);
const PUBLIC_STAGES = ['PUBLISHED', 'MEASURING'];
const pendingSQL = `SELECT request_id,status FROM blog_operational_requests WHERE kind='recheck_draft'
  AND work_item_id=? AND expected_version=? AND ((status='pending' AND expires_at>datetime('now'))
  OR (status='running' AND started_at>datetime('now','-30 minutes'))) LIMIT 1`;
const revisionSQL = `SELECT id FROM content_work_items WHERE revision_of_item_id=? AND cycle_kind='revision'
  AND stage='REVISION_BUILDING' ORDER BY id LIMIT 1`;

export class ActionError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function requireThat(condition, status, message) {
  if (!condition) throw new ActionError(status, message);
}
const conflict = 'Kartu atau draf berubah. Muat ulang sebelum melanjutkan.';
const reply = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
const parsedRefs = item => {
  try { const refs = JSON.parse(item.last_evidence_refs); return Array.isArray(refs) ? refs.filter(r => typeof r === 'string') : []; }
  catch { return []; }
};
// An unsuccessful assertion aborts the entire D1 batch, including the native board transition.
export function guard(db, condition, ...values) {
  return db.prepare(`INSERT INTO blog_generation_assertion(id,ok)
    VALUES(1,CASE WHEN (${condition}) THEN 1 ELSE 0 END) ON CONFLICT(id) DO UPDATE SET ok=excluded.ok`).bind(...values);
}
function sourceFor(item) {
  if (item.keyword_queue_id && item.source_ref === 'queue:' + item.keyword_queue_id)
    return { keyword: item.keyword_queue_id, query: null, ref: item.source_ref };
  if (item.opportunity_query && (item.source_ref === 'gsc:' + item.opportunity_query ||
    (item.source_type === 'gsc' && item.source_ref === 'opportunity:' + item.opportunity_query && item.primary_query === item.opportunity_query)))
    return { keyword: null, query: item.opportunity_query, ref: 'gsc:' + item.opportunity_query };
  return null;
}
const sharedSQL = 'SELECT 1 FROM content_work_items WHERE id<>? AND (id_post_id=? OR en_post_id=?)';
async function repairPlan(db, item) {
  if (CONSOLIDATE.has(item.blocker_code)) {
    const refs = parsedRefs(item);
    const work = refs.map(r => /^(?:content_work_items|work_item):(\d+)$/.exec(r)).find(Boolean);
    const post = refs.map(r => /^posts:(\d+)$/.exec(r)).find(m => m && Number(m[1]) !== item.id_post_id);
    const target = (work || post) && await db.prepare(`SELECT w.id,w.version,w.stage,p.id post_id,p.title,p.slug
      FROM content_work_items w JOIN posts p ON p.id=w.id_post_id
      WHERE ${work ? 'w.id' : 'p.id'}=? AND w.id<>? AND w.stage IN ('PUBLISHED','MEASURING')
        AND p.is_published=1 AND p.language='id' ORDER BY w.id LIMIT 1`).bind(Number((work || post)[1]), item.id).first();
    if (!target || (item.blocker_code === 'LEGACY_DRAFT_ADOPTED' && target.post_id !== item.id_post_id))
      return { mode: 'held', message: 'Artikel utama pada bukti kartu belum dapat diverifikasi.' };
    return { mode: item.blocker_code === 'LEGACY_DRAFT_ADOPTED' ? 'adopted' : 'consolidate', target };
  }
  if (item.resume_stage === 'AUTOMATED_QC' && item.blocker_code === 'BLOG_AGENT_GATE_FAILED') {
    const post = item.id_post_id && await db.prepare('SELECT * FROM posts WHERE id=?').bind(item.id_post_id).first();
    const source = sourceFor(item);
    if (post && !post.is_published && post.language === 'id' && item.pillar_id && post.pillar_id === item.pillar_id &&
        source && !(await db.prepare(sharedSQL).bind(item.id, post.id, post.id).first()))
      return { mode: 'recheck', post, source };
    return { mode: 'held', message: 'Verifikasi sumber, pilar, dan kepemilikan draf diperlukan untuk menjalankan QC.' };
  }
  if (item.resume_stage && ![...PUBLIC_STAGES, 'REJECTED', 'BLOCKED'].includes(item.resume_stage))
    return { mode: 'resume' };
  return { mode: 'held', message: 'Tahap asal kartu belum dapat diverifikasi.' };
}
function canonicalSteps(db, item, plan, reason, key, actor, statements) {
  const t = plan.target;
  const ref = 'board-merge:' + key;
  const evidence = JSON.stringify(['content_work_items:' + item.id,'content_work_items:' + t.id,'posts:' + t.post_id]);
  statements.push(
    db.prepare(`INSERT INTO content_work_items(source_type,source_ref,cycle_kind,primary_query,pillar_id,landing_page_url,cta_snapshot,
      stage,revision_of_item_id,owner_type,owner_id,last_action,last_actor_type,last_actor_id,last_reason,last_evidence_refs,last_request_id)
      SELECT 'revision',?,'revision',primary_query,pillar_id,landing_page_url,cta_snapshot,'REVISION_BUILDING',id,'user',?,
        'start_revision','user',?,?,?,? FROM content_work_items WHERE id=? AND NOT EXISTS(${revisionSQL})`)
      .bind(ref,actor,actor,reason,evidence,key + ':brief',t.id,t.id),
    db.prepare(`INSERT INTO content_audit_events(work_item_id,event_type,actor_type,actor_id,to_stage,version_before,version_after,reason,evidence_refs,request_id)
      SELECT id,'start_revision','user',?,'REVISION_BUILDING',0,1,?,?,? FROM content_work_items WHERE source_type='revision' AND source_ref=?`)
      .bind(actor,reason,evidence,key + ':brief',ref)
  );
}
async function digest(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2,'0')).join('');
}
const resolutionSelect = `SELECT a.request_id,a.action,a.work_item_id,a.actor,a.payload_hash,a.expected_version,a.target_id,a.revision_id,
  r.blocker_code,r.problem,r.status,r.evidence_json,o.status job_status,o.started_at,o.expires_at,o.outcome_json
  FROM content_board_actions a LEFT JOIN content_board_resolutions r USING(request_id)
  LEFT JOIN blog_operational_requests o USING(request_id)`;
const successCriteria = {
  recheck:'QC harus lulus pada draf yang sudah dikoreksi, termasuk pemeriksaan yang menghentikan kartu.',
  consolidate:'Artikel utama harus terbit dan isinya harus menjawab kebutuhan pembaca yang memicu temuan.',
  adopted:'Artikel yang terbit melalui kartu utama harus memiliki ID draf yang sama.',
  resume:'Pemeriksaan yang gagal harus memiliki hasil lulus untuk artefak saat ini.'
};
function report(row) {
  if (!row) return null;
  const evidence = JSON.parse(row.evidence_json || '{}');
  let status = row.status;
  if (!status && row.action==='consolidate' && row.revision_id) status='unverified_brief';
  if (status === 'pending' && (['failed','expired'].includes(row.job_status) ||
      (row.job_status === 'pending' && Date.parse(row.expires_at+'Z') <= Date.now()) ||
      (row.job_status === 'running' && Date.parse(row.started_at+'Z') < Date.now()-30*60*1000))) {
    status = 'needs_input';
    evidence.next = 'Proses pemeriksaan terhenti. Jalankan kembali untuk memeriksa draf yang tersimpan.';
  }
  return {action:row.action,status,problem:row.problem,evidence,revision_id:row.revision_id,target_id:row.target_id};
}
const experienceFields = 'point_of_view_id,point_of_view_en,source_hash,source_version';
function experienceText(value, optional = false) {
  if (optional && (value == null || value === '')) return null;
  requireThat(typeof value === 'string',422,'Tuliskan pengalaman Daniel sebelum melanjutkan.');
  const normalized=value.replace(/\r\n?/g,'\n').trim();
  if (optional && !normalized) return null;
  requireThat(normalized && [...normalized].length<=4000 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(normalized),422,
    'Isi sudut pandang Daniel dengan 1–4.000 karakter teks.');
  return normalized;
}
export function danielInput(value) {
  const id=experienceText(value?.text_id), en=experienceText(value?.text_en,true);
  requireThat(typeof value?.source_hash==='string' && /^[a-f0-9]{64}$/u.test(value.source_hash),409,conflict);
  return {id,en,hash:value.source_hash};
}
export async function matchDanielReplay(db,requestId,note,version) {
  const e=await db.prepare('SELECT '+experienceFields+' FROM content_daniel_experiences WHERE request_id=?').bind(requestId).first();
  return !!e && e.point_of_view_id===note.id && e.point_of_view_en===note.en && e.source_hash===note.hash && e.source_version===version;
}
export async function reviewedSource(db,item,hashPost) {
  if (!item.id_post_id || !item.id_content_hash) return null;
  const p=await db.prepare("SELECT * FROM posts WHERE id=? AND is_published=0 AND COALESCE(language,'id')='id'").bind(item.id_post_id).first();
  return p && await hashPost(p)===item.id_content_hash ? p : null;
}
export function returnedByHerald(item) {
  return item.stage==='DRAFT_BUILDING' && item.last_action==='return_for_revision' &&
    item.last_actor_type==='service' && item.last_actor_id==='herald-worker';
}
export async function recordDanielExperience(db,item,note,actor,key,hashPost) {
  const post=await reviewedSource(db,item,hashPost);
  requireThat(post && item.id_content_hash===note.hash,409,'Draf Indonesia berubah sejak diperiksa. Muat ulang kartu dan periksa versi terbarunya.');
  return [samePost(db,post),db.prepare(`INSERT INTO content_daniel_experiences
    (work_item_id,source_version,source_post_id,source_hash,point_of_view_id,point_of_view_en,recorded_by,request_id)
    VALUES(?,?,?,?,?,?,?,?)`).bind(item.id,item.version,post.id,note.hash,note.id,note.en,actor,key)];
}
async function view(db,item,permissions,hooks) {
  const latest = await db.prepare(resolutionSelect+" WHERE a.work_item_id=? AND (r.request_id IS NOT NULL OR (a.action='consolidate' AND a.revision_id IS NOT NULL)) ORDER BY a.rowid DESC LIMIT 1").bind(item.id).first();
  const data={id:item.id,version:item.version,stage:item.stage,resume_stage:item.resume_stage,reason:item.blocker_reason,
    can_fix:false,can_discard:false,resolution:report(latest)};
  const briefs=await db.prepare(`SELECT a.work_item_id,a.reason,a.target_id,p.title,p.slug,
    CASE WHEN EXISTS(SELECT 1 FROM content_board_actions next JOIN content_board_resolutions done USING(request_id)
      WHERE next.work_item_id=a.work_item_id AND next.target_id=a.target_id AND next.rowid>a.rowid AND done.status='verified')
      THEN 'verified' ELSE r.status END AS status FROM content_board_actions a
    LEFT JOIN content_board_resolutions r ON r.request_id=a.request_id
    JOIN content_work_items w ON w.id=a.target_id JOIN posts p ON p.id=w.id_post_id WHERE a.revision_id=?
    AND (r.status IS NULL OR r.status='awaiting_revision') ORDER BY a.rowid`).bind(item.id).all();
  data.briefs=briefs.results;
  const revision=returnedByHerald(item);
  if (item.stage==='DANIEL_REVIEW' || revision) {
    const canApprove=permissions.includes('approve:editorial');
    const draft=canApprove && !item.en_post_id ? await reviewedSource(db,item,hooks.hashPost) : null;
    data.experience={can_record:!!draft,source_hash:item.id_content_hash,herald_revision:revision,
      review_reason:revision ? item.last_reason : null,
      draft:draft ? {title:draft.title,content:draft.content} : null,
      message:!canApprove ? 'Menunggu sudut pandang Daniel dari peninjau editorial.' :
        !draft ? 'Draf Indonesia belum cocok dengan versi yang lolos pemeriksaan. Kembalikan untuk revisi.' : null};
    if (draft && hooks.rewriteState) Object.assign(data.experience,await hooks.rewriteState(db,item));
  } else if (['TWIN_BUILDING','TWIN_QC','READY_TO_PUBLISH','PUBLISHED','MEASURING'].includes(item.stage)) {
    const saved=await db.prepare('SELECT point_of_view_id,point_of_view_en FROM content_daniel_experiences WHERE work_item_id=? AND source_hash=? ORDER BY source_version DESC LIMIT 1').bind(item.id,item.id_content_hash).first();
    if (saved) data.experience={saved};
  }
  if (item.stage !== 'BLOCKED') return data;
  const plan=await repairPlan(db,item);
  data.mode=plan.mode;
  data.criteria=successCriteria[plan.mode];
  data.target=plan.target;
  data.message=plan.message;
  data.can_discard=permissions.includes('approve:editorial');
  data.can_fix=plan.mode!=='held' && permissions.includes('operate:editorial') &&
    (!['adopted','consolidate'].includes(plan.mode) || data.can_discard);
  if (plan.mode==='recheck') {
    data.pending=!!await db.prepare(pendingSQL).bind(item.id,item.version).first();
    if (data.resolution?.status==='needs_input' && data.resolution.evidence.faq_required) {
      let faq;
      try { faq=JSON.parse(plan.post.faq || '[]'); } catch { faq=[]; }
      data.faq=(Array.isArray(faq)?faq:[]).map(f=>({question:f?.question??f?.q??'',answer:f?.answer??f?.a??''}));
    }
  }
  return data;
}

function sameItem(db,item) {
  return guard(db,`EXISTS(SELECT 1 FROM content_work_items WHERE id=? AND stage='BLOCKED' AND version=? AND blocker_code IS ?
    AND source_ref=? AND id_post_id IS ? AND id_content_hash IS ? AND last_evidence_refs IS ?)`,
    item.id,item.version,item.blocker_code,item.source_ref,item.id_post_id,item.id_content_hash,item.last_evidence_refs);
}
export function samePost(db,p) {
  return guard(db,`EXISTS(SELECT 1 FROM posts WHERE id=? AND is_published IS ? AND language IS ? AND
    title IS ? AND description IS ? AND content IS ? AND faq IS ? AND howto_steps IS ? AND hero_alt IS ? AND slug IS ?)`,
    p.id,p.is_published,p.language,p.title,p.description,p.content,p.faq,p.howto_steps,p.hero_alt,p.slug);
}
function suppliedInput(data,previous) {
  if (data == null) return null;
  requireThat(previous?.status==='needs_input' && typeof data==='object',422,'Periksa penyebab yang masih terbuka terlebih dahulu.');
  const fields=previous.evidence.fields || [];
  const parsed={};
  if (data.passages) {
    requireThat(Array.isArray(data.passages) && data.passages.length<=40 && data.passages.every(p=>
      fields.some(f=>f.id===p?.id && f.text===p.original) && typeof p.text==='string' && p.text.trim().length>=12 && p.text.length<=3200),
      422,'Koreksi harus mengacu pada kalimat yang ditandai pemeriksa.');
    parsed.passages=data.passages.map(({id,text})=>({id,text}));
  }
  if (data.faq) {
    requireThat(previous.evidence.faq_required && Array.isArray(data.faq) && data.faq.length>=3 && data.faq.length<=40 &&
      data.faq.every(f=>typeof f?.question==='string' && f.question.length<=1000 && typeof f.answer==='string' && f.answer.length<=10000),
      422,'Lengkapi pertanyaan beserta jawaban FAQ.');
    parsed.faq=data.faq;
  }
  return parsed;
}
async function runAction(request,env,item,body,key,actor,fingerprint,hooks) {
  const db=env.BLOG_DB, id=item.id;
  const plan=body.action==='discard'?{mode:'discard'}:await repairPlan(db,item);
  const mode=plan.mode;
  requireThat(mode!=='held',422,plan.message);
  if (plan.target) {
    const auth=hooks.authenticate(request,env,'approve:editorial');
    if (!auth.authorized) return auth.response;
    requireThat(body.target_id===plan.target.id && body.target_version===plan.target.version,409,conflict);
  }
  const problem=item.blocker_reason || 'Tahap editorial memerlukan verifikasi.';
  const stmts=[sameItem(db,item)];
  const refs=['content_work_items:'+id,...parsedRefs(item).slice(0,35),'content_board_actions:'+key];
  let reason=problem, status='pending', proof={}, input=null, nativeAction=null;
  if (mode==='discard') {
    requireThat(typeof body.reason==='string' && body.reason.trim().length>=10 && body.reason.length<=1800,422,'Sertakan alasan membuang kartu.');
    reason=body.reason.trim();
    stmts.push(db.prepare(`UPDATE content_board_resolutions SET status='cancelled',updated_at=datetime('now') WHERE status='pending' AND
      request_id IN(SELECT request_id FROM content_board_actions WHERE work_item_id=? AND expected_version=?)`).bind(id,item.version),
      db.prepare(`UPDATE blog_operational_requests SET status='failed',finished_at=datetime('now'),outcome_json='{"outcome":"discarded_by_editor"}'
        WHERE kind='recheck_draft' AND work_item_id=? AND expected_version=? AND status IN ('pending','running')`).bind(id,item.version));
    nativeAction='daniel_reject';
  } else if (mode==='recheck') {
    const p=plan.post, hash=await hooks.hashPost(p);
    requireThat(item.id_content_hash===hash,409,'Draf tersimpan berbeda dari artefak kartu. Perbarui tautan draf sebelum menjalankan QC.');
    if (body.input) {
      const last=await db.prepare(resolutionSelect+' WHERE a.work_item_id=? AND a.expected_version=? AND r.request_id IS NOT NULL ORDER BY a.rowid DESC LIMIT 1').bind(id,item.version).first();
      requireThat(last && report(last)?.evidence.artifact_hash===hash,409,conflict);
      input=suppliedInput(body.input,report(last));
    }
    reason='Selesaikan temuan QC pada draf tersimpan dan verifikasi ulang semua pemeriksaan.';
    stmts.push(samePost(db,p),guard(db,`NOT EXISTS(${pendingSQL}) AND NOT EXISTS(${sharedSQL})`,id,item.version,id,p.id,p.id),
      db.prepare(`INSERT INTO blog_operational_requests(request_id,kind,keyword_id,opportunity_query,expected_source_ref,requested_by,reason,
        expires_at,work_item_id,post_id,expected_hash,expected_version) VALUES(?,'recheck_draft',?,?,?,?,?,datetime('now','+6 hours'),?,?,?,?)`)
      .bind(key,plan.source.keyword,plan.source.query,plan.source.ref,actor,reason,id,p.id,hash,item.version));
  } else if (plan.target) {
    const t=plan.target;
    const target=await db.prepare('SELECT * FROM posts WHERE id=?').bind(t.post_id).first();
    requireThat(target?.is_published && target.language==='id',409,conflict);
    stmts.push(samePost(db,target),guard(db,`EXISTS(SELECT 1 FROM content_work_items WHERE id=? AND version=? AND id_post_id=? AND stage IN ('PUBLISHED','MEASURING'))`,t.id,t.version,t.post_id));
    refs.push('content_work_items:'+t.id,'posts:'+t.post_id);
    proof={post_id:t.post_id,slug:t.slug,target_hash:await hooks.hashPost(target)};
    if (mode==='adopted') {
      requireThat(t.post_id===item.id_post_id,409,conflict);
      status='verified'; reason='Draf yang sama sudah terbit melalui kartu utama #'+t.id+'.';
      proof.summary=reason;
    } else {
      const source=await db.prepare('SELECT * FROM posts WHERE id=?').bind(item.id_post_id).first();
      requireThat(source && !source.is_published && source.id!==target.id,422,'Perlu verifikasi hubungan antara draf dan artikel utama.');
      stmts.push(samePost(db,source));
      proof.source_hash=await hooks.hashPost(source);
      const old=await db.prepare(resolutionSelect+" WHERE a.work_item_id=? AND a.expected_version=? AND r.status='awaiting_revision' ORDER BY a.rowid DESC LIMIT 1").bind(id,item.version).first();
      const prior=report(old);
      if (prior && prior.evidence.target_hash===proof.target_hash && prior.evidence.source_hash===proof.source_hash && old.target_id===t.id) return reply(prior);
      const checked=await checkCoverage(env.AI,item,source,target);
      proof={...proof,...checked};
      if (checked.verified) { status='verified';reason=checked.summary; }
      else if (checked.temporary) { status='needs_input';reason=checked.summary; }
      else {
        status='awaiting_revision';
        reason=checked.gaps.join('\n').slice(0,1700);
        canonicalSteps(db,item,plan,reason,key,actor,stmts);
        stmts.push(guard(db,`NOT EXISTS(SELECT 1 FROM content_board_resolutions r JOIN content_board_actions a USING(request_id)
          WHERE a.work_item_id=? AND a.expected_version=? AND r.status='awaiting_revision' AND json_extract(r.evidence_json,'$.target_hash')=?
          AND json_extract(r.evidence_json,'$.source_hash')=?)`,id,item.version,proof.target_hash,proof.source_hash));
      }
    }
    if (status==='verified') nativeAction='daniel_reject'; // Close only the redundant source. The receipt identifies the verified canonical result.
  } else {
    const checked=await verifyRecordedGate(db,item,parsedRefs(item));
    if (checked?.length) {
      status='verified';reason='Pemeriksaan yang memblokir kartu telah lulus untuk artefak saat ini.';
      proof={summary:reason,gates:checked};
      for (const g of checked) {
        stmts.push(guard(db,`(SELECT id FROM content_gate_results WHERE work_item_id=? AND gate_key=? ORDER BY id DESC LIMIT 1)=?`,id,g.gate,g.id));
        refs.push('content_gate_results:'+g.id);
      }
      nativeAction='unblock';
    } else {
      status='needs_input';reason='Tahap asal belum mencatat hasil lulus yang menggantikan pemeriksaan gagal pada artefak ini.';
      proof={next:reason,stage:item.resume_stage};
    }
  }
  const revision=status==='awaiting_revision';
  stmts.push(db.prepare(`INSERT INTO content_board_actions(request_id,work_item_id,expected_version,actor,payload_hash,action,reason,target_id,revision_id)
    VALUES(?,?,?,?,?,?,?,?,${revision?'('+revisionSQL+')':'NULL'})`)
    .bind(key,id,item.version,actor,fingerprint,mode,reason,plan.target?.id??null,...(revision?[plan.target.id]:[])));
  if (mode!=='discard') stmts.push(db.prepare(`INSERT INTO content_board_resolutions(request_id,blocker_code,problem,status,input_json,evidence_json)
    VALUES(?,?,?,?,?,?)`).bind(key,item.blocker_code,problem,status,input?JSON.stringify(input):null,JSON.stringify(proof)));
  if (nativeAction) {
    const headers=new Headers(request.headers);
    headers.set('Idempotency-Key',key);
    const req=new Request(request.url,{method:'POST',headers,body:JSON.stringify({action:nativeAction,from_stage:'BLOCKED',
      to_stage:nativeAction==='unblock'?item.resume_stage:'REJECTED',expected_version:item.version,reason:reason.slice(0,1800),evidence_refs:[...new Set(refs)]})});
    const result=await hooks.transition(req,env,String(id),stmts);
    if (!result.ok) return result;
  } else await db.batch(stmts);
  const saved=await db.prepare(resolutionSelect+' WHERE a.request_id=?').bind(key).first();
  requireThat(saved,409,conflict);
  return reply(report(saved));
}

export async function handleBoardActions(request,env,id,hooks) {
  const db=env.BLOG_DB;
  try {
    const get=request.method==='GET';
    if (!get && request.method!=='POST') return reply({error:'Metode tidak didukung.'},405);
    const read=hooks.authenticate(request,env,'read:editorial');
    if (!read.authorized) return read.response;
    const item=await db.prepare('SELECT * FROM content_work_items WHERE id=?').bind(id).first();
    requireThat(item,404,'Kartu tidak ditemukan.');
    if (get) return reply(await view(db,item,hooks.permissions(request,env).permissions,hooks));
    const origin=request.headers.get('Origin');
    requireThat((!origin||origin===new URL(request.url).origin) && request.headers.get('Content-Type')?.split(';')[0].trim()==='application/json',403,'Permintaan tidak valid.');
    const raw=await request.text();
    requireThat(raw.length<=220000,413,'Permintaan terlalu besar.');
    let body;
    try {body=JSON.parse(raw);} catch {throw new ActionError(400,'JSON tidak valid.');}
    requireThat(body && ['repair','discard'].includes(body.action),422,'Muat ulang kartu untuk menggunakan tindakan yang tersedia.');
    const auth=hooks.authenticate(request,env,body.action==='discard'?'approve:editorial':'operate:editorial');
    if (!auth.authorized) return auth.response;
    const reqId=request.headers.get('Idempotency-Key')||'';
    requireThat(/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(reqId),400,'ID permintaan tidak valid.');
    const key='board:'+reqId, actor=auth.email.toLowerCase(), fingerprint=await digest(raw);
    const replay=async()=>{
      const old=await db.prepare(resolutionSelect+' WHERE a.request_id=?').bind(key).first();
      if (!old) return null;
      requireThat(old.work_item_id===id && old.actor===actor && old.payload_hash===fingerprint,409,'ID permintaan sudah digunakan.');
      return reply(report(old));
    };
    const prior=await replay();
    if (prior) return prior;
    requireThat(item.stage==='BLOCKED' && item.version===body.expected_version,409,conflict);
    requireThat(body.action!=='repair' || (body.content===undefined && body.evidence===undefined && body.reason===undefined),409,'Alur perbaikan sudah diperbarui. Muat ulang kartu.');
    try {
      const result=await runAction(request,env,item,body,key,actor,fingerprint,hooks);
      return result.ok ? result : await replay() || result;
    } catch(error) {
      const done=await replay();
      if (done) return done;
      if (/CHECK constraint|UNIQUE constraint/i.test(String(error))) throw new ActionError(409,conflict);
      throw error;
    }
  } catch(error) {
    if (!(error instanceof ActionError)) console.error('content-board-actions',error.name);
    return reply({error:error instanceof ActionError?error.message:'Tindakan belum selesai. Coba lagi.'},error.status||500);
  }
}

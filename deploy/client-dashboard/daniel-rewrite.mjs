import {ActionError,guard,reviewedSource,samePost} from './content-board-actions.mjs';
import {readerParagraphs,rewriteArticle,RewriteQualityError,suppliedLinks} from './daniel-prose.mjs';

const conflict='Versi kartu atau draf sudah berubah. Muat ulang sebelum melanjutkan.';
const check=(ok,status,message)=>{if(!ok)throw new ActionError(status,message);};
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
const projection='id,context,requested_links,added_links,preserved_links,revised_content,experience_excerpt,result_hash';
const preview=r=>({id:r.id,context:r.context,links:JSON.parse(r.requested_links),added:JSON.parse(r.added_links),
  preserved:r.preserved_links,content:r.revised_content,reader:readerParagraphs(r.revised_content),excerpt:r.experience_excerpt,result_hash:r.result_hash});
const readySQL="SELECT id,experience_excerpt,context,requested_links FROM content_daniel_rewrites WHERE work_item_id=? AND post_id=? AND result_hash=? AND applied_at IS NOT NULL AND qc_status='pass' ORDER BY rowid DESC LIMIT 1";

export async function rewriteState(db,item) {
  const [proposal,applied]=await Promise.all([
    db.prepare('SELECT '+projection+' FROM content_daniel_rewrites WHERE work_item_id=? AND post_id=? AND source_hash=? AND source_version=? AND applied_at IS NULL ORDER BY rowid DESC LIMIT 1')
      .bind(item.id,item.id_post_id,item.id_content_hash,item.version).first(),
    db.prepare(readySQL).bind(item.id,item.id_post_id,item.id_content_hash).first()
  ]);
  return {preview:proposal?preview(proposal):null,integrated:applied?{id:applied.id,excerpt:applied.experience_excerpt,
    context:applied.context,links:JSON.parse(applied.requested_links)}:null};
}
export async function assertReviewedRewrite(db,item,note) {
  const row=await db.prepare(readySQL).bind(item.id,item.id_post_id,item.id_content_hash).first();
  check(row && note.id===row.experience_excerpt && !note.en,422,'Terapkan pratinjau dan tunggu pemeriksaan versi baru sebelum lanjut ke Twin Building.');
}

const current=(db,item)=>guard(db,`EXISTS(SELECT 1 FROM content_work_items WHERE id=? AND stage='DANIEL_REVIEW'
  AND version=? AND id_post_id=? AND id_content_hash=? AND en_post_id IS NULL)`,item.id,item.version,item.id_post_id,item.id_content_hash);
const unchangedPost=(db,post)=>[samePost(db,post),guard(db,'EXISTS(SELECT 1 FROM posts WHERE id=? AND pillar_id IS ? AND hero_image IS ? AND pub_date IS ?)',
  post.id,post.pillar_id,post.hero_image,post.pub_date)];
function cleanInputs(body) {
  const context=typeof body.context==='string'?body.context.replace(/\r\n?/g,'\n').trim():'';
  check(context && [...context].length<=6000 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(context),422,'Isi konteks pengalaman Daniel, maksimal 6.000 karakter.');
  try{return {context,links:suppliedLinks(body.links??'')};}
  catch(e){throw new ActionError(422,e.message);}
}
function replayGenerate(row,item,body,actor,input) {
  check(row.work_item_id===item.id && row.created_by===actor && row.source_version===body.expected_version &&
    row.source_hash===body.source_hash && row.context===input.context && row.requested_links===JSON.stringify(input.links),409,'ID permintaan sudah dipakai untuk masukan lain.');
  return reply({preview:preview(row)});
}
async function generate(env,item,post,body,key,actor,hooks,input) {
  const db=env.BLOG_DB;
  check(env.AI,503,'Workers AI belum tersedia. Coba lagi.');
  const related=await db.prepare(`SELECT title,slug FROM posts WHERE is_published=1 AND language='id'
    AND pillar_id=? AND id<>? ORDER BY pub_date DESC,id DESC LIMIT 70`).bind(item.pillar_id,post.id).all();
  let result;
  try { result=await rewriteArticle(env.AI,post,input.context,input.links,related.results||[]); }
  catch(e) {throw new ActionError(e instanceof RewriteQualityError?422:503,e instanceof RewriteQualityError?e.message:'Workers AI belum menghasilkan pratinjau. Konteks tetap tersedia untuk dicoba lagi.');}
  const hash=await hooks.hashPost({...post,content:result.content});
  check(hash!==item.id_content_hash,422,'Hasil masih sama dengan draf asli.');
  const insert=db.prepare(`INSERT INTO content_daniel_rewrites
    (id,work_item_id,post_id,source_version,source_hash,context,requested_links,added_links,preserved_links,revised_content,experience_excerpt,result_hash,created_by)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(key,item.id,post.id,item.version,item.id_content_hash,input.context,JSON.stringify(input.links),
      JSON.stringify(result.added),result.preserved,result.content,result.excerpt,hash,actor);
  try {await db.batch([current(db,item),...unchangedPost(db,post),insert]);}
  catch(e) {
    const existing=await db.prepare('SELECT * FROM content_daniel_rewrites WHERE id=?').bind(key).first();
    if(existing) return replayGenerate(existing,item,body,actor,input);
    throw e;
  }
  return reply({preview:{id:key,context:input.context,links:input.links,...result,reader:readerParagraphs(result.content),result_hash:hash}});
}

async function apply(env,item,post,row,actor,hooks) {
  const db=env.BLOG_DB, prefix='rewrite:'+row.id;
  check(row.post_id===post.id && row.source_version===item.version && row.source_hash===item.id_content_hash &&
    await hooks.hashPost({...post,content:row.revised_content})===row.result_hash,409,conflict);
  const evidence=JSON.stringify(['daniel_rewrite:'+row.id,'posts:'+post.id]);
  const media=await hooks.media(env,item,post,row.result_hash);
  const statements=[current(db,item),...unchangedPost(db,post),
    guard(db,'EXISTS(SELECT 1 FROM content_daniel_rewrites WHERE id=? AND applied_at IS NULL) AND NOT EXISTS(SELECT 1 FROM content_work_items WHERE id<>? AND (id_post_id=? OR en_post_id=?))',
      row.id,item.id,post.id,post.id),...media.before,
    db.prepare(`INSERT INTO content_approvals(work_item_id,gate,decision,reviewer_id,artifact_hash,reason)
      VALUES(?,'daniel','revise',?,?,'Daniel Experience: pratinjau dipilih untuk pemeriksaan ulang')`).bind(item.id,actor,item.id_content_hash),
    db.prepare(`UPDATE content_work_items SET stage='DRAFT_BUILDING',outcome='revise',version=version+1,last_action='daniel_revise',
      last_actor_type='user',last_actor_id=?,last_reason='Terapkan pratinjau Daniel Experience',last_evidence_refs=?,last_request_id=?,updated_at=datetime('now') WHERE id=?`)
      .bind(actor,evidence,prefix+':revise',item.id),
    db.prepare("UPDATE posts SET content=?,updated_at=datetime('now') WHERE id=?").bind(row.revised_content,post.id),...media.after,
    db.prepare(`UPDATE content_work_items SET stage='AUTOMATED_QC',resume_stage=NULL,version=version+1,id_content_hash=?,last_action='draft_ready',
      last_actor_type='user',last_actor_id=?,last_reason='Periksa ulang isi draf yang dipilih',last_evidence_refs=?,last_request_id=?,updated_at=datetime('now') WHERE id=?`)
      .bind(row.result_hash,actor,evidence,prefix+':qc',item.id),
    db.prepare("UPDATE content_daniel_rewrites SET applied_by=?,applied_at=datetime('now'),qc_status='pending' WHERE id=?").bind(actor,row.id)];
  try {await db.batch(statements);}
  catch(e) {
    const done=await db.prepare('SELECT applied_by FROM content_daniel_rewrites WHERE id=?').bind(row.id).first();
    if(done?.applied_by!==actor) throw e;
  }
  return reply({applied:true,id:row.id});
}
export async function handleDanielRewrite(request,env,id,hooks) {
  try {
    const auth=hooks.authenticate(request,env,'approve:editorial');
    if(!auth.authorized) return auth.response;
    check(request.method==='POST',405,'Gunakan POST.');
    check((!request.headers.get('Origin')||request.headers.get('Origin')===new URL(request.url).origin) &&
      request.headers.get('Content-Type')?.split(';')[0].trim()==='application/json',403,'Permintaan tidak valid.');
    const raw=await request.text();check(raw.length<=30000,413,'Masukan terlalu besar.');
    let body;try{body=JSON.parse(raw);}catch{throw new ActionError(400,'JSON tidak valid.');}
    check(body && ['generate','apply'].includes(body.action),422,'Pilih tindakan penulisan ulang.');
    const db=env.BLOG_DB,actor=auth.email;
    const key=body.action==='generate'?request.headers.get('Idempotency-Key'):body.preview_id;
    check(typeof key==='string' && /^[a-zA-Z0-9_-]{8,100}$/.test(key),422,'ID pratinjau tidak valid.');
    const item=await db.prepare('SELECT * FROM content_work_items WHERE id=?').bind(id).first();
    check(item,404,'Kartu tidak ditemukan.');
    const row=await db.prepare('SELECT * FROM content_daniel_rewrites WHERE id=?').bind(key).first();
    const input=body.action==='generate'?cleanInputs(body):null;
    if(body.action==='apply') {
      check(row && row.work_item_id===id,404,'Pratinjau tidak ditemukan.');
      check(row.source_hash===body.source_hash && row.source_version===body.expected_version,409,conflict);
      if(row.applied_at) return reply({applied:true,id:row.id});
    }
    check(item.stage==='DANIEL_REVIEW' && item.version===body.expected_version && item.id_content_hash===body.source_hash && !item.en_post_id,409,conflict);
    const post=await reviewedSource(db,item,hooks.hashPost);
    check(post,409,conflict);
    if(input && row) return replayGenerate(row,item,body,actor,input);
    return input?await generate(env,item,post,body,key,actor,hooks,input):await apply(env,item,post,row,actor,hooks);
  } catch(e) {
    if(e instanceof ActionError) return reply({error:e.message},e.status);
    if(/CHECK constraint|UNIQUE constraint|MEDIA_PACKAGE_/.test(String(e))) return reply({error:'Draf atau bukti media berubah. Muat ulang kartu untuk memeriksanya.'},409);
    console.error('daniel-rewrite',e.name);
    return reply({error:'Permintaan penulisan ulang belum berhasil.'},500);
  }
}

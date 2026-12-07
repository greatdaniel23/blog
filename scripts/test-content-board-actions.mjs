import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {handleBoardActions, reviewEdits} from '../deploy/client-dashboard/content-board-actions.mjs';

const migration = readFileSync(new URL('../migrations/0019_content_board_actions.sql',import.meta.url),'utf8');
const paragraph = 'Komisi properti ini pasti mencapai 30% per transaksi.';
const replacement = 'Komisi dapat berbeda sesuai dengan perjanjian properti.';

test('usulan AI harus merujuk kutipan unik dan tidak dapat menambahkan angka atau sumber',() => {
  const text = paragraph + ' Pengantar yang sama. Pengantar yang sama.';
  assert.deepEqual(reviewEdits(text,[
    {before:'Pengantar yang sama.',after:replacement},
    {before:paragraph,after:'Gunakan angka 45%.'},
    {before:paragraph,after:'Biaya pasti tinggi [sumber].'},
    {before:paragraph,after:replacement},
    {before:paragraph,after:replacement}
  ]),[{before:paragraph,after:replacement}]);
});

function fixture() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(`
    CREATE TABLE content_work_items(id INTEGER PRIMARY KEY,version,stage,resume_stage,blocker_code,blocker_reason,keyword_queue_id,opportunity_query,
      source_type,source_ref,id_post_id,en_post_id,id_content_hash,pillar_id,last_evidence_refs);
    CREATE TABLE posts(id INTEGER PRIMARY KEY,language,is_published,pillar_id,title,description,content,faq,howto_steps,hero_alt,slug,updated_at);
    CREATE TABLE blog_generation_assertion(id INTEGER PRIMARY KEY,ok INTEGER CHECK(ok=1));
    CREATE TABLE blog_operational_requests(request_id PRIMARY KEY,kind,keyword_id,opportunity_query,expected_source_ref,requested_by,reason,expires_at,
      work_item_id,post_id,expected_hash,expected_version,status DEFAULT 'pending',started_at,finished_at,outcome_json,created_at DEFAULT CURRENT_TIMESTAMP);
    INSERT INTO content_work_items VALUES(1,7,'BLOCKED','AUTOMATED_QC','BLOG_AGENT_GATE_FAILED','FAQ',5,NULL,'legacy_queue','queue:5',9,NULL,'hash-0','hotel','[]');
    INSERT INTO posts VALUES(9,'id',0,'hotel','Judul artikel',NULL,'Draf artikel.','[{"q":"Pertanyaan awal?","a":"Jawaban yang benar."}]',NULL,NULL,'artikel',NULL);
  `);
  sql.exec(migration);
  function prepared(query,args=[]) {
    const s = sql.prepare(query);
    return {bind:(...v)=>prepared(query,v),first:async()=>s.get(...args) ?? null,all:async()=>({results:s.all(...args)}),run:()=>s.run(...args)};
  }
  const db = {prepare:prepared,batch:async stmts=>{
    sql.exec('BEGIN');
    try { for(const s of stmts)s.run(); sql.exec('COMMIT'); } catch(e){ sql.exec('ROLLBACK'); throw e; }
  }};
  const permissions=['read:editorial','operate:editorial'];
  const hashPost=async post=>[post.content,post.faq].join('|');
  const hooks={authenticate:(_req,_env,p)=>({authorized:permissions.includes(p),email:'editor@example.test',response:new Response(null,{status:403})}),
    permissions:()=>({permissions}),hashPost,transition:()=>{throw Error('QC must go through the canonical worker');}};
  const key=crypto.randomUUID();
  const env={BLOG_DB:db,AI:{run:async()=>({choices:[{message:{content:JSON.stringify({edits:[{before:'Draf artikel.',after:replacement}]})}}]})}};
  const call=async (body,k=key)=>{
    const opts=body?{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':k},body:JSON.stringify(body)}:{};
    const r=await handleBoardActions(new Request('https://website.example/api/website/content-board/1/blocked-actions?edit=1',opts),env,1,hooks);
    return {status:r.status,data:r.headers.has('content-type')?await r.json():null};
  };
  return {sql,call};
}

test('edit FAQ lama membuat satu pemeriksaan bagi versi draf yang tepat dan menunggu hasil QC',async() => {
  const {sql,call}=fixture();
  try {
    const {data}=await call();
    assert.equal(data.can_fix,true);
    assert.equal(data.can_discard,false);
    assert.equal(data.draft.faq[0].question,'Pertanyaan awal?');
    const body={action:'repair',expected_version:7,reason:'Perbaiki struktur pertanyaan pada FAQ.',post_hash:data.draft.hash,content:data.draft.content,faq:data.draft.faq};
    assert.equal((await call({...body,action:'discard'})).status,403);
    assert.equal((await call({...body,expected_version:6})).status,409);
    const suggestion=await call({action:'suggest',expected_version:7,post_hash:data.draft.hash});
    assert.deepEqual(suggestion.data.edits,[{before:'Draf artikel.',after:replacement}]);
    assert.equal(sql.prepare('SELECT count(*) n FROM content_board_actions').get().n,0);
    assert.equal((await call(body)).status,200);
    assert.equal((await call(body)).status,200);
    assert.equal((await call({...body,reason:'Permintaan berbeda dengan ID yang sama.'})).status,409);
    assert.equal((await call(body,crypto.randomUUID())).status,409);
    const job=sql.prepare('SELECT * FROM blog_operational_requests').get();
    assert.equal(job.expected_source_ref,'queue:5');
    assert.equal(job.expected_version,7);
    assert.equal(job.expected_hash,sql.prepare('SELECT id_content_hash FROM content_work_items').get().id_content_hash);
    assert.equal(sql.prepare('SELECT stage FROM content_work_items').get().stage,'BLOCKED');
    assert.equal(sql.prepare('SELECT count(*) n FROM blog_operational_requests').get().n,1);
    assert.equal((await call()).data.pending,true);
  } finally { sql.close(); }
});

test('draf terbit dan draf milik beberapa kartu terlindung dari perbaikan teks',async() => {
  const {sql,call}=fixture();
  try {
    sql.exec('UPDATE posts SET is_published=1');
    assert.equal((await call()).data.mode,'held');
    sql.exec('UPDATE posts SET is_published=0; INSERT INTO content_work_items(id,id_post_id) VALUES(2,9)');
    const {data}=await call();
    assert.equal(data.can_fix,false);
    assert.equal(data.draft,undefined);
  } finally { sql.close(); }
});

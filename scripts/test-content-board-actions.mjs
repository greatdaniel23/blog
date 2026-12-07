import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {handleBoardActions} from '../deploy/client-dashboard/content-board-actions.mjs';
import {checkCoverage,verifyRecordedGate} from '../deploy/client-dashboard/verify-blocker.mjs';
import {resolveDraft} from '../deploy/blog-agent/resolve-draft.mjs';

const claim='Komisi properti ini pasti mencapai 30% per transaksi.';
const correction='Gunakan tarif dalam kontrak properti untuk menghitung biaya setiap transaksi.';
const numericGate = text => {
  const n=(text.match(/\d+%/g)||[]).length;
  return n?{pass:false,message:'Numeric-source: '+n,metrics:{unsourced_count:n}}:{pass:true};
};
const basePost={content:'## Evaluasi\n\n'+claim+'\n\nCatatan asli.',faq:null};
const check=async p=>{const g=numericGate(p.content);return {pass:g.pass,failures:g.pass?[]:[g]};};
const ai=value=>({run:async()=>({choices:[{message:{content:JSON.stringify(value)}}]})});

test('perbaikan hanya mengubah bagian penyebab, mengukur temuan dan mengulang QC lengkap',async()=>{
  const env={AI:ai({repairs:[{id:2,text:correction},{id:4,text:'Jangan menulis ulang catatan lain.'}]})};
  const result=await resolveDraft({env,post:basePost,initial:await check(basePost),check,numericGate});
  assert.equal(result.result.pass,true);
  assert.equal(result.post.content,basePost.content.replace(claim,correction));
  assert.equal(result.evidence.unsourced_before,1);
  assert.equal(result.evidence.unsourced_after,0);
  const held=await resolveDraft({env,post:basePost,initial:await check(basePost),numericGate,
    check:async()=>({pass:false,failures:[{message:'Word count below minimum'}]})});
  assert.deepEqual(held.post,basePost);
  assert.deepEqual(held.evidence.trial,['Word count below minimum']);
  assert.equal(held.evidence.unsourced_after,1);
});

test('model gagal, bukti palsu dan koreksi yang masih mengandung klaim tidak disimpan',async()=>{
  for(const model of [{run:async()=>{throw Error('offline');}},ai({repairs:[{id:2,text:'Biaya mencapai 30% [sumber: baru].'}]}),
      ai({repairs:[{id:2,text:'Komisi mencapai tiga puluh persen.'}]})]){
    const r=await resolveDraft({env:{AI:model},post:basePost,initial:await check(basePost),check,numericGate});
    assert.equal(r.result.pass,false);assert.equal(r.post,basePost);assert.deepEqual(r.evidence.fields,[{id:2,text:claim}]);
  }
});

test('jawaban FAQ lama dipertahankan saat struktur diperbaiki',async()=>{
  const raw=Array.from({length:3},(_,i)=>({q:'Pertanyaan untuk hotel '+i+'?',a:'Gunakan panduan tertulis milik properti.'}));
  const post={...basePost,faq:JSON.stringify(raw)};
  const result=await resolveDraft({env:{},post,initial:{pass:false,failures:[{message:'Some FAQ items have empty fields'}]},numericGate,
    check:async p=>({pass:JSON.parse(p.faq).every(f=>f.question && f.answer),failures:[]})});
  assert.deepEqual(JSON.parse(result.post.faq),raw.map(({q,a})=>({question:q,answer:a})));
  assert.equal(result.post.content,post.content);
});

test('konsolidasi memerlukan bukti literal atas dua kebutuhan berbeda',async()=>{
  const a='Cara menguji transaksi reservasi yang sudah tercatat di hotel.';
  const b='Hitung dampak biaya saluran dengan catatan keuangan hotel.';
  const p={content:a+' '+b};
  const checks=[{need:'Uji transaksi',source:a,target:a},{need:'Perhitungan biaya',source:b,target:b}];
  assert.equal((await checkCoverage(ai({covered:true,checks,gaps:[]}),{},p,p)).verified,true);
  assert.equal((await checkCoverage(ai({covered:true,checks:[checks[0],checks[0]],gaps:[]}),{},p,p)).verified,false);
  assert.equal((await checkCoverage(ai({covered:true,checks:[checks[0],{...checks[1],target:'Kutipan ini tidak ada dalam artikel utama yang diperiksa.'}],gaps:[]}),{},p,p)).verified,false);
  assert.deepEqual((await checkCoverage(ai({covered:false,checks:[],gaps:['Tambahkan cara menguji transaksi.']}),{},p,p)).gaps,['Tambahkan cara menguji transaksi.']);
});

function fixture() {
  const sql=new DatabaseSync(':memory:');
  sql.exec(`
    CREATE TABLE content_work_items(id INTEGER PRIMARY KEY,version,stage,resume_stage,blocker_code,blocker_reason,keyword_queue_id,opportunity_query,
      source_type,source_ref,id_post_id,en_post_id,id_content_hash,pillar_id,last_evidence_refs,last_request_id);
    CREATE TABLE posts(id INTEGER PRIMARY KEY,language,is_published,pillar_id,title,description,content,faq,howto_steps,hero_alt,slug,updated_at);
    CREATE TABLE content_gate_results(id INTEGER PRIMARY KEY,work_item_id,gate_key,result,artifact_hash,checked_at);
    CREATE TABLE content_audit_events(id INTEGER PRIMARY KEY,work_item_id,request_id,event_type,created_at);
    CREATE TABLE blog_generation_assertion(id INTEGER PRIMARY KEY,ok INTEGER CHECK(ok=1));
    CREATE TABLE blog_operational_requests(request_id PRIMARY KEY,kind,keyword_id,opportunity_query,expected_source_ref,requested_by,reason,expires_at,
      work_item_id,post_id,expected_hash,expected_version,status DEFAULT 'pending',started_at,finished_at,outcome_json,created_at DEFAULT CURRENT_TIMESTAMP);
    INSERT INTO content_work_items VALUES(1,7,'BLOCKED','AUTOMATED_QC','BLOG_AGENT_GATE_FAILED','Klaim angka',5,NULL,'legacy_queue','queue:5',9,NULL,'hash-0','hotel','[]','block-1');
    INSERT INTO posts VALUES(9,'id',0,'hotel','Judul artikel',NULL,'Draf artikel.',NULL,NULL,NULL,'artikel',NULL);
  `);
  for(const name of ['0019_content_board_actions','0020_content_board_resolutions'])
    sql.exec(readFileSync(new URL('../migrations/'+name+'.sql',import.meta.url),'utf8'));
  function prepare(query,args=[]) {
    const s=sql.prepare(query);
    return {bind:(...v)=>prepare(query,v),first:async()=>s.get(...args)??null,all:async()=>({results:s.all(...args)}),run:()=>s.run(...args)};
  }
  const db={prepare,batch:async stmts=>{
    sql.exec('BEGIN');try{for(const s of stmts)s.run();sql.exec('COMMIT');}catch(e){sql.exec('ROLLBACK');throw e;}
  }};
  const granted=['read:editorial','operate:editorial'];
  const hooks={authenticate:(_r,_e,p)=>({authorized:granted.includes(p),email:'editor@example.test',response:new Response(null,{status:403})}),
    permissions:()=>({permissions:granted}),hashPost:async()=>'hash-0',transition:()=>{throw Error('Unexpected stage transition');}};
  async function call(body,key=crypto.randomUUID()){
    const opts=body?{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(body)}:{};
    const r=await handleBoardActions(new Request('https://website.example/api/website/content-board/1/blocked-actions',opts),{BLOG_DB:db},1,hooks);
    return {status:r.status,data:r.headers.has('content-type')?await r.json():null};
  }
  return {sql,db,call};
}

test('klik Perbaiki mengantrekan penyelesaian sekali dan tidak langsung menulis atau meloloskan draf',async()=>{
  const {sql,call}=fixture();
  try{
    const b={action:'repair',expected_version:7}, key=crypto.randomUUID();
    assert.equal((await call({...b,action:'discard',reason:'Tutup draf ini.'})).status,403);
    assert.equal((await call({...b,expected_version:6})).status,409);
    assert.equal((await call({...b,content:'Perubahan bebas'})).status,409);
    assert.equal((await call(b,key)).data.status,'pending');
    assert.equal((await call(b,key)).data.status,'pending');
    assert.equal((await call(b)).status,409);
    assert.equal(sql.prepare('SELECT count(*) n FROM blog_operational_requests').get().n,1);
    assert.equal(sql.prepare('SELECT content FROM posts').get().content,'Draf artikel.');
    assert.equal(sql.prepare('SELECT stage FROM content_work_items').get().stage,'BLOCKED');
    assert.equal((await call()).data.pending,true);
    sql.exec("UPDATE blog_operational_requests SET status='failed'");
    assert.equal((await call()).data.resolution.status,'needs_input');
    sql.exec('UPDATE posts SET is_published=1');
    assert.equal((await call()).data.can_fix,false);
  }finally{sql.close();}
});

test('bukti manual harus menggantikan pemeriksaan yang gagal, sesudah blokir dan untuk hash saat ini',async()=>{
  const {sql,db}=fixture();
  const item={id:1,id_content_hash:'hash-0',resume_stage:'DRAFT_BUILDING',last_request_id:'block-1'};
  try{
    sql.exec(`INSERT INTO content_audit_events VALUES(1,1,'block-1','block','2026-01-03');
      INSERT INTO content_gate_results VALUES(1,1,'automated_qc','fail','hash-0','2026-01-01'),
      (2,1,'automated_qc','pass','hash-0','2026-01-02')`);
    assert.equal(await verifyRecordedGate(db,item,['https://example.test']),null);
    const refs=['content_gate_results:1'];
    assert.equal(await verifyRecordedGate(db,item,refs),null);
    sql.exec("INSERT INTO content_gate_results VALUES(3,1,'automated_qc','pass','old-hash','2026-01-04')");
    assert.equal(await verifyRecordedGate(db,item,refs),null);
    sql.exec("INSERT INTO content_gate_results VALUES(4,1,'automated_qc','pass','hash-0','2026-01-05')");
    assert.deepEqual(await verifyRecordedGate(db,item,refs),[{gate:'automated_qc',id:4,hash:'hash-0'}]);
  }finally{sql.close();}
});

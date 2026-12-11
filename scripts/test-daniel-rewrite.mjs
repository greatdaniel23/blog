import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {readerLinks,readerParagraphs,rewriteArticle,suppliedLinks} from '../deploy/client-dashboard/daniel-prose.mjs';
import {returnedByHerald} from '../deploy/client-dashboard/content-board-actions.mjs';
import {projectEvidence} from '../deploy/client-dashboard/daniel-rewrite.mjs';

test('only a draft returned for revision by the HERALD service reopens Daniel Experience early',()=>{
  const item={stage:'DRAFT_BUILDING',last_action:'return_for_revision',last_actor_type:'service',last_actor_id:'herald-worker'};
  assert.equal(returnedByHerald(item),true);
  for (const difference of [{stage:'HERALD_REVIEW'},{last_action:'draft_ready'},{last_actor_type:'user'},{last_actor_id:'another-reviewer'}]) {
    assert.equal(returnedByHerald({...item,...difference}),false);
  }
});

test('a project record needs a dated original excerpt and reference, independent of AI prose',()=>{
  const now=Date.parse('2026-12-11T16:30:00Z');
  const proof={source_ref:'Catatan QA formulir',observed_at:'2026-12-12',body:'Catatan uji terisolasi. Tombol formulir tertutup papan ketik saat layar diputar.'};
  assert.equal(projectEvidence(null,now),null);
  assert.deepEqual(projectEvidence(proof,now),proof);
  for(const error of [{source_ref:''},{observed_at:'2026-02-30'},{observed_at:'2026-12-13'},{body:'Terlalu pendek'},{source_ref:'dua\nbaris'}]) {
    assert.throws(()=>projectEvidence({...proof,...error},now),e=>e.status===422);
  }
});

const context='Saat saya menguji formulir, papan ketik menutupi tombol konfirmasi.';
const source={title:'Menguji formulir booking',content:`## Uji reservasi

Cek [panduan][old] untuk meninjau **langkah sebelumnya**. Baca juga <https://hotel.example/old>.

<p>Coba formulir di ponsel. Baca <a href="/panduan?x=1&amp;y=2">rincian pemesanan</a> sebelum mulai.</p>

> Langkah cadangan [arsip](/arsip).

| Item | Alamat |
| --- | --- |
| Info | [FAQ](/faq) |

![Tampilan](https://hotel.example/photo.webp)

[old]: https://hotel.example/doc_(versi)`};
const ref='Panduan perangkat | https://reader.example/layar?a=1&b=2';
function model(create) {
  const calls=[];
  return {calls,async run(name,options){
    const packet=JSON.parse(options.messages[1].content);
    calls.push(packet);
    return {response:create(packet,calls.length)};
  }};
}
function response(packet,html=false) {
  const p=html?packet.paragraf.find(p=>p.teks.includes('Coba formulir di ponsel')):packet.paragraf[0];
  return {edits:[{id:p.id,text:'Saya melihat tombol tertutup papan ketik ketika mencoba reservasi. '+p.teks+' '+packet.tautan.map(s=>s.penanda).join(' ')}],
    context_quote:'papan ketik',experience_id:p.id};
}
for(const html of [false,true]) test('rewrite preserves links, definitions and markup in '+(html?'HTML':'Markdown'),async()=>{
  const refs=suppliedLinks(ref),r=await rewriteArticle(model(p=>response(p,html)),source,context,refs,[]);
  const before=readerLinks(source.content),after=readerLinks(r.content);
  assert.equal(after.length,before.length+1);assert.equal(r.preserved,before.filter(l=>l.kind==='a').length);
  for(const l of before)assert.ok(after.some(a=>a.kind===l.kind && a.url===l.url));
  assert.ok(after.some(a=>a.url===refs[0].url));
  assert.ok(r.content.includes('[old]: https://hotel.example/doc_(versi)'));assert.match(r.excerpt,/papan ketik/);
  assert.equal(r.content.includes('{{'),false);
  assert.ok(readerParagraphs(r.content).some(b=>b.parts.some(p=>p.url===refs[0].url && p.text==='Panduan perangkat')));
});
test('generate retries malformed proposals and rejects lost links, invented URLs and ungrounded experience',async()=>{
  for(const mode of ['missing-source','missing-link','invented-address','invented-memory','invented-figure']) {
    const ai=model(p=>{
      const v=response(p),entry=v.edits[0];
      if(mode==='missing-source')entry.text=entry.text.replace('{{S1}}','');
      if(mode==='missing-link')entry.text=entry.text.replace('{{K1}}','');
      if(mode==='invented-address')entry.text+=' https://made-up.example/';
      if(mode==='invented-memory')v.context_quote='Hal yang tidak pernah dikatakan';
      if(mode==='invented-figure')entry.text+=' Pendapatan naik 97%.';
      return v;
    });
    await assert.rejects(rewriteArticle(ai,source,context,suppliedLinks(ref),[]));assert.equal(ai.calls.length,2);
  }
});
test('a review excerpt is located in the real paragraph even when AI misnumbers it',async()=>{
  const ai=model(p=>{
    const v=response(p,true);
    v.edits[0].text=v.edits[0].text.replace('papan ketik','{{POV}}');
    v.experience_id=999;
    return v;
  });
  const r=await rewriteArticle(ai,source,context,suppliedLinks(ref),[]);
  assert.match(r.excerpt,/tertutup papan ketik/);
  assert.doesNotMatch(r.content,/\{\{POV\}\}/);
});
test('catalog references must be relevant, published candidates; old targets and unrelated links do not get added',async()=>{
  const list=[{slug:'menguji-formulir',title:'Menguji formulir sebelum reservasi'},{slug:'kopi',title:'Resep kopi tubruk'}];
  const r=await rewriteArticle(model(p=>response(p)),source,context,[],list);
  assert.equal(r.added[0].url,'https://alphadigitalagency.id/blog/menguji-formulir');
  const unchanged=suppliedLinks('Panduan | https://hotel.example/old');
  assert.equal((await rewriteArticle(model(p=>response(p)),source,context,unchanged,[list[1]])).added.length,0);
  assert.throws(()=>suppliedLinks('javascript:alert(1)'));
  assert.throws(()=>suppliedLinks('https://user:pass@hotel.example/login'));
  assert.equal(suppliedLinks(ref+'\n'+ref).length,1);
});
test('published twins use their integrated bodies; historic separate notes are still projected',()=>{
  const sql=new DatabaseSync(':memory:');
  sql.exec(`CREATE TABLE authors(id INTEGER PRIMARY KEY,name,website);CREATE TABLE posts(id INTEGER PRIMARY KEY,author,author_id,is_published);
    CREATE TABLE content_work_items(id INTEGER PRIMARY KEY,stage,version,id_post_id,en_post_id,id_content_hash,last_action,last_actor_id,last_request_id);
    CREATE TABLE content_audit_events(work_item_id,event_type,actor_id,request_id);`);
  for(const f of ['0021_daniel_experience','0022_daniel_rewrites'])
    sql.exec(readFileSync(new URL('../migrations/'+f+'.sql',import.meta.url),'utf8'));
  const hash='a'.repeat(64),old='b'.repeat(64);
  for(const id of [2,4]) {
    sql.prepare('INSERT INTO posts(id,is_published) VALUES(?,1),(?,1)').run(id,id+1);
    sql.prepare("INSERT INTO content_work_items VALUES(?,'READY_TO_PUBLISH',5,?,?,?,'confirm_twin_parity','checker',?)").run(id,id,id+1,hash,'check:'+id);
    sql.prepare("INSERT INTO content_daniel_experiences(work_item_id,source_version,source_post_id,source_hash,point_of_view_id,recorded_by,request_id) VALUES(?,2,?,?,'Excerpt','editor',?)").run(id,id,hash,'note:'+id);
    sql.prepare("INSERT INTO content_audit_events VALUES(?,'daniel_approve','editor',?)").run(id,'note:'+id);
  }
  sql.prepare(`INSERT INTO content_daniel_rewrites(id,work_item_id,post_id,source_version,source_hash,context,requested_links,added_links,preserved_links,revised_content,experience_excerpt,result_hash,created_by,applied_by,applied_at,qc_status)
    VALUES('preview-004',4,4,1,?,'private context','[]','[]',2,'published body','excerpt',?,'editor','editor',datetime('now'),'pass')`).run(old,hash);
  sql.exec("UPDATE content_work_items SET stage='PUBLISHED', last_action='publish_twins'");
  assert.deepEqual(sql.prepare('SELECT post_id FROM post_daniel_experiences ORDER BY post_id').all().map(p=>p.post_id),[2,3]);
  sql.close();
});

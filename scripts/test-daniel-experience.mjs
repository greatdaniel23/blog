import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {danielInput, matchDanielReplay, recordDanielExperience} from '../deploy/client-dashboard/content-board-actions.mjs';
import {blogAuthorName} from '../src/lib/blog-author.ts';

const migration=readFileSync(new URL('../migrations/0021_daniel_experience.sql',import.meta.url),'utf8');
const hash='a'.repeat(64);
function fixture() {
  const sql=new DatabaseSync(':memory:');
  sql.exec(`CREATE TABLE authors(id INTEGER PRIMARY KEY,name TEXT,website TEXT);
    CREATE TABLE posts(id INTEGER PRIMARY KEY,author TEXT,author_id INTEGER,is_published INTEGER DEFAULT 0,
      language TEXT DEFAULT 'id',title TEXT,description TEXT,content TEXT,faq TEXT,howto_steps TEXT,hero_alt TEXT,slug TEXT);
    CREATE TABLE content_work_items(id INTEGER PRIMARY KEY,stage TEXT,version INTEGER,id_post_id INTEGER,
      en_post_id INTEGER,id_content_hash TEXT,last_action TEXT,last_actor_id TEXT,last_request_id TEXT);
    CREATE TABLE content_audit_events(work_item_id INTEGER,event_type TEXT,actor_id TEXT,request_id TEXT);
    CREATE TABLE blog_generation_assertion(id INTEGER PRIMARY KEY,ok INTEGER CHECK(ok=1));
    INSERT INTO authors VALUES(1,'Alpha Digital Agency',NULL),(8,'Guest Writer',NULL);
    INSERT INTO posts(id,author,author_id) VALUES(1,'Alpha Digital Agent',1),(2,'Alpha Digital Translator',1),
      (3,'Alpha Digital Editorial',NULL),(4,'Guest Writer',NULL),(5,NULL,8),(6,'Hotel Editorial Team',NULL),(7,NULL,1);
  `);
  sql.exec(migration);
  const db={prepare(query){return {bind(...args){const s=sql.prepare(query);return {first:()=>s.get(...args),run:()=>s.run(...args)};}};}};
  return {sql,db};
}
test('existing and future agency credits resolve to Daniel while individual credits survive',()=>{
  const {sql}=fixture();
  sql.exec(migration);
  sql.exec("INSERT INTO posts(id,author,author_id) VALUES(10,'Alpha Digital Translator',1),(11,'Guest Writer',8); UPDATE posts SET author='Alpha Digital Agency',author_id=1 WHERE id=10");
  assert.deepEqual(sql.prepare("SELECT id FROM posts WHERE author='Daniel Santoso' AND author_id=(SELECT id FROM authors WHERE name='Daniel Santoso') ORDER BY id").all().map(p=>p.id),[1,2,3,6,7,10]);
  assert.equal(sql.prepare('SELECT author FROM posts WHERE id=4').get().author,'Guest Writer');
  assert.equal(sql.prepare('SELECT author_id FROM posts WHERE id=5').get().author_id,8);
  assert.equal(sql.prepare("SELECT count(*) n FROM authors WHERE name='Daniel Santoso'").get().n,1);
  assert.equal(blogAuthorName('Guest Writer','Alpha Digital Agent'),'Guest Writer');
  assert.equal(blogAuthorName(null,'Guest Writer'),'Guest Writer');
  assert.equal(blogAuthorName('Alpha Digital Agency','Alpha Digital Translator'),'Daniel Santoso');
  sql.close();
});
test('a reviewed version, its reviewer and the original request travel with the published twins',async()=>{
  const {sql,db}=fixture();
  const actor='reviewer@example.test',key='request-0001';
  const item={id:20,version:3,id_post_id:1,id_content_hash:hash};
  sql.prepare("INSERT INTO content_work_items(id,stage,version,id_post_id,en_post_id,id_content_hash) VALUES(20,'DANIEL_REVIEW',3,1,2,?)").run(hash);
  const advance=sql.prepare("UPDATE content_work_items SET stage='TWIN_BUILDING',last_action='daniel_approve',last_actor_id=?,last_request_id=? WHERE id=20");
  assert.throws(()=>advance.run(actor,key),/DANIEL_EXPERIENCE_REQUIRED/);
  for (const text_id of ['', '  ', 'a'.repeat(4001), 'a\0b']) assert.throws(()=>danielInput({text_id,source_hash:hash}));
  const note=danielInput({text_id:'  Catatan pengujian\r\n<contoh>  ',text_en:' ',source_hash:hash});
  assert.equal(note.en,null);
  await assert.rejects(recordDanielExperience(db,item,note,actor,key,()=> 'b'.repeat(64)),e=>e.status===409);
  let steps=await recordDanielExperience(db,item,note,actor,key,()=>hash);
  sql.exec("UPDATE posts SET content='edited' WHERE id=1");
  assert.throws(()=>steps[0].run(),/CHECK constraint/);
  steps=await recordDanielExperience(db,item,note,actor,key,()=>hash);
  sql.exec('BEGIN');
  for(const step of steps) step.run();
  assert.throws(()=>advance.run('different@example.test',key),/DANIEL_EXPERIENCE_REQUIRED/);
  sql.exec('ROLLBACK');
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM content_daniel_experiences').get().n,0);
  sql.exec('BEGIN');
  for(const step of steps) step.run();
  advance.run(actor,key);
  sql.prepare("INSERT INTO content_audit_events VALUES(20,'daniel_approve',?,?)").run(actor,key);
  sql.exec('COMMIT');
  assert.ok(await matchDanielReplay(db,key,note,3));
  assert.equal(await matchDanielReplay(db,key,{...note,id:'different'},3),false);
  assert.equal(await matchDanielReplay(db,key,note,4),false);
  assert.throws(()=>sql.exec("UPDATE content_daniel_experiences SET point_of_view_id='changed'"),/IMMUTABLE/);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM post_daniel_experiences').get().n,0);
  sql.exec("UPDATE content_work_items SET stage='READY_TO_PUBLISH'; UPDATE posts SET is_published=1 WHERE id IN (1,2)");
  const publish=sql.prepare("UPDATE content_work_items SET stage='PUBLISHED',last_action='publish_twins',id_content_hash=? WHERE id=20");
  assert.throws(()=>publish.run('b'.repeat(64)),/DANIEL_EXPERIENCE_SOURCE_CHANGED/);
  publish.run(hash);
  assert.deepEqual(sql.prepare('SELECT post_id,point_of_view_id FROM post_daniel_experiences p JOIN content_daniel_experiences e ON e.id=p.experience_id ORDER BY post_id').all().map(r=>[r.post_id,r.point_of_view_id]),[[1,'Catatan pengujian\n<contoh>'],[2,'Catatan pengujian\n<contoh>']]);
  sql.close();
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { baliDay, evaluatePace, indexingTasks, inspectionVerdict, retentionStatus, syncIndexRetention } from '../deploy/client-dashboard/index-retention.mjs';
import { authorizePublication, dispatchPublications, matchesReceipt } from '../deploy/client-dashboard/retention-publish.mjs';
import { claimDraftSlot, countPillarDrafts, draftSlot } from '../deploy/blog-agent/retention-slots.mjs';

const HOUR = 3600, DAY = 24 * HOUR;
const now = Date.parse('2026-12-11T02:00:00Z') / 1000;
const policy = { daily_limit: 1, normal_hours: 48, required_days: 3, level_since: now - 14 * DAY };
const ready = { status: 'ready', last_success: now };
function cohort(age, level = 1, count = level, lag = 8) {
  const published = now - age * DAY;
  return Array.from({ length: count }, (_, i) => {
    const story = age * 100 + i;
    return [0, 1].map(k => ({ story_id: story, post_id: story * 2 + k, published_at: published,
      local_day: baliDay(published), level, eligible: 1, expected_urls: 2, first_indexed: published + lag * HOUR, last_negative: null }));
  }).flat();
}
test('only full days with both language URLs observed in time can raise the current level', () => {
  const three = [3, 2, 1].flatMap(age => cohort(age));
  assert.equal(evaluatePace(policy, three, now, ready).raise, true);
  assert.equal(evaluatePace({ ...policy, last_raise_day: baliDay(now) }, three, now, ready).raise, false);
  const two = { ...policy, daily_limit: 2 };
  assert.equal(evaluatePace(two, three, now, ready).raise, false);
  assert.equal(evaluatePace(two, [3, 2, 1].flatMap(age => cohort(age, 2, 1)), now, ready).healthy, 0);
  assert.equal(evaluatePace(two, [3, 2, 1].flatMap(age => cohort(age, 2)), now, ready).raise, true);
  assert.equal(evaluatePace(policy, [40, 39, 38].flatMap(age => cohort(age)), now, ready).raise, false);
  assert.equal(evaluatePace(policy, [...cohort(3), ...cohort(2), ...cohort(1).slice(1)], now, ready).raise, false);
});
test('overdue backlog holds promotion at the present rate and new healthy days allow recovery', () => {
  const healthy = [3, 2, 1].flatMap(age => cohort(age));
  const unresolved = cohort(45).map(u => ({ ...u, first_indexed: null, last_negative: now - HOUR }));
  assert.deepEqual(evaluatePace(policy, [...unresolved, ...healthy], now, ready), { reason: 'index_delayed', overdue: 2, healthy: 3, raise: false });
  const missing = unresolved.map(u => ({ ...u, last_negative: null }));
  assert.equal(evaluatePace(policy, [...missing, ...healthy], now, ready).reason, 'unconfirmed');
  const missed = cohort(4, 1, 1, 62);
  assert.equal(evaluatePace(policy, [...missed, ...healthy.slice(0, 4)], now, ready).reason, 'recovering');
  assert.equal(evaluatePace(policy, [...missed, ...healthy], now, ready).raise, true);
  assert.equal(evaluatePace(policy, healthy, now, { ...ready, last_success: now - 31 * HOUR }).raise, false);
  assert.equal(evaluatePace(policy, healthy, now, { ...ready, status: 'rate_limited' }).raise, false);
  assert.equal(evaluatePace(policy, healthy.map(u => ({ ...u, eligible: 0 })), now, ready).raise, false);
});
test('inspection requires the inspected Google canonical and a positive index verdict', () => {
  const url = 'https://alphadigitalagency.id/blog/example-en';
  assert.equal(inspectionVerdict({ verdict: 'PASS', googleCanonical: url + '/' }, url), 'indexed');
  assert.equal(inspectionVerdict({ verdict: 'PASS', googleCanonical: url.slice(0, -3) }, url), 'other_canonical');
  assert.equal(inspectionVerdict({ verdict: 'NEUTRAL', lastCrawlTime: '2026-01-01' }, url), 'not_indexed');
  assert.equal(inspectionVerdict({ verdict: 'PASS' }, url), 'unknown');
  assert.equal(inspectionVerdict({}, url), 'unknown');
});
const migration = readFileSync(new URL('../migrations/0023_index_retention.sql', import.meta.url), 'utf8');
const warehouse = readFileSync(new URL('../migrations/0024_verified_warehouse.sql', import.meta.url), 'utf8');
function fixture() {
  const sql = new DatabaseSync(':memory:');
  const realClock = new DatabaseSync(':memory:');
  let seconds=Math.floor(Date.now()/1000);
  for (const fn of ['unixepoch','date']) sql.function(fn,{varargs:true},(...args)=>{
    if (!args.length || args[0]==='now') args[0]=new Date(seconds*1000).toISOString();
    return realClock.prepare('SELECT '+fn+'('+args.map(()=>'?').join(',')+') as v').get(...args).v;
  });
  sql.exec(`
    CREATE TABLE posts(id INTEGER PRIMARY KEY, slug TEXT, language TEXT, pub_date TEXT, is_published INTEGER);
    CREATE TABLE content_work_items(id INTEGER PRIMARY KEY, stage TEXT, version INTEGER, id_post_id INTEGER, en_post_id INTEGER, last_request_id TEXT);
    CREATE TABLE content_audit_events(work_item_id INTEGER,event_type TEXT,to_stage TEXT,created_at TEXT);
    CREATE TABLE pillar_config(pillar_id TEXT,posts_per_week INTEGER,is_active INTEGER);
    INSERT INTO pillar_config VALUES('first',7,1);
    INSERT INTO posts VALUES(1,'first','id','2026-10-01',0),(2,'first-en','en','2026-10-01',0),
      (3,'next','id','2026-10-02',0),(4,'next-en','en','2026-10-02',0),(9,'old','id','2026-10-09',1);
    INSERT INTO content_work_items VALUES(1,'READY_TO_PUBLISH',3,1,2,NULL),(2,'READY_TO_PUBLISH',3,3,4,NULL),(9,'MEASURING',4,9,NULL,'old');
    INSERT INTO content_audit_events VALUES(9,'publish_twins','PUBLISHED','2026-10-09');
  `);
  sql.exec(migration);
  function prepare(statement, params = []) {
    const query = sql.prepare(statement);
    return {
      bind: (...values) => prepare(statement, values),
      first: async () => query.get(...params) || null,
      all: async () => ({ results: query.all(...params) }),
      run: async () => query.run(...params)
    };
  }
  async function batch(statements) {
    sql.exec('BEGIN');
    try {
      for (const statement of statements) await statement.run();
      sql.exec('COMMIT');
    } catch (error) { sql.exec('ROLLBACK'); throw error; }
  }
  return { sql, db: { prepare, batch }, setClock:time=>{seconds=time;} };
}
test('atomic daily capacity counts a bilingual pair once and does not backfill indexing evidence', () => {
  const { sql } = fixture();
  sql.exec('UPDATE posts SET is_published=1 WHERE id IN(1,2)');
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM blog_retention_urls').get().n, 2);
  assert.throws(() => sql.exec('UPDATE posts SET is_published=1 WHERE id IN(3,4)'), /BLOG_RETENTION_DAILY_LIMIT/);
  assert.equal(sql.prepare('SELECT sum(is_published) n FROM posts WHERE id IN(3,4)').get().n, 0);
  sql.exec(migration);
  assert.equal(sql.prepare('SELECT count(*) n FROM blog_retention_releases WHERE eligible=1').get().n, 1);
  sql.exec("UPDATE blog_retention_releases SET local_day='2001-01-01' WHERE story_id=1");
  sql.exec('UPDATE posts SET is_published=1 WHERE id IN(3,4)');
  assert.equal(sql.prepare('SELECT count(*) n FROM blog_retention_releases WHERE level=1').get().n, 2);
  sql.exec("UPDATE posts SET slug='changed-en' WHERE id=4");
  assert.equal(sql.prepare('SELECT eligible FROM blog_retention_releases WHERE story_id=3').get().eligible, 0);
});
test('Google property selection, actual inspection receipts and retries never infer historical latency', async () => {
  const { db, sql, hooks, authorize } = queueFixture();
  const env = { BLOG_DB: db, GSC_SITE_URL: 'sc-domain:other.invalid' };
  const getToken = async () => 'fixture';
  const calls = [];
  async function google(endpoint, options) {
    const data = JSON.parse(options.body);
    assert.equal(endpoint, 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect');
    calls.push(data);
    if (!data.siteUrl.startsWith('sc-domain:')) return new Response('{}', { status: 403 });
    assert.equal(data.siteUrl, 'sc-domain:alphadigitalagency.id');
    return Response.json({ inspectionResult: { indexStatusResult: { verdict: 'PASS', googleCanonical: data.inspectionUrl } } });
  }
  await syncIndexRetention(env, getToken, google);
  const initial = sql.prepare('SELECT * FROM blog_retention_sync').get();
  assert.equal(initial.status, 'ready'); assert.equal(initial.probe_slug, 'old'); assert.equal(initial.probe_result, 'indexed');
  assert.equal(initial.property, 'sc-domain:alphadigitalagency.id');
  assert.equal(calls.length, 2);
  assert.equal(sql.prepare('SELECT count(*) n FROM blog_retention_urls').get().n, 0);
  await authorize(1,'auth-gsc'); await dispatchPublications(db,hooks);
  await syncIndexRetention(env, getToken, () => new Response('{}', { status: 429 }));
  assert.equal(sql.prepare('SELECT status FROM blog_retention_sync').get().status, 'rate_limited');
  assert.equal(sql.prepare('SELECT count(first_indexed) n FROM blog_retention_urls').get().n, 0);
  sql.exec('UPDATE blog_retention_sync SET retry_at=0');
  await syncIndexRetention(env, getToken, google);
  assert.equal(sql.prepare('SELECT count(first_indexed) n FROM blog_retention_urls').get().n, 2);
  assert.equal(sql.prepare('SELECT daily_limit FROM blog_retention_policy').get().daily_limit, 1);
});
test('06:30 WITA retains its daily slot, additional draft slots are spaced and idempotent', async () => {
  const { db, sql } = fixture();
  const day = Date.parse('2026-12-10T22:30:00Z');
  assert.equal(baliDay((day - 6.5 * HOUR * 1000 - 1) / 1000), '2026-12-10');
  assert.deepEqual(draftSlot(day, 1), { localDay: '2026-12-11', slot: 0 });
  assert.equal(await claimDraftSlot(db, { scheduledTime: day }, false), false);
  assert.equal(await claimDraftSlot(db, { scheduledTime: day }, true), true);
  assert.equal(await claimDraftSlot(db, { scheduledTime: day }, true), false);
  sql.exec('UPDATE blog_retention_policy SET daily_limit=3');
  const later = Date.parse('2026-12-11T07:15:00Z');
  assert.equal(await claimDraftSlot(db, { scheduledTime: later }, false), false);
  sql.exec('UPDATE pillar_config SET posts_per_week=8');
  sql.exec('UPDATE blog_retention_policy SET daily_limit=1');
  assert.equal(await claimDraftSlot(db, { scheduledTime: later }, false), true);
  assert.equal(await claimDraftSlot(db, { scheduledTime: later }, false), false);
  assert.equal(draftSlot(later, 1), null);
  const slots = Array.from({ length: 288 }, (_, i) => draftSlot(Date.parse('2026-12-10T16:00:00Z') + 300_000 * i, 3)).filter(Boolean);
  assert.deepEqual(slots.map(x => x.slot), [0,1,2]);
});

function queueFixture() {
  const { sql, db, setClock } = fixture();
  for (const column of ['title','description','content','faq','howto_steps','hero_alt','hero_image','updated_at','author','author_id','pillar_id','excerpt','node_type','upward_links']) {
    sql.exec('ALTER TABLE posts ADD COLUMN ' + column + ' TEXT');
  }
  for (const column of ['outline_hash','cycle_kind','primary_query','id_content_hash','en_content_hash','blocker_code','blocker_reason','last_action',
    'last_actor_type','last_actor_id','last_reason','last_evidence_refs','published_at','updated_at']) {
    sql.exec('ALTER TABLE content_work_items ADD COLUMN ' + column + ' TEXT');
  }
  sql.exec(`
    CREATE TABLE blog_generation_assertion(id INTEGER PRIMARY KEY,ok INTEGER CHECK(ok=1));
    CREATE TABLE content_gate_results(id INTEGER PRIMARY KEY,work_item_id INTEGER,gate_key TEXT,result TEXT,reason TEXT,
      artifact_hash TEXT,evidence_json TEXT,actor_type TEXT,actor_id TEXT,validator_version TEXT);
    ALTER TABLE content_audit_events ADD COLUMN actor_id TEXT;
    ALTER TABLE content_audit_events ADD COLUMN request_id TEXT;
    CREATE TABLE content_approvals(id INTEGER PRIMARY KEY,work_item_id INTEGER,gate TEXT,decision TEXT,artifact_hash TEXT);
    CREATE TABLE content_daniel_experiences(work_item_id INTEGER,source_version INTEGER,source_hash TEXT,source_post_id INTEGER,recorded_by TEXT,request_id TEXT);
    CREATE TABLE content_media_packages(work_item_id INTEGER,revision INTEGER,state TEXT,assignment_hash TEXT,asset_sha256 TEXT,id_metadata_json TEXT,en_metadata_json TEXT);
    CREATE TABLE post_language_validations(id INTEGER PRIMARY KEY,post_id INTEGER,artifact_hash TEXT,result TEXT,declared_language TEXT,detected_language TEXT);
    UPDATE posts SET content='body-' || id;
    UPDATE content_work_items SET id_content_hash='body-' || id_post_id,en_content_hash='body-' || en_post_id;
    UPDATE content_work_items SET outline_hash='outline',cycle_kind='new',primary_query='Article '||id;
    INSERT INTO post_language_validations(post_id,artifact_hash,result,declared_language,detected_language) SELECT id,content,'pass',language,language FROM posts;
    INSERT INTO content_gate_results(work_item_id,gate_key,result,artifact_hash)
      SELECT w.id,gate,'pass',CASE WHEN gate='outline_qc' THEN w.outline_hash ELSE w.id_content_hash END FROM content_work_items w
      CROSS JOIN (SELECT 'outline_qc' AS gate UNION ALL SELECT 'automated_qc' UNION ALL SELECT 'herald' UNION ALL SELECT 'atelier' UNION ALL SELECT 'daniel');
    INSERT INTO content_approvals(work_item_id,gate,decision,artifact_hash) SELECT work_item_id,gate_key,result,artifact_hash
      FROM content_gate_results WHERE gate_key IN('herald','atelier','daniel');
    INSERT INTO content_daniel_experiences SELECT id,1,id_content_hash,id_post_id,'fixture','exp-'||id FROM content_work_items;
    INSERT INTO content_audit_events(work_item_id,event_type,to_stage,actor_id,request_id) SELECT id,'daniel_approve','TWIN_BUILDING','fixture','exp-'||id FROM content_work_items;
    INSERT INTO content_gate_results(work_item_id,gate_key,result,artifact_hash)
      SELECT id,'twin_qc','pass',id_content_hash || ':' || en_content_hash FROM content_work_items WHERE stage='READY_TO_PUBLISH';
  `);
  sql.exec(warehouse);
  const hooks = {
    item: async id => sql.prepare("SELECT *, 'validated' AS twin_state FROM content_work_items WHERE id=?").get(id),
    canPublish: email => email === 'editor@example.test',
    hash: async post => post.content,
    media: async () => []
  };
  const authorize = async (id, key) => authorizePublication(db, hooks, await hooks.item(id), 'editor@example.test', key, null, '["qc"]');
  return { sql, db, hooks, authorize,setClock };
}
test('all approvals stock private twins and only the scheduler releases one at each due time', async () => {
  const { sql, db, hooks, authorize,setClock } = queueFixture();
  setClock(now);
  assert.equal((await authorize(1, 'first-key')).status, 'pending');
  assert.equal(sql.prepare('SELECT sum(is_published) n FROM posts WHERE id IN (1,2)').get().n,0);
  assert.throws(()=>sql.exec('UPDATE posts SET is_published=1 WHERE id IN(1,2)'),/BLOG_WAREHOUSE_DISPATCH_REQUIRED/);
  assert.equal((await authorize(2, 'second-key')).status, 'pending');
  assert.equal((await authorize(2, 'second-retry')).request_id, 'second-key');
  const receipt = sql.prepare("SELECT * FROM blog_retention_queue WHERE request_id='second-key'").get();
  const body = { action: 'publish_twins', expected_version: 3, evidence_refs: ['qc'] };
  assert.ok(matchesReceipt(receipt, 2, 'editor@example.test', body));
  assert.equal(matchesReceipt(receipt, 2, 'editor@example.test', { ...body, reason: 'different' }), false);
  assert.equal(sql.prepare('SELECT sum(is_published) n FROM posts WHERE id IN (3,4)').get().n, 0);
  await dispatchPublications(db,hooks);
  assert.equal(sql.prepare('SELECT sum(is_published) n FROM posts WHERE id IN (1,2)').get().n,2);
  setClock(now+DAY-600);await dispatchPublications(db,hooks);
  assert.equal(sql.prepare('SELECT sum(is_published) n FROM posts WHERE id IN (3,4)').get().n,0);
  setClock(now+DAY);await dispatchPublications(db,hooks);await dispatchPublications(db,hooks);
  assert.equal(sql.prepare('SELECT sum(is_published) n FROM posts WHERE id IN (3,4)').get().n, 2);
  assert.equal(sql.prepare("SELECT count(*) n FROM content_gate_results WHERE work_item_id=2 AND gate_key='publish'").get().n, 1);
  const item = await hooks.item(2);
  assert.equal(item.stage, 'PUBLISHED'); assert.equal(item.last_actor_id, 'editor@example.test');
  const dates=sql.prepare('SELECT DISTINCT pub_date FROM posts WHERE id IN (3,4)').all();
  assert.equal(dates.length,1); assert.notEqual(dates[0].pub_date,'2026-10-02');
});
test('a changed draft or revoked publisher stops deferred approval before either URL goes live', async () => {
  for (const change of ['copy','byline','role']) {
    const { sql, db, hooks, authorize,setClock } = queueFixture();
    setClock(now);await authorize(1,'first-key');await authorize(2,'second-key');await dispatchPublications(db,hooks);
    setClock(now+DAY);
    if (change === 'copy') sql.exec("UPDATE posts SET content='edited' WHERE id=3");
    else if (change === 'byline') sql.exec("UPDATE posts SET author='Changed byline' WHERE id=3");
    else hooks.canPublish = () => false;
    await dispatchPublications(db, hooks);
    assert.equal(sql.prepare("SELECT status FROM blog_retention_queue WHERE request_id='second-key'").get().status, 'needs_review');
    assert.equal(sql.prepare('SELECT sum(is_published) n FROM posts WHERE id IN (3,4)').get().n, 0);
  }
});

test('incomplete or superseded reviews cannot stock a draft, and newer evidence invalidates stored twins', async () => {
  const { db,sql,hooks,authorize }=queueFixture();
  sql.exec("DELETE FROM content_approvals WHERE work_item_id=1 AND gate='herald'");
  sql.exec("DELETE FROM content_daniel_experiences WHERE work_item_id=1");
  const failed=await authorize(1,'unverified');
  assert.equal(failed.status,422);assert.match(failed.error,/HERALD Review/);assert.match(failed.error,/Daniel Experience/);
  assert.equal((await authorize(2,'reviewed')).status,'pending');
  sql.exec("INSERT INTO post_language_validations(post_id,artifact_hash,declared_language,detected_language,result) VALUES(4,'body-4','en','mixed','fail')");
  await dispatchPublications(db,hooks);
  assert.equal(sql.prepare("SELECT status FROM blog_retention_queue WHERE request_id='reviewed'").get().status,'needs_review');
  assert.equal(sql.prepare('SELECT sum(is_published) n FROM posts WHERE id IN(3,4)').get().n,0);
});
test('two-per-day holds stock across midnight until the next twelve-hour slot', async () => {
  const { db,sql,hooks,authorize,setClock }=queueFixture();
  const late=Date.parse('2026-12-11T15:00:00Z')/1000;
  setClock(late);sql.exec('UPDATE blog_retention_policy SET daily_limit=2');
  await authorize(1,'stock1');await authorize(2,'stock2');await dispatchPublications(db,hooks);
  setClock(late+HOUR);await dispatchPublications(db,hooks);
  assert.equal(sql.prepare('SELECT used FROM blog_warehouse_clock').get().used,0);
  assert.equal(sql.prepare("SELECT status FROM blog_retention_queue WHERE request_id='stock2'").get().status,'pending');
  setClock(late+12*HOUR);await dispatchPublications(db,hooks);
  assert.equal(sql.prepare("SELECT status FROM blog_retention_queue WHERE request_id='stock2'").get().status,'released');
});
test('dashboard distinguishes real control samples from timed URL evidence and stock from pending editorial work', async () => {
  const { db,sql,authorize }=queueFixture();
  await authorize(1,'stock');
  const response=async()=> (await (await retentionStatus(new Request('https://website.alphadigitalagency.id/api/website/retention-schedule'),
    {BLOG_DB:db},()=>({authorized:true}))).json()).data;
  let data=await response();
  assert.equal(data.warehouse.stocked,1);assert.equal(data.warehouse.awaiting,1);assert.equal(data.warehouse.weekly_target,7);
  assert.equal(data.gsc.tracked,0);assert.equal(data.gsc.samples.length,0);
  sql.exec("INSERT INTO blog_warehouse_gsc_sample VALUES(9,'old','indexed',unixepoch(),'https://alphadigitalagency.id/')");
  data=await response();assert.equal(data.gsc.samples[0].result,'indexed');assert.equal(data.gsc.indexed,0);
  assert.ok(data.gsc.tasks.some(task => task.title==='Pantau distribusi pertama' && task.action==='distribution'));
  assert.equal(data.warehouse.items[0].state,'pending');assert.equal(data.gsc.fresh,false);
});
test('weekly production counts each bilingual story once and includes standalone posts', async () => {
  const {sql,db}=fixture();
  sql.exec(`ALTER TABLE posts ADD COLUMN pillar_id TEXT; ALTER TABLE posts ADD COLUMN created_at TEXT;
    ALTER TABLE content_work_items ADD COLUMN cycle_kind TEXT; ALTER TABLE content_work_items ADD COLUMN blocker_code TEXT;
    UPDATE posts SET pillar_id='p',created_at='2026-12-11'; INSERT INTO posts(id,slug,language,pillar_id,created_at)
    VALUES(21,'independent','en','p','2026-12-10'),(22,'new','id','p','2026-12-10'),(23,'new-en','en','p','2026-12-10');
    UPDATE content_work_items SET cycle_kind='legacy',blocker_code='LEGACY_DRAFT_SOURCE_REVIEW' WHERE id=9;`);
  assert.equal((await countPillarDrafts(db,'p','2026-12-09')).c,4);
});

function guidance(changes = {}) {
  return indexingTasks({
    policy: { daily_limit:2,normal_hours:48,required_days:3,healthy_days:1,reason:'collecting' },
    sync: { status:'ready' }, gsc: { fresh:true,tracked:0,indexed:0,overdue:0,urls:[],samples:[] },
    stock: { stocked:0,awaiting:0,review:0 }, today:baliDay(now), observedAt:now, canPublish:true, ...changes
  });
}
test('guidance for the first release uses stock and editorial permissions, separate from historic samples', () => {
  const gsc={fresh:true,tracked:0,indexed:0,overdue:0,urls:[],samples:[{slug:'old',result:'indexed'}]};
  assert.match(guidance({gsc})[0].title,/artikel pertama/);
  assert.match(guidance({stock:{review:1}})[0].title,/Tinjau ulang/);
  assert.match(guidance({stock:{awaiting:1},canPublish:false})[0].text,/Minta editor/);
  assert.match(guidance({stock:{awaiting:1}})[0].text,/Verifikasi dan simpan/);
  const tasks=guidance({stock:{stocked:1,next_at:now+600},gsc:{...gsc,samples:[{slug:'old',result:'not_indexed'}]}});
  assert.equal(tasks[0].next_at,now+600); assert.equal(tasks[0].action,'distribution');
  assert.equal(tasks[1].slug,'old'); assert.equal(tasks[1].action,'console');
});
test('stale, denied and quota-limited inspections prioritize restoring evidence before interpreting URLs', () => {
  const gsc={fresh:false,tracked:2,indexed:0,overdue:2,urls:[{result:'other_canonical',slug:'stale'}],samples:[]};
  const denied=guidance({gsc,sync:{status:'access_denied',retry_at:now+3600}});
  assert.equal(denied.length,1); assert.equal(denied[0].action,'console'); assert.equal(denied[0].next_at,now+3600);
  assert.match(guidance({gsc,sync:{status:'rate_limited'}})[0].title,/percobaan ulang/);
  assert.match(guidance({gsc,sync:{status:'auth_unavailable'}})[0].title,/otorisasi/);
  assert.match(guidance({gsc,sync:{status:'ready'}})[0].title,/sinkronisasi/);
});
test('URL-specific tasks distinguish canonical issues, late evidence, pending checks and a healthy quota', () => {
  const fresh={fresh:true,tracked:2,indexed:0,overdue:2,samples:[],urls:[
    {slug:'sample-en',language:'en',result:'other_canonical',published_at:now-3*DAY},
    {slug:'sample',language:'id',result:'not_indexed',published_at:now-3*DAY}
  ]};
  const issues=guidance({gsc:fresh});
  assert.deepEqual(issues.map(t=>t.slug),['sample-en','sample']);
  assert.match(issues[0].title,/kanonis/); assert.match(issues[1].title,/48 jam/);
  assert.match(guidance({gsc:{...fresh,overdue:0,urls:[]}})[0].title,/dalam target/);
  assert.match(guidance({gsc:{...fresh,indexed:2,overdue:0,urls:[]}})[0].text,/1 dari 3 hari/);
});

test('workflow screens count all active cards, filter inventory, and record only actual warehouse dispatches', async () => {
  const {db,sql,hooks,authorize}=queueFixture();
  const read=async query=>(await (await retentionStatus(new Request('https://website.alphadigitalagency.id/api/website/retention-schedule?'+query),
    {BLOG_DB:db},()=>({authorized:true}))).json()).data;
  sql.exec("INSERT INTO content_work_items(id,stage,version,primary_query) VALUES(40,'BLOCKED',1,'Blocked story'),(41,'DRAFT_BUILDING',1,'Draft'),(42,'REJECTED',1,'Discarded')");
  const overview=await read('screen=overview');
  assert.equal(overview.overview.active,2);
  assert.equal(overview.overview.blocked,1);
  assert.equal(overview.overview.blocked_id,40);
  assert.deepEqual(overview.overview.recent.map(row=>row.slug),['old']);
  assert.equal((await read('screen=distribution')).distribution.total,0);
  await authorize(1,'workflow-release');
  const inventory=await read('screen=warehouse&state=awaiting');
  assert.equal(inventory.warehouse.stocked,1);
  assert.deepEqual(inventory.warehouse.items.map(row=>row.work_item_id),[2]);
  assert.equal((await read('screen=warehouse&state=pending')).warehouse.items[0].work_item_id,1);
  assert.equal((await read('screen=distribution')).distribution.total,0);
  await dispatchPublications(db,hooks);
  const released=await read('screen=distribution');
  assert.equal(released.distribution.total,1);
  assert.equal(released.distribution.items[0].id_slug,'first');
  assert.equal(released.distribution.items[0].en_slug,'first-en');
  assert.equal((await read('screen=distribution&offset=12')).distribution.items.length,0);
  assert.equal((await read('screen=warehouse&state=pending')).warehouse.items.length,0);
});

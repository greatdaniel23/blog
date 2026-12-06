import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

const migration = readFileSync(new URL('../migrations/0017_pillar_schedule_targets.sql', import.meta.url), 'utf8');

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE core_seo_pillars (pillar_id TEXT PRIMARY KEY, target_keywords TEXT, example_topics TEXT);
    CREATE TABLE pillar_config (pillar_id TEXT PRIMARY KEY, is_active INTEGER, posts_per_week INTEGER);
    CREATE TABLE keyword_targets (id INTEGER PRIMARY KEY, keyword TEXT, pillar_id TEXT, import_batch TEXT,
      status TEXT DEFAULT 'new', promoted_at TEXT, avg_monthly_searches INTEGER, competition TEXT,
      top_of_page_bid_low REAL, top_of_page_bid_high REAL);
    CREATE TABLE keyword_queue (keyword TEXT, pillar_id TEXT, scout_notes TEXT, status TEXT);
    CREATE TABLE posts (title TEXT, slug TEXT, is_published INTEGER);
    CREATE TABLE static_node_keywords (primary_keyword TEXT, keyword_group TEXT);
  `);
  return db;
}

function addPillar(db, id, keywords, topics, active = 1, quota = 1) {
  db.prepare('INSERT INTO core_seo_pillars VALUES (?, ?, ?)').run(id, JSON.stringify(keywords), JSON.stringify(topics));
  db.prepare('INSERT INTO pillar_config VALUES (?, ?, ?)').run(id, active, quota);
}

function pool(db) {
  return db.prepare("SELECT keyword FROM keyword_targets WHERE status='new' ORDER BY keyword")
    .all().map(row => row.keyword);
}

test('seeds eligible configured terms once and preserves editorial history', () => {
  const db = fixture();
  addPillar(db, 'one', [' eligible ', 'eligible', 'ambiguous', 'skipped', 'queued', 'covered',
    'Guide to reserved phrase', 'static secondary', 'edited manually'], ['Example']);
  addPillar(db, 'two', ['ambiguous', 'reserved phrase'], ['Article idea']);
  addPillar(db, 'disabled', ['Hidden'], [], 0);
  addPillar(db, 'no-quota', ['Paused'], [], 1, 0);
  db.exec(`
    INSERT INTO keyword_targets (id, keyword, pillar_id, status, promoted_at) VALUES
      (8, 'queued', 'one', 'new', '2026-08-04'),
      (9, 'skipped', 'one', 'skipped', NULL),
      (10, 'edited manually', 'one', 'new', NULL);
    INSERT INTO keyword_queue VALUES (' QUEUED ', 'one', 'Auto-promoted from keyword_targets id=8. Search volume: 0/mo', 'gated');
    INSERT INTO posts VALUES ('Already covered by an existing draft', 'older-draft', 0);
    INSERT INTO static_node_keywords VALUES ('reserved phrase', 'primary'), ('static secondary', 'ls');
  `);
  db.exec(migration);
  db.exec(migration);
  assert.deepEqual(pool(db), ['Article idea', 'edited manually', 'eligible']);
  assert.deepEqual({ ...db.prepare('SELECT status, promoted_at FROM keyword_targets WHERE id=8').get() },
    { status: 'promoted', promoted_at: '2026-08-04' });
  db.exec("UPDATE keyword_targets SET status='new' WHERE id=8");
  assert.equal(db.prepare('SELECT status FROM keyword_targets WHERE id=8').get().status, 'promoted');
  assert.equal(db.prepare('SELECT status FROM keyword_queue').get().status, 'gated');
  assert.equal(db.prepare('SELECT is_published FROM posts').get().is_published, 0);
  assert.equal(db.prepare("SELECT competition FROM keyword_targets WHERE keyword='eligible'").get().competition, '');
  assert.equal(db.prepare("SELECT avg_monthly_searches FROM keyword_targets WHERE keyword='eligible'").get().avg_monthly_searches, null);
  db.close();
});

test('refreshes after live config edits, promotion, and manual skips', () => {
  const db = fixture();
  db.exec(migration);
  addPillar(db, 'one', ['First'], ['Fallback'], 0);
  db.exec("UPDATE pillar_config SET is_active=1 WHERE pillar_id='one'");
  assert.deepEqual(pool(db), ['First']);
  db.exec("UPDATE keyword_targets SET status='skipped' WHERE keyword='First'");
  assert.deepEqual(pool(db), ['Fallback']);
  db.exec("UPDATE core_seo_pillars SET target_keywords='[\"New topic\",\"Second\"]' WHERE pillar_id='one'");
  assert.deepEqual(pool(db), ['New topic', 'Second']);
  db.exec("UPDATE keyword_targets SET keyword='Editor correction' WHERE keyword='Second'");
  db.exec(`
    INSERT INTO keyword_queue VALUES ('New topic','one',NULL,'pending');
    UPDATE keyword_targets SET status='promoted' WHERE keyword='New topic';
    UPDATE pillar_config SET posts_per_week=0 WHERE pillar_id='one';
  `);
  assert.deepEqual(pool(db), ['Editor correction']);
  assert.equal(db.prepare("SELECT status FROM keyword_targets WHERE keyword='First'").get().status, 'skipped');
  assert.equal(db.prepare("SELECT status FROM keyword_targets WHERE keyword='New topic'").get().status, 'promoted');
  db.exec("UPDATE core_seo_pillars SET target_keywords='{malformed', example_topics='{}'");
  db.exec('UPDATE pillar_config SET posts_per_week=1');
  assert.deepEqual(pool(db), ['Editor correction']);
  db.close();
});

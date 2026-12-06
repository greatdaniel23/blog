import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { discoveryWindow, readDiscovery, syncBlogConversion } from '../deploy/client-dashboard/blog-discovery.mjs';
import { journeyCards } from '../deploy/client-dashboard/blog-discovery-panel.js';

const migration = readFileSync(new URL('../migrations/0018_blog_discovery_ga4.sql', import.meta.url), 'utf8');
const now = Date.parse('2026-12-06T16:01:00Z');

function fixture() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(migration);
  sql.exec(`
    CREATE TABLE posts(id INTEGER PRIMARY KEY,slug TEXT,is_published INTEGER,view_count INTEGER);
    CREATE TABLE post_gsc_metrics(slug TEXT,metric_date TEXT,clicks INTEGER,impressions INTEGER,position REAL);
    CREATE TABLE clients(client_id TEXT,domain TEXT);
    CREATE TABLE data_sources(client_id TEXT,source_type TEXT,property_id TEXT);
    CREATE TABLE discovered_assets(platform TEXT,external_id TEXT,display_name TEXT);
    INSERT INTO posts VALUES (1,'hotel',1,25),(2,'hotel-en',1,8),(3,'draft',0,99);
    INSERT INTO clients VALUES ('alpha','https://alphadigitalagency.id/en/'),('other','https://other.example/');
    INSERT INTO data_sources VALUES ('alpha','ga4','202'),('other','ga4','404');
    INSERT INTO discovered_assets VALUES ('ga4','101','alphadigitalagency.id');
    INSERT INTO post_gsc_metrics VALUES
      ('hotel','2026-11-30',100,500,2),('hotel','2026-12-06',1,12,7),
      ('hotel-en','2026-12-06',2,6,12),('draft','2026-12-06',99,100,1),('other','2026-12-06',99,100,1);
  `);
  const db = { prepare(query) {
    const stmt = sql.prepare(query);
    function bound(params) {
      return { bind: (...p) => bound(p), first: async () => stmt.get(...params) ?? null,
        all: async () => ({ results: stmt.all(...params) }), run: async () => stmt.run(...params) };
    }
    return bound([]);
  } };
  return { sql, env: { DB: db, BLOG_DB: db, BLOG_GA4_MEASUREMENT_ID: 'G-ALPHA' } };
}

test('search uses one snapshot and counts only distinct published articles with impressions', async () => {
  const { env, sql } = fixture();
  const report = await readDiscovery(env);
  assert.deepEqual({ ...report.posts }, { total: 3, live: 2, views: 33 });
  assert.deepEqual({ ...report.search }, { date: '2026-12-06', observed: 2, top_ten: 1,
    impressions: 18, clicks: 3, position: 8.7 });
  assert.equal(journeyCards(report).Index[0], '≥ 2 artikel');
  assert.match(journeyCards(report).Convert[0], /Menunggu/);
  sql.exec('DELETE FROM post_gsc_metrics');
  assert.equal(journeyCards(await readDiscovery(env)).Index[0], 'Belum terukur');
  sql.close();
});

test('conversions verify the site tag and restrict the report to published article landing sessions', async t => {
  const { env, sql } = fixture();
  assert.deepEqual(discoveryWindow(now), { startDate: '2026-11-09', endDate: '2026-12-06' });
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls++;
    if (url.includes('/properties/101/dataStreams')) return Response.json({ dataStreams: [] });
    if (url.includes('/properties/202/dataStreams')) {
      return Response.json({ dataStreams: [{ name: 'properties/202/dataStreams/77', webStreamData: { measurementId: 'G-ALPHA' } }] });
    }
    assert.match(url, /properties\/202:batchRunReports$/);
    const { requests } = JSON.parse(init.body);
    const filters = requests[1].dimensionFilter.andGroup.expressions.map(x => x.filter);
    assert.deepEqual(filters[0].inListFilter.values, ['alphadigitalagency.id','www.alphadigitalagency.id']);
    assert.deepEqual(filters[1].inListFilter.values, ['77']);
    assert.deepEqual(filters[2].inListFilter.values, ['/blog/hotel','/blog/hotel/','/blog/hotel-en','/blog/hotel-en/']);
    const report = values => ({ metricHeaders: values.map(() => ({})), rows: [{ metricValues: values.map(value => ({ value })) }] });
    return Response.json({ reports: [report(['100']), report(['18','3'])] });
  });
  await syncBlogConversion(env, async () => 'fixture', now);
  const snapshot = sql.prepare('SELECT * FROM blog_discovery_ga4').get();
  assert.equal(snapshot.state, 'ready');
  assert.equal(snapshot.key_events, 3);
  assert.equal(snapshot.sessions, 18);
  const first = calls;
  await syncBlogConversion(env, async () => 'fixture', now + 60000);
  assert.equal(calls, first);
  sql.close();
});

test('an inaccessible property produces an unavailable state and never a false zero', async t => {
  const { env, sql } = fixture();
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 403 }));
  await syncBlogConversion(env, async () => 'fixture', now);
  const report = await readDiscovery(env);
  assert.equal(report.conversion.latest.state, 'access_denied');
  assert.equal(report.conversion.measured, null);
  assert.equal(journeyCards(report).Convert[0], 'Akses GA4 ditolak');
  sql.close();
});

#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

function checkRepository() {
  const checks = [
    ['Marketing Lab', 'node scripts/test-marketing-lab.mjs'],
    ['Astro diagnostics', 'npm run astro -- check'],
    ['Production build', 'npm run build'],
  ];
  const env = {
    ...process.env,
    ASTRO_TELEMETRY_DISABLED: '1',
    WRANGLER_SEND_METRICS: 'false',
    WRANGLER_LOG_PATH: process.env.WRANGLER_LOG_PATH ?? join(root, '.wrangler', 'logs'),
  };
  const results = [];
  for (const [name, command] of checks) {
    console.log(`\n$ ${command}`);
    const run = spawnSync(command, { cwd: root, env, stdio: 'inherit', shell: true });
    if (run.error) console.error(run.error.message);
    results.push(`${run.status === 0 ? 'PASS' : 'FAIL'}  ${name}`);
    if (run.status !== 0) process.exitCode = 1;
  }
  console.log('\n' + results.join('\n'));
}

async function checkServer(port) {
  assert.ok(/^\d+$/.test(port) && Number(port) > 0 && Number(port) <= 65535, 'Expected a local TCP port');
  async function get(path) {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    assert.equal(response.status, 200, `${path} returned HTTP ${response.status}`);
    return response;
  }

  const lab = await (await get('/marketing-lab')).text();
  assert.match(lab, /<title>Marketing Prompt Lab\b/);

  const { posts } = await (await get('/api/posts')).json();
  assert.ok(Array.isArray(posts) && posts.length > 0, 'Expected published posts from local D1');
  assert.ok(typeof posts[0].slug === 'string' && posts[0].slug.length > 0, 'Expected a post slug');

  const feed = await (await get('/rss.xml')).text();
  assert.match(feed, /<item>/);
  const path = `/blog/${encodeURIComponent(posts[0].slug)}`;
  assert.ok(feed.includes(path + '</link>') || feed.includes(path + '/</link>'), 'Latest published post missing from RSS');
  console.log(`PASS  Marketing Lab page, ${posts.length} published posts from D1, and RSS`);
}

const [mode, port = '4321', ...extra] = process.argv.slice(2);
if (mode === undefined) {
  checkRepository();
} else if (mode === '--smoke' && extra.length === 0) {
  try {
    await checkServer(port);
  } catch (error) {
    console.error('FAIL  Local HTTP check:', error.message, error.cause?.message ?? '');
    process.exitCode = 1;
  }
} else {
  console.error('Usage: node scripts/check-repo.mjs [--smoke [port]]');
  process.exitCode = 2;
}

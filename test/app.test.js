import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import handler from '../src/app.js';

// The test environment has no Hevy credentials: the app must run in demo
// mode, say so clearly, and never pretend OAuth is available.
delete process.env.HEVY_CLIENT_ID;
delete process.env.HEVY_CLIENT_SECRET;
delete process.env.SESSION_SECRET;

let server;
let base;

before(async () => {
  server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

test('GET / serves the landing page', async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /QA for your/);
  assert.match(html, /Try the demo/);
  assert.match(html, /Read-only/);
});

test('GET /api/health reports demo mode without OAuth config', async () => {
  const res = await fetch(`${base}/api/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.oauthConfigured, false);
});

test('GET /api/demo returns a full audit report', async () => {
  const res = await fetch(`${base}/api/demo`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.source, 'demo');
  assert.ok(body.workoutsAudited > 0);
  assert.ok(body.findings.length > 0);
  assert.ok(['pass', 'warn', 'fail'].includes(body.grade));
  for (const finding of body.findings) {
    assert.ok(finding.evidence.length > 0);
    assert.ok(finding.suggestion.length > 0);
    assert.ok(finding.occurrences >= 1);
  }
  assert.equal(body.window.mode, 'recent');
  assert.equal(body.workoutsAvailable, body.workoutsAudited);
  assert.ok(body.occurrenceCounts.fail >= body.counts.fail);
});

test('GET /api/demo?window=all audits the full demo history', async () => {
  const res = await fetch(`${base}/api/demo?window=all`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.window.mode, 'all');
  assert.equal(body.workoutsAudited, body.workoutsAvailable);
});

test('GET /auth/login redirects with a clear error when OAuth is not configured', async () => {
  const res = await fetch(`${base}/auth/login`, { redirect: 'manual' });
  assert.equal(res.status, 302);
  assert.match(res.headers.get('location'), /error=oauth_not_configured/);
});

test('GET /api/report is unavailable without OAuth config', async () => {
  const res = await fetch(`${base}/api/report`);
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, 'oauth_not_configured');
});

test('unknown routes 404 as JSON', async () => {
  const res = await fetch(`${base}/nope`);
  assert.equal(res.status, 404);
});

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import handler from '../src/app.js';

// Fake credentials: these tests verify our side of the OAuth wiring
// (redirect, state cookie, guards) without contacting Hevy.
process.env.HEVY_CLIENT_ID = 'test-client-id';
process.env.HEVY_CLIENT_SECRET = 'test-client-secret';
process.env.SESSION_SECRET = 'test-session-secret';
process.env.APP_URL = 'http://localhost:3000';

let server;
let base;

before(async () => {
  server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

test('health reports OAuth configured when env vars are present', async () => {
  const body = await (await fetch(`${base}/api/health`)).json();
  assert.equal(body.oauthConfigured, true);
});

test('/auth/login redirects to Hevy authorize with state cookie', async () => {
  const res = await fetch(`${base}/auth/login`, { redirect: 'manual' });
  assert.equal(res.status, 302);
  const location = new URL(res.headers.get('location'));
  assert.equal(location.origin + location.pathname, 'https://hevy.com/oauth/authorize');
  assert.equal(location.searchParams.get('client_id'), 'test-client-id');
  assert.equal(location.searchParams.get('redirect_uri'), 'http://localhost:3000/oauth/callback');
  const state = location.searchParams.get('state');
  assert.ok(state && state.length >= 32);
  const cookie = res.headers.get('set-cookie');
  assert.match(cookie, new RegExp(`logcheck_oauth_state=${state}`));
  assert.match(cookie, /HttpOnly/);
});

test('/oauth/callback rejects a mismatched state before any token exchange', async () => {
  const res = await fetch(`${base}/oauth/callback?code=whatever&state=forged`, {
    redirect: 'manual',
    headers: { Cookie: 'logcheck_oauth_state=real-state' },
  });
  assert.equal(res.status, 302);
  assert.match(res.headers.get('location'), /error=state_mismatch/);
});

test('/oauth/callback surfaces access_denied', async () => {
  const res = await fetch(`${base}/oauth/callback?error=access_denied`, { redirect: 'manual' });
  assert.equal(res.status, 302);
  assert.match(res.headers.get('location'), /error=access_denied/);
});

test('/api/report without a session cookie is 401', async () => {
  const res = await fetch(`${base}/api/report`);
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, 'not_connected');
});

test('/auth/logout clears the session cookie', async () => {
  const res = await fetch(`${base}/auth/logout`, { method: 'POST' });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('set-cookie'), /logcheck_session=;.*Max-Age=0/);
});

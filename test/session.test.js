import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  decryptPayload,
  encryptPayload,
  parseCookies,
  safeEqual,
  serializeCookie,
} from '../src/session.js';

test('session payload round-trips through AES-256-GCM encryption', () => {
  const payload = { accessToken: 'abc', refreshToken: 'def', expiresAt: 123 };
  const encrypted = encryptPayload(payload, 'test-secret');
  assert.ok(!encrypted.includes('abc'), 'ciphertext must not contain the token');
  assert.deepEqual(decryptPayload(encrypted, 'test-secret'), payload);
});

test('tampered or wrong-secret payloads decrypt to null', () => {
  const encrypted = encryptPayload({ accessToken: 'abc' }, 'test-secret');
  assert.equal(decryptPayload(encrypted, 'other-secret'), null);
  const [iv, tag, data] = encrypted.split('.');
  const flipped = Buffer.from(data, 'base64url');
  flipped[0] ^= 0xff;
  assert.equal(decryptPayload([iv, tag, flipped.toString('base64url')].join('.'), 'test-secret'), null);
  assert.equal(decryptPayload('garbage', 'test-secret'), null);
  assert.equal(decryptPayload('', 'test-secret'), null);
});

test('cookie parsing and serialization', () => {
  assert.deepEqual(parseCookies('a=1; b=hello%20world; c='), { a: '1', b: 'hello world', c: '' });
  assert.deepEqual(parseCookies(undefined), {});
  const header = serializeCookie('logcheck_session', 'x.y.z', { maxAge: 60, secure: true });
  assert.match(header, /HttpOnly/);
  assert.match(header, /SameSite=Lax/);
  assert.match(header, /Secure/);
  assert.match(header, /Max-Age=60/);
});

test('safeEqual compares state values', () => {
  assert.equal(safeEqual('abc123', 'abc123'), true);
  assert.equal(safeEqual('abc123', 'abc124'), false);
  assert.equal(safeEqual('', ''), false);
  assert.equal(safeEqual(null, 'abc'), false);
});

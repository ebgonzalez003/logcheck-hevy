/**
 * Stateless session storage: OAuth tokens live in an httpOnly cookie,
 * encrypted with AES-256-GCM. No database, nothing stored server-side —
 * when the cookie is gone, so is the access.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'logcheck_session';
export const STATE_COOKIE = 'logcheck_oauth_state';

function keyFromSecret(secret) {
  // SHA-256 lets operators use any high-entropy string as SESSION_SECRET
  // while AES-256-GCM always gets a 32-byte key.
  return createHash('sha256').update(String(secret)).digest();
}

/**
 * Encrypt a JSON-serializable payload into a compact cookie-safe string.
 * @param {object} payload
 * @param {string} secret
 * @returns {string} base64url(iv).base64url(tag).base64url(ciphertext)
 */
export function encryptPayload(payload, secret) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFromSecret(secret), iv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(payload), 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [iv, tag, ciphertext].map((b) => b.toString('base64url')).join('.');
}

/**
 * Decrypt a payload produced by encryptPayload. Returns null on any
 * tampering, wrong secret or malformed input — never throws.
 * @param {string} value
 * @param {string} secret
 * @returns {object|null}
 */
export function decryptPayload(value, secret) {
  try {
    const [iv, tag, ciphertext] = String(value).split('.').map((p) => Buffer.from(p, 'base64url'));
    if (!iv?.length || !tag?.length || !ciphertext?.length) return null;
    const decipher = createDecipheriv('aes-256-gcm', keyFromSecret(secret), iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(plaintext.toString('utf8'));
  } catch {
    return null;
  }
}

/** Parse a Cookie header into a plain object. */
export function parseCookies(header) {
  const cookies = {};
  for (const part of String(header ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const name = part.slice(0, eq).trim();
    if (name) cookies[name] = decodeURIComponent(part.slice(eq + 1).trim());
  }
  return cookies;
}

/**
 * Serialize a Set-Cookie header value.
 * @param {string} name @param {string} value
 * @param {{maxAge?: number, secure?: boolean}} [options]
 */
export function serializeCookie(name, value, options = {}) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (options.maxAge != null) parts.push(`Max-Age=${options.maxAge}`);
  if (options.secure) parts.push('Secure');
  return parts.join('; ');
}

/** Constant-time string comparison for the OAuth state parameter. */
export function safeEqual(a, b) {
  const bufA = Buffer.from(String(a ?? ''));
  const bufB = Buffer.from(String(b ?? ''));
  return bufA.length > 0 && bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

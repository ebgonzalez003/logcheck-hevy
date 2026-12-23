/**
 * LogCheck HTTP handler. The same function runs locally (server.js) and as a
 * Vercel serverless function (api/index.js).
 *
 * Routes:
 *   GET  /               landing page + report UI
 *   GET  /api/health     { ok, oauthConfigured }
 *   GET  /api/demo       audit of synthetic data (no account needed)
 *                        (?window=all audits the full history instead of
 *                        the default recent window; same for /api/report)
 *   GET  /auth/login     start Hevy OAuth (state cookie + redirect)
 *   GET  /oauth/callback verify state, exchange code, set encrypted session cookie
 *   GET  /api/report     audit the connected user's Hevy history (read-only)
 *   POST /auth/logout    clear the session cookie
 *
 * Environment: HEVY_CLIENT_ID, HEVY_CLIENT_SECRET, SESSION_SECRET enable
 * OAuth; APP_URL pins the public origin for the redirect URI. Without them
 * the app still runs fully in demo mode and says so.
 */
import { randomBytes } from 'node:crypto';
import { audit } from './audit.js';
import { demoData } from './demo-data.js';
import { authorizeUrl, exchangeCode, fetchAuditData, refreshTokens } from './hevy.js';
import {
  SESSION_COOKIE,
  STATE_COOKIE,
  decryptPayload,
  encryptPayload,
  parseCookies,
  safeEqual,
  serializeCookie,
} from './session.js';
import { PAGE_HTML } from './ui.js';

const SESSION_MAX_AGE = 30 * 24 * 60 * 60; // 30 days; refresh token rotates underneath
const STATE_MAX_AGE = 10 * 60; // matches the authorization code lifetime

function config() {
  return {
    clientId: process.env.HEVY_CLIENT_ID || '',
    clientSecret: process.env.HEVY_CLIENT_SECRET || '',
    sessionSecret: process.env.SESSION_SECRET || '',
    appUrl: (process.env.APP_URL || '').replace(/\/$/, ''),
  };
}

function oauthConfigured(cfg) {
  return Boolean(cfg.clientId && cfg.clientSecret && cfg.sessionSecret);
}

function originOf(req, cfg) {
  if (cfg.appUrl) return cfg.appUrl;
  const proto = req.headers['x-forwarded-proto'] || 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
  return `${proto}://${host}`;
}

function sendJson(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(body));
}

function redirect(res, location, headers = {}) {
  res.writeHead(302, { Location: location, ...headers });
  res.end();
}

function sessionCookieHeader(session, cfg, req) {
  return serializeCookie(SESSION_COOKIE, encryptPayload(session, cfg.sessionSecret), {
    maxAge: SESSION_MAX_AGE,
    secure: originOf(req, cfg).startsWith('https://'),
  });
}

async function handleReport(req, res, cfg, url) {
  if (!oauthConfigured(cfg)) {
    return sendJson(res, 503, { error: 'oauth_not_configured' });
  }
  const cookies = parseCookies(req.headers.cookie);
  const session = cookies[SESSION_COOKIE]
    ? decryptPayload(cookies[SESSION_COOKIE], cfg.sessionSecret)
    : null;
  if (!session?.accessToken) {
    return sendJson(res, 401, { error: 'not_connected' });
  }

  let current = session;
  const headers = {};
  const refresh = async () => {
    const tokens = await refreshTokens({
      refreshToken: current.refreshToken,
      clientId: cfg.clientId,
      clientSecret: cfg.clientSecret,
    });
    current = { ...current, ...tokens, username: tokens.username ?? current.username };
    headers['Set-Cookie'] = sessionCookieHeader(current, cfg, req);
  };

  try {
    if (!current.expiresAt || current.expiresAt - Date.now() < 60_000) {
      await refresh();
    }
    let data;
    try {
      data = await fetchAuditData(current.accessToken);
    } catch (error) {
      if (error.status !== 401 || !current.refreshToken) throw error;
      await refresh(); // token revoked/expired early: one retry with a fresh one
      data = await fetchAuditData(current.accessToken);
    }
    const report = audit(data, { window: url.searchParams.get('window') === 'all' ? 'all' : 'recent' });
    return sendJson(res, 200, {
      source: 'hevy',
      username: data.username ?? current.username ?? null,
      generatedAt: new Date().toISOString(),
      ...report,
    }, headers);
  } catch {
    return sendJson(res, 502, { error: 'hevy_api_unavailable' }, headers);
  }
}

async function handleCallback(req, res, cfg, url) {
  if (!oauthConfigured(cfg)) return redirect(res, '/?error=oauth_not_configured');
  if (url.searchParams.get('error')) return redirect(res, '/?error=access_denied');

  const cookies = parseCookies(req.headers.cookie);
  const state = url.searchParams.get('state');
  if (!safeEqual(state, cookies[STATE_COOKIE])) {
    return redirect(res, '/?error=state_mismatch');
  }
  const code = url.searchParams.get('code');
  if (!code) return redirect(res, '/?error=token_exchange_failed');

  try {
    const tokens = await exchangeCode({
      code,
      clientId: cfg.clientId,
      clientSecret: cfg.clientSecret,
    });
    return redirect(res, '/?connected=1', {
      'Set-Cookie': [
        sessionCookieHeader(tokens, cfg, req),
        serializeCookie(STATE_COOKIE, '', { maxAge: 0, secure: originOf(req, cfg).startsWith('https://') }),
      ],
    });
  } catch {
    return redirect(res, '/?error=token_exchange_failed');
  }
}

/**
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 */
export default async function handler(req, res) {
  const cfg = config();
  const url = new URL(req.url, originOf(req, cfg));
  const { pathname } = url;

  try {
    if (req.method === 'GET' && pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(PAGE_HTML);
    }

    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, oauthConfigured: oauthConfigured(cfg), demo: true });
    }

    if (req.method === 'GET' && pathname === '/api/demo') {
      const demo = demoData();
      return sendJson(res, 200, {
        source: 'demo',
        generatedAt: new Date().toISOString(),
        ...audit(demo, { now: demo.now, window: url.searchParams.get('window') === 'all' ? 'all' : 'recent' }),
      });
    }

    if (req.method === 'GET' && pathname === '/auth/login') {
      if (!oauthConfigured(cfg)) return redirect(res, '/?error=oauth_not_configured');
      const state = randomBytes(32).toString('hex');
      const location = authorizeUrl({
        clientId: cfg.clientId,
        redirectUri: `${originOf(req, cfg)}/oauth/callback`,
        state,
      });
      return redirect(res, location, {
        'Set-Cookie': serializeCookie(STATE_COOKIE, state, {
          maxAge: STATE_MAX_AGE,
          secure: originOf(req, cfg).startsWith('https://'),
        }),
      });
    }

    if (req.method === 'GET' && pathname === '/oauth/callback') {
      return await handleCallback(req, res, cfg, url);
    }

    if (req.method === 'GET' && pathname === '/api/report') {
      return await handleReport(req, res, cfg, url);
    }

    if (req.method === 'POST' && pathname === '/auth/logout') {
      return sendJson(res, 200, { ok: true }, {
        'Set-Cookie': serializeCookie(SESSION_COOKIE, '', {
          maxAge: 0,
          secure: originOf(req, cfg).startsWith('https://'),
        }),
      });
    }

    return sendJson(res, 404, { error: 'not_found' });
  } catch {
    return sendJson(res, 500, { error: 'internal_error' });
  }
}

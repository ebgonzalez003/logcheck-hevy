/**
 * Hevy OAuth + API client (server-side only).
 *
 * Flow per developers.hevy.com/authentication:
 *   1. Send the user to https://hevy.com/oauth/authorize?client_id=…&redirect_uri=…&state=…
 *   2. Hevy redirects back with ?code=… (single use, 10 minutes) or ?error=access_denied.
 *   3. Exchange the code at POST https://hevy.com/api/token.
 *      Access tokens last 1 hour; refresh tokens rotate on every refresh.
 *
 * LogCheck only requests read scopes on the OAuth app (read-workout,
 * read-routine, read-exercise, read-profile) and only issues GET requests
 * against https://api.hevyapp.com. It cannot modify a user's account.
 */

const AUTHORIZE_URL = 'https://hevy.com/oauth/authorize';
const TOKEN_URL = 'https://hevy.com/api/token';
const API_BASE = 'https://api.hevyapp.com';

/** Build the Hevy authorize URL the user is redirected to. */
export function authorizeUrl({ clientId, redirectUri, state }) {
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('state', state);
  return url.toString();
}

async function tokenRequest(params) {
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(params),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.access_token) {
    throw new Error(`Hevy token request failed (${response.status})`);
  }
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    // expires_in is seconds; fall back to the documented 1 hour.
    expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000,
    userId: body.user_id ?? null,
    username: body.username ?? null,
  };
}

/** Exchange an authorization code for tokens. */
export function exchangeCode({ code, clientId, clientSecret }) {
  return tokenRequest({
    grant_type: 'authorization_code',
    code,
    client_id: clientId,
    client_secret: clientSecret,
  });
}

/** Refresh an expired access token. The refresh token rotates: store the new one. */
export function refreshTokens({ refreshToken, clientId, clientSecret }) {
  return tokenRequest({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: clientId,
    client_secret: clientSecret,
  });
}

async function apiGet(path, accessToken) {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
  });
  if (!response.ok) {
    const error = new Error(`Hevy API GET ${path} failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

/**
 * Fetch a paginated collection with a hard page cap so a huge history can
 * never turn one report into an unbounded crawl.
 */
async function fetchPaged(path, key, accessToken, { pageSize, maxPages }) {
  const items = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const separator = path.includes('?') ? '&' : '?';
    const body = await apiGet(`${path}${separator}page=${page}&pageSize=${pageSize}`, accessToken);
    const batch = Array.isArray(body) ? body : body[key] ?? [];
    items.push(...batch);
    const pageCount = body.page_count;
    if (batch.length < pageSize || (pageCount && page >= pageCount)) break;
  }
  return items;
}

/**
 * Fetch everything the audit needs. Workouts and routines are required;
 * exercise templates and profile are best-effort (the audit has fallbacks).
 *
 * @param {string} accessToken
 * @returns {Promise<{workouts: object[], routines: object[], exerciseTemplates: object[], username: string|null}>}
 */
export async function fetchAuditData(accessToken) {
  const [workouts, routines] = await Promise.all([
    // 10 pages × 10 = up to 100 most recent workouts: plenty to audit,
    // bounded enough to stay fast and polite to the API.
    fetchPaged('/v1/workouts', 'workouts', accessToken, { pageSize: 10, maxPages: 10 }),
    fetchPaged('/v1/routines', 'routines', accessToken, { pageSize: 10, maxPages: 5 }),
  ]);

  let exerciseTemplates = [];
  try {
    exerciseTemplates = await fetchPaged('/v1/exercise_templates', 'exercise_templates', accessToken, {
      pageSize: 100,
      maxPages: 5,
    });
  } catch {
    // Muscle-group lookup is an enhancement; keyword fallback covers leg day.
  }

  let username = null;
  try {
    const info = await apiGet('/v1/user/info', accessToken);
    username = info?.data?.username ?? info?.username ?? null;
  } catch {
    // Profile is cosmetic for the report header.
  }

  return { workouts, routines, exerciseTemplates, username };
}

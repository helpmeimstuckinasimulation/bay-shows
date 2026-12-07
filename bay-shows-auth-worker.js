/**
 * Bay Shows — Google OAuth Worker
 * Handles PKCE authorization code flow for Google Drive access.
 *
 * Endpoints:
 *   GET  /auth      — redirects to Google consent screen
 *   GET  /callback  — exchanges code for tokens, starts a session, redirects back to app
 *   POST /refresh   — mints a new access token for the caller's session
 *   POST /logout    — revokes the caller's session
 *   GET  /feed      — edge copy of the Apps Script feed (?part=v2 default, ?part=links)
 *   GET  /ics       — echoes an app-built VCALENDAR as text/calendar (add to calendar)
 *   GET  /s/<id>    — shared-show link preview (Open Graph), forwards to the app
 *   PUT  /feed      — Apps Script pushes a new copy (Bearer FEED_PUSH_SECRET)
 *   POST /cal       — the app pushes the caller's starred shows (Bearer session);
 *                     (merged per show by timestamp across devices);
 *                     also enable / rotate / disable / status of the secret link
 *   GET  /cal/<token>.ics — subscribed calendar of those shows (the token is the auth)
 *
 * Security model:
 *   /callback creates an opaque per-browser session id (32 random bytes) and
 *   hands it to the app in the URL fragment. /refresh and /logout require it
 *   as `Authorization: Bearer <session>`. KV stores only SHA-256(session), so a
 *   KV dump does not yield usable sessions. Refresh tokens are keyed by Google
 *   account (`sub` from the id_token), so one person signing in can never
 *   overwrite or obtain another person's token.
 *
 *   Why not an HttpOnly cookie: the app (github.io) and this Worker
 *   (workers.dev) are different sites, so the cookie would be third-party,
 *   and Safari / iOS home-screen PWAs block third-party cookies outright.
 *
 * Environment variables (Cloudflare dashboard → Worker → Settings → Variables and Secrets):
 *   GOOGLE_CLIENT_ID      — OAuth 2.0 client ID (plain text, also in wrangler.toml)
 *   GOOGLE_CLIENT_SECRET  — OAuth 2.0 client secret (encrypted)
 *   ALLOWED_EMAILS        — optional, comma-separated. If set, only these Google
 *                           accounts can sign in. Unset = anyone can.
 *   FEED_PUSH_SECRET      — encrypted. Shared with Apps Script (Script Property of the
 *                           same name). Unset = PUT /feed is refused; GET still works.
 *
 * KV binding (Cloudflare dashboard → Worker → Settings → Bindings):
 *   BAY_SHOWS_KV          — KV namespace for PKCE state, sessions, refresh tokens,
 *                           the feed copy (feed:v2, feed:links, feed:built:<part>),
 *                           and starred-show calendars (cal:<sub>, caltok:<sha256(token)>)
 */

const GOOGLE_AUTH_URL  = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE            = 'https://www.googleapis.com/auth/drive.file openid email';

const WORKER_BASE  = 'https://bay-shows-auth.dranahan.workers.dev';
const REDIRECT_URI = WORKER_BASE + '/callback';
const APP_CALLBACK = 'https://helpmeimstuckinasimulation.github.io/bay-shows/auth.html';
const APP_ORIGIN   = 'https://helpmeimstuckinasimulation.github.io';

// Pre-2026-12 single global key. Deleted on the next sign-in; never read.
const LEGACY_REFRESH_TOKEN_KEY = 'refresh_token:darin';

// Sessions slide: each successful refresh pushes expiry out by this much.
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 90; // 90 days

const rtKey      = sub  => 'rt:' + sub;
const sessionKey = hash => 'sess:' + hash;

// ── CORS / JSON helpers ───────────────────────────────────────────

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin':  APP_ORIGIN,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age':       '86400',
    'Vary':                         'Origin',
  };
}

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...corsHeaders() },
  });
}

// ── PKCE helpers ──────────────────────────────────────────────────

async function generateCodeVerifier() {
  const array = new Uint8Array(32);
  crypto.getRandomValues(array);
  return base64url(array);
}

async function generateCodeChallenge(verifier) {
  const data   = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return base64url(new Uint8Array(digest));
}

function base64url(buffer) {
  return btoa(String.fromCharCode.apply(null, buffer))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

function randomState() {
  const array = new Uint8Array(16);
  crypto.getRandomValues(array);
  return base64url(array);
}

// ── Session helpers ───────────────────────────────────────────────

function newSessionId() {
  const array = new Uint8Array(32);
  crypto.getRandomValues(array);
  return base64url(array); // 43 chars
}

async function sha256hex(str) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function bearer(request) {
  const h = request.headers.get('Authorization') || '';
  const m = h.match(/^Bearer ([A-Za-z0-9_-]{43})$/);
  return m ? m[1] : null;
}

async function lookupSession(request, env) {
  const session = bearer(request);
  if (!session) return null;
  const key = sessionKey(await sha256hex(session));
  const raw = await env.BAY_SHOWS_KV.get(key);
  if (!raw) return null;
  try { return { key, ...JSON.parse(raw) }; } catch { return null; }
}

// Decode the id_token payload. No signature check needed: it came straight
// from Google's token endpoint over TLS (OIDC Core §3.1.3.7).
function idTokenClaims(idToken) {
  try {
    const part = idToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(part + '='.repeat((4 - part.length % 4) % 4)));
  } catch { return null; }
}

// ── Redirect helper ───────────────────────────────────────────────
// Params go in the fragment, not the query, so tokens never reach GitHub
// Pages' server logs or a Referer header.

function redirectToApp(params) {
  return Response.redirect(APP_CALLBACK + '#' + new URLSearchParams(params).toString(), 302);
}

// ── /auth handler ─────────────────────────────────────────────────

async function handleAuth(request, env) {
  const codeVerifier  = await generateCodeVerifier();
  const codeChallenge = await generateCodeChallenge(codeVerifier);
  const state         = randomState();

  // Store PKCE verifier in KV with 10-minute TTL
  await env.BAY_SHOWS_KV.put('pkce:' + state, codeVerifier, { expirationTtl: 600 });

  const params = new URLSearchParams({
    client_id:             env.GOOGLE_CLIENT_ID,
    redirect_uri:          REDIRECT_URI,
    response_type:         'code',
    scope:                 SCOPE,
    state:                 state,
    code_challenge:        codeChallenge,
    code_challenge_method: 'S256',
    access_type:           'offline',  // offline = Google issues a refresh token
    prompt:                'consent',  // force consent so refresh token is always returned
  });

  return Response.redirect(GOOGLE_AUTH_URL + '?' + params.toString(), 302);
}

// ── /callback handler ─────────────────────────────────────────────

async function handleCallback(request, env) {
  const url   = new URL(request.url);
  const code  = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const error = url.searchParams.get('error');

  if (error) return redirectToApp({ error: 'google_error:' + error });
  if (!code || !state) return redirectToApp({ error: 'missing_params' });

  // Retrieve and delete the PKCE verifier
  const codeVerifier = await env.BAY_SHOWS_KV.get('pkce:' + state);
  if (!codeVerifier) return redirectToApp({ error: 'invalid_state' });
  await env.BAY_SHOWS_KV.delete('pkce:' + state);

  // Exchange code for tokens
  const tokenResp = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id:     env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri:  REDIRECT_URI,
      grant_type:    'authorization_code',
      code_verifier: codeVerifier,
    }),
  });

  if (!tokenResp.ok) return redirectToApp({ error: 'token_exchange_failed' });

  const tokens = await tokenResp.json();
  const claims = tokens.id_token ? idTokenClaims(tokens.id_token) : null;
  if (!claims || !claims.sub) return redirectToApp({ error: 'no_identity' });

  const allowed = (env.ALLOWED_EMAILS || '')
    .split(',').map(e => e.trim().toLowerCase()).filter(Boolean);
  if (allowed.length &&
      !(claims.email_verified && allowed.includes(String(claims.email || '').toLowerCase()))) {
    return redirectToApp({ error: 'not_allowed' });
  }

  // Store the refresh token server-side, keyed by Google account — never sent
  // to the browser. Google returns one on every prompt=consent sign-in.
  if (tokens.refresh_token) {
    await env.BAY_SHOWS_KV.put(rtKey(claims.sub), tokens.refresh_token);
  } else if (!(await env.BAY_SHOWS_KV.get(rtKey(claims.sub)))) {
    return redirectToApp({ error: 'no_refresh_token' });
  }
  await env.BAY_SHOWS_KV.delete(LEGACY_REFRESH_TOKEN_KEY);

  // Opaque session id for this browser. Only its hash is stored.
  const session = newSessionId();
  await env.BAY_SHOWS_KV.put(
    sessionKey(await sha256hex(session)),
    JSON.stringify({ sub: claims.sub, created: Date.now() }),
    { expirationTtl: SESSION_TTL_SECONDS }
  );

  return redirectToApp({
    access_token: tokens.access_token,
    expires_in:   tokens.expires_in || 3600,
    session,
  });
}

// ── /refresh handler ──────────────────────────────────────────────
// Called by index.html when the stored access token has expired.
// Requires `Authorization: Bearer <session>`. Returns { access_token,
// expires_in } for that session's Google account — never the refresh token.

async function handleRefresh(request, env) {
  const sess = await lookupSession(request, env);
  if (!sess || !sess.sub) return json({ error: 'invalid_session' }, 401);

  const refreshToken = await env.BAY_SHOWS_KV.get(rtKey(sess.sub));
  if (!refreshToken) {
    await env.BAY_SHOWS_KV.delete(sess.key);
    return json({ error: 'reauth_required' }, 401);
  }

  const tokenResp = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id:     env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type:    'refresh_token',
    }),
  });

  if (!tokenResp.ok) {
    let err = '';
    try { err = (await tokenResp.json()).error || ''; } catch {}
    if (err === 'invalid_grant') {
      // Revoked or expired at Google. This session can't recover without a
      // fresh sign-in, which will also overwrite rt:<sub>.
      await env.BAY_SHOWS_KV.delete(sess.key);
      return json({ error: 'reauth_required' }, 401);
    }
    return json({ error: 'google_refresh_failed' }, 502);
  }

  const tokens = await tokenResp.json();

  // Google occasionally rotates the refresh token — store the new one if present
  if (tokens.refresh_token) {
    await env.BAY_SHOWS_KV.put(rtKey(sess.sub), tokens.refresh_token);
  }

  // Slide the session's expiry forward.
  await env.BAY_SHOWS_KV.put(
    sess.key,
    JSON.stringify({ sub: sess.sub, created: sess.created }),
    { expirationTtl: SESSION_TTL_SECONDS }
  );

  return json({ access_token: tokens.access_token, expires_in: tokens.expires_in || 3600 }, 200);
}

// ── /logout handler ───────────────────────────────────────────────

async function handleLogout(request, env) {
  const sess = await lookupSession(request, env);
  if (sess) await env.BAY_SHOWS_KV.delete(sess.key);
  return json({ ok: true }, 200);
}

// ── Feed edge copy ────────────────────────────────────────────────
// Apps Script's doGet costs ~2.5 s per request no matter how small the doc, so
// each build PUTs the compact feed here and the PWA reads it from KV. The feed
// is public data (the Apps Script web app is anonymous), so GET needs no auth.
// The PWA treats this copy as an optimization: on 404, error, timeout or a
// stale _meta.built_at it falls back to Apps Script /exec.
//
// Hot path: Cache API (per data center, FEED_EDGE_TTL) in front of KV. A push
// can't purge other data centers' caches, and KV itself takes up to ~60 s to
// propagate, so a new build reaches every reader within ~2 minutes.
//
// PUT does no JSON.parse: a 0.8 MB parse can exceed the free plan's 10 ms CPU
// limit. built_at comes from the X-Built-At header instead.

const FEED_PARTS     = { v2: 'feed:v2', links: 'feed:links' };
const FEED_MAX_BYTES = 20 * 1024 * 1024;   // KV values cap at 25 MiB; v2 is ~0.8 MB
const FEED_EDGE_TTL  = 60;                 // seconds in each data center's cache
const feedBuiltKey   = part => 'feed:built:' + part;

function feedHeaders(extra) {
  return {
    'Content-Type':                  'application/json; charset=utf-8',
    'Access-Control-Allow-Origin':   APP_ORIGIN,
    'Access-Control-Expose-Headers': 'X-Built-At',
    'Vary':                          'Origin',
    ...extra,
  };
}

function feedPart(url) {
  const p = url.searchParams.get('part') || 'v2';
  return Object.prototype.hasOwnProperty.call(FEED_PARTS, p) ? p : null;
}

// Constant-time compare of two strings via their SHA-256 digests (equal length).
async function secretMatches(given, expected) {
  if (!given || !expected) return false;
  const [a, b] = await Promise.all([given, expected].map(s =>
    crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))));
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

async function handleFeedGet(request, env, ctx) {
  const part = feedPart(new URL(request.url));
  if (!part) return json({ error: 'unknown_part' }, 404);

  // Cache key ignores the request's headers and any other query params.
  const cacheKey = new Request('https://feed.cache/' + part);
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  if (cache) {
    const hit = await cache.match(cacheKey);
    if (hit) return new Response(hit.body, { status: 200, headers: feedHeaders({
      'Cache-Control': 'no-cache', 'X-Built-At': hit.headers.get('X-Built-At') || '', 'X-Edge-Cache': 'HIT' }) });
  }

  const { value, metadata } = await env.BAY_SHOWS_KV.getWithMetadata(FEED_PARTS[part], { type: 'stream' });
  if (!value) return json({ error: 'feed_not_pushed' }, 404);
  const builtAt = (metadata && metadata.built_at) || '';

  if (cache) {
    const [toClient, toCache] = value.tee();
    ctx.waitUntil(cache.put(cacheKey, new Response(toCache, { headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'max-age=' + FEED_EDGE_TTL, 'X-Built-At': builtAt } })));
    return new Response(toClient, { status: 200, headers: feedHeaders({
      'Cache-Control': 'no-cache', 'X-Built-At': builtAt, 'X-Edge-Cache': 'MISS' }) });
  }
  return new Response(value, { status: 200, headers: feedHeaders({ 'Cache-Control': 'no-cache', 'X-Built-At': builtAt }) });
}

async function handleFeedPut(request, env) {
  // Trimmed on both ends: a pasted secret easily picks up a space or newline.
  // Unset and mismatched are told apart (503 vs 401) so setup is debuggable;
  // that reveals only whether pushing is configured, never the value.
  const expected = String(env.FEED_PUSH_SECRET || '').trim();
  if (!expected) return json({ error: 'push_not_configured' }, 503);
  const m = (request.headers.get('Authorization') || '').trim().match(/^Bearer\s+(\S{16,256})$/);
  if (!m || !(await secretMatches(m[1], expected))) {
    return json({ error: 'unauthorized' }, 401);
  }
  const part = feedPart(new URL(request.url));
  if (!part) return json({ error: 'unknown_part' }, 404);

  const builtAt = request.headers.get('X-Built-At') || '';
  if (!ISO_RE.test(builtAt)) return json({ error: 'bad_built_at' }, 400);

  const declared = Number(request.headers.get('Content-Length') || 0);
  if (declared > FEED_MAX_BYTES) return json({ error: 'too_large' }, 413);
  const body = await request.text();
  if (body.length > FEED_MAX_BYTES) return json({ error: 'too_large' }, 413);
  if (body[0] !== '{' || body.indexOf(builtAt) === -1) return json({ error: 'bad_body' }, 400);

  // Never let a slow or replayed older push overwrite a newer copy.
  const current = await env.BAY_SHOWS_KV.get(feedBuiltKey(part));
  if (current && current > builtAt) return json({ error: 'older_than_current', current }, 409);

  await env.BAY_SHOWS_KV.put(FEED_PARTS[part], body, { metadata: { built_at: builtAt } });
  await env.BAY_SHOWS_KV.put(feedBuiltKey(part), builtAt);
  return json({ ok: true, part, built_at: builtAt, chars: body.length }, 200);
}

// ── /ics: add-to-calendar file (PWA v19.8) ───────────────────────
// The app builds the VCALENDAR itself and sends it here base64url-encoded; this
// just returns it as text/calendar. iOS Safari (including home-screen web apps)
// only offers "Add to Calendar" for a real https text/calendar response, not for
// blob:/data: URLs. Stateless; the content is checked to be a single small
// VEVENT calendar so this can't serve arbitrary files.
const ICS_MAX_BYTES = 8192;
const ICS_ALLOWED = new Set([
  'BEGIN', 'END', 'VERSION', 'PRODID', 'CALSCALE', 'METHOD', 'UID', 'DTSTAMP', 'DTSTART', 'DTEND',
  'SUMMARY', 'LOCATION', 'DESCRIPTION', 'URL', 'TZID', 'TZOFFSETFROM', 'TZOFFSETTO', 'TZNAME', 'RRULE',
]);

function decodeB64url(s) {
  if (!/^[A-Za-z0-9_-]+$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
    const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (_) {
    return null;
  }
}

function validIcs(text) {
  if (!text || text.length > ICS_MAX_BYTES) return false;
  const lines = text.replace(/\r\n[ \t]/g, '').split(/\r?\n/).filter(l => l !== '');
  if (lines[0] !== 'BEGIN:VCALENDAR' || lines[lines.length - 1] !== 'END:VCALENDAR') return false;
  let events = 0;
  for (const l of lines) {
    const name = l.split(/[;:]/, 1)[0].toUpperCase();
    if (!ICS_ALLOWED.has(name) || l.indexOf(':') < 0) return false;
    if (l === 'BEGIN:VEVENT') events++;
    if (name === 'BEGIN' || name === 'END') {
      if (!/^(BEGIN|END):(VCALENDAR|VEVENT|VTIMEZONE|DAYLIGHT|STANDARD)$/.test(l)) return false;
    }
  }
  return events === 1;
}

function handleIcs(request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'method_not_allowed' }, 405);
  const url = new URL(request.url);
  const text = decodeB64url(url.searchParams.get('d') || '');
  if (!validIcs(text)) return new Response('Bad calendar data', { status: 400, headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' } });
  const name = (url.searchParams.get('f') || 'show.ics').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80);
  const file = /\.ics$/i.test(name) ? name : 'show.ics';
  return new Response(request.method === 'HEAD' ? null : text, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="${file}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=86400',
    },
  });
}

// ── /cal: subscribed calendar of starred shows (PWA v19.9) ───────
// Calendar apps can't sign in, so the feed is public at an unguessable URL
// (/cal/<32 random bytes>.ics). Only the signed-in app (Bearer session) can
// write it or change the link. Per Google account:
//   cal:<sub>                 {token, items: {uid: {d, t, v} | {d, t, off: 1}}, updated}
//   caltok:<sha256(token)>    sub
// The token sits in cal:<sub> in plain text so every one of the person's
// devices can show the link; KV already holds refresh tokens, so a KV dump was
// already game over.
//
// Several devices push (phone and laptop), each from its own local stars, which
// may be out of date. So the Worker never replaces the set: it merges per show,
// last writer wins by timestamp. A star carries the time it was starred; an
// unstar is a record {off} carrying the time it was unstarred. A device that
// still has an old star can't bring back a show another device unstarred later,
// and a device that never saw a star leaves it alone. Shows nobody unstarred
// stay, including past ones the feed has dropped; records older than
// CAL_KEEP_PAST_DAYS are pruned.
const CAL_MAX_BODY   = 1024 * 1024;
const CAL_MAX_STARS  = 600;
const CAL_MAX_UNSTARS = 2000;
const CAL_MAX_ITEMS  = 3000;
const CAL_MAX_VEVENT = 8192;
const CAL_KEEP_PAST_DAYS = 400;
const CAL_MAX_SKEW_MS = 24 * 60 * 60 * 1000;   // a device clock this far ahead is refused
const CAL_TZ = 'America/Los_Angeles';
const CAL_VEVENT_ALLOWED = new Set(['UID', 'DTSTART', 'DTEND', 'SUMMARY', 'LOCATION', 'DESCRIPTION', 'URL', 'STATUS']);
const CAL_VTIMEZONE = [
  'BEGIN:VTIMEZONE', 'TZID:America/Los_Angeles',
  'BEGIN:DAYLIGHT', 'TZOFFSETFROM:-0800', 'TZOFFSETTO:-0700', 'TZNAME:PDT',
  'DTSTART:19700308T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'END:DAYLIGHT',
  'BEGIN:STANDARD', 'TZOFFSETFROM:-0700', 'TZOFFSETTO:-0800', 'TZNAME:PST',
  'DTSTART:19701101T020000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'END:STANDARD',
  'END:VTIMEZONE',
];
const calKey    = sub  => 'cal:' + sub;
const calTokKey = hash => 'caltok:' + hash;
const DATE_RE   = /^\d{4}-\d{2}-\d{2}$/;
const UID_RE    = /^[A-Za-z0-9._@-]{1,160}$/;

function laDate(ms, addDays) {
  const d = new Date(ms + (addDays || 0) * 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: CAL_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

function calUrl(token) { return WORKER_BASE + '/cal/' + token + '.ics'; }

const validStamp = (t, nowMs) => Number.isSafeInteger(t) && t >= 0 && t <= nowMs + CAL_MAX_SKEW_MS;

// One VEVENT whose UID matches `u`, allowed properties only, CRLF line ends.
function validVevent(u, v) {
  if (typeof v !== 'string' || !v || v.length > CAL_MAX_VEVENT) return false;
  if (/\r(?!\n)|[^\r]\n/.test(v)) return false;
  const lines = v.replace(/\r\n[ \t]/g, '').split('\r\n');
  if (lines[0] !== 'BEGIN:VEVENT' || lines[lines.length - 1] !== 'END:VEVENT') return false;
  let uid = 0;
  for (let i = 1; i < lines.length - 1; i++) {
    const l = lines[i];
    const name = l.split(/[;:]/, 1)[0].toUpperCase();
    if (!CAL_VEVENT_ALLOWED.has(name) || l.indexOf(':') < 0) return false;
    if (name === 'UID') { if (l !== 'UID:' + u) return false; uid++; }
  }
  return uid === 1;
}

// A pushed star {u, d, t, v} or unstar {u, d, t}.
function validCalOp(x, isStar, nowMs) {
  if (!x || typeof x !== 'object') return false;
  if (typeof x.u !== 'string' || !UID_RE.test(x.u)) return false;
  if (typeof x.d !== 'string' || !DATE_RE.test(x.d)) return false;
  if (!validStamp(x.t, nowMs)) return false;
  return isStar ? validVevent(x.u, x.v) : x.v === undefined;
}

async function readCal(env, sub) {
  const raw = await env.BAY_SHOWS_KV.get(calKey(sub));
  if (!raw) return null;
  try {
    const cal = JSON.parse(raw);
    if (!cal.items || typeof cal.items !== 'object') cal.items = {};
    return cal;
  } catch { return null; }
}

async function writeCal(env, sub, cal) {
  await env.BAY_SHOWS_KV.put(calKey(sub), JSON.stringify(cal));
}

const calOn = cal => Object.keys(cal.items || {}).filter(u => !cal.items[u].off);

function calStatus(cal) {
  if (!cal || !cal.token) return { enabled: false };
  return { enabled: true, url: calUrl(cal.token), count: calOn(cal).length, updated: cal.updated || null };
}

// Per-show last-writer-wins. Ties go to the unstar (the safer reading). When
// both sides are stars, the incoming VEVENT replaces the stored one (it is
// built from a newer feed, or the same one) and the later star time is kept.
function mergeCalItems(items, stars, unstars, nowMs) {
  const out = { ...(items || {}) };
  for (const x of stars) {
    const cur = out[x.u];
    if (!cur || x.t > cur.t || (!cur.off && x.t <= cur.t)) {
      out[x.u] = { d: x.d, t: cur && !cur.off ? Math.max(cur.t, x.t) : x.t, v: x.v };
    }
  }
  for (const x of unstars) {
    const cur = out[x.u];
    if (!cur || x.t >= cur.t) out[x.u] = { d: cur ? cur.d : x.d, t: x.t, off: 1 };
  }
  const oldest = laDate(nowMs, -CAL_KEEP_PAST_DAYS);
  for (const u of Object.keys(out)) if (out[u].d < oldest) delete out[u];
  const keys = Object.keys(out);
  if (keys.length > CAL_MAX_ITEMS) {
    // Over the cap: drop unstar records first, then the oldest shows.
    keys.sort((a, b) => (out[a].off ? 0 : 1) - (out[b].off ? 0 : 1) || (out[a].d < out[b].d ? -1 : 1));
    for (const u of keys.slice(0, keys.length - CAL_MAX_ITEMS)) delete out[u];
  }
  return out;
}

async function newCalToken(env, sub, cal) {
  if (cal && cal.token) await env.BAY_SHOWS_KV.delete(calTokKey(await sha256hex(cal.token)));
  const token = newSessionId();
  await env.BAY_SHOWS_KV.put(calTokKey(await sha256hex(token)), sub);
  return token;
}

async function handleCalPost(request, env) {
  const sess = await lookupSession(request, env);
  if (!sess || !sess.sub) return json({ error: 'invalid_session' }, 401);

  const declared = Number(request.headers.get('Content-Length') || 0);
  if (declared > CAL_MAX_BODY) return json({ error: 'too_large' }, 413);
  const text = await request.text();
  if (text.length > CAL_MAX_BODY) return json({ error: 'too_large' }, 413);
  let body;
  try { body = JSON.parse(text); } catch { return json({ error: 'bad_json' }, 400); }
  const action = body && body.action;
  const now = Date.now();

  let stars = null, unstars = [];
  if (body && (body.stars !== undefined || body.unstars !== undefined)) {
    stars = body.stars || [];
    unstars = body.unstars || [];
    if (!Array.isArray(stars) || stars.length > CAL_MAX_STARS || !stars.every(x => validCalOp(x, true, now))) return json({ error: 'bad_stars' }, 400);
    if (!Array.isArray(unstars) || unstars.length > CAL_MAX_UNSTARS || !unstars.every(x => validCalOp(x, false, now))) return json({ error: 'bad_unstars' }, 400);
    stars = stars.map(({ u, d, t, v }) => ({ u, d, t, v }));
    unstars = unstars.map(({ u, d, t }) => ({ u, d, t }));
  }

  const sub = sess.sub;
  let cal = await readCal(env, sub);
  const apply = () => {
    if (!stars) return;
    cal.items = mergeCalItems(cal.items, stars, unstars, now);
    cal.updated = new Date(now).toISOString();
  };

  switch (action) {
    case 'status':
      return json(calStatus(cal), 200);
    case 'disable':
      if (cal && cal.token) await env.BAY_SHOWS_KV.delete(calTokKey(await sha256hex(cal.token)));
      await env.BAY_SHOWS_KV.delete(calKey(sub));
      return json({ enabled: false }, 200);
    case 'enable':
    case 'rotate': {
      if (!cal) cal = { items: {} };
      if (!cal.token || action === 'rotate') cal.token = await newCalToken(env, sub, cal);
      apply();
      await writeCal(env, sub, cal);
      return json(calStatus(cal), 200);
    }
    case 'push':
      // Turned off (here or on another device): tell the app to stop pushing.
      if (!cal || !cal.token) return json({ enabled: false }, 200);
      if (!stars) return json({ error: 'bad_stars' }, 400);
      apply();
      await writeCal(env, sub, cal);
      return json(calStatus(cal), 200);
    default:
      return json({ error: 'bad_action' }, 400);
  }
}

function buildCalendar(cal) {
  const stamp = String(cal.updated || new Date(0).toISOString()).replace(/[-:]/g, '').replace(/\.\d+/, '');
  const head = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Bay Shows//Starred//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:Bay Shows ★', 'NAME:Bay Shows ★', 'X-WR-TIMEZONE:' + CAL_TZ,
    'X-WR-CALDESC:Shows you starred in Bay Shows',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H',
    ...CAL_VTIMEZONE,
  ];
  // DTSTAMP goes right after BEGIN:VEVENT (property order is free; the UID
  // line may be folded, BEGIN:VEVENT never is).
  const items = cal.items || {};
  const on = calOn(cal).sort((a, b) => (items[a].d < items[b].d ? -1 : items[a].d > items[b].d ? 1 : 0));
  const events = on.map(u => items[u].v.replace(/^BEGIN:VEVENT\r\n/, 'BEGIN:VEVENT\r\nDTSTAMP:' + stamp + '\r\n'));
  return head.join('\r\n') + '\r\n' + (events.length ? events.join('\r\n') + '\r\n' : '') + 'END:VCALENDAR\r\n';
}

async function handleCalGet(request, env, token) {
  const notFound = () => new Response('Calendar not found', { status: 404, headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' } });
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return notFound();
  const sub = await env.BAY_SHOWS_KV.get(calTokKey(await sha256hex(token)));
  if (!sub) return notFound();
  const cal = await readCal(env, sub);
  if (!cal || cal.token !== token) return notFound();
  const body = buildCalendar(cal);
  return new Response(request.method === 'HEAD' ? null : body, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="bay-shows-starred.ics"',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=300',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex',
    },
  });
}

// ── /s/<id>: shared-show preview page (PWA v19.20) ───────────────
// The app's share button links here, not straight to GitHub Pages, because
// Pages is static and can't give each show its own link preview. The page's
// Open Graph tags (read by iMessage, WhatsApp, Slack, ...; they don't run
// scripts) carry the show's name, date and venue; a person's browser is sent
// straight on to the app at ?show=<id>. The text comes from the link itself
// (?d=, base64url JSON {t, v, d, w, c, k}) rather than the feed copy in KV,
// since parsing the 0.8 MB feed per request can exceed the free plan's 10 ms
// CPU limit.
//
// Anyone can hand-make such a link, so: every field is length-capped and
// HTML-escaped, the only automatic destination is the app, and the ticket
// link (k) is shown only for https links on known ticket sites.
// Past shows (before yesterday, LA time) don't redirect: the page shows what
// it was, with the ticket link if any, and a link to browse the app.
const SHARE_APP_URL  = 'https://helpmeimstuckinasimulation.github.io/bay-shows/';
const SHARE_ID_RE    = /^[A-Za-z0-9._:@-]{1,200}$/;
const SHARE_MAX_D    = 4096;
const SHARE_TICKET_HOSTS = [
  'ticketmaster.com', 'livenation.com', 'axs.com', 'eventbrite.com', 'seatgeek.com',
  'dice.fm', 'tixr.com', 'eventim.us', 'ticketweb.com', 'showclix.com', 'holdmyticket.com',
  'universe.com', 'etix.com', 'seetickets.us', 'prekindle.com', 'tickettailor.com',
  'ticketsauce.com', 'venuepilot.co', 'ra.co', 'shotgun.live', 'posh.vip', 'fever.us',
];
const SHARE_FIELDS = { t: 200, v: 100, w: 80, c: 80 };

function escHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function shareTicketUrl(k) {
  if (typeof k !== 'string' || k.length > 500) return '';
  let u;
  try { u = new URL(k); } catch (_) { return ''; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return '';
  const host = u.hostname.toLowerCase();
  return SHARE_TICKET_HOSTS.some(h => host === h || host.endsWith('.' + h)) ? u.href : '';
}

// The link's payload, cleaned; {} when missing or malformed.
function sharePayload(d) {
  if (!d || d.length > SHARE_MAX_D) return {};
  const text = decodeB64url(d);
  if (!text) return {};
  let p;
  try { p = JSON.parse(text); } catch (_) { return {}; }
  if (!p || typeof p !== 'object' || Array.isArray(p)) return {};
  const out = {};
  for (const [f, max] of Object.entries(SHARE_FIELDS)) {
    if (typeof p[f] === 'string') {
      const s = p[f].replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
      if (s) out[f] = s.length > max ? s.slice(0, max - 1) + '…' : s;
    }
  }
  if (typeof p.d === 'string' && DATE_RE.test(p.d)) out.d = p.d;
  const k = shareTicketUrl(p.k);
  if (k) out.k = k;
  return out;
}

function handleShare(request, rawId, nowMs) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'method_not_allowed' }, 405);
  let id;
  try { id = decodeURIComponent(rawId); } catch (_) { id = ''; }
  if (!SHARE_ID_RE.test(id)) {
    return new Response('Not a show link', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
  const url = new URL(request.url);
  const p = sharePayload(url.searchParams.get('d') || '');
  const appUrl = SHARE_APP_URL + '?show=' + encodeURIComponent(id);
  const past = !!(p.d && p.d < laDate(nowMs, -1));

  const title = p.t ? (p.v && p.t !== p.v ? `${p.t} @ ${p.v}` : p.t) : 'A show on Bay Shows';
  const desc = [p.w, p.v, p.c].filter(Boolean).join(' · ') || 'Bay Area live shows';
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  const btn = 'display:inline-block;margin:6px 8px 0 0;padding:10px 14px;border:1px solid #333;border-radius:6px;color:#e8e8f0;text-decoration:none';
  const html = `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escHtml(title)}</title>
<meta name="description" content="${escHtml(desc)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Bay Shows">
<meta property="og:title" content="${escHtml(title)}">
<meta property="og:description" content="${escHtml(desc)}">
<meta property="og:url" content="${escHtml(url.href)}">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="${escHtml(title)}">
<meta name="twitter:description" content="${escHtml(desc)}">
<meta name="theme-color" content="#0a0a0f">
</head>
<body style="margin:0;padding:24px 18px;background:#0a0a0f;color:#e8e8f0;font:15px/1.5 ui-monospace,Menlo,Consolas,monospace">
<div style="font-size:11px;letter-spacing:.12em;color:#e8ff47">BAY SHOWS</div>
<h1 style="font-size:20px;margin:10px 0 6px">${escHtml(p.t || 'A shared show')}</h1>
${p.w ? `<div>${escHtml(p.w)}</div>` : ''}
${p.v ? `<div style="color:#a0a0b0">${escHtml(p.v)}</div>` : ''}
${p.c ? `<div style="color:#a0a0b0;font-size:13px">${escHtml(p.c)}</div>` : ''}
${past ? '<p style="color:#a0a0b0;font-size:13px">This show has already happened.</p>' : ''}
<div style="margin-top:14px">
<a style="${btn};background:#e8ff47;color:#0a0a0f;border-color:#e8ff47;font-weight:700" href="${escHtml(past ? SHARE_APP_URL : appUrl)}">${past ? 'Browse Bay Shows' : 'Open in Bay Shows'}</a>
${p.k ? `<a style="${btn}" href="${escHtml(p.k)}" rel="noopener noreferrer">Tickets / info ↗</a>` : ''}
</div>
${past ? '' : `<script nonce="${nonce}">location.replace(${JSON.stringify(appUrl).replace(/</g, '\\u003c')});</script>`}
</body></html>`;
  return new Response(request.method === 'HEAD' ? null : html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}

// ── Main fetch handler (ES module format) ────────────────────────

export default {
  async fetch(request, env, ctx) {
    const url      = new URL(request.url);
    const pathname = url.pathname;

    if (pathname === '/ics') return handleIcs(request);

    const share = pathname.match(/^\/s\/([^/]+)$/);
    if (share) return handleShare(request, share[1], Date.now());

    const calGet = pathname.match(/^\/cal\/([^/]+)\.ics$/);
    if (calGet) {
      if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'method_not_allowed' }, 405);
      return handleCalGet(request, env, calGet[1]);
    }

    if (pathname === '/feed') {
      if (request.method === 'GET' || request.method === 'HEAD') return handleFeedGet(request, env, ctx);
      if (request.method === 'PUT') return handleFeedPut(request, env);
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: feedHeaders({}) });
      return json({ error: 'method_not_allowed' }, 405);
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    if (pathname === '/auth')     return handleAuth(request, env);
    if (pathname === '/callback') return handleCallback(request, env);

    if (pathname === '/refresh' || pathname === '/logout' || pathname === '/cal') {
      if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
      // Not the security boundary (a script can forge Origin). The session is.
      // This just stops other websites from driving these endpoints.
      if (request.headers.get('Origin') !== APP_ORIGIN) return json({ error: 'bad_origin' }, 403);
      if (pathname === '/cal') return handleCalPost(request, env);
      return pathname === '/refresh' ? handleRefresh(request, env) : handleLogout(request, env);
    }

    return new Response('Bay Shows Auth Worker — OK', { status: 200 });
  }
};

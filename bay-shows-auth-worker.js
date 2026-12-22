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
 *   GET  /push/key  — VAPID public key for web push
 *   POST /push      — the app (Bearer session) adds / removes / tests this device's push subscription
 *   POST /push/send — Apps Script (Bearer FEED_PUSH_SECRET) sends one alert to an account's devices
 *   POST /mb        — the app (Bearer session): MusicBrainz connection status / start /
 *                     the caller's own tags on an artist / tag (upvote, withdraw) / disconnect
 *   GET  /mb/callback — MusicBrainz OAuth redirect; stores the MB refresh token per Google account
 *   GET  /itunes    — Apps Script (Bearer FEED_PUSH_SECRET): one iTunes Search artist query,
 *                     passed through (Apple answers Google's Apps Script servers with 403)
 *   GET  /mb/recent — Apps Script (Bearer FEED_PUSH_SECRET): artists tagged from the app lately,
 *                     so the next lookup backfill re-reads their tags right away
 *   POST /listen    — the app (Bearer session): listening history for follow suggestions. Last.fm
 *                     username and top artists; Spotify connect / disconnect and the caller's own
 *                     top, followed and saved-song artists. Passed through, never stored
 *   GET  /spotify/callback — Spotify OAuth redirect; stores the Spotify refresh token per Google account
 *   POST /admin     — the app (Bearer session of an ADMIN_EMAILS account): list of signed-in
 *                     users and their feature counts; {op:'forget', id} deletes one record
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
 *                           Also authorizes POST /push/send.
 *   VAPID_PRIVATE_JWK     — optional, encrypted. Web push signing key (JWK with x, y, d).
 *                           Unset = one is generated on first use and kept in KV push:vapid.
 *   MB_CLIENT_ID          — MusicBrainz OAuth app (musicbrainz.org/account/applications,
 *                           type "Web Application", callback WORKER_BASE/mb/callback).
 *   MB_CLIENT_SECRET      — encrypted. Both unset = POST /mb answers {configured:false}.
 *   LASTFM_API_KEY        — encrypted. Same key as the Apps Script property. Unset = Last.fm
 *                           suggestions are off (POST /listen status says so).
 *   SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET — encrypted. The same Spotify app the build's
 *                           lookups use, with redirect URI WORKER_BASE/spotify/callback added.
 *                           Unset = Spotify suggestions are off. Personal tier: only the app's
 *                           owner and up to five people added in its User Management can connect.
 *   ADMIN_EMAILS          — optional, comma-separated. These Google accounts (verified
 *                           email) can see the user list (POST /admin). Unset = nobody can.
 *
 * KV binding (Cloudflare dashboard → Worker → Settings → Bindings):
 *   BAY_SHOWS_KV          — KV namespace for PKCE state, sessions, refresh tokens,
 *                           the feed copy (feed:v2, feed:links, feed:built:<part>),
 *                           starred-show calendars (cal:<sub>, caltok:<sha256(token)>),
 *                           push subscriptions (push:<sub>, push:vapid),
 *                           MusicBrainz connections (mb:<sub>, mbst:<state>, mb:recent),
 *                           listening sources (listen:<sub>, spst:<state>),
 *                           and who uses the app (user:<sub>, record kept in the key's metadata)
 */

const GOOGLE_AUTH_URL  = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
// profile (v2.x, user list): the account's name for the owner's user list. Non-sensitive.
const SCOPE            = 'https://www.googleapis.com/auth/drive.file openid email profile';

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

  // Who uses the app: email + name from the id_token. Never blocks sign-in.
  try {
    await noteUser(env, claims.sub, {
      claims, signin: true, ua: request.headers.get('User-Agent') || '',
    }, Date.now());
  } catch {}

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

  // Who uses the app. The app (v19.36+) sends {v, a, u} as JSON; older
  // versions send no body. At most one KV write per account per day unless
  // something changed. A failure here never blocks the token.
  let admin = false;
  try {
    let body = null;
    try { body = await request.json(); } catch {}
    const rec = await noteUser(env, sess.sub, {
      claims: tokens.id_token ? idTokenClaims(tokens.id_token) : null,
      v: body && body.v, app: !!(body && body.a), usage: body && body.u,
      ua: request.headers.get('User-Agent') || '',
    }, Date.now());
    admin = isAdmin(env, rec);
  } catch {}

  // Slide the session's expiry forward.
  await env.BAY_SHOWS_KV.put(
    sess.key,
    JSON.stringify({ sub: sess.sub, created: sess.created }),
    { expirationTtl: SESSION_TTL_SECONDS }
  );

  return json({ access_token: tokens.access_token, expires_in: tokens.expires_in || 3600, ...(admin ? { admin: true } : {}) }, 200);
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
// Preview image: one static brand card served by GitHub Pages (og-card.png,
// from assets/og-card.svg), not a per-show render. Messages, WhatsApp and
// Slack don't take SVG, and rasterising text per show in the Worker (satori/
// resvg WASM) costs far more than the free plan's 10 ms CPU. The show's own
// name, date and venue are in og:title/og:description under the image.
// Bump ?v= when the card changes: apps cache previews by image URL.
const SHARE_IMAGE = { url: SHARE_APP_URL + 'og-card.png?v=1', w: 1200, h: 630, alt: 'Bay Shows: Bay Area live shows' };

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
<meta property="og:image" content="${escHtml(SHARE_IMAGE.url)}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="${SHARE_IMAGE.w}">
<meta property="og:image:height" content="${SHARE_IMAGE.h}">
<meta property="og:image:alt" content="${escHtml(SHARE_IMAGE.alt)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escHtml(title)}">
<meta name="twitter:description" content="${escHtml(desc)}">
<meta name="twitter:image" content="${escHtml(SHARE_IMAGE.url)}">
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

// ── Web push: alerts for followed artists (v2.45 / PWA v19.23) ───
// Apps Script decides WHAT to send (it has the build's events, the follows
// file in the owner's Drive and the shared matcher). This Worker only keeps
// each signed-in person's push subscriptions and does the part Apps Script
// can't: VAPID signing (ES256) and payload encryption (RFC 8291 aes128gcm).
//
//   GET  /push/key   — VAPID public key (base64url, uncompressed P-256 point)
//   POST /push       — app, Bearer session: subscribe / unsubscribe / status / test
//   POST /push/send  — Apps Script, Bearer FEED_PUSH_SECRET: {sub, message}
//
// VAPID key: env.VAPID_PRIVATE_JWK (a Secret, JWK JSON with x, y, d) if set,
// otherwise generated on first use and kept in KV push:vapid (same trust as
// the refresh tokens already in KV). Each stored subscription remembers the
// key it was made with; after a key change the app re-subscribes on open and
// stale ones are skipped (not deleted) by /push/send.
const PUSH_VAPID_KV  = 'push:vapid';
const pushKey        = sub => 'push:' + sub;
const PUSH_MAX_DEVICES = 10;
const PUSH_MAX_BODY  = 4096;
const PUSH_TTL       = 60 * 60 * 24;      // push service keeps an undelivered alert 1 day
const PUSH_SUBJECT   = 'https://helpmeimstuckinasimulation.github.io/bay-shows/';
// Only real browser push services: /push/send must never be a way to make
// this Worker POST to an arbitrary URL.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/];

function pushEndpointOk(u) {
  if (typeof u !== 'string' || u.length > 1024) return false;
  let url;
  try { url = new URL(u); } catch { return false; }
  return url.protocol === 'https:' && !url.port && !url.username && PUSH_HOSTS.some(re => re.test(url.hostname));
}

function b64uBytes(s) {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*={0,2}$/.test(s)) return null;
  s = s.replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/');
  try {
    const bin = atob(s + '==='.slice((s.length + 3) % 4));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch { return null; }
}

function concatBytes(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

const utf8 = s => new TextEncoder().encode(s);

// {jwk, pub (base64url raw point)}. Env secret wins over the KV copy.
async function vapidKeys(env) {
  let jwk = null;
  if (env.VAPID_PRIVATE_JWK) {
    try { jwk = JSON.parse(String(env.VAPID_PRIVATE_JWK).trim()); } catch { jwk = null; }
  }
  if (!jwk) {
    const raw = await env.BAY_SHOWS_KV.get(PUSH_VAPID_KV);
    if (raw) { try { jwk = JSON.parse(raw); } catch { jwk = null; } }
  }
  if (!jwk || !jwk.d || !jwk.x || !jwk.y) {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    jwk = { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d };
    await env.BAY_SHOWS_KV.put(PUSH_VAPID_KV, JSON.stringify(jwk));
  }
  const pub = base64url(concatBytes(new Uint8Array([4]), b64uBytes(jwk.x), b64uBytes(jwk.y)));
  return { jwk, pub };
}

async function vapidAuth(endpoint, keys, nowSec) {
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: keys.jwk.x, y: keys.jwk.y, d: keys.jwk.d, ext: true },
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = base64url(utf8(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = base64url(utf8(JSON.stringify({ aud: new URL(endpoint).origin, exp: nowSec + 12 * 3600, sub: PUSH_SUBJECT })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8(head + '.' + claims)));
  return 'vapid t=' + head + '.' + claims + '.' + base64url(sig) + ', k=' + keys.pub;
}

async function hkdf(salt, ikm, info, bytes) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, bytes * 8));
}

// RFC 8291 / RFC 8188 aes128gcm, one record. p256dh, auth: base64url from the subscription.
async function encryptPush(plaintext, p256dh, auth) {
  const uaPub = b64uBytes(p256dh), authSecret = b64uBytes(auth);
  if (!uaPub || uaPub.length !== 65 || !authSecret || authSecret.length !== 16) throw new Error('bad_keys');
  const uaKey = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const as = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concatBytes(utf8('WebPush: info\0'), uaPub, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, utf8('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, utf8('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce },
    aes, concatBytes(utf8(plaintext), new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 0x10, 0]);   // record size 4096
  return concatBytes(salt, rs, new Uint8Array([65]), asPub, ct);
}

// One delivery. Returns the push service's HTTP status (0 = network error).
async function sendPush(s, message, keys, nowSec) {
  try {
    const body = await encryptPush(JSON.stringify(message), s.p, s.a);
    const resp = await fetch(s.e, {
      method: 'POST',
      headers: {
        Authorization: await vapidAuth(s.e, keys, nowSec),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(PUSH_TTL),
        Urgency: 'normal',
      },
      body,
    });
    return resp.status;
  } catch { return 0; }
}

async function readPush(env, sub) {
  const raw = await env.BAY_SHOWS_KV.get(pushKey(sub));
  if (!raw) return { subs: [] };
  try { const o = JSON.parse(raw); return o && Array.isArray(o.subs) ? o : { subs: [] }; } catch { return { subs: [] }; }
}
async function writePush(env, sub, rec) {
  if (!rec.subs.length) return env.BAY_SHOWS_KV.delete(pushKey(sub));
  return env.BAY_SHOWS_KV.put(pushKey(sub), JSON.stringify(rec));
}

// Shape check of what the app sends. Titles/bodies are ours, so this is only
// about size and type, not content.
function validPushMessage(m) {
  if (!m || typeof m !== 'object') return null;
  const str = (v, n) => (typeof v === 'string' && v.length <= n ? v : null);
  const title = str(m.title, 120), body = str(m.body || '', 400);
  const url = str(m.url || '', 600), tag = str(m.tag || '', 120);
  if (!title || body === null || url === null || tag === null) return null;
  if (url && !url.startsWith(PUSH_SUBJECT)) return null;
  return { title, body, url: url || PUSH_SUBJECT, tag };
}

async function handlePushPost(request, env) {
  const sess = await lookupSession(request, env);
  if (!sess || !sess.sub) return json({ error: 'invalid_session' }, 401);
  const text = await request.text();
  if (text.length > PUSH_MAX_BODY) return json({ error: 'too_large' }, 413);
  let body;
  try { body = JSON.parse(text); } catch { return json({ error: 'bad_json' }, 400); }
  const sub = sess.sub, rec = await readPush(env, sub), keys = await vapidKeys(env);
  const endpoint = body && (body.endpoint || (body.subscription && body.subscription.endpoint));
  if (!pushEndpointOk(endpoint)) return json({ error: 'bad_endpoint' }, 400);
  const mine = rec.subs.find(s => s.e === endpoint);
  const status = () => ({ on: !!mine && mine.k === keys.pub, stale: !!mine && mine.k !== keys.pub, key: keys.pub, devices: rec.subs.length });

  switch (body.action) {
    case 'status':
      return json(status(), 200);
    case 'subscribe': {
      const k = (body.subscription && body.subscription.keys) || {};
      const p = b64uBytes(k.p256dh), a = b64uBytes(k.auth);
      if (!p || p.length !== 65 || p[0] !== 4 || !a || a.length !== 16) return json({ error: 'bad_keys' }, 400);
      if (body.key !== keys.pub) return json({ error: 'stale_key', key: keys.pub }, 409);
      const label = typeof body.label === 'string' ? body.label.slice(0, 40) : '';
      const entry = { e: endpoint, p: k.p256dh, a: k.auth, k: keys.pub, l: label, t: Date.now() };
      rec.subs = rec.subs.filter(s => s.e !== endpoint).concat([entry]).slice(-PUSH_MAX_DEVICES);
      await writePush(env, sub, rec);
      return json({ on: true, stale: false, key: keys.pub, devices: rec.subs.length }, 200);
    }
    case 'unsubscribe':
      rec.subs = rec.subs.filter(s => s.e !== endpoint);
      await writePush(env, sub, rec);
      return json({ on: false, stale: false, key: keys.pub, devices: rec.subs.length }, 200);
    case 'test': {
      if (!mine) return json({ error: 'not_subscribed' }, 404);
      const code = await sendPush(mine, {
        title: 'Bay Shows test alert', body: 'Push alerts work on this device.', url: PUSH_SUBJECT, tag: 'bay-test',
      }, keys, Math.floor(Date.now() / 1000));
      if (code === 404 || code === 410) { rec.subs = rec.subs.filter(s => s !== mine); await writePush(env, sub, rec); }
      return json({ ok: code >= 200 && code < 300, status: code }, 200);
    }
    default:
      return json({ error: 'bad_action' }, 400);
  }
}

// Apps Script: one message to every current device of one Google account.
async function handlePushSend(request, env) {
  const expected = String(env.FEED_PUSH_SECRET || '').trim();
  if (!expected) return json({ error: 'push_not_configured' }, 503);
  const m = (request.headers.get('Authorization') || '').trim().match(/^Bearer\s+(\S{16,256})$/);
  if (!m || !(await secretMatches(m[1], expected))) return json({ error: 'unauthorized' }, 401);
  const text = await request.text();
  if (text.length > PUSH_MAX_BODY) return json({ error: 'too_large' }, 413);
  let body;
  try { body = JSON.parse(text); } catch { return json({ error: 'bad_json' }, 400); }
  const message = validPushMessage(body && body.message);
  if (!message) return json({ error: 'bad_message' }, 400);
  if (typeof body.sub !== 'string' || !/^[0-9]{5,40}$/.test(body.sub)) return json({ error: 'bad_sub' }, 400);
  const rec = await readPush(env, body.sub), keys = await vapidKeys(env);
  const live = rec.subs.filter(s => s.k === keys.pub);
  const now = Math.floor(Date.now() / 1000);
  const codes = await Promise.all(live.map(s => sendPush(s, message, keys, now)));
  const gone = new Set(live.filter((s, i) => codes[i] === 404 || codes[i] === 410).map(s => s.e));
  if (gone.size) { rec.subs = rec.subs.filter(s => !gone.has(s.e)); await writePush(env, body.sub, rec); }
  return json({
    devices: live.length, stale: rec.subs.length + gone.size - live.length,
    sent: codes.filter(c => c >= 200 && c < 300).length, removed: gone.size,
    failed: codes.filter(c => !(c >= 200 && c < 300) && c !== 404 && c !== 410),
  }, 200);
}

// ── MusicBrainz tagging (/mb) ─────────────────────────────────────
// Lets the signed-in user vote genre tags onto MusicBrainz artists as
// themselves. MB's ws/2 accepts tags, ratings, ISRCs and barcodes only
// (musicbrainz.org/doc/MusicBrainz_API); everything else is a website edit.
// OAuth: authorization code + PKCE, scopes `tag profile`, offline access.
// The MB refresh token stays in KV (mb:<sub>), keyed by Google account like
// rt:<sub>; the browser never sees an MB token. Each request is one tap by the
// user, so this is not a bot (MB's bot code of conduct covers automated edits).

const MB_BASE        = 'https://musicbrainz.org';
const MB_REDIRECT    = WORKER_BASE + '/mb/callback';
const MB_SCOPE       = 'tag profile';
const MB_CLIENT_TAG  = 'bayshows-1.0';   // ws/2 `client` param: name-version, no '-' in version
const MB_UA          = 'BayShows/1.0 ( https://helpmeimstuckinasimulation.github.io/bay-shows/ )';
const MB_APP_URL     = 'https://helpmeimstuckinasimulation.github.io/bay-shows/';
const MB_ID_RE       = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MB_TAG_RE      = /^[\p{L}\p{N}][\p{L}\p{N} &'\-\/.:!+]{0,59}$/u;
const MB_MAX_TAGS    = 12;
const mbKey   = sub   => 'mb:' + sub;
const mbState = state => 'mbst:' + state;
const MB_RECENT_KEY = 'mb:recent';
const MB_RECENT_MAX = 300;

function mbConfigured(env) { return !!(env.MB_CLIENT_ID && env.MB_CLIENT_SECRET); }

function mbXmlEscape(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

// Lowercased, de-duplicated, valid tag names, or null if any is invalid.
function mbCleanTags(list) {
  if (list === undefined) return [];
  if (!Array.isArray(list) || list.length > MB_MAX_TAGS) return null;
  const out = [];
  for (const t of list) {
    if (typeof t !== 'string') return null;
    const n = t.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!MB_TAG_RE.test(n)) return null;
    if (!out.includes(n)) out.push(n);
  }
  return out;
}

function mbTagXml(mbid, up, withdraw) {
  const tags = up.map(t => `<user-tag vote="upvote"><name>${mbXmlEscape(t)}</name></user-tag>`)
    .concat(withdraw.map(t => `<user-tag vote="withdraw"><name>${mbXmlEscape(t)}</name></user-tag>`));
  return '<?xml version="1.0" encoding="UTF-8"?>' +
    '<metadata xmlns="http://musicbrainz.org/ns/mmd-2.0#"><artist-list>' +
    `<artist id="${mbid}"><user-tag-list>${tags.join('')}</user-tag-list></artist>` +
    '</artist-list></metadata>';
}

async function mbTokenRequest(env, params) {
  return fetch(MB_BASE + '/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': MB_UA },
    body: new URLSearchParams({ client_id: env.MB_CLIENT_ID, client_secret: env.MB_CLIENT_SECRET, ...params }),
  });
}

async function readMb(env, sub) {
  const raw = await env.BAY_SHOWS_KV.get(mbKey(sub));
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

// A live MB access token for this account: the cached one, else a refresh.
// null = not connected or MB revoked it (record dropped); throws on MB errors.
async function mbAccessToken(env, sub, nowMs) {
  const rec = await readMb(env, sub);
  if (!rec || !rec.rt) return null;
  if (rec.at && rec.exp && rec.exp - 60000 > nowMs) return rec.at;
  const r = await mbTokenRequest(env, { grant_type: 'refresh_token', refresh_token: rec.rt });
  if (!r.ok) {
    let err = '';
    try { err = (await r.json()).error || ''; } catch {}
    if (err === 'invalid_grant') { await env.BAY_SHOWS_KV.delete(mbKey(sub)); return null; }
    throw new Error('mb_refresh_' + r.status);
  }
  const t = await r.json();
  if (!t.access_token) throw new Error('mb_refresh_no_token');
  const next = { ...rec, at: t.access_token, exp: nowMs + (t.expires_in || 3600) * 1000 };
  if (t.refresh_token) next.rt = t.refresh_token;
  await env.BAY_SHOWS_KV.put(mbKey(sub), JSON.stringify(next));
  return next.at;
}

async function handleMbPost(request, env) {
  const sess = await lookupSession(request, env);
  if (!sess || !sess.sub) return json({ error: 'invalid_session' }, 401);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'bad_json' }, 400); }
  const action = body && body.action;
  if (!mbConfigured(env)) return json({ configured: false, connected: false }, 200);

  if (action === 'status') {
    const rec = await readMb(env, sess.sub);
    return json({ configured: true, connected: !!(rec && rec.rt), user: (rec && rec.user) || '' }, 200);
  }

  if (action === 'start') {
    const verifier = await generateCodeVerifier();
    const state = randomState();
    await env.BAY_SHOWS_KV.put(mbState(state), JSON.stringify({ sub: sess.sub, v: verifier }), { expirationTtl: 600 });
    const q = new URLSearchParams({
      response_type: 'code', client_id: env.MB_CLIENT_ID, redirect_uri: MB_REDIRECT,
      scope: MB_SCOPE, state, access_type: 'offline', approval_prompt: 'force',
      code_challenge: await generateCodeChallenge(verifier), code_challenge_method: 'S256',
    });
    return json({ url: MB_BASE + '/oauth2/authorize?' + q.toString() }, 200);
  }

  if (action === 'disconnect') {
    const rec = await readMb(env, sess.sub);
    if (rec && rec.rt) {
      try {
        await fetch(MB_BASE + '/oauth2/revoke', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': MB_UA },
          body: new URLSearchParams({ token: rec.rt, client_id: env.MB_CLIENT_ID, client_secret: env.MB_CLIENT_SECRET }),
        });
      } catch {}
    }
    await env.BAY_SHOWS_KV.delete(mbKey(sess.sub));
    return json({ connected: false }, 200);
  }

  if (action !== 'usertags' && action !== 'tag') return json({ error: 'bad_action' }, 400);
  const mbid = String(body.mbid || '').toLowerCase();
  if (!MB_ID_RE.test(mbid)) return json({ error: 'bad_mbid' }, 400);
  let up = [], withdraw = [];
  if (action === 'tag') {
    up = mbCleanTags(body.up); withdraw = mbCleanTags(body.withdraw);
    if (!up || !withdraw) return json({ error: 'bad_tags' }, 400);
    withdraw = withdraw.filter(t => !up.includes(t));
    if (!up.length && !withdraw.length) return json({ error: 'no_tags' }, 400);
  }

  let token;
  try { token = await mbAccessToken(env, sess.sub, Date.now()); }
  catch { return json({ error: 'mb_unavailable' }, 502); }
  if (!token) return json({ error: 'mb_connect' }, 401);
  const auth = { Authorization: 'Bearer ' + token, 'User-Agent': MB_UA };

  if (action === 'usertags') {
    const r = await fetch(`${MB_BASE}/ws/2/artist/${mbid}?inc=user-tags&fmt=json`, { headers: { ...auth, Accept: 'application/json' } });
    if (r.status === 503) return json({ error: 'mb_busy' }, 503);
    if (r.status === 401) return json({ error: 'mb_connect' }, 401);
    if (!r.ok) return json({ error: 'mb_' + r.status }, 502);
    const j = await r.json();
    const tags = (j['user-tags'] || []).map(t => t && t.name).filter(n => typeof n === 'string');
    return json({ tags }, 200);
  }

  const r = await fetch(`${MB_BASE}/ws/2/tag?client=${MB_CLIENT_TAG}`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/xml; charset=utf-8' },
    body: mbTagXml(mbid, up, withdraw),
  });
  if (r.status === 503) return json({ error: 'mb_busy' }, 503);
  if (r.status === 401) return json({ error: 'mb_connect' }, 401);
  if (!r.ok) return json({ error: 'mb_' + r.status }, 502);
  await noteMbTagged(env, mbid, Date.now());
  return json({ ok: true, up, withdraw }, 200);
}

// Newest first, one entry per artist. Read by Apps Script (GET /mb/recent).
async function noteMbTagged(env, mbid, nowMs) {
  let list = [];
  try { list = JSON.parse((await env.BAY_SHOWS_KV.get(MB_RECENT_KEY)) || '[]'); } catch {}
  if (!Array.isArray(list)) list = [];
  list = [{ id: mbid, t: new Date(nowMs).toISOString() }].concat(list.filter(x => x && x.id !== mbid)).slice(0, MB_RECENT_MAX);
  await env.BAY_SHOWS_KV.put(MB_RECENT_KEY, JSON.stringify(list));
}

async function handleMbRecent(request, env) {
  const expected = String(env.FEED_PUSH_SECRET || '').trim();
  if (!expected) return json({ error: 'not_configured' }, 503);
  const m = (request.headers.get('Authorization') || '').trim().match(/^Bearer\s+(\S{16,256})$/);
  if (!m || !(await secretMatches(m[1], expected))) return json({ error: 'unauthorized' }, 401);
  let list = [];
  try { list = JSON.parse((await env.BAY_SHOWS_KV.get(MB_RECENT_KEY)) || '[]'); } catch {}
  return json({ artists: Array.isArray(list) ? list : [] }, 200);
}

// GET /itunes?term=<name> — the build's Apple Music lookup (Apps Script v2.66).
// Apple's iTunes Search API answers Apps Script's shared Google servers with
// 403, so the build asks through here. Fixed query (US music artists, max 10);
// only the term comes from the caller. Apple's status and body pass through, so
// a 403/429 here still stops the build's run.
const ITUNES_SEARCH = 'https://itunes.apple.com/search';
async function handleItunes(request, env) {
  const expected = String(env.FEED_PUSH_SECRET || '').trim();
  if (!expected) return json({ error: 'not_configured' }, 503);
  const m = (request.headers.get('Authorization') || '').trim().match(/^Bearer\s+(\S{16,256})$/);
  if (!m || !(await secretMatches(m[1], expected))) return json({ error: 'unauthorized' }, 401);
  const term = (new URL(request.url).searchParams.get('term') || '').trim();
  if (!term || term.length > 200) return json({ error: 'bad_term' }, 400);
  const q = new URLSearchParams({ entity: 'musicArtist', media: 'music', country: 'US', limit: '10', term });
  let r;
  try { r = await fetch(ITUNES_SEARCH + '?' + q.toString(), { headers: { Accept: 'application/json' } }); }
  catch (e) { return json({ error: 'upstream_failed' }, 502); }
  const body = await r.text();
  return new Response(body.length <= 200000 ? body : '{"results":[]}', {
    status: r.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

// MB sends the user here after consent. The state names the Google account
// that asked (stored by action 'start'), so a stray code can't attach an MB
// account to someone else.
async function handleMbCallback(request, env) {
  const url = new URL(request.url);
  const back = (result) => Response.redirect(MB_APP_URL + '#mb=' + encodeURIComponent(result), 302);
  if (!mbConfigured(env)) return back('not_configured');
  if (url.searchParams.get('error')) return back('denied');
  const code = url.searchParams.get('code'), state = url.searchParams.get('state');
  if (!code || !state) return back('missing_params');
  const raw = await env.BAY_SHOWS_KV.get(mbState(state));
  if (!raw) return back('invalid_state');
  await env.BAY_SHOWS_KV.delete(mbState(state));
  let st;
  try { st = JSON.parse(raw); } catch { return back('invalid_state'); }
  if (!st || !st.sub || !st.v) return back('invalid_state');

  const r = await mbTokenRequest(env, {
    grant_type: 'authorization_code', code, redirect_uri: MB_REDIRECT, code_verifier: st.v,
  });
  if (!r.ok) return back('token_exchange_failed');
  const t = await r.json();
  if (!t.refresh_token) return back('no_refresh_token');

  let user = '';
  try {
    const u = await fetch(MB_BASE + '/oauth2/userinfo', { headers: { Authorization: 'Bearer ' + t.access_token, 'User-Agent': MB_UA } });
    if (u.ok) { const j = await u.json(); user = String(j.sub || j.username || '').slice(0, 64); }
  } catch {}
  await env.BAY_SHOWS_KV.put(mbKey(st.sub), JSON.stringify({
    rt: t.refresh_token, at: t.access_token, exp: Date.now() + (t.expires_in || 3600) * 1000, user,
  }));
  return back('connected');
}


// ── Who uses the app ──────────────────────────────────────────────
// One KV key per Google account, user:<sub>, with the record in the key's
// metadata so the owner's list is a single KV list() call (no per-user gets).
// Fields: e email, x 1 if Google verified it, n name, f first seen ms,
// l last seen ms, d days active, s sign-ins, v app version, k device kind,
// u {feature: count} since first seen. Nothing else: no IP, no show ids.
// Written at sign-in and at most once per day (Pacific) from /refresh,
// sooner only when the version, device kind, name or email changed or the
// app sent feature counts (it sends them at most once a day).

const userKey = sub => 'user:' + sub;
const USER_TZ = 'America/Los_Angeles';
const USAGE_KEYS = ['star', 'follow', 'share', 'cal', 'map', 'near', 'push'];   // must match USAGE_FEATURES in index.html
const USAGE_MAX = 1e6;
const ADMIN_LIST_PAGES = 5;   // 5,000 users; list() returns up to 1,000 a call

function userDay(ms) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: USER_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}

function deviceKind(ua, app) {
  const s = String(ua || '');
  const k = /iPhone|iPod/.test(s) ? 'iPhone'
    : /iPad/.test(s) ? 'iPad'
    : /Android/.test(s) ? 'Android'
    : /Macintosh|Mac OS X/.test(s) ? 'Mac'
    : /Windows/.test(s) ? 'Windows'
    : /CrOS/.test(s) ? 'Chromebook'
    : /Linux/.test(s) ? 'Linux' : 'other';
  return app ? k + ' app' : k;
}

function cleanUsage(u) {
  const out = {};
  if (!u || typeof u !== 'object' || Array.isArray(u)) return out;
  for (const k of USAGE_KEYS) {
    const n = u[k];
    if (Number.isSafeInteger(n) && n > 0) out[k] = Math.min(n, 10000);
  }
  return out;
}

const cleanStr = (s, max) => String(s || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
const VERSION_RE = /^\d{1,3}\.\d{1,3}(\.\d{1,3})?$/;

async function readUser(env, sub) {
  const { metadata } = await env.BAY_SHOWS_KV.getWithMetadata(userKey(sub));
  return metadata && typeof metadata === 'object' ? metadata : null;
}

async function noteUser(env, sub, info, nowMs) {
  const old = await readUser(env, sub);
  const rec = old ? { ...old, u: { ...(old.u || {}) } } : { f: nowMs, l: 0, d: 0, s: 0, u: {} };
  const c = info.claims || {};
  const email = cleanStr(c.email, 120).toLowerCase();
  const name = cleanStr(c.name, 80);
  const v = VERSION_RE.test(String(info.v || '')) ? String(info.v) : '';
  const kind = deviceKind(info.ua, info.app);
  const usage = cleanUsage(info.usage);
  const newDay = !rec.l || userDay(rec.l) !== userDay(nowMs);

  let changed = !old || info.signin || newDay || Object.keys(usage).length > 0;
  if (email && (email !== rec.e || (c.email_verified ? 1 : 0) !== (rec.x || 0))) changed = true;
  if (name && name !== rec.n) changed = true;
  if (v && v !== rec.v) changed = true;
  if (kind !== rec.k && (info.signin || info.v)) changed = true;
  if (!changed) return rec;

  if (newDay) rec.d = (rec.d || 0) + 1;
  rec.l = nowMs;
  if (email) { rec.e = email; rec.x = c.email_verified ? 1 : 0; }
  if (name) rec.n = name;
  if (v) rec.v = v;
  // Sign-in and the app's own refresh carry a real User-Agent for this device;
  // an old app's refresh does too, but only update the kind when we know.
  if (info.signin || info.v) rec.k = kind;
  if (info.signin) rec.s = (rec.s || 0) + 1;
  for (const [k, n] of Object.entries(usage)) rec.u[k] = Math.min((rec.u[k] || 0) + n, USAGE_MAX);
  await env.BAY_SHOWS_KV.put(userKey(sub), '1', { metadata: rec });
  return rec;
}

function adminEmails(env) {
  return (env.ADMIN_EMAILS || '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean);
}

function isAdmin(env, rec) {
  return !!(rec && rec.e && rec.x === 1 && adminEmails(env).includes(rec.e));
}

async function listUsers(env) {
  const users = [];
  let cursor;
  for (let page = 0; page < ADMIN_LIST_PAGES; page++) {
    const r = await env.BAY_SHOWS_KV.list({ prefix: 'user:', cursor });
    for (const k of r.keys) {
      if (k.metadata && typeof k.metadata === 'object') users.push({ id: k.name.slice(5), ...k.metadata });
    }
    if (r.list_complete || !r.cursor) return { users, complete: true };
    cursor = r.cursor;
  }
  return { users, complete: false };
}

async function handleAdminPost(request, env) {
  const sess = await lookupSession(request, env);
  if (!sess || !sess.sub) return json({ error: 'invalid_session' }, 401);
  if (!isAdmin(env, await readUser(env, sess.sub))) return json({ error: 'not_admin' }, 403);
  let body = {};
  try { body = await request.json(); } catch {}
  if (body && body.op === 'forget') {
    const id = String(body.id || '');
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return json({ error: 'bad_id' }, 400);
    await env.BAY_SHOWS_KV.delete(userKey(id));
    await env.BAY_SHOWS_KV.delete(listenKey(id));
    return json({ ok: true }, 200);
  }
  const { users, complete } = await listUsers(env);
  return json({ users, complete, now: Date.now() }, 200);
}

// ── Listening history (follow suggestions, PWA v19.50) ────────────
// The app matches what you play against upcoming shows and suggests artists to
// follow. This only relays: the lists go to the caller's browser and nothing
// about what anyone plays is written to KV. KV listen:<sub> holds the Last.fm
// username and the Spotify refresh token, so they work on every device.
//
// One upstream page per request: each request gets its own 10 ms of CPU (free
// plan), and 500 Last.fm artists or 50 saved songs is a lot of JSON.
//
// Spotify's request quota is shared by all of the owner's apps, the build's
// artist lookups included, so the app reads each list at most once a day and
// the page counts are capped here too.

const SPOTIFY_ACCOUNTS = 'https://accounts.spotify.com';
const SPOTIFY_API      = 'https://api.spotify.com/v1';
const SPOTIFY_REDIRECT = WORKER_BASE + '/spotify/callback';
const SPOTIFY_SCOPE    = 'user-top-read user-follow-read user-library-read';
const LASTFM_API       = 'https://ws.audioscrobbler.com/2.0/';
const LASTFM_USER_RE   = /^[A-Za-z0-9_-]{2,30}$/;
const LASTFM_PERIODS   = new Set(['overall', '12month']);
const LASTFM_PAGE_SIZE = 500;
const LASTFM_MAX_PAGE  = 2;
const SPOTIFY_TOP      = { short: 'short_term', medium: 'medium_term', long: 'long_term' };
const SPOTIFY_ID_RE    = /^[A-Za-z0-9]{10,40}$/;
const SPOTIFY_MAX_SAVED = 250;   // newest saved songs read
const LISTEN_TIMEOUT_MS = 12000;
// Workers' fetch sends no User-Agent of its own; Last.fm's API rules ask for an
// identifiable one.
const LISTEN_UA        = 'BayShows/1.0 (+https://helpmeimstuckinasimulation.github.io/bay-shows/)';
const listenKey    = sub   => 'listen:' + sub;
const spotifyState = state => 'spst:' + state;

function spotifyConfigured(env) { return !!(env.SPOTIFY_CLIENT_ID && env.SPOTIFY_CLIENT_SECRET); }

async function readListen(env, sub) {
  try { return JSON.parse((await env.BAY_SHOWS_KV.get(listenKey(sub))) || '{}') || {}; } catch { return {}; }
}
async function writeListen(env, sub, rec) {
  if (rec.lf || rec.sp) await env.BAY_SHOWS_KV.put(listenKey(sub), JSON.stringify(rec));
  else await env.BAY_SHOWS_KV.delete(listenKey(sub));
}

// An upstream failure the app has a message for. detail: what the service
// answered (status / error code only, never the URL: it carries the API key).
class ListenError extends Error {
  constructor(code, status, detail) { super(code); this.status = status; this.detail = detail || ''; }
}

// Last.fm fails now and then (its errors 8, 11 and 16 mean "try again"): one retry.
async function lastfmGet(env, params) {
  try { return await lastfmTry(env, params); }
  catch (e) {
    if (!(e instanceof ListenError) || e.message !== 'lastfm_unavailable' || e.detail === 'timed out') throw e;
    await new Promise(r => setTimeout(r, 700));
    return lastfmTry(env, params);
  }
}
async function lastfmTry(env, params) {
  const q = new URLSearchParams({ ...params, api_key: env.LASTFM_API_KEY, format: 'json' });
  let r, j;
  try {
    r = await fetch(LASTFM_API + '?' + q.toString(), { headers: { Accept: 'application/json', 'User-Agent': LISTEN_UA }, signal: AbortSignal.timeout(LISTEN_TIMEOUT_MS) });
    j = await r.json();
  } catch (e) {
    throw new ListenError('lastfm_unavailable', 502, r ? 'HTTP ' + r.status + ', not JSON' : e && e.name === 'TimeoutError' ? 'timed out' : 'no connection');
  }
  // Last.fm can answer 200 with an error body.
  const err = j && j.error;
  if (err === 6)  throw new ListenError('lastfm_no_user', 404);
  if (err === 17) throw new ListenError('lastfm_private', 403);
  if (err === 10 || err === 26) throw new ListenError('lastfm_key', 502);
  if (err === 29 || r.status === 429) throw new ListenError('lastfm_busy', 503);
  if (err || !r.ok) throw new ListenError('lastfm_unavailable', 502, 'HTTP ' + r.status + (err ? ', error ' + Number(err) : ''));
  return j;
}

async function spotifyToken(env, params) {
  try {
    return await fetch(SPOTIFY_ACCOUNTS + '/api/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: 'Basic ' + btoa(env.SPOTIFY_CLIENT_ID + ':' + env.SPOTIFY_CLIENT_SECRET),
      },
      body: new URLSearchParams(params), signal: AbortSignal.timeout(LISTEN_TIMEOUT_MS),
    });
  } catch { throw new ListenError('spotify_unavailable', 502); }
}

// A live access token, refreshed when needed. Spotify refresh tokens last six
// months from the sign-in however often they're used; after that (or if the
// person removed the app) Spotify says invalid_grant and they connect again.
async function spotifyAccess(env, sub) {
  const rec = await readListen(env, sub), sp = rec.sp;
  if (!sp || !sp.rt) throw new ListenError('spotify_connect', 401);
  if (sp.at && sp.exp - 60000 > Date.now()) return sp.at;
  const r = await spotifyToken(env, { grant_type: 'refresh_token', refresh_token: sp.rt });
  let t = {};
  try { t = await r.json(); } catch {}
  if (!r.ok) {
    if (t.error === 'invalid_grant') {
      delete rec.sp;
      await writeListen(env, sub, rec);
      throw new ListenError('spotify_connect', 401);
    }
    throw new ListenError('spotify_unavailable', 502);
  }
  if (!t.access_token) throw new ListenError('spotify_unavailable', 502);
  rec.sp = { ...sp, at: t.access_token, exp: Date.now() + (t.expires_in || 3600) * 1000, rt: t.refresh_token || sp.rt };
  await writeListen(env, sub, rec);
  return rec.sp.at;
}

async function spotifyGet(token, path) {
  let r;
  try {
    r = await fetch(SPOTIFY_API + path, { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(LISTEN_TIMEOUT_MS) });
  } catch { throw new ListenError('spotify_unavailable', 502); }
  if (r.status === 401) throw new ListenError('spotify_connect', 401);
  if (r.status === 403) throw new ListenError('spotify_not_allowed', 403);   // not in the app's User Management
  if (r.status === 429) throw new ListenError('spotify_busy', 503);
  if (!r.ok) throw new ListenError('spotify_unavailable', 502);
  try { return await r.json(); } catch { throw new ListenError('spotify_unavailable', 502); }
}

const spotifyArtistRow = a => (a && SPOTIFY_ID_RE.test(a.id || '') && a.name ? [a.id, cleanStr(a.name, 200)] : null);

async function handleListenPost(request, env) {
  const sess = await lookupSession(request, env);
  if (!sess || !sess.sub) return json({ error: 'invalid_session' }, 401);
  let body;
  try { body = await request.json(); } catch { body = null; }
  if (!body || typeof body !== 'object') return json({ error: 'bad_json' }, 400);
  try { return await listenAction(body, env, sess.sub); }
  catch (e) {
    if (e instanceof ListenError) return json({ error: e.message, ...(e.detail ? { detail: e.detail } : {}) }, e.status);
    throw e;
  }
}

async function listenAction(body, env, sub) {
  const action = body.action;

  if (action === 'status') {
    const rec = await readListen(env, sub);
    return json({
      lastfm:  { configured: !!env.LASTFM_API_KEY, user: rec.lf || '' },
      spotify: { configured: spotifyConfigured(env), connected: !!(rec.sp && rec.sp.rt), user: (rec.sp && rec.sp.user) || '' },
    }, 200);
  }

  // ── Last.fm: public profiles by username, no sign-in ──
  if (action === 'lastfm_set') {
    const user = String(body.user || '').trim();
    if (user) {
      if (!env.LASTFM_API_KEY) return json({ error: 'not_configured' }, 503);
      if (!LASTFM_USER_RE.test(user)) return json({ error: 'lastfm_no_user' }, 404);
      await lastfmGet(env, { method: 'user.gettopartists', user, limit: '1' });   // exists and is public
    }
    const rec = await readListen(env, sub);
    if (user) rec.lf = user; else delete rec.lf;
    await writeListen(env, sub, rec);
    return json({ user }, 200);
  }
  if (action === 'lastfm_top') {
    if (!env.LASTFM_API_KEY) return json({ error: 'not_configured' }, 503);
    const page = body.page === undefined ? 1 : body.page;
    if (!LASTFM_PERIODS.has(body.period) || !Number.isInteger(page) || page < 1 || page > LASTFM_MAX_PAGE) return json({ error: 'bad_page' }, 400);
    const rec = await readListen(env, sub);
    if (!rec.lf) return json({ error: 'lastfm_no_user' }, 404);
    const j = await lastfmGet(env, { method: 'user.gettopartists', user: rec.lf, period: body.period, limit: String(LASTFM_PAGE_SIZE), page: String(page) });
    const top = j.topartists || {};
    const list = Array.isArray(top.artist) ? top.artist : top.artist ? [top.artist] : [];
    const artists = [];
    for (const a of list) {
      const plays = parseInt(a && a.playcount, 10);
      if (!a.name || !(plays > 0)) continue;
      const row = [cleanStr(a.name, 200), plays];
      if (MB_ID_RE.test(a.mbid || '')) row.push(a.mbid);
      artists.push(row);
    }
    const pages = parseInt(top['@attr'] && top['@attr'].totalPages, 10) || 1;
    return json({ artists, more: page < Math.min(pages, LASTFM_MAX_PAGE) }, 200);
  }

  // ── Spotify: the person's own account ──
  if (action === 'spotify_disconnect') {
    // Spotify has no revoke call: dropping the token here ends our access.
    const rec = await readListen(env, sub);
    delete rec.sp;
    await writeListen(env, sub, rec);
    return json({ connected: false }, 200);
  }
  if (action !== 'spotify_start' && action !== 'spotify_top' && action !== 'spotify_following' && action !== 'spotify_saved') return json({ error: 'bad_action' }, 400);
  if (!spotifyConfigured(env)) return json({ error: 'not_configured' }, 503);

  if (action === 'spotify_start') {
    const verifier = await generateCodeVerifier(), state = randomState();
    await env.BAY_SHOWS_KV.put(spotifyState(state), JSON.stringify({ sub, v: verifier }), { expirationTtl: 600 });
    const q = new URLSearchParams({
      response_type: 'code', client_id: env.SPOTIFY_CLIENT_ID, redirect_uri: SPOTIFY_REDIRECT, scope: SPOTIFY_SCOPE, state,
      code_challenge: await generateCodeChallenge(verifier), code_challenge_method: 'S256',
    });
    return json({ url: SPOTIFY_ACCOUNTS + '/authorize?' + q.toString() }, 200);
  }

  if (action === 'spotify_top') {
    if (!Object.hasOwn(SPOTIFY_TOP, body.range)) return json({ error: 'bad_page' }, 400);
    const j = await spotifyGet(await spotifyAccess(env, sub), `/me/top/artists?limit=50&time_range=${SPOTIFY_TOP[body.range]}`);
    return json({ artists: (j.items || []).map(spotifyArtistRow).filter(Boolean) }, 200);
  }
  if (action === 'spotify_following') {
    const after = body.after === undefined ? '' : String(body.after);
    if (after && !SPOTIFY_ID_RE.test(after)) return json({ error: 'bad_page' }, 400);
    const j = await spotifyGet(await spotifyAccess(env, sub), '/me/following?type=artist&limit=50' + (after ? '&after=' + after : ''));
    const a = j.artists || {}, next = a.next && a.cursors && a.cursors.after;
    return json({ artists: (a.items || []).map(spotifyArtistRow).filter(Boolean), after: next && SPOTIFY_ID_RE.test(next) ? next : '' }, 200);
  }
  // spotify_saved: the main artist of each saved song, newest first.
  const offset = body.offset === undefined ? 0 : body.offset;
  if (!Number.isInteger(offset) || offset < 0 || offset % 50 || offset >= SPOTIFY_MAX_SAVED) return json({ error: 'bad_page' }, 400);
  const j = await spotifyGet(await spotifyAccess(env, sub), `/me/tracks?limit=50&offset=${offset}`);
  const artists = (j.items || []).map(i => spotifyArtistRow(i && i.track && i.track.artists && i.track.artists[0])).filter(Boolean);
  return json({ artists, more: !!j.next && offset + 50 < SPOTIFY_MAX_SAVED }, 200);
}

// Spotify sends the person here after consent. As with MusicBrainz, the state
// names the Google account that asked, so a stray code can't be attached to
// someone else.
async function handleSpotifyCallback(request, env) {
  const url = new URL(request.url);
  const back = result => Response.redirect(MB_APP_URL + '#spotify=' + encodeURIComponent(result), 302);
  if (!spotifyConfigured(env)) return back('not_configured');
  const code = url.searchParams.get('code'), state = url.searchParams.get('state');
  if (url.searchParams.get('error')) return back('denied');
  if (!code || !state) return back('missing_params');
  const raw = await env.BAY_SHOWS_KV.get(spotifyState(state));
  if (!raw) return back('invalid_state');
  await env.BAY_SHOWS_KV.delete(spotifyState(state));
  let st;
  try { st = JSON.parse(raw); } catch { return back('invalid_state'); }
  if (!st || !st.sub || !st.v) return back('invalid_state');
  try {
    const r = await spotifyToken(env, { grant_type: 'authorization_code', code, redirect_uri: SPOTIFY_REDIRECT, code_verifier: st.v });
    if (!r.ok) return back('token_exchange_failed');
    const t = await r.json();
    if (!t.refresh_token || !t.access_token) return back('token_exchange_failed');
    // Also the allowlist check: someone the owner hasn't added gets 403 here.
    const me = await spotifyGet(t.access_token, '/me');
    const rec = await readListen(env, st.sub);
    rec.sp = { rt: t.refresh_token, at: t.access_token, exp: Date.now() + (t.expires_in || 3600) * 1000, user: cleanStr(me.display_name || me.id, 64) };
    await writeListen(env, st.sub, rec);
    return back('connected');
  } catch (e) {
    return back(e instanceof ListenError ? e.message : 'token_exchange_failed');
  }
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

    if (pathname === '/push/key') {
      if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405);
      return json({ key: (await vapidKeys(env)).pub }, 200);
    }
    if (pathname === '/push/send') {
      if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
      return handlePushSend(request, env);
    }

    if (pathname === '/auth')     return handleAuth(request, env);
    if (pathname === '/callback') return handleCallback(request, env);
    if (pathname === '/mb/callback') return handleMbCallback(request, env);
    if (pathname === '/spotify/callback') return handleSpotifyCallback(request, env);
    if (pathname === '/itunes') {
      if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405);
      return handleItunes(request, env);
    }
    if (pathname === '/mb/recent') {
      if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405);
      return handleMbRecent(request, env);
    }

    if (pathname === '/refresh' || pathname === '/logout' || pathname === '/cal' || pathname === '/push' || pathname === '/mb' || pathname === '/listen' || pathname === '/admin') {
      if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
      // Not the security boundary (a script can forge Origin). The session is.
      // This just stops other websites from driving these endpoints.
      if (request.headers.get('Origin') !== APP_ORIGIN) return json({ error: 'bad_origin' }, 403);
      if (pathname === '/cal') return handleCalPost(request, env);
      if (pathname === '/push') return handlePushPost(request, env);
      if (pathname === '/mb') return handleMbPost(request, env);
      if (pathname === '/listen') return handleListenPost(request, env);
      if (pathname === '/admin') return handleAdminPost(request, env);
      return pathname === '/refresh' ? handleRefresh(request, env) : handleLogout(request, env);
    }

    return new Response('Bay Shows Auth Worker — OK', { status: 200 });
  }
};

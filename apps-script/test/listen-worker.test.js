'use strict';
// bay-shows-auth-worker.js POST /listen + GET /spotify/callback (follow
// suggestions, PWA v19.50), with Spotify mocked at globalThis.fetch.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');
const crypto = require('crypto');

const WORKER = pathToFileURL(path.join(__dirname, '..', '..', 'bay-shows-auth-worker.js')).href;
const BASE = 'https://bay-shows-auth.dranahan.workers.dev';
const ORIGIN = 'https://helpmeimstuckinasimulation.github.io';
const SUB = 'g-sub-1';
// Random per run: literals here trip the repo's gitleaks check.
const rnd = () => crypto.randomBytes(24).toString('hex');
const SESSION = crypto.randomBytes(32).toString('base64url');
const ID = c => c.repeat(22);

function fakeKV() {
  const m = new Map();
  return { m, async get(k) { return m.has(k) ? m.get(k) : null; }, async put(k, v) { m.set(k, v); }, async delete(k) { m.delete(k); } };
}
async function setup(t, routes = {}, opts = {}) {
  const { default: worker } = await import(WORKER);
  const kv = fakeKV();
  await kv.put('sess:' + crypto.createHash('sha256').update(SESSION).digest('hex'), JSON.stringify({ sub: SUB, created: 1 }));
  const env = { BAY_SHOWS_KV: kv };
  if (opts.configured !== false) Object.assign(env, { SPOTIFY_CLIENT_ID: rnd(), SPOTIFY_CLIENT_SECRET: rnd() });
  const calls = [], orig = globalThis.fetch;
  t.after(() => { globalThis.fetch = orig; });
  globalThis.fetch = async (input, init) => {
    const req = new Request(input, init), u = new URL(req.url);
    const body = req.method === 'GET' ? '' : await req.text();
    calls.push({ url: u, headers: req.headers, body });
    const h = routes[u.host + u.pathname];
    if (!h) throw new Error('unexpected call to ' + u.host + u.pathname);
    return h(u, body, req);
  };
  const post = (body, extra = {}) => worker.fetch(new Request(BASE + '/listen', {
    method: 'POST', body: JSON.stringify(body),
    headers: { Authorization: 'Bearer ' + (extra.session || SESSION), 'Content-Type': 'application/json', Origin: extra.origin || ORIGIN },
  }), env, {});
  const callback = q => worker.fetch(new Request(BASE + '/spotify/callback?' + new URLSearchParams(q)), env, {});
  const rec = () => JSON.parse(kv.m.get('listen:' + SUB) || 'null');
  const connect = (over = {}) => kv.put('listen:' + SUB, JSON.stringify({ sp: { rt: 'rt1', at: 'at1', exp: Date.now() + 3600000, user: 'D', ...over } }));
  return { kv, env, calls, post, callback, rec, connect };
}
const jr = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
const expect = async (r, status, error) => { assert.equal(r.status, status); assert.equal((await r.json()).error, error); };
const TOKEN = 'accounts.spotify.com/api/token', API = 'api.spotify.com/v1';

test('origin, session and configuration gates', async t => {
  const s = await setup(t);
  await expect(await s.post({ action: 'status' }, { origin: 'https://evil.example' }), 403, 'bad_origin');
  await expect(await s.post({ action: 'status' }, { session: crypto.randomBytes(32).toString('base64url') }), 401, 'invalid_session');
  await expect(await s.post(null), 400, 'bad_json');
  await expect(await s.post({ action: 'nope' }), 400, 'bad_action');
  assert.deepEqual(await (await s.post({ action: 'status' })).json(), { listenbrainz: { user: '', suggest: '' }, spotify: { configured: true, connected: false, user: '' } });
});

test('with no keys set, Spotify reads as off', async t => {
  const s = await setup(t, {}, { configured: false });
  assert.deepEqual(await (await s.post({ action: 'status' })).json(), { listenbrainz: { user: '', suggest: '' }, spotify: { configured: false, connected: false, user: '' } });
  await expect(await s.post({ action: 'spotify_start' }), 503, 'not_configured');
});

test('ListenBrainz: the username is kept, offered from MusicBrainz, and removed', async t => {
  const s = await setup(t);
  await s.kv.put('mb:' + SUB, JSON.stringify({ rt: 'x', user: 'Dee Bee' }));
  const status = async () => (await (await s.post({ action: 'status' })).json()).listenbrainz;
  assert.deepEqual(await status(), { user: '', suggest: 'Dee Bee' });
  assert.deepEqual(await (await s.post({ action: 'lb_set', user: ' Sigur Rós fan ' })).json(), { user: 'Sigur Rós fan' });
  assert.deepEqual(s.rec(), { lb: 'Sigur Rós fan' });
  assert.deepEqual(await status(), { user: 'Sigur Rós fan', suggest: '' });
  for (const user of ['a/../b', 'a?b', 'x'.repeat(65)]) await expect(await s.post({ action: 'lb_set', user }), 400, 'lb_no_user');
  await s.post({ action: 'lb_set', user: '' });
  assert.equal(s.kv.m.has('listen:' + SUB), false, 'nothing left behind');
});

test('Spotify: consent, callback, and the connection belongs to the account that asked', async t => {
  const s = await setup(t, {
    [TOKEN]: () => jr({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 }),
    [API + '/me']: () => jr({ id: 'spid', display_name: 'Dee' }),
  });
  await s.kv.put('listen:' + SUB, JSON.stringify({ lb: 'someone' }));
  const u = new URL((await (await s.post({ action: 'spotify_start' })).json()).url);
  assert.equal(u.host + u.pathname, 'accounts.spotify.com/authorize');
  assert.equal(u.searchParams.get('redirect_uri'), BASE + '/spotify/callback');
  assert.equal(u.searchParams.get('scope'), 'user-top-read user-follow-read user-library-read');
  const state = u.searchParams.get('state');
  assert.match((await s.callback({ code: 'c', state })).headers.get('Location'), /#spotify=connected$/);
  const form = new URLSearchParams(s.calls[0].body);
  assert.equal(crypto.createHash('sha256').update(form.get('code_verifier')).digest('base64url'), u.searchParams.get('code_challenge'));
  const { lb, sp } = s.rec();
  assert.equal(lb, 'someone', 'ListenBrainz is kept');
  assert.deepEqual([sp.rt, sp.at, sp.user], ['rt', 'at', 'Dee']);
  const st = await (await s.post({ action: 'status' })).json();
  assert.deepEqual(st.spotify, { configured: true, connected: true, user: 'Dee' });
  assert.match((await s.callback({ code: 'c', state })).headers.get('Location'), /#spotify=invalid_state$/, 'a state works once');
  assert.match((await s.callback({ error: 'access_denied', state: 'x' })).headers.get('Location'), /#spotify=denied$/);
  await s.post({ action: 'spotify_disconnect' });
  assert.deepEqual(s.rec(), { lb: 'someone' });
});

test('Spotify: someone not added to the app is told so and not saved', async t => {
  const s = await setup(t, { [TOKEN]: () => jr({ access_token: 'at', refresh_token: 'rt' }), [API + '/me']: () => new Response('User not registered', { status: 403 }) });
  const { url } = await (await s.post({ action: 'spotify_start' })).json();
  const r = await s.callback({ code: 'c', state: new URL(url).searchParams.get('state') });
  assert.match(r.headers.get('Location'), /#spotify=spotify_not_allowed$/);
  assert.equal(s.rec(), null);
});

test('Spotify lists come back as [id, name] and page within the caps', async t => {
  const a = (c, name) => ({ id: ID(c), name, images: [{}] });
  const s = await setup(t, {
    [API + '/me/top/artists']: () => jr({ items: [a('a', 'Low'), { id: '../x', name: 'Bad' }, null] }),
    [API + '/me/following']: u => jr({ artists: { items: [a('b', 'Beths')], next: u.searchParams.get('after') ? null : 'https://…', cursors: { after: ID('b') } } }),
    [API + '/me/tracks']: () => jr({ items: [{ track: { artists: [a('a', 'Low'), a('c', 'Guest')] } }, { track: null }], next: 'https://…' }),
  });
  await s.connect();
  const get = async b => (await s.post(b)).json();
  assert.deepEqual(await get({ action: 'spotify_top', range: 'short' }), { artists: [[ID('a'), 'Low']] });
  assert.equal(s.calls[0].url.searchParams.get('time_range'), 'short_term');
  assert.equal(s.calls[0].headers.get('Authorization'), 'Bearer at1');
  assert.deepEqual(await get({ action: 'spotify_following' }), { artists: [[ID('b'), 'Beths']], after: ID('b') });
  assert.equal((await get({ action: 'spotify_following', after: ID('b') })).after, '');
  assert.deepEqual(await get({ action: 'spotify_saved', offset: 0 }), { artists: [[ID('a'), 'Low']], more: true });
  assert.equal((await get({ action: 'spotify_saved', offset: 200 })).more, false);
  for (const b of [{ action: 'spotify_saved', offset: 250 }, { action: 'spotify_saved', offset: 7 }, { action: 'spotify_top', range: 'constructor' }, { action: 'spotify_following', after: 'a&b' }]) await expect(await s.post(b), 400, 'bad_page');
});

test('Spotify tokens refresh; an expired sign-in is dropped, an outage is not', async t => {
  let token = () => jr({ access_token: 'at2', expires_in: 3600 });
  const s = await setup(t, { [TOKEN]: () => token(), [API + '/me/top/artists']: () => jr({ items: [] }) });
  await s.connect({ exp: 1 });
  assert.equal((await s.post({ action: 'spotify_top', range: 'long' })).status, 200);
  assert.deepEqual([s.rec().sp.at, s.rec().sp.rt], ['at2', 'rt1'], 'no new refresh token: the old one stays');
  await s.connect({ exp: 1 });
  token = () => new Response('oops', { status: 503 });
  await expect(await s.post({ action: 'spotify_top', range: 'long' }), 502, 'spotify_unavailable');
  assert.equal(s.rec().sp.rt, 'rt1');
  token = () => jr({ error: 'invalid_grant' }, 400);
  await expect(await s.post({ action: 'spotify_top', range: 'long' }), 401, 'spotify_connect');
  assert.equal(s.rec(), null);
});

test('Spotify quota and permission errors', async t => {
  let status = 429;
  const s = await setup(t, { [API + '/me/top/artists']: () => new Response('{}', { status }) });
  await s.connect();
  await expect(await s.post({ action: 'spotify_top', range: 'short' }), 503, 'spotify_busy');
  status = 403;
  await expect(await s.post({ action: 'spotify_top', range: 'short' }), 403, 'spotify_not_allowed');
});

test('spotify_find: owner only, one search with the app token, [id, name] back', async t => {
  let status = 200;
  const s = await setup(t, {
    [TOKEN]: (u, body) => jr({ access_token: 'app-' + new URLSearchParams(body).get('grant_type'), expires_in: 3600 }),
    [API + '/search']: () => status === 200 ? jr({ artists: { items: [{ id: ID('a'), name: 'Stiff' }, { id: ID('b'), name: 'STIFF' }, { id: '../x', name: 'Bad' }] } }) : jr({}, status),
  });
  let user = null;   // the Worker keeps user records in KV metadata
  s.kv.getWithMetadata = async k => ({ value: null, metadata: k === 'user:' + SUB ? user : null });
  const find = name => s.post({ action: 'spotify_find', name });
  await expect(await find('Stiff'), 403, 'not_admin');
  s.env.ADMIN_EMAILS = 'o@example.com';
  user = { e: 'o@example.com', x: 1 };
  await expect(await find(' '), 400, 'bad_name');
  await expect(await find('x'.repeat(201)), 400, 'bad_name');
  assert.equal(s.calls.length, 0, 'refused without calling Spotify');
  assert.deepEqual(await (await find('Stiff & Co')).json(), { artists: [[ID('a'), 'Stiff'], [ID('b'), 'STIFF']] });
  await find('Stiff');
  const [tok, ...searches] = s.calls;
  assert.equal(tok.url.host, 'accounts.spotify.com');
  assert.equal(searches.length, 2, 'the token is reused');
  assert.equal(searches[0].url.searchParams.get('q'), 'Stiff & Co');
  assert.equal(searches[0].url.searchParams.get('type'), 'artist');
  assert.equal(searches[0].headers.get('Authorization'), 'Bearer app-client_credentials');
  assert.equal(s.rec(), null, 'nothing stored');
  status = 429; await expect(await find('Stiff'), 503, 'spotify_busy');
  status = 401; await expect(await find('Stiff'), 502, 'spotify_unavailable');
  status = 200; const n = s.calls.length;
  assert.equal((await find('Stiff')).status, 200);
  assert.equal(s.calls.length, n + 2, 'a refused token is replaced');
});

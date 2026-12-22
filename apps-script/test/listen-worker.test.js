'use strict';
// bay-shows-auth-worker.js POST /listen + GET /spotify/callback (follow
// suggestions, PWA v19.50), with Last.fm and Spotify mocked at globalThis.fetch.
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
const MBID = 'a74b1b7f-71a5-4011-9441-d0b5e4122711';

function fakeKV() {
  const m = new Map();
  return { m, async get(k) { return m.has(k) ? m.get(k) : null; }, async put(k, v) { m.set(k, v); }, async delete(k) { m.delete(k); } };
}
async function setup(t, routes = {}, opts = {}) {
  const { default: worker } = await import(WORKER);
  const kv = fakeKV();
  await kv.put('sess:' + crypto.createHash('sha256').update(SESSION).digest('hex'), JSON.stringify({ sub: SUB, created: 1 }));
  const env = { BAY_SHOWS_KV: kv };
  if (opts.configured !== false) Object.assign(env, { LASTFM_API_KEY: rnd(), SPOTIFY_CLIENT_ID: rnd(), SPOTIFY_CLIENT_SECRET: rnd() });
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
const LFM = 'ws.audioscrobbler.com/2.0/', TOKEN = 'accounts.spotify.com/api/token', API = 'api.spotify.com/v1';

test('origin, session and configuration gates', async t => {
  const s = await setup(t);
  await expect(await s.post({ action: 'status' }, { origin: 'https://evil.example' }), 403, 'bad_origin');
  await expect(await s.post({ action: 'status' }, { session: crypto.randomBytes(32).toString('base64url') }), 401, 'invalid_session');
  await expect(await s.post(null), 400, 'bad_json');
  await expect(await s.post({ action: 'nope' }), 400, 'bad_action');
  assert.deepEqual(await (await s.post({ action: 'status' })).json(), { lastfm: { configured: true, user: '' }, spotify: { configured: true, connected: false, user: '' } });
});

test('with no keys set, both sources read as off', async t => {
  const s = await setup(t, {}, { configured: false });
  assert.deepEqual(await (await s.post({ action: 'status' })).json(), { lastfm: { configured: false, user: '' }, spotify: { configured: false, connected: false, user: '' } });
  await expect(await s.post({ action: 'lastfm_set', user: 'someone' }), 503, 'not_configured');
  await expect(await s.post({ action: 'spotify_start' }), 503, 'not_configured');
});

test('Last.fm: a username is checked, saved, read and removed', async t => {
  const s = await setup(t, { [LFM]: u => jr({ topartists: {
    artist: [{ name: 'Low', playcount: '412', mbid: MBID, image: [{}] }, { name: 'Zero', playcount: '0' }, { name: 'Beths', playcount: '9', mbid: '' }],
    '@attr': { user: 'x', totalPages: '9', page: u.searchParams.get('page') } } }) });
  assert.deepEqual(await (await s.post({ action: 'lastfm_set', user: ' some_one ' })).json(), { user: 'some_one' });
  assert.deepEqual(s.rec(), { lf: 'some_one' });
  const r = await (await s.post({ action: 'lastfm_top', period: 'overall', page: 1 })).json();
  assert.deepEqual(r, { artists: [['Low', 412, MBID], ['Beths', 9]], more: true });
  assert.equal(s.calls[1].url.searchParams.get('user'), 'some_one');
  assert.equal((await (await s.post({ action: 'lastfm_top', period: 'overall', page: 2 })).json()).more, false, 'two pages at most');
  await expect(await s.post({ action: 'lastfm_top', period: 'overall', page: 3 }), 400, 'bad_page');
  await expect(await s.post({ action: 'lastfm_top', period: 'forever' }), 400, 'bad_page');
  await s.post({ action: 'lastfm_set', user: '' });
  assert.equal(s.kv.m.has('listen:' + SUB), false, 'nothing left behind');
  await expect(await s.post({ action: 'lastfm_top', period: 'overall' }), 404, 'lastfm_no_user');
});

test('Last.fm errors are told apart, even in a 200, and nothing is saved', async t => {
  let answer;
  const s = await setup(t, { [LFM]: () => answer() });
  for (const [code, http, status, error] of [[6, 404, 404, 'lastfm_no_user'], [17, 200, 403, 'lastfm_private'], [29, 429, 503, 'lastfm_busy'], [10, 403, 502, 'lastfm_key'], [11, 500, 502, 'lastfm_unavailable']]) {
    answer = () => jr({ error: code, message: 'm' }, http);
    await expect(await s.post({ action: 'lastfm_set', user: 'someone' }), status, error);
  }
  answer = () => new Response('<html>', { status: 403 });
  const blocked = await s.post({ action: 'lastfm_set', user: 'someone' });
  assert.deepEqual([blocked.status, await blocked.json()], [502, { error: 'lastfm_unavailable', detail: 'HTTP 403, not JSON' }]);
  assert.match(s.calls[0].headers.get('User-Agent'), /^BayShows\//, 'Workers send no User-Agent unless told to');
  await expect(await s.post({ action: 'lastfm_set', user: 'a/../b' }), 404, 'lastfm_no_user');
  assert.equal(s.rec(), null);
  let n = 0;
  answer = () => (n++ ? jr({ topartists: { artist: [] } }) : jr({ error: 8 }, 500));
  assert.equal((await s.post({ action: 'lastfm_set', user: 'someone' })).status, 200, 'a passing failure is retried once');
  assert.equal(n, 2);
  await s.post({ action: 'lastfm_set', user: '' });
  assert.equal(s.rec(), null);
});

test('Spotify: consent, callback, and the connection belongs to the account that asked', async t => {
  const s = await setup(t, {
    [TOKEN]: () => jr({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 }),
    [API + '/me']: () => jr({ id: 'spid', display_name: 'Dee' }),
  });
  await s.kv.put('listen:' + SUB, JSON.stringify({ lf: 'someone' }));
  const u = new URL((await (await s.post({ action: 'spotify_start' })).json()).url);
  assert.equal(u.host + u.pathname, 'accounts.spotify.com/authorize');
  assert.equal(u.searchParams.get('redirect_uri'), BASE + '/spotify/callback');
  assert.equal(u.searchParams.get('scope'), 'user-top-read user-follow-read user-library-read');
  const state = u.searchParams.get('state');
  assert.match((await s.callback({ code: 'c', state })).headers.get('Location'), /#spotify=connected$/);
  const form = new URLSearchParams(s.calls[0].body);
  assert.equal(crypto.createHash('sha256').update(form.get('code_verifier')).digest('base64url'), u.searchParams.get('code_challenge'));
  const { lf, sp } = s.rec();
  assert.equal(lf, 'someone', 'Last.fm is kept');
  assert.deepEqual([sp.rt, sp.at, sp.user], ['rt', 'at', 'Dee']);
  const st = await (await s.post({ action: 'status' })).json();
  assert.deepEqual(st.spotify, { configured: true, connected: true, user: 'Dee' });
  assert.match((await s.callback({ code: 'c', state })).headers.get('Location'), /#spotify=invalid_state$/, 'a state works once');
  assert.match((await s.callback({ error: 'access_denied', state: 'x' })).headers.get('Location'), /#spotify=denied$/);
  await s.post({ action: 'spotify_disconnect' });
  assert.deepEqual(s.rec(), { lf: 'someone' });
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

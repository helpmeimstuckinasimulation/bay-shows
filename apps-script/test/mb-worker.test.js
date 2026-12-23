'use strict';
// bay-shows-auth-worker.js POST /mb + GET /mb/callback (MusicBrainz tagging, PWA v19.34),
// against an in-memory KV with MusicBrainz mocked at globalThis.fetch.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');
const crypto = require('crypto');

const WORKER = pathToFileURL(path.join(__dirname, '..', '..', 'bay-shows-auth-worker.js')).href;
const BASE = 'https://bay-shows-auth.dranahan.workers.dev';
const ORIGIN = 'https://helpmeimstuckinasimulation.github.io';
const MBID = 'a74b1b7f-71a5-4011-9441-d0b5e4122711';
// Random per run: literals here trip the repo's gitleaks check.
const rnd = () => crypto.randomBytes(24).toString('base64url');
const SESSION = crypto.randomBytes(32).toString('base64url');   // 43 chars
const CLIENT_SECRET = rnd();

function fakeKV() {
  const m = new Map();
  return {
    m,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) { m.set(k, v); },
    async delete(k) { m.delete(k); },
  };
}

async function setup(opts = {}) {
  const { default: worker } = await import(WORKER);
  const kv = fakeKV();
  const hash = crypto.createHash('sha256').update(SESSION).digest('hex');
  await kv.put('sess:' + hash, JSON.stringify({ sub: 'g-sub-1', created: 1 }));
  const env = { BAY_SHOWS_KV: kv };
  if (opts.configured !== false) { env.MB_CLIENT_ID = 'mb-client-id'; env.MB_CLIENT_SECRET = CLIENT_SECRET; }
  return { worker, kv, env };
}

// Records MB calls; `routes` maps 'METHOD path' prefix -> handler(req) -> Response.
function mockFetch(routes) {
  const calls = [];
  const orig = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const req = new Request(input, init);
    const body = req.method === 'GET' ? '' : await req.clone().text();
    const u = new URL(req.url);
    calls.push({ method: req.method, url: req.url, path: u.pathname, headers: req.headers, body });
    for (const [k, h] of Object.entries(routes)) {
      const [m, p] = k.split(' ');
      if (req.method === m && u.pathname === p) return h(req, body);
    }
    return new Response('no route', { status: 599 });
  };
  return { calls, restore: () => { globalThis.fetch = orig; } };
}

const post = (worker, env, body, extra = {}) => worker.fetch(new Request(BASE + '/mb', {
  method: 'POST', body: JSON.stringify(body),
  headers: { Authorization: 'Bearer ' + (extra.session || SESSION), 'Content-Type': 'application/json', Origin: extra.origin || ORIGIN },
}), env, {});
const jsonResp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });

test('origin, session and configuration gates', async () => {
  const { worker, env } = await setup();
  assert.equal((await post(worker, env, { action: 'status' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await post(worker, env, { action: 'status' }, { session: crypto.randomBytes(32).toString('base64url') })).status, 401);
  const r = await post(worker, env, { action: 'status' });
  assert.deepEqual(await r.json(), { configured: true, connected: false, user: '' });
  const off = await setup({ configured: false });
  assert.deepEqual(await (await post(off.worker, off.env, { action: 'status' })).json(), { configured: false, connected: false });
});

test('start -> MB consent -> callback stores the connection for that Google account', async () => {
  const { worker, kv, env } = await setup();
  const s = await (await post(worker, env, { action: 'start' })).json();
  const u = new URL(s.url);
  assert.equal(u.origin + u.pathname, 'https://musicbrainz.org/oauth2/authorize');
  assert.equal(u.searchParams.get('client_id'), 'mb-client-id');
  assert.equal(u.searchParams.get('redirect_uri'), BASE + '/mb/callback');
  assert.equal(u.searchParams.get('scope'), 'tag profile');
  assert.equal(u.searchParams.get('access_type'), 'offline');
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  const state = u.searchParams.get('state');
  const st = JSON.parse(await kv.get('mbst:' + state));
  assert.equal(st.sub, 'g-sub-1');
  const challenge = crypto.createHash('sha256').update(st.v).digest('base64url');
  assert.equal(u.searchParams.get('code_challenge'), challenge);

  const at = rnd(), rt = rnd();
  const mf = mockFetch({
    'POST /oauth2/token': (req, body) => {
      const p = new URLSearchParams(body);
      assert.equal(p.get('grant_type'), 'authorization_code');
      assert.equal(p.get('code'), 'the-code');
      assert.equal(p.get('code_verifier'), st.v);
      assert.equal(p.get('client_secret'), CLIENT_SECRET);
      assert.equal(p.get('redirect_uri'), BASE + '/mb/callback');
      return jsonResp({ access_token: at, refresh_token: rt, expires_in: 3600 });
    },
    'GET /oauth2/userinfo': () => jsonResp({ sub: 'darin_mb' }),
  });
  try {
    const cb = await worker.fetch(new Request(BASE + '/mb/callback?code=the-code&state=' + state), env, {});
    assert.equal(cb.status, 302);
    assert.equal(cb.headers.get('Location'), 'https://helpmeimstuckinasimulation.github.io/bay-shows/#mb=connected');
    assert.ok(mf.calls.every(c => /BayShows\/1\.0/.test(c.headers.get('User-Agent'))));
  } finally { mf.restore(); }
  const rec = JSON.parse(await kv.get('mb:g-sub-1'));
  assert.equal(rec.rt, rt);
  assert.equal(rec.user, 'darin_mb');
  assert.equal(await kv.get('mbst:' + state), null, 'state is single use');
  const status = await (await post(worker, env, { action: 'status' })).json();
  assert.deepEqual(status, { configured: true, connected: true, user: 'darin_mb' });

  const again = await worker.fetch(new Request(BASE + '/mb/callback?code=x&state=' + state), env, {});
  assert.match(again.headers.get('Location'), /#mb=invalid_state$/);
  const denied = await worker.fetch(new Request(BASE + '/mb/callback?error=access_denied'), env, {});
  assert.match(denied.headers.get('Location'), /#mb=denied$/);
});

test('tag: upvotes + withdraws as XML to ws/2/tag with the client param', async () => {
  const { worker, kv, env } = await setup();
  const at = rnd();
  await kv.put('mb:g-sub-1', JSON.stringify({ rt: rnd(), at, exp: Date.now() + 3600e3, user: 'u' }));
  const mf = mockFetch({ 'POST /ws/2/tag': () => new Response('<ok/>', { status: 200 }) });
  let r;
  try {
    r = await post(worker, env, { action: 'tag', mbid: MBID.toUpperCase(), up: ['Shoegaze', 'r&b', 'shoegaze'], withdraw: ['dream pop', 'r&b'] });
  } finally { mf.restore(); }
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true, up: ['shoegaze', 'r&b'], withdraw: ['dream pop'] });
  assert.equal(mf.calls.length, 1);
  const c = mf.calls[0];
  assert.equal(c.url, 'https://musicbrainz.org/ws/2/tag?client=bayshows-1.0');
  assert.equal(c.headers.get('Authorization'), 'Bearer ' + at);
  assert.equal(c.headers.get('Content-Type'), 'application/xml; charset=utf-8');
  assert.ok(c.body.includes(`<artist id="${MBID}">`));
  assert.ok(c.body.includes('<user-tag vote="upvote"><name>shoegaze</name></user-tag>'));
  assert.ok(c.body.includes('<user-tag vote="upvote"><name>r&amp;b</name></user-tag>'));
  assert.ok(c.body.includes('<user-tag vote="withdraw"><name>dream pop</name></user-tag>'));
  assert.ok(c.body.includes('xmlns="http://musicbrainz.org/ns/mmd-2.0#"'));
});

test('tag input validation', async () => {
  const { worker, kv, env } = await setup();
  await kv.put('mb:g-sub-1', JSON.stringify({ rt: rnd(), at: rnd(), exp: Date.now() + 3600e3 }));
  const mf = mockFetch({});
  try {
    for (const b of [
      { action: 'tag', mbid: 'nope', up: ['techno'] },
      { action: 'tag', mbid: MBID, up: ['<script>'] },
      { action: 'tag', mbid: MBID, up: 'techno' },
      { action: 'tag', mbid: MBID, up: Array.from({ length: 13 }, (_, i) => 'tag' + i) },
      { action: 'tag', mbid: MBID, up: [], withdraw: [] },
      { action: 'nope', mbid: MBID },
    ]) assert.equal((await post(worker, env, b)).status, 400, JSON.stringify(b));
  } finally { mf.restore(); }
  assert.equal(mf.calls.length, 0);
});

test('expired access token is refreshed; revoked refresh token drops the connection', async () => {
  const { worker, kv, env } = await setup();
  const rt = rnd(), at2 = rnd(), rt2 = rnd();
  await kv.put('mb:g-sub-1', JSON.stringify({ rt, at: rnd(), exp: Date.now() - 1, user: 'u' }));
  let mf = mockFetch({
    'POST /oauth2/token': (req, body) => {
      const p = new URLSearchParams(body);
      assert.equal(p.get('grant_type'), 'refresh_token');
      assert.equal(p.get('refresh_token'), rt);
      return jsonResp({ access_token: at2, refresh_token: rt2, expires_in: 3600 });
    },
    ['GET /ws/2/artist/' + MBID]: (req) => {
      assert.equal(req.headers.get('Authorization'), 'Bearer ' + at2);
      assert.equal(new URL(req.url).searchParams.get('inc'), 'user-tags');
      return jsonResp({ id: MBID, 'user-tags': [{ name: 'grindcore' }, { name: 'powerviolence' }] });
    },
  });
  try {
    const r = await post(worker, env, { action: 'usertags', mbid: MBID });
    assert.deepEqual(await r.json(), { tags: ['grindcore', 'powerviolence'] });
  } finally { mf.restore(); }
  const rec = JSON.parse(await kv.get('mb:g-sub-1'));
  assert.equal(rec.at, at2);
  assert.equal(rec.rt, rt2);
  assert.equal(rec.user, 'u');

  await kv.put('mb:g-sub-1', JSON.stringify({ rt, at: rnd(), exp: Date.now() - 1 }));
  mf = mockFetch({ 'POST /oauth2/token': () => jsonResp({ error: 'invalid_grant' }, 400) });
  try {
    const r = await post(worker, env, { action: 'tag', mbid: MBID, up: ['techno'] });
    assert.equal(r.status, 401);
    assert.deepEqual(await r.json(), { error: 'mb_connect' });
  } finally { mf.restore(); }
  assert.equal(await kv.get('mb:g-sub-1'), null);
});

test('MB busy (503) is reported, not swallowed', async () => {
  const { worker, kv, env } = await setup();
  await kv.put('mb:g-sub-1', JSON.stringify({ rt: rnd(), at: rnd(), exp: Date.now() + 3600e3 }));
  const mf = mockFetch({ 'POST /ws/2/tag': () => new Response('busy', { status: 503 }) });
  try {
    const r = await post(worker, env, { action: 'tag', mbid: MBID, up: ['techno'] });
    assert.equal(r.status, 503);
    assert.deepEqual(await r.json(), { error: 'mb_busy' });
  } finally { mf.restore(); }
});

test('disconnect revokes at MB and forgets the connection', async () => {
  const { worker, kv, env } = await setup();
  const rt = rnd();
  await kv.put('mb:g-sub-1', JSON.stringify({ rt, at: rnd(), exp: Date.now() + 3600e3 }));
  const mf = mockFetch({ 'POST /oauth2/revoke': (req, body) => { assert.equal(new URLSearchParams(body).get('token'), rt); return new Response('', { status: 200 }); } });
  try {
    const r = await post(worker, env, { action: 'disconnect' });
    assert.deepEqual(await r.json(), { connected: false });
  } finally { mf.restore(); }
  assert.equal(mf.calls.length, 1);
  assert.equal(await kv.get('mb:g-sub-1'), null);
});

test('a successful tag is listed for Apps Script at GET /mb/recent (secret only)', async () => {
  const { worker, kv, env } = await setup();
  const secret = rnd();
  env.FEED_PUSH_SECRET = secret;
  await kv.put('mb:g-sub-1', JSON.stringify({ rt: rnd(), at: rnd(), exp: Date.now() + 3600e3 }));
  const other = 'b10bbbfc-cf9e-42e0-be17-e2c3e1d2600d';
  const mf = mockFetch({ 'POST /ws/2/tag': () => new Response('<ok/>', { status: 200 }) });
  try {
    await post(worker, env, { action: 'tag', mbid: MBID, up: ['techno'] });
    await post(worker, env, { action: 'tag', mbid: other, up: ['house'] });
    await post(worker, env, { action: 'tag', mbid: MBID, withdraw: ['techno'] });
  } finally { mf.restore(); }
  const get = (auth) => worker.fetch(new Request(BASE + '/mb/recent', { headers: auth ? { Authorization: 'Bearer ' + auth } : {} }), env, {});
  assert.equal((await get()).status, 401);
  assert.equal((await get(rnd())).status, 401);
  const r = await get(secret);
  assert.equal(r.status, 200);
  const ids = (await r.json()).artists.map(a => a.id);
  assert.deepEqual(ids, [MBID, other]);
});

test('GET /itunes passes one artist search through to Apple (secret only)', async () => {
  const { worker, env } = await setup();
  const secret = rnd();
  env.FEED_PUSH_SECRET = secret;
  const real = globalThis.fetch, seen = [];
  globalThis.fetch = async (u) => { seen.push(String(u)); return new Response('{"results":[{"artistId":7}]}', { status: 200 }); };
  try {
    const get = (q, auth) => worker.fetch(new Request(BASE + '/itunes' + q, { headers: auth ? { Authorization: 'Bearer ' + auth } : {} }), env, {});
    assert.equal((await get('?term=Sunblind')).status, 401);
    assert.equal((await get('?term=Sunblind', rnd())).status, 401);
    assert.equal((await get('', secret)).status, 400);
    assert.equal((await get('?term=' + 'a'.repeat(201), secret)).status, 400);
    const r = await get('?term=Too%20%24hort&entity=song', secret);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { results: [{ artistId: 7 }] });
    assert.equal(seen.length, 1);
    const u = new URL(seen[0]);
    assert.equal(u.origin + u.pathname, 'https://itunes.apple.com/search');
    assert.equal(u.searchParams.get('term'), 'Too $hort');
    assert.equal(u.searchParams.get('entity'), 'musicArtist', 'caller cannot change the query');
    globalThis.fetch = async () => new Response('Forbidden', { status: 403 });
    assert.equal((await get('?term=x', secret)).status, 403, "Apple's refusal passes through");
  } finally { globalThis.fetch = real; }
});

test('urlrels: reads the artist\'s MB links with our User-Agent, no MB sign-in needed', async () => {
  const { worker, env } = await setup({ configured: false });
  const mf = mockFetch({ ['GET /ws/2/artist/' + MBID]: () => jsonResp({ relations: [
    { type: 'bandcamp', url: { resource: 'https://x.bandcamp.com/' } }, { type: 'official homepage', url: { resource: 'http://x.com/' } }, { type: 'nope' } ],
    tags: [{ name: 'punk', count: 2 }, { name: 'polka', count: 0 }, { count: 3 }] }) });
  try {
    const r = await post(worker, env, { action: 'urlrels', mbid: MBID.toUpperCase() });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { rels: [{ url: 'https://x.bandcamp.com/', type: 'bandcamp' }, { url: 'http://x.com/', type: 'official homepage' }],
      tags: [{ name: 'punk', count: 2 }] }, 'tags with a positive vote');
    assert.match(mf.calls[0].url, /inc=url-rels\+tags&/);
    assert.match(mf.calls[0].headers.get('User-Agent'), /^BayShows\//);
    assert.equal((await post(worker, env, { action: 'urlrels', mbid: 'x' })).status, 400);
  } finally { mf.restore(); }
  const busy = mockFetch({ ['GET /ws/2/artist/' + MBID]: () => new Response('busy', { status: 503 }) });
  try { assert.equal((await post(worker, env, { action: 'urlrels', mbid: MBID })).status, 503); } finally { busy.restore(); }
});

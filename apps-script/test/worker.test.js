'use strict';
// bay-shows-auth-worker.js /feed endpoints (v2.32 edge copy), run against an
// in-memory KV and Cache API. The auth endpoints are not exercised here.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');
const crypto = require('crypto');

const WORKER = pathToFileURL(path.join(__dirname, '..', '..', 'bay-shows-auth-worker.js')).href;
const BASE = 'https://bay-shows-auth.dranahan.workers.dev';
// Random per run: a literal here trips the repo's gitleaks check.
const SECRET = crypto.randomBytes(24).toString('base64url');
const WRONG = crypto.randomBytes(24).toString('base64url');

function fakeKV() {
  const m = new Map();
  return {
    m,
    async get(k) { return m.has(k) ? m.get(k).v : null; },
    async getWithMetadata(k, opts) {
      if (!m.has(k)) return { value: null, metadata: null };
      const { v, md } = m.get(k);
      const value = opts && opts.type === 'stream' ? new Response(v).body : v;
      return { value, metadata: md || null };
    },
    async put(k, v, opts) { m.set(k, { v, md: opts && opts.metadata }); },
    async delete(k) { m.delete(k); },
  };
}

function fakeCache() {
  const m = new Map();
  return {
    m,
    async match(req) { const r = m.get(req.url); return r ? r.clone() : undefined; },
    async put(req, resp) { m.set(req.url, new Response(await resp.text(), { headers: resp.headers })); },
  };
}

function ctx() { const p = []; return { waitUntil: (x) => p.push(x), done: () => Promise.all(p) }; }

const feed = (at) => JSON.stringify({ _meta: { built_at: at, format: 2 }, events: [{ a: 'Ünïcode Band' }] });
const put = (worker, env, at, body, opts = {}) => worker.fetch(new Request(BASE + '/feed?part=' + (opts.part || 'v2'), {
  method: 'PUT', body: body === undefined ? feed(at) : body,
  headers: { Authorization: 'Bearer ' + (opts.secret || SECRET), 'X-Built-At': at, 'Content-Type': 'application/json' },
}), env, ctx());

test('push then read back, with metadata and CORS', async () => {
  const { default: worker } = await import(WORKER);
  const env = { BAY_SHOWS_KV: fakeKV(), FEED_PUSH_SECRET: SECRET };
  const at = '2026-12-05T23:27:00.000Z';
  assert.equal((await put(worker, env, at)).status, 200);
  const r = await worker.fetch(new Request(BASE + '/feed'), env, ctx());
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('X-Built-At'), at);
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), 'https://helpmeimstuckinasimulation.github.io');
  assert.equal(await r.text(), feed(at));
});

test('push auth: wrong, missing, or unset secret is refused', async () => {
  const { default: worker } = await import(WORKER);
  const at = '2026-12-05T23:27:00.000Z';
  const env = { BAY_SHOWS_KV: fakeKV(), FEED_PUSH_SECRET: SECRET };
  assert.equal((await put(worker, env, at, undefined, { secret: WRONG })).status, 401);
  const noSecret = await worker.fetch(new Request(BASE + '/feed', { method: 'PUT', body: feed(at), headers: { 'X-Built-At': at } }), env, ctx());
  assert.equal(noSecret.status, 401);
  assert.equal((await put(worker, { BAY_SHOWS_KV: env.BAY_SHOWS_KV }, at)).status, 503);
  assert.equal((await put(worker, { BAY_SHOWS_KV: env.BAY_SHOWS_KV, FEED_PUSH_SECRET: ' \n' }, at)).status, 503);
  assert.equal(env.BAY_SHOWS_KV.m.size, 0);
});

test('push validation: bad built_at, body not matching it, unknown part', async () => {
  const { default: worker } = await import(WORKER);
  const env = { BAY_SHOWS_KV: fakeKV(), FEED_PUSH_SECRET: SECRET };
  assert.equal((await put(worker, env, 'yesterday')).status, 400);
  assert.equal((await put(worker, env, '2026-12-05T23:27:00.000Z', feed('2026-12-01T00:00:00.000Z'))).status, 400);
  assert.equal((await put(worker, env, '2026-12-05T23:27:00.000Z', 'not json')).status, 400);
  assert.equal((await put(worker, env, '2026-12-05T23:27:00.000Z', undefined, { part: 'secrets' })).status, 404);
  assert.equal(env.BAY_SHOWS_KV.m.size, 0);
});

test('surrounding whitespace on the Worker secret is ignored', async () => {
  const { default: worker } = await import(WORKER);
  const env = { BAY_SHOWS_KV: fakeKV(), FEED_PUSH_SECRET: '  ' + SECRET + '\n' };
  assert.equal((await put(worker, env, '2026-12-05T23:27:00.000Z')).status, 200);
});

test('an older push never replaces a newer copy; same build re-push is fine', async () => {
  const { default: worker } = await import(WORKER);
  const env = { BAY_SHOWS_KV: fakeKV(), FEED_PUSH_SECRET: SECRET };
  const newer = '2026-12-05T23:27:00.000Z', older = '2026-12-05T11:00:00.000Z';
  assert.equal((await put(worker, env, newer)).status, 200);
  assert.equal((await put(worker, env, older)).status, 409);
  assert.equal((await put(worker, env, newer)).status, 200);
  const r = await worker.fetch(new Request(BASE + '/feed'), env, ctx());
  assert.equal(r.headers.get('X-Built-At'), newer);
});

test('parts are independent; missing part is a 404 the client falls back on', async () => {
  const { default: worker } = await import(WORKER);
  const env = { BAY_SHOWS_KV: fakeKV(), FEED_PUSH_SECRET: SECRET };
  assert.equal((await worker.fetch(new Request(BASE + '/feed?part=links'), env, ctx())).status, 404);
  const at = '2026-12-05T23:27:00.000Z';
  const links = JSON.stringify({ _meta: { built_at: at, format: 2 }, artistLinks: {} });
  assert.equal((await put(worker, env, at, links, { part: 'links' })).status, 200);
  assert.equal(await (await worker.fetch(new Request(BASE + '/feed?part=links'), env, ctx())).text(), links);
  assert.equal((await worker.fetch(new Request(BASE + '/feed?part=v2'), env, ctx())).status, 404);
});

test('edge cache: MISS fills it, HIT serves without KV', async () => {
  const { default: worker } = await import(WORKER);
  const cache = fakeCache();
  globalThis.caches = { default: cache };
  try {
    const env = { BAY_SHOWS_KV: fakeKV(), FEED_PUSH_SECRET: SECRET };
    const at = '2026-12-05T23:27:00.000Z';
    await put(worker, env, at);
    const c1 = ctx();
    const r1 = await worker.fetch(new Request(BASE + '/feed?v=2&x=1'), env, c1);
    assert.equal(r1.headers.get('X-Edge-Cache'), 'MISS');
    assert.equal(await r1.text(), feed(at));
    await c1.done();
    env.BAY_SHOWS_KV.m.clear();
    const r2 = await worker.fetch(new Request(BASE + '/feed'), env, ctx());
    assert.equal(r2.headers.get('X-Edge-Cache'), 'HIT');
    assert.equal(r2.headers.get('X-Built-At'), at);
    assert.equal(await r2.text(), feed(at));
  } finally { delete globalThis.caches; }
});

test('auth endpoints are untouched by the feed route', async () => {
  const { default: worker } = await import(WORKER);
  const env = { BAY_SHOWS_KV: fakeKV() };
  const r = await worker.fetch(new Request(BASE + '/refresh', { method: 'POST', headers: { Origin: 'https://evil.example' } }), env, ctx());
  assert.equal(r.status, 403);
  const g = await worker.fetch(new Request(BASE + '/refresh'), env, ctx());
  assert.equal(g.status, 405);
});

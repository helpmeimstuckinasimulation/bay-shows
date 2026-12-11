'use strict';
// Who uses the app (Worker user:<sub> records, POST /admin; index.html v19.36
// USAGE_BEGIN block). Google's token endpoint is faked via globalThis.fetch.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..', '..');
const WORKER = pathToFileURL(path.join(ROOT, 'bay-shows-auth-worker.js')).href;
const BASE = 'https://bay-shows-auth.dranahan.workers.dev';
const ORIGIN = 'https://helpmeimstuckinasimulation.github.io';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const b64u = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const idToken = claims => 'x.' + b64u(claims) + '.y';

function fakeKV() {
  const m = new Map();
  const kv = {
    m, puts: 0,
    async get(k) { return m.has(k) ? m.get(k).v : null; },
    async getWithMetadata(k) { return m.has(k) ? { value: m.get(k).v, metadata: m.get(k).md || null } : { value: null, metadata: null }; },
    async put(k, v, opts) { kv.puts++; m.set(k, { v, md: opts && opts.metadata ? JSON.parse(JSON.stringify(opts.metadata)) : null }); },
    async delete(k) { m.delete(k); },
    async list({ prefix }) {
      const keys = [...m.keys()].filter(k => k.startsWith(prefix)).sort().map(name => ({ name, metadata: m.get(name).md || undefined }));
      return { keys, list_complete: true };
    },
  };
  return kv;
}

let googleReply = {};
globalThis.fetch = async (url) => {
  assert.equal(String(url), 'https://oauth2.googleapis.com/token');
  return new Response(JSON.stringify(googleReply), { status: 200, headers: { 'Content-Type': 'application/json' } });
};

async function setup(extraEnv) {
  const { default: worker } = await import(WORKER);
  const env = { BAY_SHOWS_KV: fakeKV(), GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'cs', ...extraEnv };
  const sessions = {};
  for (const sub of ['111', '222']) {
    const s = crypto.randomBytes(32).toString('base64url');
    await env.BAY_SHOWS_KV.put('sess:' + sha(s), JSON.stringify({ sub, created: Date.now() }));
    await env.BAY_SHOWS_KV.put('rt:' + sub, 'refresh-' + sub);
    sessions[sub] = s;
  }
  env.BAY_SHOWS_KV.puts = 0;
  return { worker, env, sessions };
}

const refresh = (worker, env, session, body, ua = IPHONE) => worker.fetch(new Request(BASE + '/refresh', {
  method: 'POST',
  headers: { Origin: ORIGIN, Authorization: 'Bearer ' + session, 'User-Agent': ua, ...(body ? { 'Content-Type': 'application/json' } : {}) },
  body: body ? JSON.stringify(body) : undefined,
}), env, {});
const admin = (worker, env, session, body) => worker.fetch(new Request(BASE + '/admin', {
  method: 'POST', headers: { Origin: ORIGIN, Authorization: 'Bearer ' + session, 'Content-Type': 'application/json' },
  body: JSON.stringify(body || {}),
}), env, {});
const rec = (env, sub) => (env.BAY_SHOWS_KV.m.get('user:' + sub) || {}).md;

test('refresh records the account: email from the id_token, version, device, feature counts', async (t) => {
  const { worker, env, sessions } = await setup();
  googleReply = { access_token: 'at', expires_in: 3600, id_token: idToken({ sub: '111', email: 'Pat@Example.com', email_verified: true }) };
  const r = await refresh(worker, env, sessions['111'], { v: '19.36', a: true, u: { star: 3, map: 1, bogus: 9, follow: -2, share: 1.5 } });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.access_token, 'at');
  assert.equal(body.admin, undefined);
  const u = rec(env, '111');
  assert.equal(u.e, 'pat@example.com');
  assert.equal(u.x, 1);
  assert.equal(u.v, '19.36');
  assert.equal(u.k, 'iPhone app');
  assert.equal(u.d, 1);
  assert.deepEqual(u.u, { star: 3, map: 1 });
});

test('at most one write a day unless something changed; a new day counts a day', async (t) => {
  const { worker, env, sessions } = await setup();
  googleReply = { access_token: 'at', id_token: idToken({ sub: '111', email: 'pat@example.com', email_verified: true }) };
  const realNow = Date.now;
  let now = Date.parse('2026-12-11T20:00:00Z');   // noon Pacific
  Date.now = () => now;
  t.after(() => { Date.now = realNow; });
  await refresh(worker, env, sessions['111'], { v: '19.36' });
  const writes = () => [...env.BAY_SHOWS_KV.m.keys()].length && env.BAY_SHOWS_KV.puts;
  const base = writes();
  now += 3600e3;
  await refresh(worker, env, sessions['111'], { v: '19.36' });
  // The session slide is one put; no user write.
  assert.equal(writes() - base, 1);
  assert.equal(rec(env, '111').d, 1);
  now += 3600e3;
  await refresh(worker, env, sessions['111'], { v: '19.37' });
  assert.equal(rec(env, '111').v, '19.37');
  assert.equal(rec(env, '111').d, 1);
  now = Date.parse('2026-12-12T17:00:00Z');   // next Pacific day
  await refresh(worker, env, sessions['111'], { v: '19.37' });
  assert.equal(rec(env, '111').d, 2);
  assert.equal(rec(env, '111').l, now);
  assert.equal(rec(env, '111').f, Date.parse('2026-12-11T20:00:00Z'));
});

test('an old app (no body) still refreshes and is recorded, without changing the device', async () => {
  const { worker, env, sessions } = await setup();
  googleReply = { access_token: 'at', id_token: idToken({ sub: '222', email: 'old@example.com', email_verified: true }) };
  const r = await refresh(worker, env, sessions['222'], null, MAC);
  assert.equal(r.status, 200);
  assert.equal(rec(env, '222').e, 'old@example.com');
  assert.equal(rec(env, '222').k, undefined);
  assert.equal(rec(env, '222').v, undefined);
});

test('a broken KV write never costs the user their token', async () => {
  const { worker, env, sessions } = await setup();
  googleReply = { access_token: 'at' };
  env.BAY_SHOWS_KV.getWithMetadata = async () => { throw new Error('kv down'); };
  const r = await refresh(worker, env, sessions['111'], { v: '19.36' });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).access_token, 'at');
});

test('admin: only a verified ADMIN_EMAILS account sees the list, and can delete a record', async () => {
  const { worker, env, sessions } = await setup({ ADMIN_EMAILS: ' Owner@Example.com , other@example.com' });
  googleReply = { access_token: 'at', id_token: idToken({ sub: '111', email: 'owner@example.com', email_verified: true }) };
  const r1 = await refresh(worker, env, sessions['111'], { v: '19.36' });
  assert.equal((await r1.json()).admin, true);
  googleReply = { access_token: 'at', id_token: idToken({ sub: '222', email: 'other@example.com', email_verified: false }) };
  const r2 = await refresh(worker, env, sessions['222'], { v: '19.36', u: { share: 2 } }, MAC);
  assert.equal((await r2.json()).admin, undefined, 'unverified email is not admin');

  assert.equal((await admin(worker, env, sessions['222'])).status, 403);
  assert.equal((await admin(worker, env, 'A'.repeat(43))).status, 401);
  const list = await (await admin(worker, env, sessions['111'])).json();
  assert.equal(list.complete, true);
  assert.deepEqual(list.users.map(u => [u.id, u.e, u.k]).sort(), [['111', 'owner@example.com', 'iPhone'], ['222', 'other@example.com', 'Mac']]);
  assert.deepEqual(list.users.find(u => u.id === '222').u, { share: 2 });

  assert.equal((await admin(worker, env, sessions['111'], { op: 'forget', id: '../x' })).status, 400);
  assert.equal((await admin(worker, env, sessions['111'], { op: 'forget', id: '222' })).status, 200);
  assert.equal(rec(env, '222'), undefined);
});

test('admin: unset ADMIN_EMAILS means nobody, and other sites are refused', async () => {
  const { worker, env, sessions } = await setup();
  googleReply = { access_token: 'at', id_token: idToken({ sub: '111', email: 'owner@example.com', email_verified: true }) };
  await refresh(worker, env, sessions['111'], { v: '19.36' });
  assert.equal((await admin(worker, env, sessions['111'])).status, 403);
  const r = await worker.fetch(new Request(BASE + '/admin', { method: 'POST', headers: { Origin: 'https://evil.example', Authorization: 'Bearer ' + sessions['111'] } }), env, {});
  assert.equal(r.status, 403);
});

test('sign-in records name and email and counts the sign-in', async () => {
  const { worker, env } = await setup();
  await env.BAY_SHOWS_KV.put('pkce:st', 'verifier');
  googleReply = { access_token: 'at', refresh_token: 'rt', expires_in: 3600,
    id_token: idToken({ sub: '333', email: 'new@example.com', email_verified: true, name: 'New\u0000 Person' }) };
  const r = await worker.fetch(new Request(BASE + '/callback?code=c&state=st', { headers: { 'User-Agent': MAC } }), env, {});
  assert.equal(r.status, 302);
  assert.match(r.headers.get('Location'), /#access_token=at/);
  const u = rec(env, '333');
  assert.equal(u.n, 'New Person');
  assert.equal(u.e, 'new@example.com');
  assert.equal(u.s, 1);
  assert.equal(u.k, 'Mac');
});

test('/auth asks Google for the profile scope (names in the user list)', async () => {
  const { worker, env } = await setup();
  const r = await worker.fetch(new Request(BASE + '/auth'), env, {});
  const scope = new URL(r.headers.get('Location')).searchParams.get('scope');
  assert.equal(scope, 'https://www.googleapis.com/auth/drive.file openid email profile');
});

// ── index.html USAGE block ──
function loadClient() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const m = html.match(/\/\/ USAGE_BEGIN[\s\S]*?\/\/ USAGE_END/);
  assert.ok(m, 'index.html is missing the USAGE_BEGIN/END block');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(m[0] + '\n;globalThis.__c = { USAGE_FEATURES, usageDay, usageBump, usageDue, usageAfterSend, usageSummary, usageAgo };', ctx);
  return ctx.__c;
}
const plain = x => JSON.parse(JSON.stringify(x));

test('client and Worker agree on the feature names', () => {
  const c = loadClient();
  const src = fs.readFileSync(path.join(ROOT, 'bay-shows-auth-worker.js'), 'utf8');
  const w = JSON.parse(src.match(/const USAGE_KEYS = (\[[^\]]*\])/)[1].replace(/'/g, '"'));
  assert.deepEqual(plain(c.USAGE_FEATURES), w);
});

test('counts go out once a day, and counts made while the request was out are kept', () => {
  const c = loadClient();
  let s = {};
  s = c.usageBump(s, 'star'); s = c.usageBump(s, 'star'); s = c.usageBump(s, 'map'); s = c.usageBump(s, 'nope');
  assert.deepEqual(plain(s), { c: { star: 2, map: 1 } });
  const due = c.usageDue(s, '2026-12-11');
  assert.deepEqual(plain(due), { star: 2, map: 1 });
  s = c.usageBump(s, 'star');   // while the refresh was in flight
  s = c.usageAfterSend(s, due, '2026-12-11');
  assert.deepEqual(plain(s), { c: { star: 1 }, sent: '2026-12-11' });
  assert.equal(c.usageDue(s, '2026-12-11'), null);
  assert.deepEqual(plain(c.usageDue(s, '2026-12-12')), { star: 1 });
  assert.equal(c.usageDue({}, '2026-12-12'), null);
  assert.deepEqual(plain(c.usageAfterSend({}, null, '2026-12-12')), { c: {}, sent: '2026-12-12' });
  assert.equal(c.usageDay(Date.parse('2026-12-12T07:30:00Z')), '2026-12-11');   // 11:30 PM Pacific
});

test('owner summary: active, new, and who used what', () => {
  const c = loadClient();
  const now = Date.parse('2026-12-11T20:00:00Z'), day = 86400000;
  const s = c.usageSummary([
    { f: now - 2 * day, l: now - 1000, u: { star: 4, map: 1 } },
    { f: now - 40 * day, l: now - 10 * day, u: { star: 1 } },
    { f: now - 90 * day, l: now - 60 * day },
  ], now);
  assert.deepEqual(plain(s), { total: 3, active7: 1, active30: 2, new7: 1, totals: { star: 5, map: 1 }, usedBy: { star: 2, map: 1 } });
  assert.equal(c.usageAgo(now - 1000, now), 'today');
  assert.equal(c.usageAgo(now - 3 * day, now), '3d ago');
});

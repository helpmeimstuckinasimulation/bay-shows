'use strict';
// Web push (Worker v2.45): /push/key, POST /push (app) and POST /push/send
// (Apps Script) on an in-memory KV, with fetch to the push service captured.
// Each captured delivery is decrypted here as a browser would (RFC 8291) and
// its VAPID JWT verified, so a crypto mistake fails the test, not the phone.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

const WORKER = pathToFileURL(path.join(__dirname, '..', '..', 'bay-shows-auth-worker.js')).href;
const BASE = 'https://bay-shows-auth.dranahan.workers.dev';
const ORIGIN = 'https://helpmeimstuckinasimulation.github.io';
const SECRET = crypto.randomBytes(24).toString('base64url');
const subtle = crypto.webcrypto.subtle;
const b64u = b => Buffer.from(b).toString('base64url');

function fakeKV() {
  const m = new Map();
  return { m, async get(k) { return m.has(k) ? m.get(k) : null; }, async put(k, v) { m.set(k, v); }, async delete(k) { m.delete(k); } };
}
const sha = s => crypto.createHash('sha256').update(s).digest('hex');

async function setup() {
  const { default: worker } = await import(WORKER);
  const env = { BAY_SHOWS_KV: fakeKV(), FEED_PUSH_SECRET: SECRET };
  const session = crypto.randomBytes(32).toString('base64url');
  await env.BAY_SHOWS_KV.put('sess:' + sha(session), JSON.stringify({ sub: '1234567890', created: Date.now() }));
  return { worker, env, session };
}

// A browser's side of a subscription.
async function browser(host = 'https://web.push.apple.com') {
  const pair = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pub = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
  const auth = crypto.randomBytes(16);
  return { pair, pub, auth, json: { endpoint: host + '/QX' + crypto.randomBytes(8).toString('hex'), keys: { p256dh: b64u(pub), auth: b64u(auth) } } };
}

async function hkdf(salt, ikm, info, n) {
  const k = await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, n * 8));
}
async function decrypt(b, body) {
  body = new Uint8Array(body);
  const salt = body.slice(0, 16), idlen = body[20], asPub = body.slice(21, 21 + idlen), ct = body.slice(21 + idlen);
  assert.equal(idlen, 65);
  const asKey = await subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: asKey }, b.pair.privateKey, 256));
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), b.pub, asPub]);
  const ikm = await hkdf(b.auth, shared, info, 32);
  const cek = await hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const k = await subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const pt = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: nonce }, k, ct));
  assert.equal(pt[pt.length - 1], 2, 'last-record delimiter');
  return JSON.parse(Buffer.from(pt.slice(0, -1)).toString('utf8'));
}
async function verifyVapid(header, endpoint, keyB64) {
  const m = header.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.ok(m, header);
  assert.equal(m[2], keyB64);
  const [h, c, s] = m[1].split('.');
  const pub = await subtle.importKey('raw', Buffer.from(keyB64, 'base64url'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.ok(await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, Buffer.from(s, 'base64url'), Buffer.from(h + '.' + c)), 'JWT signature');
  const claims = JSON.parse(Buffer.from(c, 'base64url'));
  assert.equal(claims.aud, new URL(endpoint).origin);
  assert.ok(claims.exp > Date.now() / 1000 && claims.exp < Date.now() / 1000 + 86400);
  assert.match(claims.sub, /^https:\/\//);
}

// Captures fetches to push services; replies with the queued status codes.
function capture(statuses = {}) {
  const sent = [], orig = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    sent.push({ url, init });
    return new Response(null, { status: statuses[url] || 201 });
  };
  return { sent, restore: () => { globalThis.fetch = orig; } };
}

const app = (worker, env, session, body) => worker.fetch(new Request(BASE + '/push', {
  method: 'POST', body: JSON.stringify(body),
  headers: { Authorization: 'Bearer ' + session, Origin: ORIGIN, 'Content-Type': 'application/json' },
}), env, {});
const send = (worker, env, body, secret = SECRET) => worker.fetch(new Request(BASE + '/push/send', {
  method: 'POST', body: JSON.stringify(body), headers: { Authorization: 'Bearer ' + secret },
}), env, {});
const getKey = async (worker, env) => (await (await worker.fetch(new Request(BASE + '/push/key'), env, {})).json()).key;

test('VAPID key is generated once, kept in KV, and served with CORS', async () => {
  const { worker, env } = await setup();
  const r = await worker.fetch(new Request(BASE + '/push/key'), env, {});
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  const k1 = (await r.json()).key;
  assert.equal(Buffer.from(k1, 'base64url').length, 65);
  assert.equal(await getKey(worker, env), k1);
  assert.ok(env.BAY_SHOWS_KV.m.has('push:vapid'));
});

test('VAPID_PRIVATE_JWK secret overrides the KV key', async () => {
  const { worker, env } = await setup();
  const pair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const jwk = await subtle.exportKey('jwk', pair.privateKey);
  env.VAPID_PRIVATE_JWK = JSON.stringify(jwk);
  const raw = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
  assert.equal(await getKey(worker, env), b64u(raw));
  assert.ok(!env.BAY_SHOWS_KV.m.has('push:vapid'));
});

test('subscribe, status, then Apps Script send: decryptable payload + valid VAPID', async () => {
  const { worker, env, session } = await setup();
  const key = await getKey(worker, env);
  const phone = await browser('https://web.push.apple.com'), laptop = await browser('https://fcm.googleapis.com');
  for (const b of [phone, laptop]) {
    const r = await app(worker, env, session, { action: 'subscribe', subscription: b.json, key, label: 'x' });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { on: true, stale: false, key, devices: b === phone ? 1 : 2 });
  }
  const st = await (await app(worker, env, session, { action: 'status', endpoint: phone.json.endpoint })).json();
  assert.equal(st.on, true);

  const cap = capture();
  try {
    const msg = { title: '♥ Boris', body: 'Fri Jan 9 · The Chapel · 8pm', url: ORIGIN + '/bay-shows/?show=abc', tag: 'show-abc' };
    const r = await send(worker, env, { sub: '1234567890', message: msg });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { devices: 2, stale: 0, sent: 2, removed: 0, failed: [] });
    assert.equal(cap.sent.length, 2);
    for (const s of cap.sent) {
      const b = s.url === phone.json.endpoint ? phone : laptop;
      assert.equal(s.init.headers['Content-Encoding'], 'aes128gcm');
      assert.equal(s.init.headers.TTL, '86400');
      await verifyVapid(s.init.headers.Authorization, s.url, key);
      assert.deepEqual(await decrypt(b, s.init.body), msg);
    }
  } finally { cap.restore(); }
});

test('gone subscriptions (404/410) are dropped; other failures are reported', async () => {
  const { worker, env, session } = await setup();
  const key = await getKey(worker, env);
  const a = await browser(), b = await browser(), c = await browser();
  for (const x of [a, b, c]) await app(worker, env, session, { action: 'subscribe', subscription: x.json, key });
  const cap = capture({ [a.json.endpoint]: 410, [b.json.endpoint]: 429 });
  try {
    const out = await (await send(worker, env, { sub: '1234567890', message: { title: 't' } })).json();
    assert.deepEqual(out, { devices: 3, stale: 0, sent: 1, removed: 1, failed: [429] });
    const left = JSON.parse(env.BAY_SHOWS_KV.m.get('push:1234567890')).subs.map(s => s.e);
    assert.deepEqual(left.sort(), [b.json.endpoint, c.json.endpoint].sort());
  } finally { cap.restore(); }
});

test('after a key change old subscriptions are skipped and status says stale', async () => {
  const { worker, env, session } = await setup();
  const key = await getKey(worker, env);
  const a = await browser();
  await app(worker, env, session, { action: 'subscribe', subscription: a.json, key });
  env.BAY_SHOWS_KV.m.delete('push:vapid');
  const key2 = await getKey(worker, env);
  assert.notEqual(key2, key);
  const st = await (await app(worker, env, session, { action: 'status', endpoint: a.json.endpoint })).json();
  assert.deepEqual([st.on, st.stale], [false, true]);
  const r = await app(worker, env, session, { action: 'subscribe', subscription: a.json, key });
  assert.equal(r.status, 409);
  const cap = capture();
  try {
    const out = await (await send(worker, env, { sub: '1234567890', message: { title: 't' } })).json();
    assert.deepEqual([out.devices, out.stale, cap.sent.length], [0, 1, 0]);
  } finally { cap.restore(); }
});

test('test action pushes only to this device; unsubscribe removes it', async () => {
  const { worker, env, session } = await setup();
  const key = await getKey(worker, env);
  const a = await browser(), b = await browser();
  for (const x of [a, b]) await app(worker, env, session, { action: 'subscribe', subscription: x.json, key });
  const cap = capture();
  try {
    const r = await (await app(worker, env, session, { action: 'test', endpoint: a.json.endpoint })).json();
    assert.deepEqual(r, { ok: true, status: 201 });
    assert.deepEqual(cap.sent.map(s => s.url), [a.json.endpoint]);
    assert.equal((await decrypt(a, cap.sent[0].init.body)).title, 'Bay Shows test alert');
  } finally { cap.restore(); }
  await app(worker, env, session, { action: 'unsubscribe', endpoint: a.json.endpoint });
  assert.equal((await (await app(worker, env, session, { action: 'status', endpoint: a.json.endpoint })).json()).devices, 1);
});

test('refusals: session, origin, endpoint host, secret, message shape', async () => {
  const { worker, env, session } = await setup();
  const key = await getKey(worker, env);
  const a = await browser();
  assert.equal((await app(worker, env, 'x'.repeat(43), { action: 'status', endpoint: a.json.endpoint })).status, 401);
  const noOrigin = await worker.fetch(new Request(BASE + '/push', { method: 'POST', body: '{}', headers: { Authorization: 'Bearer ' + session } }), env, {});
  assert.equal(noOrigin.status, 403);
  for (const e of ['https://evil.example/x', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://fcm.googleapis.com.evil.example/x']) {
    const r = await app(worker, env, session, { action: 'subscribe', subscription: { endpoint: e, keys: a.json.keys }, key });
    assert.equal(r.status, 400, e);
  }
  const bad = await app(worker, env, session, { action: 'subscribe', subscription: { endpoint: a.json.endpoint, keys: { p256dh: 'AAAA', auth: a.json.keys.auth } }, key });
  assert.equal(bad.status, 400);
  assert.equal((await send(worker, env, { sub: '1234567890', message: { title: 't' } }, crypto.randomBytes(24).toString('base64url'))).status, 401);
  assert.equal((await send(worker, env, { sub: '1234567890', message: { title: 't', url: 'https://evil.example/' } })).status, 400);
  assert.equal((await send(worker, env, { sub: '../x', message: { title: 't' } })).status, 400);
  delete env.FEED_PUSH_SECRET;
  assert.equal((await send(worker, env, { sub: '1234567890', message: { title: 't' } })).status, 503);
});

test('keeps at most 10 devices, newest kept', async () => {
  const { worker, env, session } = await setup();
  const key = await getKey(worker, env);
  const eps = [];
  for (let i = 0; i < 12; i++) {
    const x = await browser();
    eps.push(x.json.endpoint);
    await app(worker, env, session, { action: 'subscribe', subscription: x.json, key });
  }
  const left = JSON.parse(env.BAY_SHOWS_KV.m.get('push:1234567890')).subs.map(s => s.e);
  assert.deepEqual(left, eps.slice(2));
});

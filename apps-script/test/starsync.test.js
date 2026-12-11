'use strict';
// Star sync against a fake Drive (index.html v19.9): the DRIVE_IO and STARS
// blocks run in a vm with an in-memory localStorage and a fetch that emulates
// the Drive v3 endpoints the app uses. Regression for "unstar, tap the Drive
// icon, the star comes back".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const block = name => {
  const m = html.match(new RegExp(`// ${name}_BEGIN[\\s\\S]*?// ${name}_END`));
  assert.ok(m, `index.html is missing the ${name}_BEGIN/END block`);
  return m[0];
};

const TODAY = '2026-12-06';
const D = '2026-12-20';

function fakeDrive(files) {
  const store = { ...files };            // name -> text ('' = empty file)
  const ids = {};
  let fail = null;                        // status to return for every call
  const writes = [];
  const fetch = async (url, opts = {}) => {
    if (fail) return new Response('{"error":{"code":' + fail + '}}', { status: fail });
    const u = new URL(url);
    const m = (opts.method || 'GET').toUpperCase();
    if (u.pathname === '/drive/v3/files' && m === 'GET') {
      const name = /name='([^']+)'/.exec(u.searchParams.get('q'))[1];
      return Response.json({ files: name in store ? [{ id: 'id:' + name, name }] : [] });
    }
    if (u.pathname === '/drive/v3/files' && m === 'POST') {
      const { name } = JSON.parse(opts.body);
      store[name] = '';
      return Response.json({ id: 'id:' + name });
    }
    const name = decodeURIComponent(u.pathname.split('/').pop()).slice(3);
    if (u.pathname.startsWith('/drive/v3/files/') && m === 'GET') {
      if (!(name in store)) return new Response('not found', { status: 404 });
      return new Response(store[name], { status: 200 });
    }
    if (u.pathname.startsWith('/upload/') && m === 'PATCH') {
      const file = opts.body.get('file');
      store[name] = await file.text();
      writes.push(name);
      return Response.json({ id: 'id:' + name });
    }
    return new Response('?', { status: 400 });
  };
  return { store, writes, fetch, setFail: s => { fail = s; }, json: n => (store[n] ? JSON.parse(store[n]) : null) };
}

function device(drive, local) {
  const ls = new Map(Object.entries(local || {}).map(([k, v]) => [k, JSON.stringify(v)]));
  const ctx = {
    fetch: drive.fetch, setTimeout, clearTimeout, AbortController, FormData, Blob, Response, URL, encodeURIComponent, Promise, JSON, Object, Array, Math, Date, Error, Set,
    _driveFileIds: {}, _saveFileIdCache() {},
    lsGet: (k, fb = null) => (ls.has(k) ? JSON.parse(ls.get(k)) : fb),
    lsSet: (k, v) => ls.set(k, JSON.stringify(v)),
    todayStr: () => TODAY,
    TAGS_KEY: 'tags', UNSTARRED_KEY: 'un', SEEN_KEY: 'seen', GDRIVE_AUTH_KEY: 'auth',
    GOOG_TAGS_FILE: 'bay_shows_tags.json', GOOG_UNSTARRED_FILE: 'bay_shows_unstarred.json', GOOG_SEEN_FILE: 'seen.json',
    STAR_UNSTAR_KEEP_DAYS: 400, mergeSeen: () => null, seenAt: () => null,
  };
  vm.createContext(ctx);
  vm.runInContext(block('DRIVE_IO') + '\n' + block('STARS') + '\n;globalThis.__d = { syncStarsWithDrive, setTimeoutMs: v => { _driveTimeoutMs = v; } };', ctx);
  return {
    sync: () => ctx.__d.syncStarsWithDrive('tok'),
    setTimeoutMs: v => ctx.__d.setTimeoutMs(v),
    ctx,
    tags: () => ctx.lsGet('tags', {}),
    un: () => ctx.lsGet('un', {}),
    // The app's toggleTag, reduced: unstar records {t, d}.
    unstar: (id, t) => { const s = { ...ctx.lsGet('tags', {}) }; delete s[id]; ctx.lsSet('tags', s); ctx.lsSet('un', { ...ctx.lsGet('un', {}), [id]: { t, d: D } }); },
  };
}
const plain = o => JSON.parse(JSON.stringify(o));

test('unstar, then a Drive sync: stays unstarred and Drive is updated (empty unstarred file on Drive)', async () => {
  const drive = fakeDrive({ 'bay_shows_tags.json': JSON.stringify({ a: 100, b: 200 }), 'bay_shows_unstarred.json': '' });
  const phone = device(drive, { tags: { a: 100, b: 200 } });
  phone.unstar('a', 500);
  const r = await phone.sync();
  assert.deepEqual(plain(phone.tags()), { b: 200 });
  assert.deepEqual(plain(r.stars), { b: 200 });
  assert.deepEqual(drive.json('bay_shows_tags.json'), { b: 200 });
  assert.deepEqual(drive.json('bay_shows_unstarred.json'), { a: { t: 500, d: D } });
  // Tapping the Drive icon again changes nothing.
  drive.writes.length = 0;
  await phone.sync();
  assert.deepEqual(plain(phone.tags()), { b: 200 });
  assert.deepEqual(drive.writes, []);
});

test('an older app version writing the star back to Drive does not re-star it', async () => {
  const drive = fakeDrive({ 'bay_shows_tags.json': JSON.stringify({ a: 100 }) });
  const phone = device(drive, { tags: { a: 100 } });
  phone.unstar('a', 500);
  await phone.sync();
  // v19.8 on another device unions its list (still has a@100) into Drive.
  drive.store['bay_shows_tags.json'] = JSON.stringify({ a: 100, c: 300 });
  await phone.sync();
  assert.deepEqual(plain(phone.tags()), { c: 300 });
  assert.deepEqual(drive.json('bay_shows_tags.json'), { c: 300 });
});

test('a failing Drive (expired token) is an error: local stars untouched, nothing merged from the error body', async () => {
  const drive = fakeDrive({ 'bay_shows_tags.json': JSON.stringify({ a: 100 }) });
  const phone = device(drive, { tags: { a: 100, b: 200 } });
  phone.unstar('b', 500);
  drive.setFail(401);
  await assert.rejects(phone.sync(), /drive_(list|read)_401/);
  assert.deepEqual(plain(phone.tags()), { a: 100 });
  assert.deepEqual(plain(phone.un()), { b: { t: 500, d: D } });
  // Once Drive works again the unstar goes through.
  drive.setFail(null);
  await phone.sync();
  assert.deepEqual(drive.json('bay_shows_tags.json'), { a: 100 });
});

test('a failed write is reported, and the next sync retries it', async () => {
  const drive = fakeDrive({ 'bay_shows_tags.json': JSON.stringify({ a: 100 }), 'bay_shows_unstarred.json': '{}' });
  const phone = device(drive, { tags: { a: 100 } });
  phone.unstar('a', 500);
  const realFetch = drive.fetch;
  let first = true;
  const ctxFetch = async (url, opts) => (first && opts && opts.method === 'PATCH' ? (first = false, new Response('', { status: 503 })) : realFetch(url, opts));
  const flaky = device({ ...drive, fetch: ctxFetch }, { tags: {}, un: { a: { t: 500, d: D } } });
  await assert.rejects(flaky.sync(), /drive_write_503/);
  await flaky.sync();
  assert.deepEqual(drive.json('bay_shows_tags.json'), {});
});

test('a Drive request that never answers times out, and the next star sync still runs', async () => {
  const drive = fakeDrive({ 'bay_shows_tags.json': JSON.stringify({ a: 100, n: 900 }), 'bay_shows_unstarred.json': '{}' });
  let hang = true;
  // Never settles unless aborted: a request frozen with the page.
  const stalling = (url, opts = {}) => (hang
    ? new Promise((_, reject) => { if (opts.signal) opts.signal.addEventListener('abort', () => reject(new Error('aborted'))); })
    : drive.fetch(url, opts));
  const phone = device({ ...drive, fetch: (...a) => stalling(...a) }, { tags: { a: 100 } });
  phone.ctx.fetch = (...a) => stalling(...a);
  phone.setTimeoutMs(30);
  await assert.rejects(phone.sync(), /drive_timeout|sync_timeout/);
  hang = false;
  const r = await phone.sync();
  assert.deepEqual(plain(r.stars), { a: 100, n: 900 });
  assert.deepEqual(plain(phone.tags()), { a: 100, n: 900 });
});

test('a sync run stuck after its requests (no abort support) stops holding the queue', async () => {
  const drive = fakeDrive({ 'bay_shows_tags.json': JSON.stringify({ n: 900 }), 'bay_shows_unstarred.json': '{}' });
  let hang = true;
  const phone = device(drive, { tags: {} });
  phone.ctx.AbortController = undefined;             // old browser: no abort
  phone.ctx.fetch = (url, opts) => (hang ? new Promise(() => {}) : drive.fetch(url, opts));
  phone.setTimeoutMs(20);
  await assert.rejects(phone.sync(), /sync_timeout/);
  hang = false;
  const r = await phone.sync();
  assert.deepEqual(plain(r.stars), { n: 900 });
});

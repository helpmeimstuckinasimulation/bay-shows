'use strict';
// Push alert choices (PWA v19.26 / Apps Script v2.47): the PUSH_PREFS block is
// identical in index.html and Push.js; merge is newest-per-kind; the app syncs
// with a fake Drive; the build drops kinds that are off and still advances.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadScript, plain } = require('./harness');

const ROOT = path.join(__dirname, '..', '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const pushSrc = fs.readFileSync(path.join(ROOT, 'apps-script', 'src', 'Push.js'), 'utf8');
const SECRET = crypto.randomBytes(24).toString('base64url');
const block = src => (src.match(/\/\/ PUSH_PREFS_BEGIN[\s\S]*?\/\/ PUSH_PREFS_END/) || [])[0];

test('Push.js PUSH_PREFS block is a verbatim copy of the app\'s', () => {
  assert.ok(block(html), 'index.html PUSH_PREFS block');
  assert.equal(block(pushSrc), block(html));
});

function loadApp(drive) {
  const m = html.match(/\/\/ PUSH_BEGIN[\s\S]*?\/\/ PUSH_END/)[0];
  const store = {};
  const ctx = {
    atob, btoa, Uint8Array, WORKER_BASE: 'https://w.example',
    lsGet: (k, f) => (k in store ? JSON.parse(store[k]) : f),
    lsSet: (k, v) => { store[k] = JSON.stringify(v); },
    driveRead: async (tok, name) => (name in drive.files ? JSON.parse(drive.files[name]) : null),
    driveWrite: async (tok, name, obj) => { drive.writes++; drive.files[name] = JSON.stringify(obj); },
  };
  vm.createContext(ctx);
  vm.runInContext(m + '\n;globalThis.__p = { pushPrefsResolve, mergePushPrefs, setPushPref, syncPushPrefsWithDrive, PUSH_PREFS_KEY, GOOG_PUSH_PREFS_FILE };', ctx);
  return { p: ctx.__p, store };
}

test('resolve: defaults all on; bad entries ignored; unknown kinds ignored', () => {
  const { p } = loadApp({ files: {}, writes: 0 });
  const all = { new: true, so: true, ra: true, drop: true };
  assert.deepEqual(plain(p.pushPrefsResolve(null)), all);
  assert.deepEqual(plain(p.pushPrefsResolve({ so: { on: false, t: 1 }, ra: { on: 'no' }, drop: 5, venue: { on: true, t: 1 } })),
    { ...all, so: false });
});

test('merge: newest per kind wins, tie keeps the first side, unknown kinds kept', () => {
  const { p } = loadApp({ files: {}, writes: 0 });
  const a = { new: { on: false, t: 5 }, so: { on: true, t: 9 }, venue: { on: true, t: 3 } };
  const b = { new: { on: true, t: 7 }, so: { on: false, t: 9 }, ra: { on: false, t: 1 }, drop: { on: 'x', t: 99 } };
  assert.deepEqual(plain(p.mergePushPrefs(a, b)), {
    new: { on: true, t: 7 }, so: { on: true, t: 9 }, venue: { on: true, t: 3 }, ra: { on: false, t: 1 },
  });
  assert.deepEqual(plain(p.mergePushPrefs(null, undefined)), {});
});

test('app sync: first device creates the file; other device picks it up; no needless writes', async () => {
  const drive = { files: {}, writes: 0 };
  const phone = loadApp(drive), laptop = loadApp(drive);
  // Nothing chosen yet anywhere: nothing written.
  await phone.p.syncPushPrefsWithDrive('t');
  assert.equal(drive.writes, 0);
  phone.store[phone.p.PUSH_PREFS_KEY] = JSON.stringify(phone.p.setPushPref({}, 'drop', false, 100));
  await phone.p.syncPushPrefsWithDrive('t');
  assert.equal(drive.writes, 1);
  assert.deepEqual(JSON.parse(drive.files[phone.p.GOOG_PUSH_PREFS_FILE]), { drop: { on: false, t: 100 } });
  // Laptop had an older choice on the same kind and a newer one on another.
  laptop.store[laptop.p.PUSH_PREFS_KEY] = JSON.stringify({ drop: { on: true, t: 50 }, new: { on: false, t: 200 } });
  const got = await laptop.p.syncPushPrefsWithDrive('t');
  assert.deepEqual(plain(laptop.p.pushPrefsResolve(got)), { new: false, so: true, ra: true, drop: false });
  assert.equal(drive.writes, 2);
  // Phone catches up; already in step, so no write.
  await phone.p.syncPushPrefsWithDrive('t');
  assert.deepEqual(JSON.parse(phone.store[phone.p.PUSH_PREFS_KEY]), { drop: { on: false, t: 100 }, new: { on: false, t: 200 } });
  assert.equal(drive.writes, 2);
});

// ── Build side ──
const follows = { 'a:alpha band': { s: 'f', t: 1, n: 'Alpha Band' } };
const ev = (id, d, a, v, extra) => Object.assign({ id, d, a, v, fs: '2026-12-01T09:00:00.000Z' }, extra || {});
const B1 = '2026-12-07T09:00:00.000Z';
const events = [
  ev('e1', '2026-12-20', ['Alpha Band'], 'Chapel', { fs: B1 }),                      // new show
  ev('t1', '2026-12-21', ['Nobody'], 'Bar', { so: true, sot: B1 }),                  // starred, sold out
  ev('t2', '2026-12-22', ['Alpha Band'], 'Bar', { p: '$25', pp: '$30', pt: B1 }),     // followed, price drop
  ev('t3', '2026-12-23', ['Nobody'], 'Bar', { so: false, ra: B1, p: '$20', pp: '$25', pt: B1 }), // starred, back + drop
];
const starred = { t1: 1, t3: 1 };

function hook(prefsFile) {
  const ctx = loadScript({ scriptProperties: { FEED_PUSH_SECRET: SECRET, PUSH_OWNER_SUB: '1', PUSH_ALERTS: JSON.stringify({ at: '2026-12-05T00:00:00.000Z' }) } });
  const sent = [];
  ctx.readFollowsFile_ = () => follows;
  ctx.readStarredIds_ = () => starred;
  ctx.readOwnerJson_ = name => { assert.equal(name, 'bay_shows_push_prefs.json'); if (prefsFile instanceof Error) throw prefsFile; return prefsFile; };
  ctx.followDigestToday_ = () => '2026-12-07';
  ctx.pushHourPT_ = () => 12;
  ctx.UrlFetchApp = { fetchAll: reqs => reqs.map(r => { sent.push(JSON.parse(r.payload).message); return { getResponseCode: () => 200, getContentText: () => '{}' }; }) };
  const run = () => ctx.sendPushAlertsAfterBuild_(events, Date.parse('2026-12-07T18:00:00Z'));
  const cutoff = () => JSON.parse(ctx.PropertiesService.getScriptProperties().getProperty('PUSH_ALERTS')).at;
  return { ctx, sent, run, cutoff };
}
const off = (...ks) => Object.fromEntries(ks.map(k => [k, { on: false, t: 1 }]));

test('build: no prefs file, or unreadable, sends everything', () => {
  for (const f of [null, new Error('drive down')]) {
    const h = hook(f); h.run();
    assert.deepEqual(h.sent.map(m => m.tag), ['show-e1', 'tix-t1', 'tix-t2', 'tix-t3']);
  }
});

test('build: each kind can be turned off; a show keeps its other changes', () => {
  let h = hook(off('new')); h.run();
  assert.deepEqual(h.sent.map(m => m.tag), ['tix-t1', 'tix-t2', 'tix-t3']);
  h = hook(off('so')); h.run();
  assert.deepEqual(h.sent.map(m => m.tag), ['show-e1', 'tix-t2', 'tix-t3']);
  h = hook(off('drop')); h.run();
  assert.deepEqual(h.sent.map(m => [m.tag, m.title]), [['show-e1', '♥ Alpha Band · new show'], ['tix-t1', '★ Sold out · Nobody'], ['tix-t3', '★ Tickets back · Nobody']]);
  h = hook(off('ra', 'so')); h.run();
  assert.deepEqual(h.sent.map(m => [m.tag, m.title]), [['show-e1', '♥ Alpha Band · new show'], ['tix-t2', '♥ Price drop · Alpha Band'], ['tix-t3', '★ Price drop · Nobody']]);
});

test('build: everything off sends nothing, skips the stars read, and still advances the cutoff', () => {
  const h = hook(off('new', 'so', 'ra', 'drop'));
  h.ctx.readStarredIds_ = () => { throw new Error('should not read stars'); };
  h.run();
  assert.equal(h.sent.length, 0);
  assert.equal(h.cutoff(), '2026-12-07T18:00:00.000Z');
});

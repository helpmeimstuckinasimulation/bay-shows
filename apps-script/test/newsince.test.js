'use strict';
// "New since last visit" (index.html v19.7 + Code.js v2.34). The client helpers
// are taken from index.html itself (NEW_SINCE_BEGIN / NEW_SINCE_END).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadScript, plain } = require('./harness');

const ROOT = path.join(__dirname, '..', '..');

function loadClient() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const m = html.match(/\/\/ NEW_SINCE_BEGIN[\s\S]*?\/\/ NEW_SINCE_END/);
  assert.ok(m, 'index.html is missing the NEW_SINCE_BEGIN/END block');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(m[0] + '\n;globalThis.__c = { seenAt, mergeSeen, isNewSince, nextSeen };', ctx);
  return ctx.__c;
}

const T = (iso) => Date.parse(iso);

test('isNewSince: after the marker, with fs, not recurring', () => {
  const c = loadClient();
  const since = T('2026-12-05T18:00:00Z');
  assert.equal(c.isNewSince({ fs: '2026-12-06T02:00:00.000Z' }, since), true);
  assert.equal(c.isNewSince({ fs: '2026-12-05T18:00:00.000Z' }, since), false, 'equal is not new');
  assert.equal(c.isNewSince({ fs: '2026-12-04T02:00:00.000Z' }, since), false);
  assert.equal(c.isNewSince({ fs: '2026-12-06T02:00:00.000Z', rec: true }, since), false, 'recurring never new');
  assert.equal(c.isNewSince({ da: '2026-12-06' }, since), false, 'no fs (pre-v2.34) never new');
  assert.equal(c.isNewSince({ fs: 'garbage' }, since), false);
  assert.equal(c.isNewSince({ fs: '2026-12-06T02:00:00.000Z' }, null), false, 'first visit: nothing new');
});

test('mergeSeen takes the newest marker and tolerates junk', () => {
  const c = loadClient();
  assert.deepEqual(plain(c.mergeSeen({ at: 5 }, { at: 9 })), { at: 9 });
  assert.deepEqual(plain(c.mergeSeen({ at: 9 }, { at: 5 })), { at: 9 });
  assert.deepEqual(plain(c.mergeSeen(null, { at: 5 })), { at: 5 });
  assert.deepEqual(plain(c.mergeSeen({ at: 5 }, { error: { code: 401 } })), { at: 5 });
  assert.equal(c.mergeSeen(null, null), null);
  assert.equal(c.seenAt({ at: '5' }), null);
});

test('nextSeen only moves forward, to the built_at of the feed on screen', () => {
  const c = loadClient();
  const now = T('2026-12-06T03:00:00Z');
  const cur = { at: T('2026-12-05T18:00:00Z') };
  assert.deepEqual(plain(c.nextSeen(cur, '2026-12-06T02:00:00.000Z', now)), { at: T('2026-12-06T02:00:00Z') });
  assert.equal(c.nextSeen(cur, '2026-12-05T10:00:00.000Z', now), cur, 'older feed (stale cache) does not rewind');
  assert.equal(c.nextSeen(cur, null, now), cur, 'no feed rendered: no change');
  assert.equal(c.nextSeen(cur, '2027-01-01T00:00:00Z', now), cur, 'future built_at ignored');
  assert.deepEqual(plain(c.nextSeen(null, '2026-12-06T02:00:00.000Z', now)), { at: T('2026-12-06T02:00:00Z') });
});

test('updateMeta stamps fs once, tracks ls, and skips fs without a stamp', () => {
  const s = loadScript();
  const meta = { events: {} };
  s.updateMeta(meta, 'k1', { a: 1 }, '2026-12-05', '2026-12-05T10:00:00.000Z');
  assert.deepEqual(plain(meta.events.k1), { da: '2026-12-05', dm: '2026-12-05', fp: '{"a":1}', ls: '2026-12-05', fs: '2026-12-05T10:00:00.000Z' });
  s.updateMeta(meta, 'k1', { a: 2 }, '2026-12-06', '2026-12-06T10:00:00.000Z');
  assert.equal(meta.events.k1.fs, '2026-12-05T10:00:00.000Z', 'fs never moves');
  assert.equal(meta.events.k1.dm, '2026-12-06');
  assert.equal(meta.events.k1.ls, '2026-12-06');
  s.updateMeta(meta, 'k1', { a: 2 }, '2026-12-07', '2026-12-07T10:00:00.000Z');
  assert.equal(meta.events.k1.ls, '2026-12-07', 'ls advances even when unchanged');
  assert.equal(meta.events.k1.dm, '2026-12-06');
  s.updateMeta(meta, 'old', { b: 1 }, '2026-12-07', null);
  assert.equal('fs' in meta.events.old, false, 'no stamp (empty meta doc) means no fs');
});

test('fs survives the v2 feed round trip', () => {
  const s = loadScript();
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const m = html.match(/\/\/ FEED_V2_BEGIN[\s\S]*?\/\/ FEED_V2_END/);
  const ctx = {}; vm.createContext(ctx);
  vm.runInContext(m[0] + '\n;globalThis.__c = { hydrateFeedEvents };', ctx);
  const ev = { id: '1', d: '2026-12-10', v: 'Hall', a: ['A'], g: ['Rock'], s: 'foopee', fs: '2026-12-05T10:00:00.000Z' };
  const wire = JSON.parse(JSON.stringify(s.buildFeedV2_({ _meta: { built_at: 't' }, events: [ev, { ...ev, id: '2', fs: undefined }] })));
  const out = plain(ctx.__c.hydrateFeedEvents(wire));
  assert.equal(out[0].fs, '2026-12-05T10:00:00.000Z');
  assert.equal('fs' in out[1], false);
});

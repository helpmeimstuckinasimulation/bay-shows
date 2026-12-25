'use strict';
// The type chosen in the edit/add form: index.html EVENT_TYPE block, and the build
// keeping it (Code.js userEventType_, loadUserChanges, applyUserChanges, classifyEvent).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadScript, plain } = require('./harness');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const app = {};
vm.createContext(app);
vm.runInContext([
  html.match(/const OTHER_ET_TYPES = .*/)[0], "const EB_DJ_SOURCES = new Set(['ebdj']);",
  html.match(/\/\/ EVENT_TYPE_BEGIN[\s\S]*?\/\/ EVENT_TYPE_END/)[0],
  html.match(/function eventOnPage[\s\S]*?\n}/)[0],
  html.match(/const ET_LABELS = \{[\s\S]*?\n};/)[0],
  `this.api = { EVENT_TYPES, OTHER_ET_TYPES, ET_LABELS, classifyDJ, eventTypeOf,
    tabs: (e, marks) => { const x = { ...e, _isDJ: classifyDJ(e, marks) }; return ['shows', 'club', 'other'].filter(p => eventOnPage(x, p, false, OTHER_ET_TYPES)); } };`,
].join('\n'), app);
const { EVENT_TYPES, OTHER_ET_TYPES, ET_LABELS, eventTypeOf, tabs } = app.api;

const COLS = ['type', 'event_id', 'd', 'v', 'a', 't', 'tStart', 'tEnd', 'g', 'p', 'age', 'lk', 'n', 'submittedBy', 'submittedAt', 'approved', 'rebuilt'];
function server() {
  const ctx = loadScript({ now: '2026-12-22T20:00:00Z' });
  const rows = [COLS.slice()];
  const sheet = {
    getDataRange: () => ({ getValues: () => { const n = Math.max(...rows.map(r => r.length)); return rows.map(r => Array.from({ length: n }, (_, i) => r[i] ?? '')); } }),
    appendRow: r => rows.push(plain(r)),
    getRange: (r, c) => ({ setValue: v => { rows[r - 1][c - 1] = v; } }),
    getParent: () => ({ getSpreadsheetTimeZone: () => 'America/Los_Angeles' }),
  };
  ctx.DriveApp = { getFolderById: () => ({ getFilesByName: () => ({ hasNext: () => true, next: () => ({ getId: () => 'id' }) }) }) };
  ctx.SpreadsheetApp = { openById: () => ({ getSheets: () => [sheet] }), flush() {} };
  ctx.LockService = { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) };
  ctx.UrlFetchApp = { fetch: () => ({ getResponseCode: () => 200, getContentText: () => '{"email":"me@example.com"}' }) };
  ctx.ContentService = { MimeType: {}, createTextOutput: s => ({ setMimeType: () => s }) };
  ctx.isEmailAllowed = () => true;
  const post = body => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ token: 't', ...body }) } }));
  return { ctx, rows, post };
}

test('the app and the build know the same types, and each lands on one tab', () => {
  const { ctx } = server();
  for (const [id] of EVENT_TYPES) {
    assert.equal(ctx.userEventType_(id), id);
    const want = id === 'live' ? 'shows' : id === 'dj' ? 'club' : 'other';
    assert.deepEqual(plain(tabs({ id: 'x', et: id, etSet: true, s: '19hz', dj: true })), [want], id);
  }
  assert.equal(ctx.userEventType_('=1+1'), '');
  assert.deepEqual([...OTHER_ET_TYPES].sort(), plain(EVENT_TYPES.map(t => t[0]).filter(t => t !== 'live' && t !== 'dj').sort()));
  for (const t of OTHER_ET_TYPES) assert.ok(ET_LABELS[t] || t === 'other', t);
});

test('without a choice, sources are sorted as before; a later DJ/live mark still wins', () => {
  assert.deepEqual(plain(tabs({ id: 'x', et: 'live', s: '19hz' })), ['club']);
  assert.deepEqual(plain(tabs({ id: 'x', et: 'live', s: 'foopee' })), ['shows']);
  assert.deepEqual(plain(tabs({ id: 'x', et: 'dj', etSet: true }, { x: 'live' })), ['shows']);
});

test('a show only 19hz lists goes to Shows when the build marked it live (lv)', () => {
  assert.deepEqual(plain(tabs({ id: 'x', et: 'live', s: '19hz', lv: 1 })), ['shows']);
  assert.deepEqual(plain(tabs({ id: 'x', et: 'live', s: '19hz', lv: 1 }, { x: 'dj' })), ['club'], 'a hand mark wins');
  assert.deepEqual(plain(tabs({ id: 'x', et: 'dj', etSet: true, s: '19hz', lv: 1 })), ['club'], 'so does a chosen type');
});

test('the form opens on the type of the tab the show is on', () => {
  assert.equal(eventTypeOf({ et: 'live', _isDJ: true }), 'dj');
  assert.equal(eventTypeOf({ et: 'dj', _isDJ: false }), 'live');
  assert.equal(eventTypeOf({ et: 'theater' }), 'theater');
  assert.equal(eventTypeOf({}), 'live');
});

test('an edited type reaches the feed through a sheet that had no et column', () => {
  const s = server();
  s.rows.push(['edit', 'foopee-2026-12-30-x', '', '', '', '', '', '', '', '5', '', '', '', 'me', '', 'TRUE', '2026-12-20']);
  s.post({ type: 'edit', event: { event_id: 'foopee-2026-12-30-x', et: 'theater' } });
  s.post({ type: 'edit', event: { event_id: 'foopee-2026-12-30-x', n: 'later edit' } });
  assert.deepEqual(s.rows[0], [...COLS, 'et']);
  assert.equal(s.rows[2][17], 'theater');
  const { edits } = s.ctx.loadUserChanges('2026-12-22');
  const ev = { id: 'foopee-2026-12-30-x', et: 'live', dj: true };
  s.ctx.applyUserChanges([ev], edits, {});
  assert.deepEqual([ev.et, ev.etSet, ev.dj, ev.p], ['theater', true, false, '5']);
  assert.equal(plain(s.ctx.compactEventV2_(ev, null)).etSet, true, 'sent in the compact feed');
});

test('an added show keeps its type; one without a type is sorted by the build', () => {
  const s = server();
  const add = et => s.post({ type: 'add', id: `uc-add-2026-12-22-0000000${s.rows.length}`, event: { d: '2026-12-30', v: 'Some Hall', a: 'Comedy Hour', et } });
  add('dance'); add(undefined);
  const out = s.ctx.loadUserChanges('2026-12-22').adds.map(a =>
    s.ctx.classifyEvent({ ...a, _source: 'community' }, { events: {} }, {}, {}, {}, undefined));
  assert.deepEqual([out[0].et, out[0].etSet], ['dance', true]);
  assert.deepEqual([out[1].et, out[1].etSet], ['comedy', undefined]);
});

test('sold out set in the edit form reaches the feed; a later change at the source wins', () => {
  const s = server(), id = 'foopee-2026-12-30-x';   // posts are stamped 2026-12-22T20:00Z
  const build = ev => { s.ctx.applyUserChanges([ev], s.ctx.loadUserChanges('2026-12-22').edits, {}); return ev; };
  s.post({ type: 'edit', event: { event_id: id, so: 'yes' } });
  assert.deepEqual(s.rows[0], [...COLS, 'so'], 'the sheet gets the column');
  s.post({ type: 'edit', event: { event_id: id, p: '20' } });
  let ev = build({ id, so: false });
  assert.deepEqual([ev.so, ev.p, ev.sot], [true, '20', undefined], 'no sold-out time, so no alert');
  assert.equal(plain(s.ctx.compactEventV2_(ev, null)).so, true, 'sent in the compact feed');
  assert.equal(build({ id, so: false, ra: '2026-12-22T10:00:00Z' }).so, true);
  assert.equal(build({ id, so: false, ra: '2026-12-23T10:00:00Z' }).so, false, 'tickets came back after the edit');
  s.post({ type: 'edit', event: { event_id: id, so: 'no' } });
  ev = build({ id, so: true, sot: '2026-12-21T10:00:00Z' });
  assert.deepEqual([ev.so, ev.sot], [false, undefined]);
  assert.equal(build({ id, so: true, sot: '2026-12-23T10:00:00Z' }).so, true, 'sold out after the edit');
  s.post({ type: 'edit', event: { event_id: id, so: 'maybe' } });
  assert.equal(build({ id, so: true }).so, false, 'an unknown value is ignored');
});

'use strict';
// Ticket marks, DJ/live marks, own edits and cancellations synced through Drive
// (index.html MARKS block), against a fake Drive shared by several devices; plus
// the names an edit's times are sent under and how the build joins edit rows.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadScript, plain } = require('./harness');

const HTML = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const block = n => { const m = HTML.match(new RegExp(`// ${n}_BEGIN[\\s\\S]*?// ${n}_END`)); assert.ok(m, n); return m[0]; };
const TODAY = '2026-12-22', FILE = 'bay_shows_marks.json';
const K = { t: 'bay-tickets-v1', u: 'bay-unticketed-v1', dj: 'bay-dj-override-v1', times: 'bay-dj-times-v1', ov: 'bay-overrides-v1' };
const A = 'riotlist-2026-12-26-kilowatt', B = 'riotlist-2027-01-02-great-american-music-hall';

function device(drive, local = {}) {
  const ls = new Map(Object.entries(local).map(([k, v]) => [k, JSON.stringify(v)]));
  const ctx = {
    lsGet: (k, fb = null) => (ls.has(k) ? JSON.parse(ls.get(k)) : fb),
    lsSet: (k, v) => ls.set(k, JSON.stringify(v)),
    driveRead: async (_, n) => { if (drive.fail) throw new Error('drive_get_500'); if (drive.during) { const f = drive.during; drive.during = null; f(); } return drive[n] ? JSON.parse(drive[n]) : null; },
    driveWrite: async (_, n, v) => { drive[n] = JSON.stringify(v); drive.writes = (drive.writes || 0) + 1; },
    withSyncTimeout: p => p, syncRunTimeoutMs: () => 1000, todayStr: () => TODAY,
    STAR_UNSTAR_KEEP_DAYS: 400, GOOG_MARKS_FILE: FILE,
    TICKETS_KEY: K.t, UNTICKETED_KEY: K.u, DJ_OVERRIDE_KEY: K.dj, DJ_TIMES_KEY: K.times, OVERRIDES_KEY: K.ov,
  };
  ctx.loadOverrides = () => ctx.lsGet(K.ov) || { adds: [], edits: [], cancels: [] };
  vm.createContext(ctx);
  vm.runInContext(block('STARS').replace(/let _starSyncChain[\s\S]*?\n}\n/, '') + '\n' + block('MARKS') + '\n;globalThis.__m = { syncMarksWithDrive, editForSheet, joinEdits };', ctx);
  return { ls, get: k => ctx.lsGet(k), set: ctx.lsSet, sync: () => ctx.__m.syncMarksWithDrive('tok'), m: ctx.__m };
}

test('first sync: an empty phone does not wipe what only the laptop has, either order', async () => {
  const laptopData = {
    [K.t]: { [A]: 100 }, [K.dj]: { [B]: 'dj' },
    [K.ov]: { adds: [{ id: 'x', d: '2026-12-30' }], edits: [{ event_id: B, fields: { a: ['POS'] }, submittedAt: 5 }], cancels: [{ event_id: A, submittedAt: 6 }] },
  };
  for (const phoneFirst of [true, false]) {
    const drive = {}, phone = device(drive), laptop = device(drive, laptopData);
    if (phoneFirst) await phone.sync();
    await laptop.sync(); await phone.sync(); await laptop.sync();
    for (const d of [phone, laptop]) {
      assert.deepEqual(d.get(K.t), { [A]: 100 });
      assert.deepEqual(d.get(K.dj), { [B]: 'dj' });
      assert.deepEqual(d.get(K.ov).edits, [{ event_id: B, fields: { a: ['POS'] }, submittedAt: 5 }]);
      assert.deepEqual(d.get(K.ov).cancels, [{ event_id: A, submittedAt: 6 }]);
    }
    assert.equal(laptop.get(K.ov).adds.length, 1, 'shows added here stay');
    assert.deepEqual(phone.get(K.ov).adds, [], 'and are not copied: the shared sheet has them');
  }
});

test('both devices hold different marks: the first sync joins them', async () => {
  const drive = {}, phone = device(drive, { [K.t]: { [A]: 1 }, [K.dj]: { [A]: 'live' } }), laptop = device(drive, { [K.t]: { [B]: 2 }, [K.dj]: { [B]: 'dj' } });
  await phone.sync(); await laptop.sync(); await phone.sync();
  assert.deepEqual(phone.get(K.t), { [A]: 1, [B]: 2 });
  assert.deepEqual(phone.get(K.dj), { [A]: 'live', [B]: 'dj' });
  assert.deepEqual(plain(laptop.get(K.dj)), phone.get(K.dj));
});

test('a cleared ticket stays cleared; a later DJ/live choice wins; marks from before sync lose to newer', async () => {
  const drive = {}, phone = device(drive, { [K.t]: { [A]: 10 }, [K.dj]: { [A]: 'dj' } }), laptop = device(drive, { [K.t]: { [A]: 10 }, [K.dj]: { [A]: 'dj' } });
  await phone.sync(); await laptop.sync();
  phone.set(K.t, {}); phone.set(K.u, { [A]: { t: 20, d: '2026-12-26' } });
  phone.set(K.dj, { [A]: 'live' }); phone.set(K.times, { [A]: 20 });
  await phone.sync(); await laptop.sync(); await phone.sync();
  for (const d of [phone, laptop]) { assert.deepEqual(d.get(K.t), {}); assert.deepEqual(d.get(K.dj), { [A]: 'live' }); }
});

test('shows added on one device are known on the other; ones sent long ago are dropped', async () => {
  const add = d => ({ event_id: `uc-add-${d}-0a1b2c3d`, submittedAt: 7 });
  const ov = added => ({ [K.ov]: { adds: [], edits: [], cancels: [], added } });
  const drive = {}, phone = device(drive, ov([add('2026-12-01'), add('2025-06-01')])), laptop = device(drive, ov([add('2026-12-20')]));
  await phone.sync(); await laptop.sync(); await phone.sync();
  for (const d of [phone, laptop]) assert.deepEqual(d.get(K.ov).added, [add('2026-12-01'), add('2026-12-20')]);
  // A file written by an older app has no `added`: nothing is lost.
  const f = JSON.parse(drive[FILE]); delete f.added; drive[FILE] = JSON.stringify(f);
  await laptop.sync();
  assert.equal(JSON.parse(drive[FILE]).added.length, 2);
});

test('conflicting marks with no times settle on the same answer everywhere', async () => {
  const drive = {}, phone = device(drive, { [K.dj]: { [A]: 'live' } }), laptop = device(drive, { [K.dj]: { [A]: 'dj' } });
  await phone.sync(); await laptop.sync(); await phone.sync();
  assert.deepEqual(phone.get(K.dj), laptop.get(K.dj));
});

test('edits of one show from two devices are joined; past ones are dropped', async () => {
  const old = 'riotlist-2026-12-01-kilowatt';
  const drive = {}, phone = device(drive, { [K.ov]: { adds: [], cancels: [], edits: [{ event_id: A, fields: { t_show: '8pm', p: '10' }, submittedAt: 9 }, { event_id: old, fields: { p: '1' }, submittedAt: 1 }] } });
  const laptop = device(drive, { [K.ov]: { adds: [], cancels: [], edits: [{ event_id: A, fields: { a: ['X'], p: '5' }, submittedAt: 4 }] } });
  await phone.sync(); await laptop.sync(); await phone.sync();
  assert.deepEqual(phone.get(K.ov).edits, [{ event_id: A, fields: { a: ['X'], p: '10', t_show: '8pm' }, submittedAt: 9 }]);
});

test('a tap during the round trip is kept, a failed sync changes nothing, and a settled sync writes nothing', async () => {
  const drive = { [FILE]: JSON.stringify({ t: { [B]: 1 }, u: {}, dj: {}, edits: [], cancels: [] }) };
  const phone = device(drive);
  drive.during = () => phone.set(K.t, { [A]: 50 });
  await phone.sync();
  assert.deepEqual(phone.get(K.t), { [A]: 50, [B]: 1 });
  assert.deepEqual(JSON.parse(drive[FILE]).t, { [A]: 50, [B]: 1 });
  const n = drive.writes; await phone.sync(); assert.equal(drive.writes, n);
  drive.fail = true; const before = [...phone.ls];
  await assert.rejects(phone.sync()); assert.deepEqual([...phone.ls], before);
  const nobody = {}; await device(nobody).sync(); assert.equal(nobody[FILE], undefined, 'no file for someone with no marks');
});

test('edited times go to the sheet columns doPost stores', () => {
  const { m } = device({});
  assert.deepEqual(plain(m.editForSheet({ t_doors: '7pm', t_show: '8pm', te: '11pm', p: '5', lk: 'https://x', links: { ticket: 'https://x' } })),
    { p: '5', lk: 'https://x', t: '7pm', tStart: '8pm', tEnd: '11pm' });
  assert.deepEqual(plain(m.editForSheet({ a: ['X'] })), { a: ['X'] });
  assert.deepEqual(plain(m.editForSheet({ so: true, soAt: 5 })), { so: 'yes' });
  assert.deepEqual(plain(m.editForSheet({ so: false, soAt: 5 })), { so: 'no' });
});

test('build: rows editing one show are joined, then applied with their times', () => {
  const ctx = loadScript({ now: '2026-12-22T20:00:00Z' });
  const cols = ['type', 'event_id', 'd', 'v', 'a', 't', 'tStart', 'tEnd', 'g', 'p', 'age', 'lk', 'n', 'submittedBy', 'submittedAt', 'approved', 'rebuilt'];
  const row = o => cols.map(c => (o[c] === undefined ? '' : o[c]));
  const rows = [cols, row({ type: 'edit', event_id: A, a: 'X,Y', p: '5', approved: 'TRUE' }), row({ type: 'edit', event_id: A, approved: 'TRUE' }),
    row({ type: 'edit', event_id: A, t: '7pm', tStart: '8pm', tEnd: '11pm', p: '10', approved: 'TRUE' })];
  const sheet = { getDataRange: () => ({ getValues: () => rows }), getParent: () => ({ getSpreadsheetTimeZone: () => 'America/Los_Angeles' }) };
  ctx.DriveApp = { getFolderById: () => ({ getFilesByName: () => ({ hasNext: () => true, next: () => ({ getId: () => 'id' }) }) }) };
  ctx.SpreadsheetApp = { openById: () => ({ getSheets: () => [sheet] }) };
  const ch = ctx.loadUserChanges(TODAY);
  const ev = { id: A, a: ['Old'], t: '9pm' };
  ctx.applyUserChanges([ev], ch.edits, ch.cancels);
  assert.deepEqual(plain([ev.a, ev.t, ev.t_show, ev.te, ev.p]), [['X', 'Y'], '7pm', '8pm', '11pm', '10']);
});

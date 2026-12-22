'use strict';
// An added show is sent by a queue that retries, so the shared sheet must take it
// once: the app's id (index.html EDITQ newAddId) is checked by doPost / appendUserChange.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadScript, plain } = require('./harness');

const COLS = ['type', 'event_id', 'd', 'v', 'a', 't', 'tStart', 'tEnd', 'g', 'p', 'age', 'lk', 'n', 'submittedBy', 'submittedAt', 'approved', 'rebuilt'];

function server({ lock = true, broken = false } = {}) {
  const ctx = loadScript({ now: '2026-12-22T20:00:00Z' });
  const rows = [COLS.slice()], log = [];
  const sheet = {
    getDataRange: () => ({ getValues: () => rows.map(r => r.slice()) }),
    appendRow: r => { if (broken) throw new Error('sheet down'); rows.push(plain(r)); },
    getRange: (r, c) => ({ setValue: v => { rows[r - 1][c - 1] = v; } }),
    getParent: () => ({ getSpreadsheetTimeZone: () => 'America/Los_Angeles' }),
  };
  ctx.DriveApp = { getFolderById: () => ({ getFilesByName: () => ({ hasNext: () => true, next: () => ({ getId: () => 'id' }) }) }) };
  ctx.SpreadsheetApp = { openById: () => ({ getSheets: () => [sheet] }), flush: () => log.push('flush') };
  ctx.LockService = { getScriptLock: () => ({ tryLock: () => { log.push('lock'); return lock; }, releaseLock: () => log.push('release') }) };
  ctx.UrlFetchApp = { fetch: () => ({ getResponseCode: () => 200, getContentText: () => '{"email":"Me@example.com"}' }) };
  ctx.ContentService = { MimeType: {}, createTextOutput: s => ({ setMimeType: () => s }) };
  ctx.isEmailAllowed = () => true;
  const post = body => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ token: 't', ...body }) } }));
  return { ctx, rows, log, post };
}
const ID = 'uc-add-2026-12-22-0a1b2c3d';
const show = { d: '2026-12-30', v: 'Kilowatt', a: 'X, Y', t: '20:00', tEnd: '23:00' };

test('the same add sent twice makes one row, under the id the app chose', () => {
  const s = server();
  assert.equal(s.post({ type: 'add', id: ID, event: show }).id, ID);
  const again = s.post({ type: 'add', id: ID, event: show });
  assert.deepEqual([again.ok, again.duplicate, again.id], [true, true, ID]);
  assert.equal(s.rows.length, 2);
  assert.deepEqual(s.log, ['lock', 'flush', 'release', 'lock', 'release'], 'written out before the lock is let go');
  const add = s.ctx.loadUserChanges('2026-12-22').adds[0];
  assert.deepEqual([add._communityId, add.tEnd], [ID, '23:00']);
});

test('different ids are different shows, even with the same details', () => {
  const s = server();
  s.post({ type: 'add', id: ID, event: show });
  s.post({ type: 'add', id: 'uc-add-2026-12-22-ffffffff', event: show });
  assert.equal(s.rows.length, 3);
});

test('an app without ids (older version) or with a malformed one gets a server id', () => {
  for (const id of [undefined, 'riotlist-2026-12-30-kilowatt', ID + '=1+1', { a: 1 }]) {
    const s2 = server();
    assert.equal(s2.post({ type: 'add', id, event: show }).id, 'uc-add-2026-12-22-00000000');
  }
});

test('edits and cancellations of an added show still add rows', () => {
  const s = server();
  s.post({ type: 'add', id: ID, event: show });
  s.post({ type: 'edit', event: { event_id: ID, v: 'Bottom of the Hill' } });
  s.post({ type: 'edit', event: { event_id: ID, p: '10' } });
  s.post({ type: 'cancel', event: { event_id: ID } });
  assert.deepEqual(s.rows.slice(1).map(r => r[0]), ['add', 'edit', 'edit', 'cancel']);
});

test('no lock: the show is still added; a sheet error releases the lock', () => {
  const s = server({ lock: false });
  s.post({ type: 'add', id: ID, event: show });
  assert.equal(s.rows.length, 2);
  assert.ok(!s.log.includes('release'));
  const b = server({ broken: true });
  assert.equal(b.post({ type: 'add', id: ID, event: show }).ok, false);
  assert.ok(b.log.includes('release'));
});

test('ids the app makes are the shape the server takes', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
  const ctx = { crypto: require('node:crypto').webcrypto };
  vm.createContext(ctx);
  vm.runInContext(html.match(/function newAddId[\s\S]*?\n}/)[0], ctx);
  const s = server(), id = ctx.newAddId('2026-12-22');
  assert.equal(s.post({ type: 'add', id, event: show }).id, id);
  assert.notEqual(ctx.newAddId('2026-12-22'), id);
});

'use strict';
// Sync status (index.html v19.38): a device that can't sync says so on the
// Drive icon, and local changes stay pending until a sync carries them.
// Regression for "starred / muted on the computer, never reached the phone":
// the computer had no working sign-in and the app showed nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const m = html.match(/\/\/ SYNC_STATUS_BEGIN[\s\S]*?\/\/ SYNC_STATUS_END/);
assert.ok(m, 'index.html is missing the SYNC_STATUS_BEGIN/END block');
const ctx = {};
vm.createContext(ctx);
vm.runInContext(m[0] + '\nthis.api = { syncPendingAdd, syncPendingClear, syncPendingCount, syncProblemFor, syncIconTitle, SYNC_KINDS, syncPullDue, SYNC_RETRY_MS };', ctx);
const { syncPendingAdd, syncPendingClear, syncPendingCount, syncProblemFor, syncIconTitle, syncPullDue, SYNC_RETRY_MS } = ctx.api;
const plain = o => JSON.parse(JSON.stringify(o));

test('a change made during a sync stays pending', () => {
  let p = syncPendingAdd({}, 'stars', 1000);
  p = syncPendingAdd(p, 'follows', 1500);
  assert.equal(syncPendingCount(p), 2);
  // Sync of stars started at 1200 carried the 1000 change.
  p = syncPendingClear(p, 'stars', 1200);
  assert.deepEqual(plain(p), { follows: 1500 });
  // Sync of follows started at 1400, before the 1500 change: still pending.
  p = syncPendingClear(p, 'follows', 1400);
  assert.deepEqual(plain(p), { follows: 1500 });
  p = syncPendingClear(p, 'follows', 1600);
  assert.equal(syncPendingCount(p), 0);
});

test('pending helpers do not change their input', () => {
  const p = { stars: 5 };
  syncPendingAdd(p, 'hidden', 9);
  syncPendingClear(p, 'stars', 10);
  assert.deepEqual(p, { stars: 5 });
  assert.equal(syncPendingCount(null), 0);
});

test('no token and no session = signed out', () => {
  assert.equal(syncProblemFor(null, null).kind, 'signin');
  assert.equal(syncProblemFor(null, { access_token: 'x', expires_at: 1 }).kind, 'signin');
  assert.equal(syncProblemFor(new Error('reauth_required'), { session: 's' }).kind, 'signin');
});

test('no token but a session = sign-in server unreachable, not signed out', () => {
  const p = syncProblemFor(null, { session: 's' });
  assert.equal(p.kind, 'offline');
  assert.match(p.msg, /sign-in server/);
});

test('Drive errors', () => {
  assert.equal(syncProblemFor(new Error('drive_write_403'), { session: 's' }).kind, 'signin');
  assert.equal(syncProblemFor(new Error('drive_read_401'), { session: 's' }).kind, 'signin');
  const p = syncProblemFor(new Error('drive_write_500'), { session: 's' });
  assert.equal(p.kind, 'drive');
  assert.match(p.msg, /write_500/);
  assert.equal(syncProblemFor(new TypeError('Failed to fetch'), { session: 's' }).kind, 'offline');
  assert.match(syncProblemFor(new Error('edit_send_failed'), { session: 's' }).msg, /show changes/);
});

test('icon title', () => {
  assert.match(syncIconTitle('a@b.c', null, 0), /^Synced as a@b\.c/);
  const t = syncIconTitle('a@b.c', { kind: 'signin', msg: 'Signed out on this device' }, 2);
  assert.match(t, /^Not syncing: Signed out on this device/);
  assert.match(t, /aren't on your other devices yet/);
  assert.match(t, /sign in again/);
  assert.match(syncIconTitle('a@b.c', { kind: 'offline', msg: 'x' }, 0), /try again$/);
  assert.doesNotMatch(syncIconTitle('a@b.c', { kind: 'offline', msg: 'x' }, 0), /other devices/);
});

test('App wires the status into every sync and the Drive icon', () => {
  for (const k of ["trackedSync('stars'", "trackedSync('follows'", "trackedSync('hidden'"]) assert.ok(html.includes(k), k);
  for (const k of ["notePending('stars')", "notePending('follows')", "notePending('hidden')"]) assert.ok(html.includes(k), k);
  assert.ok(html.includes('syncIconTitle(driveUser.email, syncProblem'), 'Drive icon title uses syncIconTitle');
  assert.ok(html.includes("window.addEventListener('online', retryPending)"), 'retries when back online');
  assert.ok(html.includes("setInterval(tick, SYNC_RETRY_MS)"), 'pulls on an interval while open');
  assert.ok(html.includes("window.addEventListener('focus', onFocus)"), 'pulls on window focus');
});

test('open windows pull every 5 minutes; focus pulls only after a minute', () => {
  assert.equal(SYNC_RETRY_MS, 5 * 60 * 1000);
  assert.equal(syncPullDue(1000, 1000 + 59999, 60000), false);
  assert.equal(syncPullDue(1000, 1000 + 60000, 60000), true);
  assert.equal(syncPullDue(NaN, 5, 60000), true);
});

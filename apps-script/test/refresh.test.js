'use strict';
// index.html v19.77: when the next build is due and when the app looks for it
// (REFRESH block).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadScript, plain } = require('./harness');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const ctx = vm.createContext({ Intl });
vm.runInContext(html.match(/\/\/ REFRESH_BEGIN[\s\S]*?\/\/ REFRESH_END/)[0] +
  '\n;globalThis.x = { BUILD_HOURS_FALLBACK, BUILD_SLOT_MS, buildHoursOf, buildSlots, updateState, updateLabel, checkDue };', ctx);
const { BUILD_HOURS_FALLBACK, BUILD_SLOT_MS, buildHoursOf, buildSlots, updateState, updateLabel, checkDue } = ctx.x;
const H = BUILD_HOURS_FALLBACK;
const pt = (s) => Date.parse('2026-12-23T' + s + ':00-08:00');
const iso = (s) => new Date(pt(s)).toISOString();
const MIN = 60000;

test('the app and the build agree on the schedule', () => {
  const s = loadScript();
  assert.deepEqual(plain(H), plain(s.BUILD_HOURS_DEFAULT));
  assert.equal(BUILD_SLOT_MS, s.BUILD_SCHEDULE_MINUTE * MIN);
  assert.deepEqual(plain(s.buildHoursForFeed_()), plain(H));
  assert.deepEqual(plain(loadScript({ scriptProperties: { BUILD_HOURS: '6,18' } }).buildHoursForFeed_()), [6, 18]);
  assert.deepEqual(plain(loadScript({ scriptProperties: { BUILD_HOURS: 'off' } }).buildHoursForFeed_()), []);
});

test('hours come from the feed; an older feed uses the default', () => {
  assert.deepEqual(plain(buildHoursOf({ build_hours: [6] })), [6]);
  assert.equal(buildHoursOf({}), H);
  assert.equal(buildHoursOf(null), H);
});

test('up to date: shows the next slot, and nothing to check', () => {
  const st = updateState(iso('11:44'), pt('12:53'), H);
  assert.deepEqual(plain(st), { next: pt('14:45'), due: false, late: false });
  assert.equal(checkDue(st, 1e9, false), false);
});

test('after the last build of the day, the next is tomorrow morning', () => {
  assert.equal(updateState(iso('20:43'), pt('22:00'), H).next, pt('04:45') + 24 * 60 * MIN);
});

test('due from the slot until the build arrives, checked every 2 minutes', () => {
  const st = updateState(iso('11:44'), pt('14:41'), H);
  assert.equal(st.due, true);
  assert.equal(updateLabel(st), 'update due now');
  assert.equal(checkDue(st, 1 * MIN, false), false);
  assert.equal(checkDue(st, 2 * MIN, false), true);
  assert.equal(checkDue(st, 2 * MIN, true), false, 'slower when the edge copy cannot be read');
  assert.equal(updateState(iso('14:43'), pt('14:44'), H).due, false);
});

test('a build that ran early counts for its slot, before and after the slot', () => {
  for (const now of ['14:30', '14:50']) {
    assert.deepEqual(plain(updateState(iso('14:28'), pt(now), H)), { next: pt('17:45'), due: false, late: false });
  }
});

test('a skipped build: shows the next one and keeps looking, less often', () => {
  const st = updateState(iso('11:44'), pt('15:30'), H);
  assert.deepEqual(plain(st), { next: pt('17:45'), due: false, late: true });
  assert.equal(checkDue(st, 10 * MIN, false), false);
  assert.equal(checkDue(st, 15 * MIN, false), true);
});

test('no schedule: no time shown, no checks', () => {
  const st = updateState(iso('11:44'), pt('15:30'), []);
  assert.equal(updateLabel(st), '');
  assert.equal(checkDue(st, 1e9, false), false);
});

test('slots follow Pacific time through both clock changes', () => {
  const at = (s) => Date.parse(s);
  assert.equal(buildSlots(at('2026-11-01T03:00:00-08:00'), H).next, at('2026-11-01T04:40:00-08:00'));
  assert.equal(buildSlots(at('2026-10-31T23:00:00-07:00'), H).next, at('2026-11-01T04:40:00-08:00'));
  assert.equal(buildSlots(at('2027-03-13T23:00:00-08:00'), H).next, at('2027-03-14T04:40:00-07:00'));
});

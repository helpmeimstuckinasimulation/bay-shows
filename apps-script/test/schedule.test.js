'use strict';
// Build schedule + trigger runtime budget (Schedule.js, Code.js v2.62).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadScript, plain } = require('./harness');

test('BUILD_HOURS parsing: default, off, cleanup', () => {
  const s = loadScript();
  assert.deepEqual(plain(s.parseBuildHours_(null)), [4, 8, 11, 14, 17, 20]);
  assert.deepEqual(plain(s.parseBuildHours_('  ')), [4, 8, 11, 14, 17, 20]);
  assert.equal(s.parseBuildHours_('OFF'), null);
  assert.deepEqual(plain(s.parseBuildHours_('17, 4,4 x 25 9')), [4, 9, 17]);
  assert.deepEqual(plain(s.parseBuildHours_('nonsense')), [4, 8, 11, 14, 17, 20], 'unusable = default, never zero builds');
});

test('default schedule: at least one build outside push quiet hours, one before 6 AM for the digest', () => {
  const s = loadScript();
  const hours = plain(s.parseBuildHours_(null));
  assert.ok(hours.some((h) => !s.pushQuiet_(null, h)), 'push alerts need a build outside 22-8');
  assert.ok(hours[0] < 6);
});

test('triggered vs editor runs', () => {
  const s = loadScript();
  assert.equal(s.isTriggeredRun_({ triggerUid: '123', authMode: 'FULL' }), true);
  assert.equal(s.isTriggeredRun_(undefined), false);
  assert.equal(s.isTriggeredRun_([]), false);
});

test('runtime fold: per day, keeps 8 days', () => {
  const s = loadScript();
  let st = null;
  for (let i = 1; i <= 10; i++) st = s.runtimeFold_(st, '2026-12-' + String(i).padStart(2, '0'), 'build', 60000);
  st = s.runtimeFold_(st, '2026-12-10', 'build', 120000.4);
  st = s.runtimeFold_(st, '2026-12-10', 'backfill', 330000);
  st = s.runtimeFold_(st, '2026-12-10', 'skip', 0);
  st = plain(st);
  assert.equal(Object.keys(st.d).length, 8);
  assert.ok(!st.d['2026-12-02']);
  assert.deepEqual(st.d['2026-12-10'], { b: 2, bm: 180000, f: 1, fm: 330000, s: 1 });
});

test('budget: never skips the first build of the day, skips past the budget', () => {
  const s = loadScript();
  const day = '2026-12-21';
  assert.equal(s.runtimeShouldSkip_({ d: {} }, day, 75), false);
  // Backfill alone past budget (no build yet today): still build once.
  assert.equal(s.runtimeShouldSkip_({ d: { [day]: { b: 0, bm: 0, f: 6, fm: 80 * 60000 } } }, day, 75), false);
  assert.equal(s.runtimeShouldSkip_({ d: { [day]: { b: 3, bm: 10 * 60000, f: 4, fm: 24 * 60000 } } }, day, 75), false);
  assert.equal(s.runtimeShouldSkip_({ d: { [day]: { b: 5, bm: 45 * 60000, f: 5, fm: 30 * 60000 } } }, day, 75), true);
});

test('buildOverBudget_: only triggered runs are skipped, and the skip is counted', () => {
  const day = '2026-12-21';
  const s = loadScript({ now: '2026-12-21T22:00:00Z', scriptProperties: {
    TRIGGER_RUNTIME: JSON.stringify({ d: { [day]: { b: 5, bm: 50 * 60000, f: 5, fm: 30 * 60000, s: 0 } } }) } });
  assert.equal(s.buildOverBudget_(undefined), false, 'editor run always builds');
  assert.equal(s.buildOverBudget_({ triggerUid: 'x' }), true);
  assert.equal(JSON.parse(s.PropertiesService.getScriptProperties().getProperty('TRIGGER_RUNTIME')).d[day].s, 1);
  const s2 = loadScript({ now: '2026-12-21T22:00:00Z', scriptProperties: { RUNTIME_BUDGET_MIN: '120',
    TRIGGER_RUNTIME: JSON.stringify({ d: { [day]: { b: 5, bm: 50 * 60000, f: 5, fm: 30 * 60000 } } }) } });
  assert.equal(s2.buildOverBudget_({ triggerUid: 'x' }), false, 'RUNTIME_BUDGET_MIN raises it');
});

test('weekly summary line', () => {
  const s = loadScript();
  const st = { d: {
    '2026-12-20': { b: 6, bm: 6 * 120000, f: 6, fm: 6 * 300000, s: 0 },
    '2026-12-21': { b: 6, bm: 6 * 180000, f: 6, fm: 6 * 330000, s: 1 },
    '2026-12-22': { b: 1, bm: 999999999, f: 0, fm: 0, s: 0 },   // today: left out
  } };
  assert.equal(s.runtimeSummary_(st, '2026-12-22'),
    'Trigger runtime: up to 51 of 90 min a day; builds average 2.5 min; 1 build(s) skipped to stay under budget.');
  assert.equal(s.runtimeSummary_({ d: {} }, '2026-12-22'), null);
});

test('schedule plan', () => {
  const s = loadScript();
  const H = [4, 8, 11, 14, 17, 20];
  assert.equal(s.buildSchedulePlan_(null, '', 1, 3).action, 'off');
  assert.equal(s.buildSchedulePlan_(H, '', 1, 3).action, 'install', 'first run replaces the hand-made trigger');
  assert.equal(s.buildSchedulePlan_(H, '4,8,11,14,17,20', 6, 3).action, 'none');
  assert.equal(s.buildSchedulePlan_(H, '4,8,11,14,17,20', 5, 3).action, 'install', 'a deleted trigger comes back');
  assert.equal(s.buildSchedulePlan_([4, 12], '4,8,11,14,17,20', 6, 3).action, 'install', 'BUILD_HOURS changed');
  assert.equal(s.buildSchedulePlan_(H, '', 0, 15).action, 'too-many');
});

test('ensureBuildSchedule_ replaces build clock triggers and leaves others', () => {
  const s = loadScript();
  const made = [], deleted = [];
  const trig = (fn, type) => ({ getHandlerFunction: () => fn, getEventType: () => type });
  const existing = [trig('buildBayShows', 'CLOCK'), trig('backfillMusicBrainz', 'CLOCK'), trig('weeklySourceHealth', 'CLOCK')];
  const chain = (fn) => { const t = { fn }; const c = {
    timeBased: () => c, atHour: (h) => { t.h = h; return c; }, nearMinute: (m) => { t.m = m; return c; },
    everyDays: (n) => { t.n = n; return c; }, inTimezone: (z) => { t.z = z; return c; }, create: () => { made.push(t); return t; } }; return c; };
  s.ScriptApp = { EventType: { CLOCK: 'CLOCK' }, getProjectTriggers: () => existing,
    deleteTrigger: (t) => deleted.push(t.getHandlerFunction()), newTrigger: chain };
  assert.equal(s.ensureBuildSchedule_(), 'install');
  assert.deepEqual(deleted, ['buildBayShows']);
  assert.deepEqual(made.map((t) => t.h), [4, 8, 11, 14, 17, 20]);
  assert.ok(made.every((t) => t.fn === 'buildBayShows' && t.m === 40 && t.n === 1 && t.z === 'America/Los_Angeles'));
  assert.equal(s.PropertiesService.getScriptProperties().getProperty('BUILD_SCHEDULE'), '4,8,11,14,17,20');
  s.ScriptApp.getProjectTriggers = () => { throw new Error('boom'); };
  assert.equal(s.ensureBuildSchedule_(), 'error', 'never throws into the build');
});

test('removeRetiredTriggers_ deletes triggers of removed functions only (v2.103)', () => {
  const s = loadScript();
  const deleted = [];
  const trig = (fn) => ({ getHandlerFunction: () => fn });
  s.ScriptApp = { deleteTrigger: (t) => deleted.push(t.getHandlerFunction()),
    getProjectTriggers: () => ['buildBayShows', '_enrichmentReminderDailyCheck', 'extractVenueGaps', 'enrichmentReminder', 'weeklySourceHealth'].map(trig) };
  assert.equal(s.removeRetiredTriggers_(), 2);
  assert.deepEqual(deleted, ['_enrichmentReminderDailyCheck', 'enrichmentReminder']);
  for (const fn of s.RETIRED_TRIGGER_FNS) assert.equal(typeof s[fn], 'undefined', fn + ' is still in the code');
  s.ScriptApp.getProjectTriggers = () => { throw new Error('boom'); };
  assert.equal(s.removeRetiredTriggers_(), 0, 'never throws into the build');
});

test('buildBayShows wraps the run: budget check first, runtime + schedule after, even on abort', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'Code.js'), 'utf8');
  const i = code.indexOf('function buildBayShows(e) {');
  const body = code.slice(i, code.indexOf('function buildBayShowsRun_()'));
  assert.ok(i > 0);
  assert.ok(body.indexOf('buildOverBudget_(e)') < body.indexOf('buildBayShowsRun_()'));
  assert.match(body, /finally \{[\s\S]*recordTriggerRuntime_\('build'[\s\S]*removeRetiredTriggers_\(\)[\s\S]*ensureBuildSchedule_\(\)/);
  assert.match(code, /function backfillMusicBrainz\(e\) \{[\s\S]{0,200}finally \{ if \(isTriggeredRun_\(e\)\) recordTriggerRuntime_\('backfill'/);
});

'use strict';
// Weekly source health email (WeeklyHealth.js, Code.js v2.43): per-day folding,
// seeding from Health.js history, the 4-week report and its flags, the mail,
// and the trigger entry point with stubbed Mail/ScriptApp.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript, plain } = require('./harness');

const healthy = { rl: 880, hz: 410, yoshis: 60, paramount: 6, tm: 570, sg: 150, eb: 240, eventim: 210, dice: 85,
  kuumbwa: 70, rancho: 29, dunord: 51, moes: 40, guild: 38, sweetwater: 76, ashkenaz: 25, ivyroom: 63, total: 2400 };
const TODAY = '2026-12-28';   // a Monday

// 28 days of history ending yesterday; f(daysAgo) -> counts override.
function history(s, f) {
  let st = { d: {} };
  for (let i = 28; i >= 1; i--) {
    const day = s.trendDayAdd_(TODAY, -i);
    st = s.trendsFold_(st, day, Object.assign({}, healthy, f ? f(i) : {}), { nocoord: 100, dupes: 3 });
  }
  return st;
}
const flags = (rep) => Object.fromEntries(plain(rep.sources).filter((r) => r.flag).map((r) => [r.key, r.flag]));

test('fold keeps the day\'s highest count, counts runs and edge failures, drops old days', () => {
  const s = loadScript();
  let st = s.trendsFold_(null, '2026-12-01', { ...healthy, dice: 80, edge: 1 }, { nocoord: 5, dupes: null });
  st = s.trendsFold_(st, '2026-12-01', { ...healthy, dice: 0, tm: null, edge: 0 }, { nocoord: 4 });
  const e = plain(st.d['2026-12-01']);
  assert.equal(e.r, 2);
  assert.equal(e.c.dice, 80);          // one bad run doesn't drag the day down
  assert.equal(e.c.tm, 570);           // disabled run leaves the earlier count
  assert.equal(e.ef, 1);
  assert.deepEqual(e.x, { nocoord: 4 });
  assert.equal(e.c.edge, undefined);
  st = s.trendsFold_(st, '2026-12-30', healthy, null);
  assert.deepEqual(Object.keys(st.d), ['2026-12-30']);   // 29-day window
});

test('seed from build health history groups runs by Pacific day', () => {
  const s = loadScript();
  const st = s.trendsSeed_([
    { at: '2026-12-06T07:30:00Z', counts: healthy },    // Dec 5, 11:30 PM Pacific
    { at: '2026-12-06T09:00:00Z', counts: healthy },    // Dec 6, 1 AM Pacific
    { at: 'junk', counts: healthy }, null,
  ]);
  assert.deepEqual(Object.keys(st.d).sort(), ['2026-12-05', '2026-12-06']);
});

test('steady month: no flags, all-steady subject', () => {
  const s = loadScript();
  const rep = s.weeklyHealthReport_(history(s), TODAY);
  assert.deepEqual(flags(rep), {});
  assert.equal(rep.buildDays, 7);
  assert.equal(rep.from, '2026-12-21');
  assert.equal(rep.to, '2026-12-27');
  const m = s.weeklyHealthMail_(rep);
  assert.equal(m.subject, 'Bay Shows weekly: all sources steady');
  assert.match(m.body, /The List \(foopee\): 880 → 880 → 880 → 880 \(usual 880, ±0%\)/);
  assert.match(m.body, /Shows with no map location: 100/);
  assert.doesNotMatch(m.body, /history so far/);
});

test('down, up, sliding, missing; small sources need a real change', () => {
  const s = loadScript();
  const st = history(s, (i) => {
    const w = Math.floor((i - 1) / 7);              // 0 = last week ... 3
    return {
      dice: i <= 7 ? 50 : 85,                       // down 41%
      sg: i <= 7 ? 300 : 150,                       // up 100%
      eb: [190, 210, 225, 240][w],                  // slow slide, never under 75%
      paramount: i <= 7 ? 4 : 6,                    // -33% but only 2 shows
      yoshis: i <= 7 ? 0 : 60,
      tm: i <= 7 ? null : 570,                      // key removed
    };
  });
  const rep = s.weeklyHealthReport_(st, TODAY);
  assert.deepEqual(flags(rep), { dice: 'down', sg: 'up', eb: 'sliding', yoshis: 'down', tm: 'missing' });
  const m = s.weeklyHealthMail_(rep);
  assert.match(m.subject, /^Bay Shows weekly: Ticketmaster no data this week, DICE down 41%, Yoshi's down 100%, \+2 more$/);
  assert.match(m.body, /! Eventbrite: 240 → 225 → 210 → 190 .*sliding 4 weeks/);
  assert.match(m.htmlBody, /<td[^>]*>DICE<\/td>/);
});

test('missing build days and edge failures are reported', () => {
  const s = loadScript();
  const st = history(s);
  delete st.d['2026-12-23']; delete st.d['2026-12-24'];   // Wed, Thu
  st.d['2026-12-26'].ef = 2;
  const rep = s.weeklyHealthReport_(st, TODAY);
  assert.deepEqual(plain(rep.noBuildDays), ['2026-12-23', '2026-12-24']);
  const m = s.weeklyHealthMail_(rep);
  assert.match(m.subject, /no build on Wed, Thu/);
  assert.match(m.subject, /edge push failed 2x/);
  assert.match(m.body, /Builds: 5 runs on 5 of 7 days \(none Wed, Thu\)/);
});

test('first weeks: no baseline yet, says how much history there is', () => {
  const s = loadScript();
  let st = { d: {} };
  for (let i = 3; i >= 1; i--) st = s.trendsFold_(st, s.trendDayAdd_(TODAY, -i), healthy, null);
  const rep = s.weeklyHealthReport_(st, TODAY);
  assert.equal(new Set(plain(rep.sources).map((r) => r.flag)).size, 1);
  assert.equal(rep.sources[0].flag, 'new');
  const m = s.weeklyHealthMail_(rep);
  assert.match(m.subject, /no build on Mon, Tue, Wed, Thu/);
  assert.match(m.body, /Only 3 days of history so far/);
});

test('trigger entry point: sends once a day, honors the off switch', () => {
  const sent = [];
  const st = { d: { '2026-12-27': { r: 1, c: healthy } } };
  const s = loadScript({ now: '2026-12-28T16:00:00Z', scriptProperties: { SOURCE_TRENDS: JSON.stringify(st), ALERT_EMAIL: 'me@example.com' } });
  s.MailApp = { sendEmail: (m) => sent.push(m) };
  s.weeklySourceHealth();
  s.weeklySourceHealth();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'me@example.com');
  assert.equal(JSON.parse(s.PropertiesService.getScriptProperties().getProperty('SOURCE_TRENDS')).sent, '2026-12-28');

  const off = loadScript({ now: '2026-12-28T16:00:00Z', scriptProperties: { WEEKLY_HEALTH_OFF: '1', ALERT_EMAIL: 'me@example.com' } });
  off.MailApp = { sendEmail: () => { throw new Error('should not send'); } };
  off.weeklySourceHealth();
});

test('build hook records counts and installs the Monday trigger once; never throws', () => {
  const made = [];
  const s = loadScript({ now: '2026-12-28T16:00:00Z', scriptProperties: {} });
  const builder = { timeBased: () => builder, onWeekDay: (d) => { made.push(d); return builder; }, atHour: () => builder, inTimezone: () => builder, create: () => {} };
  const triggers = [];
  s.ScriptApp = { getProjectTriggers: () => triggers, newTrigger: (fn) => { triggers.push({ getHandlerFunction: () => fn }); return builder; }, WeekDay: { MONDAY: 'MONDAY' } };
  s.recordSourceTrends_({ ...healthy, edge: 1 }, { nocoord: 7, dupes: 2 });
  s.recordSourceTrends_({ ...healthy, edge: 1 }, { nocoord: 7, dupes: 2 });
  assert.deepEqual(made, ['MONDAY']);
  const st = JSON.parse(s.PropertiesService.getScriptProperties().getProperty('SOURCE_TRENDS'));
  assert.equal(st.d['2026-12-28'].r, 2);
  s.ScriptApp = { getProjectTriggers: () => { throw new Error('boom'); } };
  s.recordSourceTrends_(healthy, null);   // logs, doesn't throw
  assert.ok(s.logs.some((l) => /record failed/.test(l)));
});

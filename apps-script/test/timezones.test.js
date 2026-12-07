'use strict';
// Time zone and DST checks (v2.42 audit, after PR 32's Yoshi's bug).
// The suite runs twice in CI, TZ=UTC and TZ=America/Los_Angeles. Apps Script
// itself runs in America/Los_Angeles (appsscript.json). Each test here either
// pins the zone it is about or asserts something that must hold in any zone.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript, plain, formatDate } = require('./harness');

const LA = 'America/Los_Angeles';
const RUNTIME_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

// 'YYYY-MM-DD' + n days, by calendar (no clock involved).
function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
const dow = (iso) => new Date(iso + 'T12:00:00Z').getUTCDay();

// ── API query windows ────────────────────────────────────────────────────────
for (const now of ['2026-12-07T20:30:00-08:00', '2026-07-04T17:30:00-07:00', '2026-03-08T23:30:00-07:00']) {
  test(`apiWindowStartUtc_ is midnight today in the runtime zone (${now})`, () => {
    const s = loadScript({ now });
    const iso = s.apiWindowStartUtc_();
    assert.match(iso, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    const today = s.formatLocalDate(new s.Date());
    assert.equal(formatDate(new Date(iso), RUNTIME_TZ, 'yyyy-MM-dd HH:mm'), today + ' 00:00');
    // The evening build must not start the window after tonight's shows.
    assert.ok(Date.parse(iso) <= Date.parse(now));
  });
}

test('apiWindowStartUtc_ in Pacific: 08:00Z in winter, 07:00Z in summer', { skip: RUNTIME_TZ !== LA && 'runs in the TZ=America/Los_Angeles pass' }, () => {
  assert.equal(loadScript({ now: '2026-12-07T20:30:00-08:00' }).apiWindowStartUtc_(), '2026-12-07T08:00:00Z');
  assert.equal(loadScript({ now: '2026-07-04T17:30:00-07:00' }).apiWindowStartUtc_(), '2026-07-04T07:00:00Z');
});

// ── Source parsers take the venue's wall-clock date, never the UTC one ──────
// A 9pm Pacific show is 05:00Z the next day. Each API carries both; the date
// must be the local one in every runtime zone.
test('TM / EB / SG / DICE / Eventim: late shows keep their local date', () => {
  const s = loadScript({ now: '2026-12-01T12:00:00-08:00' });
  const vc = { name: 'Test Hall', maps: '', city: 'Oakland', source: 't' };

  const tm = s.tmParseEvent({ dates: { start: { localDate: '2026-12-07', localTime: '21:00:00', dateTime: '2026-12-08T05:00:00Z' } }, name: 'Band' }, vc);
  assert.deepEqual([tm.date, tm.meta], ['2026-12-07', '9pm']);

  const eb = s.ebParseEvent({ start: { local: '2026-12-07T21:30:00', utc: '2026-12-08T05:30:00Z' }, name: { text: 'Band' }, venue: { name: 'Test Hall', address: {} } },
    { name_hint: 'Test Hall', source: 't' }, 'search');
  assert.deepEqual([eb.date, eb.meta], ['2026-12-07', '9:30pm']);

  const sg = s.sgParseEvent({ datetime_local: '2026-12-07T23:00:00', datetime_utc: '2026-12-08T07:00:00', performers: [{ name: 'Band' }] }, vc);
  assert.equal(sg.date, '2026-12-07');

  const dice = s.diceParseEvent({ dates: { event_start_date: '2026-12-07T23:30:00-08:00' }, name: 'Band' }, vc, '2026-12-01');
  assert.deepEqual([dice.date, dice.meta], ['2026-12-07', '11:30pm']);

  const ev = s.eventimParseEvent(
    { startDate: '2026-12-07T22:00:00-08:00', name: 'Band' },
    { categories: [{ name: 'Music' }], name: 'Band' },
    { venue_name: 'Test Hall', maps: '' });
  if (ev) assert.equal(ev.date, '2026-12-07');
});

// ── Community adds: sheet cells are read in the sheet's zone ────────────────
test('sheetCellDate_ / sheetCellTime_ read in the sheet zone, whatever the runtime zone', () => {
  const s = loadScript({ now: '2026-12-07T12:00:00-08:00' });
  // What Sheets hands back for a DATE cell "2026-06-16" in a Pacific sheet: midnight PDT.
  const dateCell = new s.Date(Date.UTC(2026, 5, 16, 7, 0, 0));
  assert.equal(s.sheetCellDate_(dateCell, LA), '2026-06-16');
  // A sheet in another zone: midnight Eastern is still the evening before in
  // Pacific, which local getters would have reported.
  assert.equal(s.sheetCellDate_(new s.Date(Date.UTC(2026, 5, 16, 4, 0, 0)), 'America/New_York'), '2026-06-16');
  // TIME cell 7:30 PM: 1899-12-30 19:30 in the sheet zone (PST then, -08:00).
  const timeCell = new s.Date(Date.UTC(1899, 11, 31, 3, 30, 0));
  assert.equal(s.sheetCellTime_(timeCell, LA), '7:30pm');
  assert.equal(s.sheetCellTime_(new s.Date(Date.UTC(1899, 11, 30, 20, 0, 0)), LA), '12pm');
  // Text cells pass through.
  assert.equal(s.sheetCellDate_('2026-06-16', LA), '2026-06-16');
  assert.equal(s.sheetCellTime_(' 8pm ', LA), '8pm');
  assert.equal(s.sheetCellTime_('', LA), '');
});

// ── Day math across DST changes (2026: Mar 8 and Nov 1) ─────────────────────
for (const now of ['2026-03-08T23:30:00-07:00', '2026-03-08T01:30:00-08:00', '2026-11-01T00:30:00-07:00', '2026-11-01T23:30:00-08:00']) {
  test(`offsetDate steps whole calendar days across DST (${now})`, () => {
    const s = loadScript({ now });
    const today = s.formatLocalDate(new s.Date());
    for (const n of [-30, -7, -1, 0, 1, 7, 30]) assert.equal(s.offsetDate(n), addDays(today, n), 'offset ' + n);
  });
}

test('expandRecurring: weekly / first / last across both 2026 DST changes', () => {
  const run = (today, pattern) => {
    const s = loadScript({ now: today + 'T12:00:00Z' });
    return plain(s.expandRecurring({ events: { k: { title: 'x', _recurPattern: pattern } } }, today)).map((e) => e.date);
  };
  // One date per week it matches, 8 weeks ahead, all on the right weekday.
  const sundays = run('2026-03-02', { dow: 0, ordinal: null });
  assert.deepEqual(sundays, ['2026-03-08', '2026-03-15', '2026-03-22', '2026-03-29', '2026-04-05', '2026-04-12', '2026-04-19', '2026-04-26']);
  const fall = run('2026-10-26', { dow: 0, ordinal: null });
  assert.deepEqual(fall.slice(0, 3), ['2026-11-01', '2026-11-08', '2026-11-15']);
  assert.deepEqual(run('2026-02-26', { dow: 6, ordinal: 1 }), ['2026-03-07', '2026-04-04']);
  assert.deepEqual(run('2026-10-26', { dow: 6, ordinal: 1 }), ['2026-11-07', '2026-12-05']);
  assert.deepEqual(run('2026-03-02', { dow: 5, ordinal: -1 }), ['2026-03-27', '2026-04-24']);
  assert.deepEqual(run('2026-10-26', { dow: 5, ordinal: -1 }), ['2026-10-30', '2026-11-27']);
  sundays.concat(fall).forEach((d) => assert.equal(dow(d), 0, d));
});

test("Yoshi's run fill is contiguous across DST changes", () => {
  const s = loadScript({ now: '2026-10-01T12:00:00-07:00' });
  assert.deepEqual(plain(s.yoshisFillRange_('2026-10-30', '2026-11-03', 10)),
    ['2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02', '2026-11-03']);
  assert.deepEqual(plain(s.yoshisFillRange_('2026-03-06', '2026-03-09', 10)),
    ['2026-03-06', '2026-03-07', '2026-03-08', '2026-03-09']);
});

// ── 19hz and The List: dates without years, built from local parts ──────────
test('parseHzDate: no shift, and Dec -> Jan rollover', () => {
  const s = loadScript({ now: '2026-12-20T22:00:00-08:00' });   // 06:00Z Dec 21
  assert.equal(s.parseHzDate('Sun: Dec 27th'), '2026-12-27');
  assert.equal(s.parseHzDate('Sat: Jan 2nd'), '2027-01-02');
  assert.equal(s.parseHzDate('Mon: Dec 21st'), '2026-12-21');
});

test('The List year rollover at 11pm Dec 31 Pacific (already Jan 1 in UTC)', { skip: RUNTIME_TZ !== LA && 'runs in the TZ=America/Los_Angeles pass' }, () => {
  const s = loadScript({ now: '2026-12-31T23:00:00-08:00' });
  const html = '<ul><li>Thu Dec 31<ul><li><a href="by-club.1.html#x">Bottom of the Hill, S.F.</a> Band A 9pm</ul>' +
    '<li>Fri Jan 1<ul><li><a href="by-club.2.html#y">Bottom of the Hill, S.F.</a> Band B 9pm</ul></ul>';
  assert.deepEqual(plain(s.parseFoopeeByDate(html)).map((e) => e.date), ['2026-12-31', '2027-01-01']);
});

// ── Digest "today" is Pacific, whatever the runtime zone ────────────────────
test('followDigestToday_ is the Pacific date at 9pm Pacific (05:00Z next day)', () => {
  const s = loadScript({ now: '2026-12-08T05:00:00Z' });
  assert.equal(s.followDigestToday_(), '2026-12-07');
  assert.equal(s.followDigestDayLabel_('2026-03-08'), 'Sun Mar 8');
  assert.equal(s.followDigestDayLabel_('2026-11-01'), 'Sun Nov 1');
});

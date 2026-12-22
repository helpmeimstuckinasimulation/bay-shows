// Yoshi's parser (src/Yoshis.js) against pages saved from yoshis.com on
// 2026-12-07 (fixtures/yoshis-*.html, trimmed by hand; not in capture.sh, since
// the assertions below name specific shows).
//   node --test apps-script/test/yoshis.test.js
// Runs in Pacific time like the Apps Script project: the v2.40 bug (runs shifted
// a day early) only showed up in a time zone behind UTC, so CI (UTC) never saw it.
'use strict';
process.env.TZ = 'America/Los_Angeles';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadScript, plain } = require('./harness');

const FX = path.join(__dirname, 'fixtures');
const read = (f) => fs.readFileSync(path.join(FX, f), 'utf8');
const NOW = '2026-12-07T10:00:00-08:00';
const script = () => loadScript({ now: NOW });
const DETAIL = (slug, kind) => 'https://yoshis.com/events/' + (kind || 'buy-tickets') + '/' + slug + '/detail';

function byDate(events) {
  return events.map((e) => e.date + ' ' + e.bands.join(' / ') + (e.meta ? ' | ' + e.meta : ''));
}

test('time zone is Pacific for this file', () => {
  assert.equal(new Date('2026-12-08').getDate(), 7, 'TZ not applied: the regression test would pass vacuously');
});

test('calendar: runs start on their first night and keep their last (fallback, no detail pages)', () => {
  const ev = plain(script().parseYoshis(read('yoshis-calendar.html')));
  const dates = (name) => ev.filter((e) => e.bands[0] === name).map((e) => e.date);
  assert.deepEqual(dates('Spanish Harlem Orchestra'), ['2026-12-08', '2026-12-09']);
  assert.deepEqual(dates('Con Funk Shun'), ['2026-12-11', '2026-12-12', '2026-12-13']);
  assert.deepEqual(dates('Boney James Live'), ['2026-12-29', '2026-12-30', '2026-12-31']);
  assert.deepEqual(dates('The Sergio Mendes Band'), ['2027-05-01', '2027-05-02']);
  // Longer than a week: first night only until the detail page fills it in.
  assert.deepEqual(dates('Tower Of Power Residency'), ['2027-01-15']);
  // Single nights unchanged.
  assert.deepEqual(dates('The James Hunter Six'), ['2026-12-07']);
  assert.deepEqual(dates('David Benoit'), ['2026-12-10']);
});

test('calendar: the Dec 7 "two acts at 7:30" pair is gone', () => {
  const ev = plain(script().parseYoshis(read('yoshis-calendar.html')));
  assert.deepEqual(ev.filter((e) => e.date === '2026-12-07').map((e) => e.bands[0]), ['The James Hunter Six']);
});

test('calendar: only runs carry _yoshisRun', () => {
  const ev = plain(script().parseYoshis(read('yoshis-calendar.html')));
  ev.forEach((e) => {
    const run = ['Spanish Harlem Orchestra', 'Con Funk Shun', 'Boney James Live', 'Tower Of Power Residency',
      'The Sergio Mendes Band'].includes(e.bands[0]);
    assert.equal(!!e._yoshisRun, run, e.bands[0]);
  });
  assert.equal(ev.find((e) => e.bands[0] === 'Con Funk Shun')._yoshisRun, DETAIL('con-funk-shun-30', 'sold-out'));
});

test('calendar: "Artist: Show Name" keeps the artist, "X Presents: Artist" keeps the artist', () => {
  const s = script();
  assert.deepEqual(plain(s.yoshisBands_('THE SERGIO MENDES BAND: THE LEGACY LIVES')), ['The Sergio Mendes Band']);
  assert.deepEqual(plain(s.yoshisBands_('NZURI SOUL: CHRISTMAS IN EGYPT IV - THE GIFT')), ['Nzuri Soul']);
  assert.deepEqual(plain(s.yoshisBands_('MUSIC MONDAY PRESENTS: SANG SIS!')), ['Sang Sis!']);
  assert.deepEqual(plain(s.yoshisBands_('DJ QUIK WITH BAND')), ['Dj Quik']);
  assert.deepEqual(plain(s.yoshisBands_('SPANISH HARLEM ORCHESTRA')), ['Spanish Harlem Orchestra']);
});

test('calendar: "show ticket not included" add-ons are skipped', () => {
  const ev = plain(script().parseYoshis(read('yoshis-calendar.html')));
  const dec22 = ev.filter((e) => e.date === '2026-12-22').map((e) => e.bands.join(' / '));
  assert.deepEqual(dec22, ['Mindi Abair Christmas Show']);
});

test('detail: one entry per night, first set time, sold out only if every set is', () => {
  const s = script();
  assert.deepEqual(plain(s.parseYoshisDetail(read('yoshis-detail-con-funk-shun-30.html'))), [
    { date: '2026-12-11', time: '8:00pm', so: false, price: '$54 - $99', lk: 'https://www.etix.com/ticket/p/97204735/con-funk-shun-fri121126-oakland-yoshis' },
    { date: '2026-12-12', time: '7:30pm', so: false, price: '$59 - $99', lk: 'https://www.etix.com/ticket/p/74086042/con-funk-shun-sat121226-oakland-yoshis' },
    { date: '2026-12-13', time: '7:00pm', so: false, price: '$49 - $99', lk: 'https://www.etix.com/ticket/p/88918158/con-funk-shun-sun121326-oakland-yoshis' },
  ]);
  const sho = plain(s.parseYoshisDetail(read('yoshis-detail-spanish-harlem-orchestra-4.html')));
  assert.deepEqual(sho.map((n) => [n.date, n.time, n.so]), [['2026-12-08', '7:30pm', true], ['2026-12-09', '7:30pm', false]]);
  assert.deepEqual(plain(s.parseYoshisDetail('')), []);
  assert.deepEqual(plain(s.parseYoshisDetail('<html>changed markup</html>')), []);
});

test('expand: runs take their real nights; missing detail pages keep the fallback', () => {
  const s = script();
  const cal = s.parseYoshis(read('yoshis-calendar.html'));
  const pages = {};
  pages[DETAIL('con-funk-shun-30', 'sold-out')] = read('yoshis-detail-con-funk-shun-30.html');
  pages[DETAIL('spanish-harlem-orchestra-4', 'sold-out')] = read('yoshis-detail-spanish-harlem-orchestra-4.html');
  pages[DETAIL('tower-of-power-residency-12')] = read('yoshis-detail-tower-of-power-residency-12.html');
  const ev = plain(s.expandYoshisRuns_(cal, pages));

  const tower = ev.filter((e) => e.bands[0] === 'Tower Of Power Residency');
  assert.deepEqual(tower.map((e) => e.date + ' ' + e.meta),
    ['2027-01-15 8:00pm · $129 - $199', '2027-01-16 8:00pm · $129 - $199', '2027-01-17 7:30pm · $119 - $199', '2027-02-07 7:30pm · $119 - $199']);

  const sho = ev.filter((e) => e.bands[0] === 'Spanish Harlem Orchestra');
  assert.deepEqual(sho.map((e) => [e.date, e.so, e.meta]),
    [['2026-12-08', true, '7:30pm · Sold Out'], ['2026-12-09', false, '7:30pm · $39 - $79']]);
  assert.equal(sho[1].lk, 'https://www.etix.com/ticket/p/55281935/spanish-harlem-orchestra-wed12926-oakland-yoshis');

  const cfs = ev.filter((e) => e.bands[0] === 'Con Funk Shun');
  assert.deepEqual(cfs.map((e) => e.date), ['2026-12-11', '2026-12-12', '2026-12-13']);
  assert.ok(cfs.every((e) => e.so === false && !/sold out/i.test(e.meta)), 'late sets still have tickets');

  // No page for Boney James: fallback range stays as parsed.
  assert.deepEqual(ev.filter((e) => e.bands[0] === 'Boney James Live').map((e) => e.date),
    ['2026-12-29', '2026-12-30', '2026-12-31']);
  // Single nights untouched and order kept.
  assert.equal(ev[0].bands[0], 'The James Hunter Six');
  assert.equal(new Set(ev.map((e) => e.date + e.bands[0])).size, ev.length, 'no duplicate nights');
});

test('sold-out flag reaches the feed field via ticketRawSoldOut_', () => {
  const s = script();
  const pages = {};
  pages[DETAIL('spanish-harlem-orchestra-4', 'sold-out')] = read('yoshis-detail-spanish-harlem-orchestra-4.html');
  const ev = s.expandYoshisRuns_(s.parseYoshis(read('yoshis-calendar.html')), pages)
    .filter((e) => e.bands[0] === 'Spanish Harlem Orchestra');
  assert.deepEqual(plain(ev.map((e) => s.ticketRawSoldOut_(e))), [true, false]);
});

test('date helpers are time-zone proof', () => {
  const s = script();
  assert.equal(s.yoshisAddDays_('2026-12-31', 1), '2027-01-01');
  assert.equal(s.yoshisAddDays_('2027-03-13', 1), '2027-03-14'); // DST start
  assert.deepEqual(plain(s.yoshisFillRange_('2026-12-30', '2027-01-02', 7)), ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  assert.equal(s.yoshisFillRange_('2027-01-15', '2027-02-07', 7), null);
  assert.equal(s.yoshisFillRange_('2027-01-02', '2027-01-01', 7), null);
});

test('calendar snapshot', () => {
  const ev = plain(script().parseYoshis(read('yoshis-calendar.html')));
  assert.deepEqual(byDate(ev), [
    '2026-12-07 The James Hunter Six / Special Guest Oscar Ladell | 7:30pm · $39 - $84',
    '2026-12-08 Spanish Harlem Orchestra | 7:30pm · Sold Out',
    '2026-12-09 Spanish Harlem Orchestra | 7:30pm · Sold Out',
    '2026-12-10 David Benoit | 7:30pm · $49 - $89',
    '2026-12-11 Con Funk Shun | 8:00pm · Sold Out',
    '2026-12-12 Con Funk Shun | 8:00pm · Sold Out',
    '2026-12-13 Con Funk Shun | 8:00pm · Sold Out',
    '2026-12-22 Mindi Abair Christmas Show | 7:30pm · Sold Out',
    '2026-12-29 Boney James Live | 7:30pm · $89 - $149',
    '2026-12-30 Boney James Live | 7:30pm · $89 - $149',
    '2026-12-31 Boney James Live | 7:30pm · $89 - $149',
    '2027-01-15 Tower Of Power Residency | 8:00pm · $129 - $199',
    '2027-05-01 The Sergio Mendes Band | 7:30pm · $49 - $89',
    '2027-05-02 The Sergio Mendes Band | 7:30pm · $49 - $89',
  ]);
});

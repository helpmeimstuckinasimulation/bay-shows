// Runs the real parsers from src/ against saved pages in fixtures/.
//   node --test apps-script/test/*.test.js                      check
//   UPDATE_SNAPSHOTS=1 node --test apps-script/test/*.test.js   accept current output
// Two kinds of check per fixture:
//   - invariants (min event count, ISO dates, venue + bands present): catch a
//     parser that silently returns nothing or garbage.
//   - snapshot (fixtures/<name>.expected.json): catch any change in output from a
//     code change. Intentional changes: rerun with UPDATE_SNAPSHOTS=1 and commit.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadScript, plain } = require('./harness');

const FX = path.join(__dirname, 'fixtures');
const manifestPath = path.join(FX, 'manifest.json');
const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : null;
const UPDATE = !!process.env.UPDATE_SNAPSHOTS;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

// Fresh script per test, with the clock frozen at capture time so "today",
// year rollover and past-date filtering match the day the pages were saved.
function script() { return loadScript({ now: manifest.captured_at }); }
function read(f) { return fs.readFileSync(path.join(FX, f), 'utf8'); }

function checkSnapshot(name, value) {
  const file = path.join(FX, name + '.expected.json');
  const json = JSON.stringify(value, null, 1) + '\n';
  if (UPDATE || !fs.existsSync(file)) { fs.writeFileSync(file, json); return; }
  assert.deepEqual(JSON.parse(JSON.stringify(value)), JSON.parse(fs.readFileSync(file, 'utf8')),
    name + ': parser output changed. If intended, rerun with UPDATE_SNAPSHOTS=1 and commit the .expected.json.');
}

// 19hz rows carry "Artists @ Venue" in title (split later by parse19hzTitle), so
// they're checked for a title instead of venue + bands.
function checkEvents(label, events, min, hz) {
  assert.ok(Array.isArray(events), label + ': not an array');
  assert.ok(events.length >= min, `${label}: ${events.length} events, expected at least ${min}`);
  events.forEach((e, i) => {
    assert.match(e.date, ISO, `${label}[${i}] date`);
    if (hz) { assert.ok(e.title && e.title.trim(), `${label}[${i}] missing title`); return; }
    assert.ok(e.venue && String(e.venue).trim(), `${label}[${i}] missing venue`);
    assert.ok(Array.isArray(e.bands) && e.bands.length && e.bands.every(Boolean), `${label}[${i}] bands`);
  });
}

const fixtures = [
  { file: 'foopee-by-date-0.html', min: 40, run: (s, html) => s.parseFoopeeByDate(html) },
  { file: 'foopee-by-date-1.html', min: 40, run: (s, html) => s.parseFoopeeByDate(html) },
  { file: '19hz.html', min: 50, hz: true, run: (s, html) => s.parse19hz(html).oneOff,
    extra: (s, html) => assert.ok(Array.isArray(s.parse19hz(html).recurring)) },
  { file: 'paramount.html', min: 1, run: (s, html) => s.parseParamount(html) },
  { file: 'dice-halcyon-sf-mabv.html', min: 1, run: (s, html) => diceRun(s, html, 'halcyon-sf-mabv') },
  // Crybaby often has nothing on sale; it covers the "past events only" page shape, so 0 is fine.
  { file: 'dice-crybaby-mxo7v.html', min: 0, run: (s, html) => diceRun(s, html, 'crybaby-mxo7v') },
];

function diceRun(s, html, slug) {
  const vc = s.__exports.DICE_VENUES.find((v) => v.slug === slug);
  assert.ok(vc, 'DICE_VENUES no longer has ' + slug);
  return s.parseDiceVenueHtml(html, vc, s.formatLocalDate(new s.Date()));
}

for (const fx of fixtures) {
  const have = manifest && fs.existsSync(path.join(FX, fx.file));
  test(fx.file, { skip: have ? false : 'fixture not captured yet (run capture-fixtures workflow)' }, () => {
    const s = script(), html = read(fx.file);
    const events = fx.run(s, html);
    checkEvents(fx.file, events, fx.min, fx.hz);
    if (fx.extra) fx.extra(s, html);
    checkSnapshot(fx.file.replace(/\.html$/, ''), events);
  });
}

// Synthetic case that needs no capture: The List's markup and year rollover.
test('foopee: inline markup, double-encoded &, December->January rollover', () => {
  const s = loadScript({ now: '2026-12-20T12:00:00-08:00' });
  const html = '<ul><li>Sat Dec 27<ul><li><a href="by-club.1.html#x">924 Gilman St., Berkeley</a> ' +
    '<a href="by-band.0.html#a">Band A</a>, <a href="by-band.0.html#b">Salt &amp;amp; Pepper</a> a/a $10 8pm #</ul>' +
    '<li>Fri Jan 2<ul><li><a href="by-club.2.html#y">Bottom of the Hill, S.F.</a> Plain Band, Other Band 21+ $15 9pm</ul></ul>';
  const ev = plain(s.parseFoopeeByDate(html));
  assert.equal(ev.length, 2);
  assert.deepEqual([ev[0].date, ev[0].venue, ev[0]._city, ev[0].bands, ev[0].meta],
    ['2026-12-27', '924 Gilman St.', 'Berkeley', ['Band A', 'Salt & Pepper'], 'a/a $10 8pm']);
  assert.deepEqual([ev[1].date, ev[1]._city, ev[1].bands, ev[1].meta],
    ['2027-01-02', 'San Francisco', ['Plain Band', 'Other Band'], '21+ $15 9pm']);
});

test('cityToRegion: known, unknown and blank cities', () => {
  const s = loadScript();
  const r = (c) => s.cityToRegion(c);
  assert.equal(r('San Francisco'), 'SF');
  assert.equal(r('Oakland Hills'), 'East Bay');
  assert.equal(r('Monte Rio'), 'North Bay');
  assert.equal(r('Atwater'), 'Central Valley');
  assert.equal(r('Olympic Valley'), 'Out of Area');
  assert.equal(r(''), 'SF');
  assert.ok(plain(s.validRegions()).includes('Out of Area'));
});

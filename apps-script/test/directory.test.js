'use strict';
// Browse artists / venues (index.html v19.41): the DIRECTORY block on top of
// the FOLLOW block it uses for name keys and follow status.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const block = name => {
  const m = html.match(new RegExp(`// ${name}_BEGIN[\\s\\S]*?// ${name}_END`));
  assert.ok(m, `index.html is missing the ${name}_BEGIN/END block`);
  return m[0];
};
const ctx = {};
vm.createContext(ctx);
vm.runInContext(block('FOLLOW') + '\n' + block('DIRECTORY') +
  '\n;globalThis.__d = { directoryRows, filterDirectory, sortDirectory, directoryEndDate, followKey };', ctx);
const D = ctx.__d;
const plain = o => JSON.parse(JSON.stringify(o));
const TODAY = '2026-12-11';
const EVENTS = [
  { d: '2026-12-10', a: ['Old Band'], v: 'The Chapel', r: 'SF', g: 'Rock' },
  { d: '2026-12-11', a: ['Mondo Band', 'Opener'], v: 'The Chapel', r: 'SF', city: 'San Francisco', g: 'Rock' },
  { d: '2026-12-12', a: ['mondo band'], v: 'Chapel', r: 'SF', city: 'San Francisco', g: 'Rock' },
  { d: '2026-12-20', a: ['Mondo Band'], v: 'Fox Theater', r: 'East Bay', city: 'Oakland', g: 'Rock' },
  { d: '2027-01-30', a: ['Mondo Band', 'Mondo Band'], v: 'Fox Theater', r: 'East Bay', city: 'Oakland', g: 'Electronic' },
  { d: '2026-12-13', a: 'Solo Act', v: 'Monarch - Upstairs Lounge', r: 'SF', city: 'San Francisco', g: 'Electronic' },
];
const rows = (kind, o) => plain(D.directoryRows(EVENTS, kind, { today: TODAY, ...(o || {}) }));
const byKey = rs => Object.fromEntries(rs.map(r => [r.key, r]));

test('artists: grouped by follow key, past shows skipped, each show counted once', () => {
  const r = byKey(rows('a'));
  assert.equal(r['old band'], undefined, 'yesterday is not upcoming');
  assert.equal(r['mondo band'].n, 4, 'case variants group; a duplicate billing counts once');
  assert.equal(r['mondo band'].name, 'Mondo Band', 'most-used spelling');
  assert.equal(r['mondo band'].next, '2026-12-11');
  assert.equal(r['mondo band'].r, 'East Bay', '2 SF, 2 East Bay: a tie goes to the first alphabetically');
  assert.equal(r['mondo band'].regionCount, 2);
  assert.equal(r['solo act'].n, 1, 'a plain string artist works');
});

test('venues: "The" folds into one row with the most-used spelling and city', () => {
  const r = byKey(rows('v'));
  assert.equal(r.chapel.n, 2);
  assert.equal(r.chapel.name, 'Chapel', 'one each: a tie goes to the first alphabetically');
  assert.equal(r['fox theater'].city, 'Oakland');
});

test('filters: date window, regions, genre, tab', () => {
  assert.equal(D.directoryEndDate(TODAY, 7), '2026-12-17');
  assert.equal(D.directoryEndDate('2026-12-30', 7), '2027-01-05');
  assert.equal(D.directoryEndDate(TODAY, 0), '');
  assert.equal(byKey(rows('a', { to: D.directoryEndDate(TODAY, 7) }))['mondo band'].n, 2);
  assert.equal(byKey(rows('a', { regions: ['East Bay'] }))['mondo band'].n, 2);
  assert.equal(byKey(rows('a', { regions: ['East Bay'] }))['opener'], undefined);
  assert.equal(byKey(rows('a', { genre: 'Electronic', genreOf: e => e.g }))['mondo band'].n, 1);
  assert.equal(byKey(rows('a', { pageOk: e => e.v !== 'Fox Theater' }))['mondo band'].n, 2);
  assert.equal(byKey(rows('a', { isPast: e => e.d === TODAY }))['opener'], undefined, 'ended shows drop');
});

test('status: own record, matches through another name, follow wins', () => {
  const follows = {
    [D.followKey('a', 'Mondo Band')]: { s: 'm', t: 1, n: 'Mondo Band' },
    [D.followKey('v', 'Monarch')]: { s: 'f', t: 1, n: 'Monarch' },
    [D.followKey('a', 'Opener')]: { s: '', t: 1, n: 'Opener' },
  };
  const a = byKey(rows('a', { follows }));
  assert.equal(a['mondo band'].s, 'm');
  assert.equal(a['mondo band'].eff, 'm');
  assert.equal(a['mondo band'].via, null);
  assert.equal(a.opener.s, '', 'a cleared record is no status');
  const v = byKey(rows('v', { follows }));
  assert.equal(v['monarch upstairs lounge'].s, '', 'the room has no record of its own');
  assert.deepEqual(v['monarch upstairs lounge'].via, { s: 'f', key: 'monarch' });
  assert.equal(v['monarch upstairs lounge'].eff, 'f');
  // Muted row whose billing also contains a followed name: follow wins, like show matching.
  const both = { [D.followKey('a', 'Mondo Band Live')]: { s: 'm', t: 2, n: 'x' }, [D.followKey('a', 'Mondo Band')]: { s: 'f', t: 1, n: 'y' } };
  const r = byKey(plain(D.directoryRows([{ d: TODAY, a: ['Mondo Band Live'] }], 'a', { today: TODAY, follows: both })));
  assert.equal(r['mondo band live'].s, 'm');
  assert.equal(r['mondo band live'].eff, 'f');
});

test('filterDirectory: status and name words', () => {
  const follows = { [D.followKey('a', 'Mondo Band')]: { s: 'm', t: 1, n: 'Mondo Band' } };
  const rs = D.directoryRows(EVENTS, 'a', { today: TODAY, follows });
  assert.deepEqual(plain(D.filterDirectory(rs, 'm', '')).map(r => r.key), ['mondo band']);
  assert.deepEqual(plain(D.filterDirectory(rs, 'none', '')).map(r => r.key).sort(), ['opener', 'solo act']);
  assert.equal(D.filterDirectory(rs, 'f', '').length, 0);
  assert.deepEqual(plain(D.filterDirectory(rs, 'all', 'mon')).map(r => r.key), ['mondo band'], 'word prefixes');
  assert.deepEqual(plain(D.filterDirectory(rs, 'all', 'act sol')).map(r => r.key), ['solo act'], 'any order');
  assert.equal(D.filterDirectory(rs, 'all', 'ondo').length, 0, 'not mid-word');
});

test('sortDirectory: most shows then A-Z, or A-Z ignoring "the"', () => {
  const rs = [{ key: 'beths', n: 2 }, { key: 'abc', n: 2 }, { key: 'zed', n: 9 }];
  assert.deepEqual(D.sortDirectory(rs, 'count').map(r => r.key), ['zed', 'abc', 'beths']);
  assert.deepEqual(D.sortDirectory(rs, 'name').map(r => r.key), ['abc', 'beths', 'zed']);
  assert.equal(rs[0].key, 'beths', 'input untouched');
});

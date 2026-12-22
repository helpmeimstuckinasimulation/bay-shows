'use strict';
// "Only shows with" filter: followed artists, followed venues, suggested artists
// (index.html PICKS block, v19.69).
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
vm.runInContext(['FOLLOW', 'DIRECTORY', 'LISTEN', 'PICKS'].map(block).join('\n') + `
;globalThis.__p = { setFollow, buildFollowIndex, followMatch, directoryRows, picksOf, togglePick, migratePicks, suggestedArtists, pickMatch };`, ctx);
const P = ctx.__p;
const plain = o => JSON.parse(JSON.stringify(o));

const ev = (a, v = 'The Chapel') => ({ a: [].concat(a), v, d: '2026-12-30', r: 'sf', city: 'San Francisco' });
const follows = [['a', 'Low'], ['v', 'Bottom of the Hill']].reduce((st, [k, n]) => P.setFollow(st, k, n, 'f', 1000), {});
const events = [ev(['Opener', 'Low']), ev('Nobody', 'Bottom of the Hill'), ev(['Support', 'Codeine']), ev('Beths'), ev('Stranger')];
const hist = { lb: { user: 'u', at: 1, all: [['The Beths', 40]], recent: [], since: 2026 } };
const similar = { names: ['Low'], sim: { codeine: [[0], []] } };
const suggest = (f = follows, h = hist) => P.suggestedArtists(h, similar, n => n.toLowerCase(), P.directoryRows(events, 'a', { today: '2026-12-22' }), () => ({}), f, {});
const shown = (picks, f = follows) => {
  const idx = P.buildFollowIndex(f), s = suggest(f);
  return events.filter(e => P.pickMatch(e, picks, P.followMatch(e, idx, new Map()), s)).map(e => e.a[e.a.length - 1]);
};

test('each choice alone, and any mix passes a show that has one of them', () => {
  assert.deepEqual(shown(['fa']), ['Low']);
  assert.deepEqual(shown(['fv']), ['Nobody']);
  assert.deepEqual(shown(['sg']), ['Codeine', 'Beths']);
  assert.deepEqual(shown(['fa', 'sg']), ['Low', 'Codeine', 'Beths']);
});

test('a suggested show says why; a followed one does not need to', () => {
  const s = suggest(), none = P.followMatch(events[2], P.buildFollowIndex({}), new Map());
  assert.deepEqual(plain(P.pickMatch(events[2], ['fa', 'sg'], none, s)), { why: { name: 'Codeine', why: 'because you follow Low' } });
  assert.match(P.pickMatch(events[3], ['sg'], null, s).why.why, /40 plays/);
  assert.deepEqual(plain(P.pickMatch(events[0], ['fa', 'sg'], P.followMatch(events[0], P.buildFollowIndex(follows), new Map()), s)), { why: null });
});

test('a dismissed artist, or one set to not following, is not suggested', () => {
  assert.deepEqual(shown(['sg'], P.setFollow(follows, 'a', 'Codeine', '', 2000)), ['Beths']);
  assert.deepEqual(shown(['sg'], P.setFollow(follows, 'a', 'Beths', 'm', 2000)), ['Codeine']);
});

test('suggestions still loading, or nothing to go on, match nothing and do not throw', () => {
  assert.equal(P.pickMatch(events[2], ['sg'], null, null), null);
  assert.equal(P.suggestedArtists({ email: '' }, null, n => n, [], () => undefined, {}, {}).size, 0);
});

test('the old "Following only" setting becomes artists + venues, once', () => {
  const m = plain(P.migratePicks({ followingOnly: true, picks: ['sg'], freeOnly: true }));
  assert.deepEqual(m, { followingOnly: false, picks: ['fa', 'fv', 'sg'], freeOnly: true });
  assert.deepEqual(plain(P.migratePicks({ followingOnly: false, picks: [] })), { followingOnly: false, picks: [] });
  assert.deepEqual(plain(P.picksOf({ picks: ['sg', 'zz', 'fa'] })), ['fa', 'sg']);
  assert.deepEqual(plain(P.picksOf({})), []);
  assert.deepEqual(plain(P.togglePick(['fa'], 'fa')), []);
});

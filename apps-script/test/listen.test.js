'use strict';
// Follow suggestions from listening history (index.html v19.50): the LISTEN
// block, on top of the FOLLOW and DIRECTORY blocks it uses.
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
vm.runInContext(['FOLLOW', 'DIRECTORY', 'LISTEN'].map(block).join('\n') + `
;globalThis.__l = { followKey, setFollow, directoryRows, listenArtists, listenSuggestions, sortListenSoonest, listenWhy,
  listenHistoryFor, listenStale, fetchLastfmHistory, fetchSpotifyHistory, listenResultFromHash, LISTEN_MAX_AGE_MS };`, ctx);
const L = ctx.__l;
const plain = o => JSON.parse(JSON.stringify(o));

const TODAY = '2026-12-21';
const ID = c => c.repeat(22);
const MBID = 'a74b1b7f-71a5-4011-9441-d0b5e4122711';
const ev = (a, d = '2026-12-30') => ({ a: [].concat(a), d, v: 'The Chapel', r: 'sf', city: 'San Francisco' });
const suggest = (hist, events, links = {}, follows = {}) =>
  plain(L.listenSuggestions(hist, L.directoryRows(events, 'a', { today: TODAY }), n => links[n], follows));
const lf = (all, year = []) => ({ lf: { user: 'u', at: 1, all, year } });
const names = list => list.map(a => a.name);

test('artists you play split into playing here and no shows yet, most played first', () => {
  const r = suggest(lf([['The Beths', 40], ['Low', 400], ['Sigur Rós', 90]]),
    [ev('Beths'), ev('Low', '2027-01-04'), ev('Low', '2027-01-05'), ev('Somebody Else')]);
  assert.deepEqual(names(r.soon), ['Low', 'Beths']);
  assert.equal(r.soon[0].n, 2);
  assert.equal(r.soon[0].next, '2027-01-04');
  assert.deepEqual(names(r.later), ['Sigur Rós']);
  assert.deepEqual(names(plain(L.sortListenSoonest(r.soon))), ['Beths', 'Low']);
});

test('recent plays outrank old ones', () => {
  const r = suggest(lf([['Old Favorite', 500], ['New Favorite', 200]], [['New Favorite', 200]]), [ev('Old Favorite'), ev('New Favorite')]);
  assert.deepEqual(names(r.soon), ['New Favorite', 'Old Favorite']);
});

test('one or two plays is not a suggestion, unless Spotify also vouches for it', () => {
  const hist = { ...lf([['Once', 1], ['Twice', 2], ['Thrice', 3]]), sp: { at: 1, following: [[ID('a'), 'Twice']] } };
  const r = suggest(hist, [ev('Once'), ev('Twice'), ev('Thrice')]);
  assert.deepEqual(names(r.soon).sort(), ['Thrice', 'Twice']);
  assert.deepEqual(r.later, [], 'an artist with a listed show never falls into the other tab');
});

test('any follow record keeps an artist out: following, not following, or dismissed', () => {
  const hist = lf([['A One', 50], ['B Two', 50], ['C Three', 50], ['D Four', 50]]);
  let st = {};
  for (const [n, s] of [['A One', 'f'], ['B Two', 'm'], ['C Three', '']]) st = L.setFollow(st, 'a', n, s, 1000);
  assert.deepEqual(names(suggest(hist, [ev('A One'), ev('B Two'), ev('C Three'), ev('D Four')], {}, st).soon), ['D Four']);
  assert.deepEqual(names(suggest(hist, [], {}, st).later), ['D Four']);
});

test('Spotify and MusicBrainz ids match across spellings', () => {
  const links = { 'Too Short': { spotify: 'https://open.spotify.com/artist/' + ID('s') }, 'Prince Tribute': {}, 'Mould, Bob': { musicbrainz: 'https://musicbrainz.org/artist/' + MBID } };
  const hist = { lf: { all: [['Bob Mould', 80, MBID]], year: [] }, sp: { short: [[ID('s'), 'Too $hort']], following: [], saved: [] } };
  const r = suggest(hist, [ev('Too Short'), ev('Mould, Bob'), ev('Prince Tribute')], links);
  const by = Object.fromEntries(r.soon.map(a => [a.name, a.as]));
  assert.deepEqual(by, { 'Too Short': 'Too $hort', 'Mould, Bob': 'Bob Mould' });
});

test('same name, different Spotify artist is not a match', () => {
  const hist = { sp: { short: [[ID('x'), 'Kuru']], following: [], saved: [] } };
  const other = { Kuru: { spotify: 'https://open.spotify.com/artist/' + ID('y') } };
  assert.deepEqual(suggest(hist, [ev('Kuru')], other).soon, []);
  assert.deepEqual(names(suggest(hist, [ev('Kuru')], {}).soon), ['Kuru'], 'no id on the listing: the name is all there is');
  assert.deepEqual(names(suggest(lf([['Kuru', 30]]), [ev('Kuru')], other).soon), ['Kuru'], 'no id from Last.fm either');
});

test('guest credits and placeholders are skipped', () => {
  assert.deepEqual(plain(L.listenArtists(lf([['Drake feat. Rihanna', 9], ['Various Artists', 9], ['[unknown]', 9], ['Feature', 9]]))).map(a => a.name), ['Feature']);
});

test('sources add up on one artist, and the reason says so', () => {
  const hist = { ...lf([['Low', 1412]], [['Low', 38]]), sp: { short: [[ID('a'), 'Low']], long: [[ID('b'), 'Else'], [ID('a'), 'Low']], following: [[ID('a'), 'Low']], saved: [[ID('a'), 'Low'], [ID('a'), 'Low']] } };
  const a = plain(L.listenArtists(hist)).find(x => x.key === 'low');
  assert.equal(L.listenWhy(a), '1,412 plays, 38 this past year · Spotify top artist this month · followed on Spotify · 2 saved songs');
  assert.equal(L.listenWhy({ plays: 5, year: 5 }), '5 plays this past year');
  assert.deepEqual(a.ids, [ID('a')]);
});

test('a history saved under another Google account is ignored; a day-old one is stale', () => {
  const h = { email: 'a@example.com', lf: { at: 5 } };
  assert.equal(L.listenHistoryFor(h, 'a@example.com'), h);
  assert.deepEqual(plain(L.listenHistoryFor(h, 'b@example.com')), { email: 'b@example.com' });
  assert.deepEqual(plain(L.listenHistoryFor(null, 'b@example.com')), { email: 'b@example.com' });
  assert.equal(L.listenStale(undefined, 10), true);
  assert.equal(L.listenStale({ at: 5 }, 10), false);
  assert.equal(L.listenStale({ at: 5 }, 5 + L.LISTEN_MAX_AGE_MS), true);
});

test('the readers follow every page the Worker offers, then stop', async () => {
  const calls = [];
  const lfm = plain(await L.fetchLastfmHistory(async (a, p) => { calls.push([a, p.period, p.page]); return { artists: [[p.period + p.page, 1]], more: p.period === 'overall' && p.page < 2 }; }, 'u', 7));
  assert.deepEqual(calls, [['lastfm_top', 'overall', 1], ['lastfm_top', 'overall', 2], ['lastfm_top', '12month', 1]]);
  assert.deepEqual(lfm, { user: 'u', at: 7, all: [['overall1', 1], ['overall2', 1]], year: [['12month1', 1]] });
  const sp = [];
  const r = plain(await L.fetchSpotifyHistory(async (a, p) => {
    sp.push(a);
    if (a === 'spotify_following') return { artists: [['id', p.after || 'first']], after: p.after ? '' : 'next' };
    if (a === 'spotify_saved') return { artists: [['id', 's' + p.offset]], more: p.offset < 100 };
    return { artists: [['id', p.range]] };
  }, 9));
  assert.deepEqual(r.following.map(x => x[1]), ['first', 'next']);
  assert.deepEqual(r.saved.map(x => x[1]), ['s0', 's50', 's100']);
  assert.equal(sp.length, 8);
});

test('sign-in result from the hash', () => {
  assert.equal(L.listenResultFromHash('#spotify=connected'), 'connected');
  assert.equal(L.listenResultFromHash('#mb=connected'), null);
  assert.equal(L.listenResultFromHash('#spotify=<b>'), null);
});

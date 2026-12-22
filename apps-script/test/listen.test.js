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
  listenHistoryFor, listenStale, fetchLbHistory, lbSince, fetchSpotifyHistory, listenResultFromHash, LISTEN_MAX_AGE_MS };`, ctx);
const L = ctx.__l;
const plain = o => JSON.parse(JSON.stringify(o));

const TODAY = '2026-12-21';
const ID = c => c.repeat(22);
const MBID = 'a74b1b7f-71a5-4011-9441-d0b5e4122711';
const ev = (a, d = '2026-12-30') => ({ a: [].concat(a), d, v: 'The Chapel', r: 'sf', city: 'San Francisco' });
const suggest = (hist, events, links = {}, follows = {}) =>
  plain(L.listenSuggestions(hist, L.directoryRows(events, 'a', { today: TODAY }), n => links[n], follows));
const lb = (all, recent = []) => ({ lb: { user: 'u', at: 1, all, recent, since: 2026 } });
const names = list => list.map(a => a.name);

test('artists you play split into playing here and no shows yet, most played first', () => {
  const r = suggest(lb([['The Beths', 40], ['Low', 400], ['Sigur Rós', 90]]),
    [ev('Beths'), ev('Low', '2027-01-04'), ev('Low', '2027-01-05'), ev('Somebody Else')]);
  assert.deepEqual(names(r.soon), ['Low', 'Beths']);
  assert.equal(r.soon[0].n, 2);
  assert.equal(r.soon[0].next, '2027-01-04');
  assert.deepEqual(names(r.later), ['Sigur Rós']);
  assert.deepEqual(names(plain(L.sortListenSoonest(r.soon))), ['Beths', 'Low']);
});

test('recent plays outrank old ones', () => {
  const r = suggest(lb([['Old Favorite', 500], ['New Favorite', 200]], [['New Favorite', 200]]), [ev('Old Favorite'), ev('New Favorite')]);
  assert.deepEqual(names(r.soon), ['New Favorite', 'Old Favorite']);
});

test('one or two plays is not a suggestion, unless Spotify also vouches for it', () => {
  const hist = { ...lb([['Once', 1], ['Twice', 2], ['Thrice', 3]]), sp: { at: 1, following: [[ID('a'), 'Twice']] } };
  const r = suggest(hist, [ev('Once'), ev('Twice'), ev('Thrice')]);
  assert.deepEqual(names(r.soon).sort(), ['Thrice', 'Twice']);
  assert.deepEqual(r.later, [], 'an artist with a listed show never falls into the other tab');
});

test('any follow record keeps an artist out: following, not following, or dismissed', () => {
  const hist = lb([['A One', 50], ['B Two', 50], ['C Three', 50], ['D Four', 50]]);
  let st = {};
  for (const [n, s] of [['A One', 'f'], ['B Two', 'm'], ['C Three', '']]) st = L.setFollow(st, 'a', n, s, 1000);
  assert.deepEqual(names(suggest(hist, [ev('A One'), ev('B Two'), ev('C Three'), ev('D Four')], {}, st).soon), ['D Four']);
  assert.deepEqual(names(suggest(hist, [], {}, st).later), ['D Four']);
});

test('Spotify and MusicBrainz ids match across spellings', () => {
  const links = { 'Too Short': { spotify: 'https://open.spotify.com/artist/' + ID('s') }, 'Prince Tribute': {}, 'Mould, Bob': { musicbrainz: 'https://musicbrainz.org/artist/' + MBID } };
  const hist = { lb: { all: [['Bob Mould', 80, MBID]], recent: [] }, sp: { short: [[ID('s'), 'Too $hort']], following: [], saved: [] } };
  const r = suggest(hist, [ev('Too Short'), ev('Mould, Bob'), ev('Prince Tribute')], links);
  const by = Object.fromEntries(r.soon.map(a => [a.name, a.as]));
  assert.deepEqual(by, { 'Too Short': 'Too $hort', 'Mould, Bob': 'Bob Mould' });
});

test('same name, different Spotify artist is not a match', () => {
  const hist = { sp: { short: [[ID('x'), 'Kuru']], following: [], saved: [] } };
  const other = { Kuru: { spotify: 'https://open.spotify.com/artist/' + ID('y') } };
  assert.deepEqual(suggest(hist, [ev('Kuru')], other).soon, []);
  assert.deepEqual(names(suggest(hist, [ev('Kuru')], {}).soon), ['Kuru'], 'no id on the listing: the name is all there is');
  assert.deepEqual(names(suggest(lb([['Kuru', 30]]), [ev('Kuru')], other).soon), ['Kuru'], 'no Spotify id from ListenBrainz either');
});

test('guest credits and placeholders are skipped', () => {
  assert.deepEqual(plain(L.listenArtists(lb([['Drake feat. Rihanna', 9], ['Various Artists', 9], ['[unknown]', 9], ['Feature', 9]]))).map(a => a.name), ['Feature']);
});

test('sources add up on one artist, and the reason says so', () => {
  const hist = { ...lb([['Low', 1412]], [['Low', 38]]), sp: { short: [[ID('a'), 'Low']], long: [[ID('b'), 'Else'], [ID('a'), 'Low']], following: [[ID('a'), 'Low']], saved: [[ID('a'), 'Low'], [ID('a'), 'Low']] } };
  const a = plain(L.listenArtists(hist)).find(x => x.key === 'low');
  assert.equal(L.listenWhy(a), '1,412 plays, 38 since Jan 2026 · Spotify top artist this month · followed on Spotify · 2 saved songs');
  assert.equal(L.listenWhy({ plays: 5, recent: 5, since: 2026 }), '5 plays since Jan 2026');
  assert.deepEqual(a.ids, [ID('a')]);
});

test('a history saved under another Google account is ignored; a day-old one is stale', () => {
  const h = { email: 'a@example.com', lb: { at: 5 } };
  assert.equal(L.listenHistoryFor(h, 'a@example.com'), h);
  assert.deepEqual(plain(L.listenHistoryFor(h, 'b@example.com')), { email: 'b@example.com' });
  assert.deepEqual(plain(L.listenHistoryFor(null, 'b@example.com')), { email: 'b@example.com' });
  assert.equal(L.listenStale(undefined, 10), true);
  assert.equal(L.listenStale({ at: 5 }, 10), false);
  assert.equal(L.listenStale({ at: 5 }, 5 + L.LISTEN_MAX_AGE_MS), true);
});

test('the Spotify reader follows every page the Worker offers, then stop', async () => {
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

// A fake ListenBrainz: `routes` maps a path prefix to (URLSearchParams) -> [status, payload].
const lbApi = routes => {
  const calls = [];
  const get = async p => {
    calls.push(p);
    const [path, q] = p.split('?');
    if (!routes[path]) return { status: 0, data: null };
    const [status, payload] = routes[path](new URLSearchParams(q));
    return { status, data: status === 200 ? { payload } : null };
  };
  return { get, calls };
};
const DEC = new Date(2026, 11, 21).getTime(), JAN = new Date(2027, 0, 9).getTime();
const stat = (artist_name, listen_count, artist_mbid) => ({ artist_name, listen_count, artist_mbid });

test('ListenBrainz: ready-made totals, all-time plus this year', async () => {
  const api = lbApi({
    '/user/a%20b/listen-count': () => [200, { count: 9 }],
    '/stats/user/a%20b/artists': q => [200, { to_ts: { all_time: 111, this_year: 222, year: 99 }[q.get('range')], artists: { all_time: [stat('Low', 400, MBID), stat('Beths', 9, null)], this_year: [stat('Low', 30, MBID)], year: [stat('Low', 8, MBID)] }[q.get('range')] }],
  });
  assert.deepEqual(plain(await L.fetchLbHistory(api.get, 'a b', DEC)), { user: 'a b', at: DEC, all: [['Low', 400, MBID], ['Beths', 9]], recent: [['Low', 30, MBID]], since: 2026, counted: 0,
    upto: { all: 111, recent: 222, recentFrom: new Date(2026, 0, 1).getTime() / 1000 } });
  const jan = plain(await L.fetchLbHistory(api.get, 'a b', JAN));
  assert.equal(jan.since, 2026, 'in January, last year still counts as recent');
  assert.deepEqual(jan.recent, [['Low', 30, MBID], ['Low', 8, MBID]]);
});

test('ListenBrainz: no totals yet, so the latest listens are counted', async () => {
  const at = (y, i) => new Date(y, 5, 1).getTime() / 1000 - i;
  const mapped = (t, ...a) => ({ listened_at: t, track_metadata: { artist_name: 'x', mbid_mapping: { artists: a.map(([artist_credit_name, artist_mbid]) => ({ artist_credit_name, artist_mbid })) } } });
  const p1 = Array.from({ length: 1000 }, (_, i) => mapped(at(2026, i), ['Low', MBID]));
  const p2 = [mapped(at(2020, 0), ['Low', MBID], ['Beths', 'b']), { listened_at: at(2020, 1), track_metadata: { artist_name: 'Unmapped' } }];
  const seen = [];
  const api = lbApi({
    '/user/u/listen-count': () => [200, { count: 1002 }],
    '/stats/user/u/artists': () => [204],
    '/user/u/listens': q => [200, { listens: q.get('max_ts') ? p2 : p1 }],
  });
  const r = plain(await L.fetchLbHistory(api.get, 'u', DEC, n => seen.push(n)));
  assert.deepEqual(r.all, [['Low', 1001, MBID], ['Beths', 1, 'b'], ['Unmapped', 1]]);
  assert.deepEqual(r.recent, [['Low', 1000, MBID]]);
  assert.equal(r.counted, 1002);
  assert.deepEqual(seen, [1000, 1002]);
  assert.ok(api.calls.at(-1).endsWith('&max_ts=' + p1[999].listened_at));
});

test('ListenBrainz: counting stops at 10,000 listens, and keeps what it has if a page fails', async () => {
  let n = 0, failAt = 99;
  const api = lbApi({
    '/user/u/listen-count': () => [200, { count: 1e6 }],
    '/stats/user/u/artists': () => [204],
    '/user/u/listens': () => (++n > failAt ? [500] : [200, { listens: Array.from({ length: 1000 }, (_, i) => ({ listened_at: 1e9 - n * 1000 - i, track_metadata: { artist_name: 'A' } })) }]),
  });
  assert.equal((await L.fetchLbHistory(api.get, 'u', DEC)).counted, 10000);
  n = 0; failAt = 3;
  assert.equal((await L.fetchLbHistory(api.get, 'u', DEC)).counted, 3000);
  n = 0; failAt = 0;
  await assert.rejects(L.fetchLbHistory(api.get, 'u', DEC), { message: 'lb_unavailable', cause: 'HTTP 500' });
});

test('ListenBrainz: unknown user, empty account, rate limit and no connection are told apart', async () => {
  for (const [answer, code] of [[[404], 'lb_no_user'], [[200, { count: 0 }], 'lb_empty'], [[429], 'lb_busy'], [[0], 'lb_unavailable']]) {
    await assert.rejects(L.fetchLbHistory(lbApi({ '/user/u/listen-count': () => answer }).get, 'u', DEC), { message: code });
  }
});

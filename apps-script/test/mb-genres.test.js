'use strict';
// MusicBrainz tag picker support (Apps Script v2.56, MbGenres.js + mbDerivedSubgenre).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript, plain } = require('./harness');

// A slice of the real bay_shows_taxonomy 'Tag Mapping' tab (2026-12-09).
const SHEET = [
  ['shoegaze', 'Shoegaze/Dream Pop', 'Indie/Alt'], ['dream pop', 'Shoegaze/Dream Pop', 'Indie/Alt'],
  ['nu gaze', 'Shoegaze/Dream Pop', 'Indie/Alt'], ['indie rock', 'Indie Rock', 'Indie/Alt'],
  ['noise rock', 'Indie Rock', 'Indie/Alt'], ['rock', 'Classic/Hard Rock', 'Rock'],
  ['garage rock', 'Psych/Garage', 'Rock'], ['grindcore', 'Grindcore/Powerviolence', 'Punk/HC'],
  ['powerviolence', 'Grindcore/Powerviolence', 'Punk/HC'], ['photographer', 'Hip-Hop', 'Hip-Hop/R&B'],
  ['hardcore punk', 'Hardcore', 'Punk/HC'], ['techno', 'Techno', 'Electronic'], ['tekno', 'Techno', 'Electronic'],
  ['r&b', 'R&B/Soul', 'Hip-Hop/R&B'],
];
const MB_GENRES = ['shoegaze', 'dream pop', 'indie rock', 'noise rock', 'rock', 'garage rock', 'grindcore',
  'powerviolence', 'hardcore punk', 'techno', 'r&b', 'jazz'];
const tagMapping = () => {
  const tagToSub = {}, subToTop = {};
  SHEET.forEach(([t, s, top]) => { tagToSub[t] = s; if (!subToTop[s]) subToTop[s] = top; });
  return { tagToSub, subToTop };
};

test('genre list parsing', () => {
  const s = loadScript();
  assert.deepEqual(plain(s.parseMbGenreList_('2 tone\r\nAcid House\n\nacid house\n  techno \n')), ['2 tone', 'acid house', 'techno']);
  assert.deepEqual(plain(s.parseMbGenreList_('')), []);
});

test('choices: only MB genres, grouped by subgenre, sorted', () => {
  const s = loadScript();
  const ch = plain(s.mbTagChoices_(tagMapping().tagToSub, MB_GENRES));
  assert.deepEqual(ch['Shoegaze/Dream Pop'], ['dream pop', 'shoegaze']);   // "nu gaze" isn't an MB genre
  assert.deepEqual(ch['Techno'], ['techno']);                              // "tekno" isn't
  assert.equal(ch['Hip-Hop'], undefined);                                   // "photographer" isn't
  assert.deepEqual(ch['Grindcore/Powerviolence'], ['grindcore', 'powerviolence']);
});

test('genres with no subgenre are offered per top genre (v2.82)', () => {
  const s = loadScript();
  assert.deepEqual(plain(s.mbTopChoices_({ rock: 'Rock', electronica: 'Electronic', jazz: 'Jazz/Soul' }, MB_GENRES)), { Rock: ['rock'], 'Jazz/Soul': ['jazz'] });
});

test('round trip: every offered tag maps back to its own subgenre and top genre', () => {
  const s = loadScript();
  const tm = tagMapping();
  s.setActiveSubgenreMaps_(tm);
  // loadTaxonomy(): sheet tag -> top, SG2G fills the gaps.
  const tx = {};
  SHEET.forEach(([t, , top]) => { tx[t] = top; });
  const SG2G = s.__exports.SG2G;
  Object.keys(SG2G).forEach((k) => { if (!tx[k]) tx[k] = SG2G[k]; });
  const ch = plain(s.mbTagChoices_(tm.tagToSub, MB_GENRES));
  for (const [sub, tags] of Object.entries(ch)) {
    for (const t of tags) {
      assert.equal(s.mbDerivedSubgenre([{ name: t, count: 1 }], [tm.subToTop[sub]]), sub, t);
      assert.equal(s._tagsToGenreWithMap([{ name: t, count: 1 }], tx), tm.subToTop[sub], t);
    }
  }
});

test('subgenre: sheet mapping used once loaded; other-top subgenres skipped', () => {
  const s = loadScript();
  // Before the build loads the sheet: TAG_TO_SUBGENRE only (has no shoegaze).
  assert.equal(s.mbDerivedSubgenre([{ name: 'shoegaze', count: 3 }]), null);
  s.setActiveSubgenreMaps_(tagMapping());
  assert.equal(s.mbDerivedSubgenre([{ name: 'shoegaze', count: 3 }]), 'Shoegaze/Dream Pop');
  // "rock" is the top-voted tag but files under Rock; the show is Indie/Alt.
  const tags = [{ name: 'rock', count: 9 }, { name: 'noise rock', count: 2 }];
  assert.equal(s.mbDerivedSubgenre(tags, ['Indie/Alt']), 'Indie Rock');
  assert.equal(s.mbDerivedSubgenre(tags, 'Rock'), 'Classic/Hard Rock');
  assert.equal(s.mbDerivedSubgenre(tags), 'Classic/Hard Rock');
  // Hand-made entries still apply where the sheet is silent.
  assert.equal(s.mbDerivedSubgenre([{ name: 'neo soul', count: 1 }], ['Hip-Hop/R&B']), 'R&B/Soul');
});

test('MB genre list: weekly cache, refetch when stale, keep old list on failure', () => {
  const s = loadScript({ now: '2026-12-09T20:00:00Z' });
  const files = {};
  s.readJsonFile = (n) => files[n] || '';
  s.writeJsonFile = (n, t) => { files[n] = t; };
  const big = Array.from({ length: 600 }, (_, i) => 'genre ' + i);
  let calls = 0, code = 200;
  s.UrlFetchApp = { fetch(url, opts) {
    calls++;
    assert.equal(url, 'https://musicbrainz.org/ws/2/genre/all?fmt=txt');
    assert.match(opts.headers['User-Agent'], /BayShows/);
    return { getResponseCode: () => code, getContentText: () => big.join('\n') };
  } };
  assert.equal(s.loadMbGenres_().length, 600);
  assert.equal(calls, 1);
  assert.equal(JSON.parse(files.bay_shows_mb_genres).at, '2026-12-09T20:00:00.000Z');
  assert.equal(s.loadMbGenres_().length, 600);
  assert.equal(calls, 1, 'fresh cache: no refetch');
  files.bay_shows_mb_genres = JSON.stringify({ at: '2026-11-01T00:00:00Z', list: big.slice(0, 550) });
  code = 503;
  assert.equal(s.loadMbGenres_().length, 550, 'stale + MB down: old list');
  assert.equal(calls, 2);
  code = 200;
  assert.equal(s.loadMbGenres_().length, 600, 'stale + MB up: refreshed');
});

test('artists tagged in the app: due until re-read, then tags replaced (even with none)', () => {
  const s = loadScript({ now: '2026-12-09T20:00:00Z' });
  s.Utilities.sleep = () => {};
  const ID1 = '11111111-0000-0000-0000-000000000000', ID2 = '22222222-0000-0000-0000-000000000000';
  const cache = {
    godstomper: { mbid: ID1, tags: [], links: {}, ts: '2026-12-01' },
    sweat: { mbid: ID2, tags: [{ name: 'rock', count: 1 }], links: {}, ts: '2026-12-01', tagTs: '2026-12-09T19:00:00.000Z' },
    other: { tags: [], links: {}, ts: '2026-12-01' },
    pinned: { mbid: ID1, manual: true, tags: [], links: {} },
  };
  const recent = [{ id: ID1, t: '2026-12-09T18:00:00.000Z' }, { id: ID2, t: '2026-12-09T18:30:00.000Z' }];
  const due = plain(s.mbAppTaggedDue_(cache, Object.keys(cache), recent));
  assert.deepEqual(due, ['godstomper']);   // sweat was re-read after its tag; manual entries are left alone
  const urls = [];
  s.UrlFetchApp = { fetch(url) {
    urls.push(url);
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ id: ID1, tags: [{ name: 'Grindcore', count: 1 }, { name: 'powerviolence', count: 2 }] }) };
  } };
  assert.equal(s.mbRefreshAppTagged_(cache, due, '2026-12-09'), 1);
  assert.deepEqual(urls, ['https://musicbrainz.org/ws/2/artist/' + ID1 + '?inc=tags&fmt=json']);
  assert.deepEqual(plain(cache.godstomper.tags), [{ name: 'powerviolence', count: 2 }, { name: 'grindcore', count: 1 }]);
  assert.equal(cache.godstomper.tagTs, '2026-12-09T20:00:00.000Z');
  assert.deepEqual(plain(s.mbAppTaggedDue_(cache, Object.keys(cache), recent)), []);
});

test('recent list from the Worker needs the feed secret', () => {
  const s = loadScript({ scriptProperties: {} });
  assert.deepEqual(plain(s.mbRecentlyTagged_()), []);
  const s2 = loadScript({ scriptProperties: { FEED_PUSH_SECRET: ' abc ' } });
  let auth = null;
  s2.UrlFetchApp = { fetch(url, opts) {
    auth = opts.headers.Authorization;
    assert.equal(url, 'https://bay-shows-auth.dranahan.workers.dev/mb/recent');
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ artists: [{ id: '11111111-0000-0000-0000-000000000000', t: 'x' }, { id: 'bad', t: 'x' }] }) };
  } };
  assert.equal(plain(s2.mbRecentlyTagged_()).length, 1);
  assert.equal(auth, 'Bearer abc');
});

test('tagSub: listing tags on current shows map to their subgenre (v2.86)', () => {
  const s = loadScript();
  const tm = { tagToSub: { 'tech house': 'House', house: 'House', dubstep: 'Bass', odd: 'Gone' }, subToTop: {}, topOnly: { electronic: 'Electronic' } };
  s.setActiveSubgenreMaps_(tm);
  const evs = [{ sg: ['Tech House', 'house', 'electronic'] }, { sg: ['tribal house', 'top 40', 'odd'] }, { sg: [] }, {}];
  assert.deepEqual(plain(s.feedTagSubgenres_(evs, tm, { Electronic: ['Bass', 'House'] })), { 'tech house': 'House', 'tribal house': 'House' });
  assert.deepEqual(plain(s.feedTagSubgenres_(evs, null, {})), {});
});

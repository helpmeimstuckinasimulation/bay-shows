'use strict';
// "Set genre" on the artist page (PWA v19.48, LINKFIX block g/s; Apps Script
// v2.63 applyAppLinkFixes_ / overrideSubgenres_). Works for any artist, with or
// without a MusicBrainz match. The picker's own logic: genrepick.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadScript } = require('./harness');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const block = name => {
  const m = html.match(new RegExp(`// ${name}_BEGIN[\\s\\S]*?// ${name}_END`));
  assert.ok(m, `index.html is missing the ${name}_BEGIN/END block`);
  return m[0];
};
const plain = o => JSON.parse(JSON.stringify(o));
function loadApp() {
  const ctx = { URL };
  vm.createContext(ctx);
  vm.runInContext(block('LINKFIX') + `\n;globalThis.__l = { setLinkFix, mergeLinkFixes, sameLinkFixes, applyLinkFix, applyLinkFixes, linkFixActive, genreFixActive, artistFixActive, GENREFIX_MAX_SUBS, applyGenreFixesToEvents };`, ctx);
  return ctx.__l;
}
const L = loadApp();
const SP = 'https://open.spotify.com/artist/';

test('app: set, change and reset a genre on the Fix links record', () => {
  let st = L.setLinkFix({}, 'Stiff', { g: 'Electronic', s: ['Techno', 'Techno', 'House', 'Bass', 'Trance/Hard Dance'] }, 100);
  assert.deepEqual(plain(st.stiff), { t: 100, n: 'Stiff', l: {}, g: 'Electronic', s: ['Techno', 'House', 'Bass'] }, 'deduped, max 3');
  assert.ok(L.genreFixActive(st.stiff));
  assert.ok(!L.linkFixActive(st.stiff), 'a genre is not a link fix (Fix links shows no ✓)');
  assert.ok(L.artistFixActive(st.stiff));
  // Links and genre live side by side; a link patch keeps the genre.
  st = L.setLinkFix(st, 'Stiff', { l: { spotify: SP + 'a' } }, 200);
  assert.equal(st.stiff.g, 'Electronic');
  assert.deepEqual(plain(st.stiff.l), { spotify: SP + 'a' });
  // Fix links "Reset to automatic" leaves the genre alone.
  st = L.setLinkFix(st, 'Stiff', { l: {}, x: false }, 300);
  assert.equal(st.stiff.g, 'Electronic');
  // Set genre "Reset to automatic" clears genre and subgenres, keeps links.
  st = L.setLinkFix(st, 'Stiff', { l: { bandcamp: 'https://s.bandcamp.com/' } }, 400);
  st = L.setLinkFix(st, 'Stiff', { g: '' }, 500);
  assert.deepEqual(plain(st.stiff), { t: 500, n: 'Stiff', l: { bandcamp: 'https://s.bandcamp.com/' } });
  // v19.82: the MusicBrainz genres picked ride along, and go with the genre.
  let mb = L.setLinkFix({}, 'Stiff', { g: 'Electronic', s: ['Techno'], m: ['techno', 'techno', 7, 'acid techno'] }, 600);
  assert.deepEqual(plain(mb.stiff.m), ['techno', 'acid techno']);
  assert.ok(!L.sameLinkFixes(mb, L.setLinkFix({}, 'Stiff', { g: 'Electronic', s: ['Techno'], m: ['techno'] }, 600)), 'a changed MB genre syncs');
  mb = L.setLinkFix(mb, 'Stiff', { g: '' }, 700);
  assert.deepEqual(plain(mb.stiff), { t: 700, n: 'Stiff', l: {} });
  // Junk genre values are dropped; subgenres without a genre are dropped.
  const j = plain(L.mergeLinkFixes({ a: { t: 1, g: 42, s: ['x'] }, b: { t: 1, g: ' ', s: ['x'] }, c: { t: 1, s: ['Techno'] }, d: { t: 1, g: 'Metal', s: 'Thrash' } }, null));
  assert.deepEqual(j, { a: { t: 1, n: '', l: {} }, b: { t: 1, n: '', l: {} }, c: { t: 1, n: '', l: {} }, d: { t: 1, n: '', l: {}, g: 'Metal' } });
  assert.equal(L.GENREFIX_MAX_SUBS, 3);
});

test('app: genre reaches the other device through the same merge (newest wins)', () => {
  const phone = L.setLinkFix({}, 'Too Short', { g: 'Hip-Hop/R&B', s: ['Hip-Hop'] }, 100);
  const laptop = L.setLinkFix({}, 'Too Short', { l: { spotify: SP + 'ts' } }, 50);
  const m = plain(L.mergeLinkFixes(laptop, phone));
  assert.equal(m['too short'].g, 'Hip-Hop/R&B');
  assert.ok(!L.sameLinkFixes(laptop, m));
  assert.ok(L.sameLinkFixes(m, plain(m)));
});

test('app: artist page shows the hand-set genre over the feed, with its subgenres', () => {
  const feed = {
    stiff: { mw: 'abc', g: 'Rock' },
    cursive: { spotify: SP + 'c', g: 'Indie/Alt', gs: ['Indie Rock'] },
    nolinks: {},
  };
  const fixes = {
    stiff: { t: 1, n: 'Stiff', l: {}, g: 'Electronic', s: ['Techno'] },
    cursive: { t: 1, n: 'Cursive', l: {}, g: 'Punk/HC' },
    nolinks: { t: 1, n: 'No Links', l: {}, g: 'Metal', s: ['Thrash'] },
    reset: { t: 1, n: 'Reset', l: {} },
  };
  const out = plain(L.applyLinkFixes(feed, fixes));
  assert.deepEqual(out.stiff, { mw: 'abc', g: 'Electronic', gs: ['Techno'] }, 'genre only: possible MB match stays');
  assert.deepEqual(out.cursive, { spotify: SP + 'c', g: 'Punk/HC', gs: [] }, 'no subgenres: genre chip only, not the old ones');
  assert.deepEqual(out.nolinks, { g: 'Metal', gs: ['Thrash'] });
  assert.equal(out.reset, undefined);
  // Links fix + genre fix together.
  const both = plain(L.applyLinkFix({ mw: 'abc', g: 'Rock', gs: ['Psych/Garage'] }, { t: 1, l: { spotify: SP + 'x' }, x: true, g: 'Electronic' }));
  assert.deepEqual(both, { g: 'Electronic', gs: [], spotify: SP + 'x' });
  // A links-only fix keeps the feed's genre and subgenres.
  const lf = plain(L.applyLinkFix({ g: 'Rock', gs: ['Psych/Garage'] }, { t: 1, l: { spotify: SP + 'y' } }));
  assert.deepEqual(lf, { g: 'Rock', gs: ['Psych/Garage'], spotify: SP + 'y' });
});

test('app: Set genre is owner-only, next to Fix links, and uses the feed taxonomy', () => {
  assert.ok(html.includes('function GenreFixEditor({ name, fix, auto, mbid, mbInfo, maybe, onSet })'));
  assert.ok(html.includes('genreOpen && isOwner && onSetLinkFix && React.createElement(GenreFixEditor'));
  assert.ok(html.includes("(genreOpen ? 'Set genre ▴' : 'Set genre ▾')"));
  assert.ok(html.includes('GENRE_KEYS.map(t =>'));
  assert.ok(html.includes('genreOptions(GENRE_KEYS, SUBGENRES_BY_TOP, MB_TAG_CHOICES, MB_TOP_CHOICES)'));
  assert.ok(html.includes('genreChips(genreBadges, Array.isArray(mbLinks.gs) ? mbLinks.gs : src.sg, 0)'));
});

test('app (v19.66): a hand-set genre re-labels the artist\'s shows right away, like the build', () => {
  // Dave Koz & Friends, 2026-12-22: set to Jazz/Soul > Jazz 13 min after the
  // 11:41 AM build; the feed still had Indie/Alt and Folk/Americana.
  const fixes = {
    'dave koz & friends': { t: 1, n: 'Dave Koz & Friends', l: {}, g: 'Jazz/Soul', s: ['Jazz'] },
    'blood compact': { t: 1, n: 'Blood Compact', l: {}, g: 'Punk/HC', s: ['Hardcore'] },
    horsegiirl: { t: 1, n: 'Horsegiirl', l: {}, g: 'Electronic' },
    'too short': { t: 1, n: 'Too Short', l: { spotify: SP + 'ts' } },
  };
  const events = [
    { id: 'koz1', a: ['Dave Koz & Friends'], g: ['Indie/Alt'], sg: [] },
    { id: 'koz2', a: ['Dave Koz & Friends'], g: ['Folk/Americana'], sg: ['Singer-Songwriter'] },
    { id: 'bill', a: ['Greyhound', 'POS', 'Blood Compact', 'Godstomper'], g: ['Hip-Hop/R&B'], sg: ['Hip-Hop'] },
    { id: 'built', a: ['Horsegiirl', 'dj Ali Rq'], g: ['Electronic'], sg: ['hardcore'] },
    { id: 'other', a: ['Too Short'], g: ['Hip-Hop/R&B'], sg: [] },
  ];
  const out = L.applyGenreFixesToEvents(events, fixes);
  const by = Object.fromEntries(plain(out).map(e => [e.id, e]));
  assert.deepEqual([by.koz1.g, by.koz1.sg], [['Jazz/Soul'], ['Jazz']]);
  assert.deepEqual([by.koz2.g, by.koz2.sg], [['Jazz/Soul'], ['Jazz']], 'old genre\'s subgenres dropped');
  assert.deepEqual([by.bill.g, by.bill.sg], [['Punk/HC'], ['Hardcore']], 'any act on the bill, not just the headliner');
  assert.equal(out[3], events[3], 'already built that way: same object');
  assert.equal(out[4], events[4], 'a links-only fix leaves the show alone');
  // Idempotent: the next build's feed (same labels) is left as is.
  const again = L.applyGenreFixesToEvents(plain(out).map(e => { delete e._genreFixed; return e; }), fixes);
  assert.deepEqual(plain(again).map(e => e._genreFixed), [undefined, undefined, undefined, undefined, undefined]);
  // Same genre, new subgenre: hand-set one first, the show's own kept.
  const same = plain(L.applyGenreFixesToEvents([{ id: 'x', a: ['Blood Compact'], g: ['Punk/HC'], sg: ['Punk'] }], fixes))[0];
  assert.deepEqual(same.sg, ['Hardcore', 'Punk']);
  // Two acts with hand-set genres: both genres, bill order.
  const two = plain(L.applyGenreFixesToEvents([{ id: 'y', a: ['Horsegiirl', 'Blood Compact'], g: ['Rock'], sg: [] }], fixes))[0];
  assert.deepEqual([two.g, two.sg], [['Electronic', 'Punk/HC'], ['Hardcore']]);
  assert.equal(L.applyGenreFixesToEvents(events, { 'too short': fixes['too short'] }), events, 'no genre fixes: same array');
  // Wired into the app's show list ahead of show edits.
  assert.ok(html.includes('const serverMerged = applyGenreFixesToEvents(events, linkFixes).map('));
  assert.ok(html.includes('[events, overridesTick, djOverrides, cacheInfo, linkFixes]'));
});

// ── Build side ───────────────────────────────────────────────────────────────
test('build: app genre beats the overrides sheet and every other source', () => {
  const s = loadScript({ now: '2026-12-21T12:00:00Z' });
  const overrides = { artists: { cursive: { tags: ['emo'], genre: 'Indie/Alt', links: { homepage: 'https://sheet.example/' }, clearLinks: false } }, venues: {} };
  const n = s.applyAppLinkFixes_(overrides, {
    cursive: { t: 1, l: {}, g: 'Punk/HC', s: ['Post-Hardcore/Emo'] },
    'no mb artist': { t: 1, l: {}, g: 'Electronic', s: ['Techno', 'House', 'Bass', 'Disco/Funk', 7] },
    reset: { t: 1, l: {} },
    junk: { t: 1, l: {}, g: { x: 1 } },
  });
  assert.equal(n, 2);
  const a = plain(overrides.artists);
  assert.deepEqual(a.cursive, { tags: ['emo'], genre: 'Punk/HC', links: { homepage: 'https://sheet.example/' }, clearLinks: false, subs: ['Post-Hardcore/Emo'] });
  assert.deepEqual(a['no mb artist'], { tags: [], genre: 'Electronic', links: {}, clearLinks: false, subs: ['Techno', 'House', 'Bass'] });
  assert.equal(a.reset, undefined);
  assert.equal(a.junk, undefined);

  // inferGenres: the hand-set genre wins over the show's own tags and MusicBrainz.
  const mb = { 'no mb artist': { tags: [{ name: 'death metal', count: 5 }] } };
  assert.deepEqual(plain(s.inferGenres(['metal'], 'Somewhere', ['No MB Artist'], mb, {}, overrides, null)), ['Electronic']);

  // Show subgenres: the act's hand-set ones first, then the show's own tags.
  assert.deepEqual(plain(s.overrideSubgenres_(['No MB Artist', 'Cursive'], overrides, ['Electronic'])), ['Techno', 'House', 'Bass']);
  assert.deepEqual(plain(s.overrideSubgenres_(['No MB Artist', 'Cursive'], overrides, ['Electronic', 'Punk/HC'])), ['Techno', 'House', 'Bass', 'Post-Hardcore/Emo']);
  assert.deepEqual(plain(s.overrideSubgenres_(['Someone Else'], overrides, ['Electronic'])), []);
});

test('build: a foopee show with an unlinked act gets the hand-set genre and subgenres', () => {
  const s = loadScript({ now: '2026-12-21T12:00:00Z' });
  const overrides = { artists: {}, venues: {} };
  s.applyAppLinkFixes_(overrides, { 'nobody known': { t: 1, l: {}, g: 'Punk/HC', s: ['Hardcore'] } });
  const raw = { date: '2026-12-28', venue: 'Thee Stork Club, Oakland', bands: ['Nobody Known', 'Openers'], meta: 'a/a $10 8pm', _source: 'foopee' };
  const out = s.classifyEvent(raw, { events: {} }, {}, {}, overrides, null);
  assert.deepEqual(plain(out.g), ['Punk/HC']);
  assert.deepEqual(plain(out.sg), ['Hardcore']);
  // Without the fix the act has no genre at all.
  const bare = s.classifyEvent(raw, { events: {} }, {}, {}, { artists: {}, venues: {} }, null);
  assert.ok(!plain(bare.sg).includes('Hardcore'));
});

test('build: artistLinks carry the genre and subgenres; a genre alone does not confirm a weak match', () => {
  const s = loadScript({ now: '2026-12-21T12:00:00Z' });
  const MBURL = 'https://musicbrainz.org/artist/00000001-0000-0000-0000-000000000000';
  const cache = { stiff: { links: { musicbrainz: MBURL } } };
  const overrides = { artists: {}, venues: {} };
  s.applyAppLinkFixes_(overrides, {
    stiff: { t: 1, l: {}, g: 'Electronic', s: ['Techno'] },
    'plain act': { t: 1, l: {}, g: 'Metal' },
  });
  const map = plain(s.buildArtistLinksMap(cache, [{ a: ['Stiff', 'Plain Act'] }], overrides, null));
  assert.deepEqual(map.stiff, { mw: '00000001-0000-0000-0000-000000000000', g: 'Electronic', gs: ['Techno'] });
  assert.deepEqual(map['plain act'], { g: 'Metal', np: 1 }, 'v2.94: not looked up yet');
  const v2 = plain(s.buildArtistLinksV2_(map, 't'));
  assert.deepEqual(v2.artistLinks.stiff.gs, ['Techno'], 'gs survives the v2 links part');
  assert.equal(v2.artistLinks['plain act'].gs, undefined);
});

test('build: an opener carries its own subgenres, not the headliner\'s (v2.80)', () => {
  const s = loadScript({ now: '2026-12-23T12:00:00Z' });
  const tag = (name, count) => ({ name, count });
  const cache = {
    'poison the well': { tags: [tag('metalcore', 5)] },
    'touche amore': { tags: [tag('post-hardcore', 9), tag('emo', 3), tag('melodic hardcore', 2)] },
    'vague opener': { tags: [tag('punk-ish', 1)] },
    'vague headliner': { tags: [tag('punk-ish', 1)] },
  };
  const tx = { 'post-hardcore': 'Punk/HC', emo: 'Punk/HC', 'melodic hardcore': 'Punk/HC', metalcore: 'Metal', 'punk-ish': 'Punk/HC' };
  s.setActiveSubgenreMaps_({
    tagToSub: { 'post-hardcore': 'Post-Hardcore/Emo', 'post hardcore': 'Post-Hardcore/Emo', emo: 'Post-Hardcore/Emo', 'melodic hardcore': 'Hardcore', metalcore: 'Metalcore/Deathcore' },
    subToTop: { 'Post-Hardcore/Emo': 'Punk/HC', Hardcore: 'Punk/HC', Punk: 'Punk/HC', 'Metalcore/Deathcore': 'Metal' },
  });
  const events = [{ a: ['Poison The Well', 'Touche Amore', 'Vague Opener'] }, { a: ['Vague Headliner'] }];
  const map = plain(s.buildArtistLinksMap(cache, events, { artists: {}, venues: {} }, tx));
  assert.deepEqual(map['touche amore'], { g: 'Punk/HC', gs: ['Post-Hardcore/Emo'] }, 'a weak second subgenre is left out');
  assert.deepEqual(map['poison the well'].gs, ['Metalcore/Deathcore']);
  assert.deepEqual(plain(s.artistOwnSubgenres_([tag('emo', 3), tag('melodic hardcore', 2)], 'Punk/HC')), ['Post-Hardcore/Emo', 'Hardcore']);
  assert.deepEqual(plain(s.artistOwnSubgenres_([tag('metalcore', 3)], 'Punk/HC')), [], 'only under its own genre');
  const none = plain(s.buildArtistLinksMap({ x: { tags: [tag('zzz', 1)] }, y: { tags: [tag('zzz', 1)] } }, [{ a: ['Y', 'X'] }], { artists: {}, venues: {} }, { zzz: 'Metal' }));
  assert.deepEqual(none, { y: { g: 'Metal' }, x: { g: 'Metal', gs: [] } }, 'opener with none: genre only; headliner keeps the show\'s');
  assert.deepEqual(plain(s.buildArtistLinksV2_(none, 't')).artistLinks.x.gs, []);
});

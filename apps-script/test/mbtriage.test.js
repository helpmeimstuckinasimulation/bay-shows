'use strict';
// Acts missing from MusicBrainz (PWA v19.106 MBTRIAGE block; Apps Script v2.94
// np / vs, the retry of old misses, and links kept across a new lookup).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadScript } = require('./harness');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const block = n => html.match(new RegExp(`// ${n}_BEGIN[\\s\\S]*?// ${n}_END`))[0];
const plain = o => JSON.parse(JSON.stringify(o));
const ctx = { URL };
vm.createContext(ctx);
vm.runInContext(['FOLLOW', 'LINKFIX', 'MBTRIAGE'].map(block).join('\n') +
  '\n;globalThis.__m = { mbtIsTitle, mbtRows, mbtFilter, mbtSort, mbtCleanOrder, mbtSortFirst, mbtGroup, setLinkFix, mergeLinkFixes, sameLinkFixes };', ctx);
const M = ctx.__m;
const MB = 'https://musicbrainz.org/artist/00000001-0000-0000-0000-000000000000';
const LINKS = { linked: { musicbrainz: MB }, 'linked two': { musicbrainz: MB }, streamer: { spotify: 'https://s' }, maybe: { mw: 'x' }, waiting: { np: 1, spotify: 'https://s' } };
const show = (d, v, vs, a, x) => ({ d, v, vs, a, et: 'live', r: 'SF', ...x });
const EVENTS = [
  show('2027-01-05', 'Small Club', 'S', ['Streamer', 'Linked']),            // only the headliner is missing
  show('2027-01-09', 'Big Hall', 'L', ['Linked', 'Streamer', 'Nobody']),     // openers missing
  show('2027-01-03', 'Mystery Room', undefined, ['Maybe', 'Nobody']),        // no one linked
  show('2027-01-04', 'Small Club', 'S', ['Winter Tour: Live', 'Waiting']),   // a title doesn't headline
  show('2027-01-02', 'Small Club', 'S', ['Club Night'], { rec: true }),
  show('2027-01-02', 'Arena', 'XL', ['Some Team'], { et: 'sports' }),
  show('2026-12-01', 'Small Club', 'S', ['Past Act']),
];
const rows = o => plain(M.mbtRows(EVENTS, { today: '2027-01-01', links: LINKS, ...o }));
const names = rs => rs.map(r => r.name).sort();
const by = (rs, n) => rs.find(r => r.name === n);

test('rows: acts without a MusicBrainz link, grouped, with their largest venue', () => {
  const r = rows();
  assert.deepEqual(names(r), ['Maybe', 'Nobody', 'Streamer', 'Waiting']);
  assert.deepEqual(by(r, 'Streamer'), { key: 'streamer', name: 'Streamer', group: 'ready', n: 2, next: '2027-01-05', rank: 3, size: 'L', venue: 'Big Hall' });
  assert.equal(by(r, 'Maybe').group, 'confirm');
  assert.equal(by(r, 'Maybe').venue, 'Mystery Room', 'a venue with no size still shows');
  assert.equal(by(r, 'Nobody').group, 'little');
  assert.equal(by(r, 'Waiting').group, 'pending', 'not looked up yet beats the streaming link');
  assert.deepEqual(names(rows({ regions: ['East Bay'] })), []);
  assert.deepEqual(names(rows({ to: '2027-01-03' })), ['Maybe', 'Nobody']);
});

test('bill filters: no act linked, headliner not linked, only the headliner', () => {
  assert.deepEqual(names(rows({ bill: 'none' })), ['Maybe', 'Nobody', 'Waiting']);
  assert.equal(by(rows({ bill: 'none' }), 'Nobody').n, 1, 'counts only the shows that match');
  assert.deepEqual(names(rows({ bill: 'head' })), ['Maybe', 'Streamer', 'Waiting']);
  assert.equal(by(rows({ bill: 'head' }), 'Streamer').venue, 'Small Club');
  assert.deepEqual(names(rows({ bill: 'headonly' })), ['Streamer']);
});

test('"not an act" leaves the bill, can be undone, and syncs like other fixes', () => {
  let fixes = M.setLinkFix({}, 'Maybe', { na: true }, 100);
  assert.deepEqual(plain(fixes), { maybe: { t: 100, n: 'Maybe', l: {}, na: true } });
  const r = rows({ fixes, bill: 'head' });
  assert.equal(by(r, 'Maybe').group, 'na', 'still listed, to undo');
  assert.equal(by(r, 'Nobody').group, 'little', 'the next act now headlines');
  assert.equal(M.sameLinkFixes(fixes, {}), false);
  assert.equal(M.mergeLinkFixes({}, fixes).maybe.na, true);
  fixes = M.setLinkFix(fixes, 'Maybe', { na: false }, 200);
  assert.equal(fixes.maybe.na, undefined);
  const s = loadScript({ now: '2026-12-27T12:00:00Z' });
  assert.equal(s.applyAppLinkFixes_({ artists: {} }, { maybe: { t: 1, l: {}, na: true } }), 0, 'the build ignores it');
});

test('sort: the tapped key goes first, the others break ties in their old order', () => {
  assert.deepEqual(plain(M.mbtCleanOrder(undefined)), ['size', 'shows', 'date']);
  assert.deepEqual(plain(M.mbtCleanOrder(['date', 'junk', 'date'])), ['date', 'size', 'shows']);
  assert.deepEqual(plain(M.mbtSortFirst(['size', 'shows', 'date'], 'date')), ['date', 'size', 'shows']);
  const r = [['a', 1, 1, '3'], ['b', 1, 2, '4'], ['c', 4, 1, '5'], ['d', 0, 2, '1']].map(([key, rank, n, next]) => ({ key, name: key, rank, n, next, group: 'ready' }));
  const order = o => M.mbtSort(r, o).map(x => x.key).join('');
  assert.equal(order(['size', 'shows', 'date']), 'cbad');
  assert.equal(order(['shows', 'size', 'date']), 'bdca');
  assert.equal(order(['date', 'size', 'shows']), 'dabc');
  assert.equal(M.mbtFilter(r, 'ready', 'b').length, 1);
  assert.equal(M.mbtFilter(r, 'confirm', '').length, 0);
});

test('event titles: the app and the build skip the same names', () => {
  const s = loadScript({ now: '2026-12-27T12:00:00Z' });
  for (const n of ['Funhouse Tour 2: Rizo', 'Italo Frisco w/Nino MSK', 'Dance Party', 'The Band', 'Band', 'DJ', 'r', '+', 'Sigur Rós', 'A b2b B', 'X vs. Y',
    'Special Guests', 'With Honor', 'Big', 'The The', 'Presents', 'One feat. Two', 'TBA', 'Osees', 'A name that goes on and on for far too many letters', '$5 Show', 'Tom & Jerry', '']) {
    assert.equal(M.mbtIsTitle(n), s.looksLikeEventTitle_(n), n);
  }
});

test('build: an old miss is retried once, and marked np until then', () => {
  const s = loadScript({ now: '2026-12-27T12:00:00Z' });
  const miss = { tags: [], links: {}, ts: '2026-12-06', v: 4 };
  assert.equal(s.mbStaleMiss_(miss), true);
  assert.equal(s.mbStaleMiss_({ ...miss, ts: '2026-12-20' }), true, 'v2.95: every miss from before the looser rules');
  assert.equal(s.mbStaleMiss_({ ...miss, mr: 1 }), false);
  assert.equal(s.mbStaleMiss_({ ...miss, links: { musicbrainz: MB } }), false);
  assert.equal(s.mbStaleMiss_({ ...miss, manual: true }), false);
  assert.equal(s.mbStaleMiss_({ ...miss, pin: 'none' }), false);
  assert.equal(s.mbStaleMiss_(undefined), false);
  const cache = { old: miss, fresh: { ...miss, ts: '2026-12-20', mr: 1 }, found: { ...miss, tags: [{ name: 'rock', count: 4 }], links: { musicbrainz: MB } } };
  const map = plain(s.buildArtistLinksMap(cache, [{ a: ['Old', 'Fresh', 'Found', 'New One', 'Party: Night'] }], { artists: {}, venues: {} }, null));
  assert.deepEqual([map.old, map.fresh, map['new one'], map['party: night']], [{ np: 1 }, undefined, { np: 1 }, undefined]);
  assert.equal(map.found.np, undefined);
  assert.equal(plain(s.buildArtistLinksV2_(map, 't')).artistLinks.old.np, 1);
});

test('backfill: new artists before old misses; a second miss keeps the Spotify link', () => {
  const s = loadScript({ now: '2026-12-27T12:00:00Z' });
  const SP = 'https://open.spotify.com/artist/abc';
  const cache = {
    'old miss': { tags: [], links: { spotify: SP }, ts: '2026-12-06', v: 4, spAt: '2026-12-15' },
    'recent miss': { tags: [], links: {}, ts: '2026-12-20', v: 4, mr: 1, spAt: '2026-12-20' },
  };
  s.loadMbCache = () => cache;
  s.saveMbCache = () => {};
  s.readJsonFile = n => (n === 'bay_shows_merged' ? JSON.stringify({ _meta: {}, events: [{ d: '2027-01-02', a: ['Old Miss', 'Recent Miss', 'Brand New'] }] }) : '');
  const asked = [];
  s.mbLookup = n => { asked.push(n); return null; };
  s.UrlFetchApp.fetch = () => { throw new Error('offline'); };
  s.Utilities.sleep = () => {};
  s.backfillMusicBrainz();
  assert.deepEqual(asked, ['Brand New', 'Old Miss']);
  assert.equal(cache['old miss'].ts, '2026-12-27');
  assert.equal(cache['old miss'].links.spotify, SP);
  assert.equal(s.mbStaleMiss_(cache['old miss']), false, 'once only');
  assert.equal(cache['old miss'].spAt, '2026-12-15');
  // A link that came with a MusicBrainz artist goes when the artist does.
  const next = { links: {} };
  s.mbKeepNameSearchLinks_({ links: { musicbrainz: MB, spotify: SP } }, next);
  assert.deepEqual(plain(next.links), {});
});

test('backfill: a Spotify link dropped with its MusicBrainz artist is searched for again (v2.100)', () => {
  const s = loadScript({ now: '2026-12-29T18:00:00Z' });
  const SP = 'https://open.spotify.com/artist/abc';
  const cache = { drop: { tags: [{ name: 'pop', count: 8 }], links: { musicbrainz: MB, spotify: SP }, ts: '2026-09-01', v: 4, mr: 1, spAt: '2026-12-15' } };
  s.loadMbCache = () => cache;
  s.saveMbCache = () => {};
  s.readJsonFile = n => (n === 'bay_shows_merged' ? JSON.stringify({ _meta: {}, events: [{ d: '2027-01-02', a: ['Drop'] }] }) : '');
  s.mbLookup = () => null;
  s.UrlFetchApp.fetch = () => { throw new Error('offline'); };
  s.Utilities.sleep = () => {};
  s.backfillMusicBrainz();
  assert.deepEqual([cache.drop.links.spotify, cache.drop.spAt], [undefined, undefined], 'nothing holds the search off');
  // Links lost before v2.100: one more search, and only one.
  let n = 0;
  s.spotifySearchArtist_ = () => { n++; return { status: 'none' }; };
  const lost = { links: {}, mw: 'x', mr: 1, spAt: '2026-12-28' };
  assert.equal(s.spotifyEnrichEntry_(lost, 'Sid Sriram', '2026-12-29'), true);
  assert.equal(s.spotifyEnrichEntry_(lost, 'Sid Sriram', '2026-12-29'), false);
  assert.equal(s.spotifyEnrichEntry_({ links: {}, mr: 1, spAt: '2026-12-28' }, 'Plain Miss', '2026-12-29'), false);
  assert.equal(n, 1);
});

test('build: venue Size reaches every show there, once per venue in feed v2', () => {
  const s = loadScript({ now: '2026-12-27T12:00:00Z' });
  assert.deepEqual(['s', ' XL ', 'm', 'huge', '', undefined, 3].map(s.venueSize_), ['S', 'XL', 'M', null, null, null, null]);
  const ev = plain(s.classifyEvent({ date: '2027-01-02', venue: 'Ivy Room', bands: ['X'], meta: 'a/a $10 8pm', _source: 'foopee' },
    { events: {} }, {}, { 'ivy room': { genre: 'Indie/Alt', size: 'S' } }, { artists: {}, venues: {} }, null));
  assert.equal(ev.vs, 'S');
  const v2 = plain(s.buildFeedV2_({ _meta: {}, events: [ev] }));
  assert.equal(v2.venues['Ivy Room'].vs, 'S');
  assert.ok(!('vs' in v2.events[0]));
  const reg = s.fillVenueSizes_({ a: { display: 'Yoshi\'s', size: 'M' }, b: { display: 'Yoshi\'s', size: null }, c: { display: null, size: null } });
  assert.deepEqual([reg.a.size, reg.b.size, reg.c.size], ['M', 'M', null], 'alias rows share it');
});

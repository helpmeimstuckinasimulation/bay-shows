'use strict';
// Hand-set artist links (PWA v19.42 LINKFIX block + syncLinkFixesWithDrive,
// Apps Script v2.57 applyAppLinkFixes_ / weakLookupLinks_ / buildArtistLinksMap).
// Cases from the 2026-12-20 audit: Too Short is "Too $hort" on Spotify and
// MusicBrainz, so the exact-name lookup misses it; 19hz DJ "Stiff" got an
// unrelated same-name US band with no tags and no Spotify.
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
const EXPORTS = 'linkFixKey, linkFixParse, mergeLinkFixes, sameLinkFixes, setLinkFix, applyLinkFix, applyLinkFixes, linkFixActive, LINKFIX_KINDS, LINKFIX_LABELS, MB_ARTIST_URL, refileLinks, LINK_PAGE_HOSTS, LINK_SERVICES';
function loadApp() {
  const ctx = { URL };
  vm.createContext(ctx);
  vm.runInContext(block('LINKFIX') + `\n;globalThis.__l = { ${EXPORTS} };`, ctx);
  return ctx.__l;
}
const L = loadApp();
const SP = 'https://open.spotify.com/artist/';
const MBID = '66f5692f-f702-4852-ac6b-4061618864de';

test('pasted links: kind from the host, Spotify artist ids only, tracking dropped', () => {
  assert.deepEqual(plain(L.linkFixParse('https://open.spotify.com/artist/4l7dHXhHFsg2E8bk0rBqnB?si=abc123')), { kind: 'spotify', url: SP + '4l7dHXhHFsg2E8bk0rBqnB' });
  assert.deepEqual(plain(L.linkFixParse('spotify:artist:4l7dHXhHFsg2E8bk0rBqnB')), { kind: 'spotify', url: SP + '4l7dHXhHFsg2E8bk0rBqnB' });
  assert.deepEqual(plain(L.linkFixParse('https://open.spotify.com/intl-de/artist/4l7dHXhHFsg2E8bk0rBqnB')), { kind: 'spotify', url: SP + '4l7dHXhHFsg2E8bk0rBqnB' });
  assert.equal(L.linkFixParse('https://open.spotify.com/track/1234567890abcdef'), null, 'a track is not the artist');
  assert.deepEqual(plain(L.linkFixParse('sunblind.bandcamp.com')), { kind: 'bandcamp', url: 'https://sunblind.bandcamp.com/' });
  assert.equal(L.linkFixParse('https://www.instagram.com/sunblind_band/?igsh=xyz').url, 'https://www.instagram.com/sunblind_band/');
  assert.equal(L.linkFixParse('http://example.com/band').url, 'https://example.com/band', 'upgraded to https');
  assert.equal(L.linkFixParse('https://example.com/band').kind, 'homepage');
  assert.equal(L.linkFixParse('https://m.youtube.com/@band').kind, 'youtube');
  assert.equal(L.linkFixParse('https://musicbrainz.org/artist/' + MBID).kind, 'musicbrainz');
  assert.equal(L.linkFixParse('https://musicbrainz.org/search?query=x'), null);
  // v19.100: the pages "Find on Instagram" / "Find on Apple Music" open.
  assert.equal(L.linkFixParse('https://www.instagram.com/explore/search/keyword/?q=x'), null);
  assert.equal(L.linkFixParse('https://www.google.com/search?q=site%3Ainstagram.com+x'), null);
  assert.equal(L.linkFixParse('https://music.apple.com/us/search?term=x'), null);
  assert.equal(L.linkFixParse('https://music.apple.com/us/artist/x/123').kind, 'apple_music');
  assert.equal(L.linkFixParse('javascript:alert(1)'), null);
  assert.equal(L.linkFixParse('not a link'), null);
  assert.equal(L.linkFixParse(''), null);
  assert.equal(L.linkFixParse('https://user:pw@example.com/'), null);
});

test('pasted Bandcamp release pages are trimmed to the artist page', () => {
  const want = { kind: 'bandcamp', url: 'https://sunblind.bandcamp.com/' };
  for (const s of ['https://sunblind.bandcamp.com/album/some-record', 'https://sunblind.bandcamp.com/track/a-song?from=search&search_item_id=1#lyrics',
    'http://www.sunblind.bandcamp.com/music', 'Sunblind.bandcamp.com/merch/shirt', 'https://sunblind.bandcamp.com/']) {
    assert.deepEqual(plain(L.linkFixParse(s)), want, s);
  }
  for (const s of ['https://bandcamp.com/search?q=sunblind&item_type=b', 'https://bandcamp.com/tag/shoegaze', 'https://www.bandcamp.com/', 'https://daily.bandcamp.com/features/x']) {
    assert.equal(L.linkFixParse(s), null, s + ' is not an artist');
  }
});

test('the app key matches the build key (artistCacheKey) and the artist page', () => {
  const s = loadScript({ now: '2026-12-20T12:00:00Z' });
  for (const n of ['Too Short', 'Too $hort', '  Sigur Rós ', 'Mø', 'Björk', 'Łona', 'E-40', 'DJ Caro']) {
    assert.equal(L.linkFixKey(n), s.artistCacheKey(n), n);
  }
});

test('set, merge newest wins per artist, reset is kept as a record', () => {
  let st = L.setLinkFix({}, 'Too Short', { l: { spotify: SP + 'a' } }, 100);
  assert.deepEqual(plain(st), { 'too short': { t: 100, n: 'Too Short', l: { spotify: SP + 'a' } } });
  st = L.setLinkFix(st, 'Stiff', { l: {}, x: true }, 200);
  assert.equal(st.stiff.x, true);
  const other = { 'too short': { t: 150, n: 'Too Short', l: { bandcamp: 'https://x.bandcamp.com/' } }, stiff: { t: 50, n: 'Stiff', l: {} } };
  const m = plain(L.mergeLinkFixes(st, other));
  assert.deepEqual(m['too short'].l, { bandcamp: 'https://x.bandcamp.com/' }, 'newer remote wins');
  assert.equal(m.stiff.x, true, 'newer local wins');
  const reset = L.setLinkFix(m, 'Stiff', { l: {}, x: false }, 300);
  assert.deepEqual(plain(reset.stiff), { t: 300, n: 'Stiff', l: {} });
  assert.equal(L.linkFixActive(reset.stiff), false);
  // Same-ms edits still move forward so they beat the record they replace.
  assert.ok(L.setLinkFix(reset, 'Stiff', { x: true }, 300).stiff.t > 300);
  // Junk is dropped: bad records, non-https links, unknown kinds.
  const j = plain(L.mergeLinkFixes({ a: { t: 'x' }, b: null, c: { t: 5, l: { spotify: 'javascript:x', evil: 'https://e.com', bandcamp: 'https://b.bandcamp.com/' } } }, null));
  assert.deepEqual(j, { c: { t: 5, n: '', l: { bandcamp: 'https://b.bandcamp.com/' } } });
  assert.ok(L.sameLinkFixes(m, plain(m)));
  assert.ok(!L.sameLinkFixes(m, reset));
});

test('shown links: hand links on top, wrong match hides the lookup, genre stays', () => {
  const feed = {
    'too short': { g: 'Hip-Hop/R&B' },
    stiff: { mw: MBID },
    cursive: { spotify: SP + 'c', musicbrainz: 'https://musicbrainz.org/artist/x', g: 'Indie/Alt' },
  };
  const fixes = {
    'too short': { t: 1, n: 'Too Short', l: { spotify: SP + 'ts' } },
    stiff: { t: 1, n: 'Stiff', l: {}, x: true },
    cursive: { t: 1, n: 'Cursive', l: { bandcamp: 'https://cursive.bandcamp.com/' } },
    gone: { t: 1, n: 'Gone', l: {} },
  };
  const out = plain(L.applyLinkFixes(feed, fixes));
  assert.deepEqual(out['too short'], { g: 'Hip-Hop/R&B', spotify: SP + 'ts' });
  assert.deepEqual(out.stiff, {}, 'wrong match drops the possible MusicBrainz id too');
  assert.equal(out.cursive.spotify, SP + 'c');
  assert.equal(out.cursive.bandcamp, 'https://cursive.bandcamp.com/');
  assert.equal(out.gone, undefined, 'a reset record adds nothing');
  assert.equal(L.applyLinkFixes(feed, {}), feed, 'no fixes = same object (no re-render churn)');
  // Confirming a possible MusicBrainz match = a hand-set musicbrainz link.
  const conf = plain(L.applyLinkFix({ mw: MBID }, { t: 2, l: { musicbrainz: L.MB_ARTIST_URL + MBID } }));
  assert.deepEqual(conf, { musicbrainz: 'https://musicbrainz.org/artist/' + MBID });
  for (const k of L.LINKFIX_KINDS) assert.ok(L.LINKFIX_LABELS[k], k);
});

// ── Drive sync ───────────────────────────────────────────────────────────────
function fakeDrive(files) {
  const store = { ...files };
  const writes = [];
  const fetch = async (url, opts = {}) => {
    const u = new URL(url);
    const m = (opts.method || 'GET').toUpperCase();
    if (u.pathname === '/drive/v3/files' && m === 'GET') {
      const name = /name='([^']+)'/.exec(u.searchParams.get('q'))[1];
      return Response.json({ files: name in store ? [{ id: 'id:' + name, name }] : [] });
    }
    if (u.pathname === '/drive/v3/files' && m === 'POST') {
      const { name } = JSON.parse(opts.body);
      store[name] = '';
      return Response.json({ id: 'id:' + name });
    }
    const name = decodeURIComponent(u.pathname.split('/').pop()).slice(3);
    if (u.pathname.startsWith('/drive/v3/files/') && m === 'GET') {
      if (!(name in store)) return new Response('not found', { status: 404 });
      return new Response(store[name], { status: 200 });
    }
    if (u.pathname.startsWith('/upload/') && m === 'PATCH') {
      store[name] = await opts.body.get('file').text();
      writes.push(name);
      return Response.json({ id: 'id:' + name });
    }
    return new Response('?', { status: 400 });
  };
  return { store, writes, fetch, json: n => (store[n] ? JSON.parse(store[n]) : null) };
}
const FILE = 'bay_shows_artist_fixes.json';
function device(drive, local) {
  const ls = new Map(Object.entries(local || {}).map(([k, v]) => [k, JSON.stringify(v)]));
  const ctx = {
    fetch: drive.fetch, setTimeout, clearTimeout, AbortController, FormData, Blob, Response, URL, encodeURIComponent, Promise, JSON, Object, Array, Math, Date, Error, Set,
    _driveFileIds: {}, _saveFileIdCache() {},
    lsGet: (k, fb = null) => (ls.has(k) ? JSON.parse(ls.get(k)) : fb),
    lsSet: (k, v) => ls.set(k, JSON.stringify(v)),
    todayStr: () => '2026-12-20', GDRIVE_AUTH_KEY: 'auth',
  };
  vm.createContext(ctx);
  vm.runInContext(block('LINKFIX') + '\n' + block('DRIVE_IO') + '\n;globalThis.__d = { syncLinkFixesWithDrive, setLinkFix };', ctx);
  return {
    sync: () => ctx.__d.syncLinkFixesWithDrive('tok'),
    fixes: () => ctx.lsGet('bay-artist-fixes-v1', {}),
    set: (name, patch, t) => ctx.lsSet('bay-artist-fixes-v1', ctx.__d.setLinkFix(ctx.lsGet('bay-artist-fixes-v1', {}), name, patch, t)),
  };
}

test('two devices: a fix on the phone reaches the laptop; nothing written when there is nothing', async () => {
  const drive = fakeDrive({});
  const laptop = device(drive);
  await laptop.sync();
  assert.deepEqual(drive.writes, [], 'no fixes anywhere: no write');
  const phone = device(drive);
  phone.set('Too Short', { l: { spotify: SP + 'ts' } }, 1000);
  await phone.sync();
  assert.deepEqual(drive.json(FILE)['too short'].l, { spotify: SP + 'ts' });
  await laptop.sync();
  assert.deepEqual(laptop.fixes()['too short'].l, { spotify: SP + 'ts' });
  // Laptop resets it later; the phone's older copy can't bring it back.
  laptop.set('Too Short', { l: {}, x: false }, 2000);
  await laptop.sync();
  await phone.sync();
  assert.deepEqual(phone.fixes()['too short'].l, {});
  assert.deepEqual(drive.json(FILE)['too short'].l, {});
  const n = drive.writes.length;
  await phone.sync();
  assert.equal(drive.writes.length, n, 'in sync: no write');
});

// ── Build side ───────────────────────────────────────────────────────────────
const MB = n => 'https://musicbrainz.org/artist/' + String(n).padStart(8, '0') + '-0000-0000-0000-000000000000';
test('build: app fixes go on top of the sheet, x hides lookup links, junk ignored', () => {
  const s = loadScript({ now: '2026-12-20T12:00:00Z' });
  const overrides = { artists: { cursive: { tags: ['emo'], genre: 'Punk/HC', links: { homepage: 'https://sheet.example/' }, clearLinks: false } }, venues: {} };
  const n = s.applyAppLinkFixes_(overrides, {
    'too short': { t: 1, n: 'Too Short', l: { spotify: SP + 'ts' } },
    cursive: { t: 1, l: { homepage: 'https://app.example/', bandcamp: 'https://cursive.bandcamp.com/' } },
    stiff: { t: 1, l: {}, x: true },
    reset: { t: 1, l: {} },
    bad: { t: 1, l: { spotify: 'javascript:alert(1)', evil: 'https://e.com/' } },
  });
  assert.equal(n, 3);
  const a = plain(overrides.artists);
  assert.deepEqual(a['too short'], { tags: [], genre: '', links: { spotify: SP + 'ts' }, clearLinks: false });
  assert.deepEqual(a.cursive, { tags: ['emo'], genre: 'Punk/HC', links: { homepage: 'https://app.example/', bandcamp: 'https://cursive.bandcamp.com/' }, clearLinks: false });
  assert.equal(a.stiff.clearLinks, true);
  assert.equal(a.reset, undefined);
  assert.equal(a.bad, undefined);
  assert.equal(s.applyAppLinkFixes_(overrides, null), 0);
  assert.equal(s.applyAppLinkFixes_(overrides, []), 0);

  const cache = {
    stiff: { links: { musicbrainz: MB(1), discogs: 'https://www.discogs.com/artist/4041590' } },
    'san francisco 49ers': { links: { lastfm: 'https://www.last.fm/music/San+Francisco+49ers' } },
    sweat: { links: { musicbrainz: MB(2), instagram: 'https://www.instagram.com/sweat_rockers/' } },
    godstomper: { tags: [{ name: 'grindcore', count: 1 }], links: { musicbrainz: MB(3) } },
    moth: { links: { musicbrainz: MB(4) } },
  };
  const events = [{ a: ['Stiff', 'moth', 'San Francisco 49ers'] }, { a: ['Sweat', 'Godstomper', 'Too Short'] }];
  const ov = { artists: { moth: { tags: [], genre: '', links: { musicbrainz: MB(4) }, clearLinks: false } }, venues: {} };
  s.applyAppLinkFixes_(ov, { 'too short': { t: 1, l: { spotify: SP + 'ts' } } });
  const map = plain(s.buildArtistLinksMap(cache, events, ov, null));
  assert.deepEqual(map.stiff, { mw: '00000001-0000-0000-0000-000000000000' }, 'unconfirmed: links held back, id kept');
  assert.equal(map['san francisco 49ers'], undefined, 'Last.fm-only guess: nothing');
  assert.equal(map.sweat.musicbrainz, MB(2), 'another kind of link confirms the match');
  assert.equal(map.godstomper.musicbrainz, MB(3), 'tags confirm the match');
  assert.equal(map.moth.musicbrainz, MB(4), 'a person-set row keeps it');
  assert.equal(map['too short'].spotify, SP + 'ts');
  const v2 = plain(s.buildArtistLinksV2_(map, 't'));
  assert.equal(v2.artistLinks.stiff.mw, '00000001-0000-0000-0000-000000000000', 'mw survives the v2 links part');
});

test('the artist page offers Fix links to the owner only, and syncs them as kind "links"', () => {
  assert.ok(html.includes("isOwner && onSetLinkFix && React.createElement(\"button\""));
  assert.ok(html.includes("isOwner: !!(driveUser && lsGet(ADMIN_KEY, false))"));
  assert.ok(html.includes("if (!lsGet(ADMIN_KEY, false)) return Promise.resolve(null);"));
  assert.ok(html.includes("trackedSync('links'"));
  assert.ok(html.includes("notePending('links')"));
  assert.ok(html.includes("links: syncLinks"));
  assert.ok(/ARTIST_FIXES_FILE = 'bay_shows_artist_fixes.json'/.test(fs.readFileSync(path.join(__dirname, '..', 'src', 'ArtistLookup.js'), 'utf8')));
  assert.ok(html.includes("const GOOG_LINKFIX_FILE = 'bay_shows_artist_fixes.json';"));
  // v19.43: the iOS Spotify app searched for "artists" when the link ended in /artists.
  assert.ok(html.includes("href: `https://open.spotify.com/search/${q}`"));
  assert.ok(!html.includes('open.spotify.com/search/${q}/'));
  // v19.100
  assert.ok(html.includes("href: `https://www.google.com/search?q=site%3Amusic.apple.com%2Fus%2Fartist+${q}`"));
  assert.ok(html.includes("href: `https://www.google.com/search?q=site%3Ainstagram.com+${q}`"));
  // v19.105: each finder hides once that service's link is saved in Fix links.
  for (const [k, l] of [['spotify', 'Spotify'], ['apple_music', 'Apple Music'], ['bandcamp', 'Bandcamp'], ['instagram', 'Instagram'], ['musicbrainz', 'MusicBrainz']]) {
    assert.match(html, new RegExp(`!own\\.${k} && React\\.createElement\\("a", .*"Find on ${l} `), l);
  }
  // v19.44: iOS zooms into inputs/selects under 16px.
  for (const m of html.matchAll(/createElement\("(?:input|select|textarea)",\s*\{[^]*?style:\s*\{([^}]*)\}/g)) {
    const fs = /fontSize:\s*'(\d+)px'/.exec(m[1]);
    if (fs) assert.ok(+fs[1] >= 16, 'input/select under 16px: ' + m[1].slice(0, 80));
  }
});

// v2.64: a MusicBrainz link from Fix links re-points the cache entry.
test('build: an app MusicBrainz link pins the cache entry to that MB artist', () => {
  const s = loadScript({ now: '2026-12-21T12:00:00Z' });
  s.Utilities.sleep = () => {};
  const calls = [];
  const id = '00000009-0000-0000-0000-000000000000';
  s.UrlFetchApp = { fetch(url) {
    calls.push(url);
    const body = JSON.stringify({ id, name: 'Too $hort', tags: [{ name: 'hip hop', count: 5 }, { name: 'west coast hip hop', count: 3 }],
      relations: [{ 'target-type': 'url', type: 'free streaming', url: { resource: 'https://open.spotify.com/artist/abc' } },
                  { 'target-type': 'url', type: 'official homepage', url: { resource: 'https://tooshort.com/' } }] });
    return { getResponseCode: () => 200, getContentText: () => body, getHeaders: () => ({}) };
  } };
  const cache = {
    'too short': { tags: [], links: {}, ts: '2026-12-01', spAt: '2026-12-10' },
    stiff: { tags: [{ name: 'rock', count: 1 }], links: { musicbrainz: MB(1) }, mbid: MB(1).slice(-36), ts: '2026-12-01' },
    old: { tags: [], links: {}, ts: '2026-12-01', pin: 'none' },
    other: { tags: [], links: {}, ts: '2026-12-01' },
  };
  const fixes = {
    'too short': { t: 1, l: { musicbrainz: 'https://musicbrainz.org/artist/' + id } },
    stiff: { t: 1, l: {}, x: true },
  };
  const r = plain(s.mbPinFromAppFixes_(cache, fixes, '2026-12-21'));
  assert.deepEqual(r, { pinned: 1, cleared: 1, unpinned: 1, pending: 0 });
  assert.equal(calls.length, 1);
  assert.match(calls[0], /\/artist\/00000009-[^?]*\?fmt=json&inc=url-rels\+tags$/);
  const t = plain(cache['too short']);
  assert.equal(t.pin, id);
  assert.equal(t.mbid, id);
  assert.equal(t.mbName, 'Too $hort');
  assert.deepEqual(t.tags.map(x => x.name), ['hip hop', 'west coast hip hop']);
  assert.equal(t.links.musicbrainz, 'https://musicbrainz.org/artist/' + id);
  assert.equal(t.links.homepage, 'https://tooshort.com/');
  assert.ok(Object.values(t.links).includes('https://open.spotify.com/artist/abc'));
  assert.equal(t.spAt, undefined, 'MB gave Spotify');
  assert.equal(cache.stiff.pin, 'none');
  assert.deepEqual(plain(cache.stiff.tags), [], 'wrong match tags dropped');
  assert.equal(cache.old.pin, undefined, 'fix gone: unpinned');
  assert.equal(cache.old.ts, '2000-01-01', 'and looked up again');
  assert.equal(cache.other.pin, undefined);
  // Pinned entries skip the name lookup and the weak-match hold-back.
  assert.equal(s.mbNeedsLookup(cache['too short'], '2030-01-01', '2030-01-01'), false);
  assert.equal(s.weakLookupLinks_({ pin: id, tags: [], links: { musicbrainz: MB(9) } }), false);
  // Second run: already pinned, no MB call.
  s.mbPinFromAppFixes_(cache, fixes, '2026-12-22');
  assert.equal(calls.length, 1);
  // Unreadable fixes file changes nothing.
  assert.deepEqual(plain(s.mbPinFromAppFixes_(cache, null, '2026-12-22')), { pinned: 0, cleared: 0, unpinned: 0, pending: 0 });
  assert.equal(cache['too short'].pin, id);
});

test('app: a corrected MusicBrainz link drops the wrong artist\'s links', () => {
  const { applyLinkFix } = L;
  const base = { spotify: 'https://open.spotify.com/artist/wrong', homepage: 'http://www.wrong.com/', discogs: 'https://www.discogs.com/artist/1', musicbrainz: MB(1), g: 'Latin' };
  const own = { spotify: 'https://open.spotify.com/artist/right', musicbrainz: MB(2) };
  assert.deepEqual(plain(applyLinkFix(base, { t: 1, l: own })), { g: 'Latin', ...own });
  // Same MusicBrainz artist (confirmed, or the build has caught up): links stay.
  assert.equal(applyLinkFix(base, { t: 1, l: { musicbrainz: MB(1).toUpperCase().replace('HTTPS://MUSICBRAINZ.ORG/ARTIST', 'https://musicbrainz.org/artist') } }).homepage, base.homepage);
  // Other fixes, and links found by name with no MusicBrainz match: unchanged.
  assert.equal(applyLinkFix(base, { t: 1, l: { spotify: own.spotify } }).homepage, base.homepage);
  assert.equal(applyLinkFix({ spotify: base.spotify }, { t: 1, l: { musicbrainz: MB(2) } }).spotify, base.spotify);
});

test('build: a replaced match is dropped before the backfill pins the new one', () => {
  const s = loadScript({ now: '2026-12-26T12:00:00Z' });
  const wrong = n => ({ tags: [{ name: 'salsa', count: 1 }], links: { spotify: 'https://open.spotify.com/artist/wrong', homepage: 'http://www.wrong.com/', musicbrainz: MB(n) }, ts: '2026-12-06', mbid: MB(n).slice(-36) });
  const cache = { lucrecia: wrong(1), same: wrong(3), stiff: wrong(4), byname: { tags: [], links: { spotify: 'https://open.spotify.com/artist/ok' }, ts: '2026-12-06' }, other: wrong(5) };
  const fixes = {
    lucrecia: { t: 1, l: { musicbrainz: MB(2) } }, same: { t: 1, l: { musicbrainz: MB(3) } },
    stiff: { t: 1, l: {}, x: true }, byname: { t: 1, l: { musicbrainz: MB(6) } },
  };
  assert.equal(s.mbDropReplaced_(cache, fixes), 2);
  assert.deepEqual(plain(cache.stiff.tags), []);
  assert.ok(cache.same.links.homepage && cache.byname.links.spotify && cache.other.links.homepage);
  const ov = { artists: {}, venues: {} };
  s.applyAppLinkFixes_(ov, fixes);
  const map = plain(s.buildArtistLinksMap(cache, [{ a: ['Lucrecia'] }], ov, {}));
  assert.deepEqual(map.lucrecia, { musicbrainz: MB(2) });
  assert.equal(s.mbDropReplaced_(cache, null), 0, 'unreadable fixes file changes nothing');
  // Once pinned, the entry is left alone.
  assert.equal(s.mbDropReplaced_({ a: { ...wrong(2), pin: MB(2).slice(-36) } }, { a: { t: 1, l: { musicbrainz: MB(2) } } }), 0);
});

test('backfill: the Spotify name search can\'t bring back the replaced artist\'s link', () => {
  const s = loadScript({ now: '2026-12-26T12:00:00Z' });
  s.Utilities.sleep = () => {};
  s.mbFetchJson_ = () => ({ ok: true, data: { name: 'Lucrecia', relations: [], tags: [] } });
  let found = 'wrong';
  s.spotifySearchArtist_ = () => ({ status: 'found', url: 'https://open.spotify.com/artist/' + found });
  const entry = extra => ({ tags: [], links: { spotify: 'https://open.spotify.com/artist/wrong', musicbrainz: MB(1) }, ts: '2026-12-06', mbid: MB(1).slice(-36), ...extra });
  const fixes = { a: { t: 1, l: { musicbrainz: MB(2) } }, b: { t: 1, l: { musicbrainz: MB(2) } } };
  const cache = { a: entry(), b: entry({ spAt: '2026-12-01' }) };
  s.mbPinFromAppFixes_(cache, fixes, '2026-12-26');
  assert.equal(cache.a.notSp, 'wrong');
  assert.equal(cache.b.notSp, undefined, 'found by name, not through the wrong artist');
  s.spotifyEnrichEntry_(cache.a, 'Lucrecia', '2026-12-26');
  assert.equal(cache.a.links.spotify, undefined);
  delete cache.a.spAt; found = 'right';
  s.spotifyEnrichEntry_(cache.a, 'Lucrecia', '2026-12-26');
  assert.equal(cache.a.links.spotify, 'https://open.spotify.com/artist/right');
});

test('build: a failed MB call leaves the entry for the next run', () => {
  const s = loadScript({ now: '2026-12-21T12:00:00Z' });
  s.Utilities.sleep = () => {};
  s.UrlFetchApp = { fetch() { return { getResponseCode: () => 503, getContentText: () => '{}', getHeaders: () => ({}) }; } };
  const cache = { x: { tags: [], links: {}, ts: '2026-12-01' } };
  const r = plain(s.mbPinFromAppFixes_(cache, { x: { t: 1, l: { musicbrainz: MB(4) } } }, '2026-12-21'));
  assert.equal(r.pending, 1);
  assert.equal(cache.x.pin, undefined);
});

test('a pasted MusicBrainz tab is trimmed to the artist (v19.107)', () => {
  const url = 'https://musicbrainz.org/artist/' + MBID;
  for (const tail of ['', '/', '/relationships', '/tags?x=1']) assert.deepEqual(plain(L.linkFixParse(url + tail)), { kind: 'musicbrainz', url });
  assert.equal(L.linkFixParse('https://musicbrainz.org/release/' + MBID), null);
});

test('streaming services and link pages are their own kinds (v19.109)', () => {
  const ok = {
    'https://www.deezer.com/us/artist/2481?utm_source=x': ['deezer', 'https://www.deezer.com/artist/2481'],
    'https://link.deezer.com/s/31aEpblnSr?x=1': ['deezer', 'https://link.deezer.com/s/31aEpblnSr'],
    'https://listen.tidal.com/artist/4501': ['tidal', 'https://tidal.com/artist/4501'],
    'https://tidal.com/browse/artist/4501/u': ['tidal', 'https://tidal.com/artist/4501'],
    'https://music.amazon.com/artists/B006QQ51J2/band?ref=x': ['amazon_music', 'https://music.amazon.com/artists/B006QQ51J2'],
    'https://music.amazon.co.uk/artists/B006QQ51J2': ['amazon_music', 'https://music.amazon.co.uk/artists/B006QQ51J2'],
    'https://music.youtube.com/channel/UCab-c_1?si=x': ['youtube_music', 'https://music.youtube.com/channel/UCab-c_1'],
    'https://www.qobuz.com/us-en/interpreter/nitepunk/3241976': ['qobuz', 'https://www.qobuz.com/us-en/interpreter/nitepunk/3241976'],
    'https://open.qobuz.com/artist/3241976': ['qobuz', 'https://open.qobuz.com/artist/3241976'],
    'https://www.pandora.com/artist/brandee-younger/ARabc123?part=ug': ['pandora', 'https://www.pandora.com/artist/brandee-younger/ARabc123'],
    'https://www.iheart.com/artist/brandee-younger-30970802/albums/': ['iheart', 'https://www.iheart.com/artist/brandee-younger-30970802/'],
    'audiomack.com/dablixx-osha': ['audiomack', 'https://audiomack.com/dablixx-osha'],
    'https://www.mixcloud.com/andrea_mi/uploads/': ['mixcloud', 'https://www.mixcloud.com/andrea_mi/'],
    'https://linktr.ee/band?utm_source=share': ['linkpage', 'https://linktr.ee/band'],
    'https://distrokid.com/hyperfollow/band/song': ['linkpage', 'https://distrokid.com/hyperfollow/band/song'],
    'https://band.lnk.to/': ['linkpage', 'https://band.lnk.to/'],
    'https://notlinktr.ee/band': ['homepage', 'https://notlinktr.ee/band'],
  };
  for (const s in ok) assert.deepEqual(plain(L.linkFixParse(s)), { kind: ok[s][0], url: ok[s][1] }, s);
  for (const s of ['https://www.deezer.com/album/1', 'https://tidal.com/album/1', 'https://music.amazon.com/albums/B006QQ51J2', 'https://music.youtube.com/search?q=x',
    'https://www.qobuz.com/us-en/album/x/1', 'https://www.pandora.com/artist/x/album/ALx', 'https://www.iheart.com/live/kfog-1/', 'https://audiomack.com/x/song/y',
    'https://www.mixcloud.com/station/some-show/', 'https://linktr.ee/']) assert.equal(L.linkFixParse(s), null, s);
  for (const k of [...Object.keys(L.LINK_SERVICES), 'linkpage']) assert.ok(L.LINKFIX_KINDS.includes(k) && L.LINKFIX_LABELS[k], k);
});

test('links saved as Website before move to their own kind, in the app and the build (v19.109 / v2.98)', () => {
  const { refileArtistLinks_, LINK_PAGE_HOSTS_, ARTIST_FIX_KINDS_, ARTIST_LINK_KEYS, mbLinkKeyFromUrl, buildArtistLinksMap } = loadScript();
  assert.deepEqual(plain(LINK_PAGE_HOSTS_), plain(L.LINK_PAGE_HOSTS));
  for (const k of L.LINKFIX_KINDS) assert.ok(ARTIST_FIX_KINDS_[k] === 1 && plain(ARTIST_LINK_KEYS).includes(k), k);
  const dz = 'https://www.deezer.com/artist/1', yt = 'https://music.youtube.com/channel/UCa', site = 'https://band.example/';
  for (const f of [L.refileLinks, refileArtistLinks_]) {
    assert.deepEqual(plain(f({ homepage: dz, youtube: yt })), { deezer: dz, youtube_music: yt });
    assert.deepEqual(plain(f({ homepage: 'https://linktr.ee/band' })), { linkpage: 'https://linktr.ee/band' });
    assert.deepEqual(plain(f({ homepage: site, youtube: 'https://www.youtube.com/@b' })), { homepage: site, youtube: 'https://www.youtube.com/@b' });
    assert.deepEqual(plain(f({ homepage: dz, deezer: dz + '2' })), { deezer: dz + '2' });
  }
  assert.deepEqual(plain(L.mergeLinkFixes({ x: { t: 1, n: 'X', l: { homepage: dz } } }, null)).x.l, { deezer: dz });
  const kinds = { [yt]: 'youtube_music', 'https://www.youtube.com/@b': 'youtube', 'https://tidal.com/artist/1': 'tidal', 'https://store.tidal.com/artist/1': null, 'https://www.iheart.com/artist/x-1/': 'iheart' };
  for (const u in kinds) assert.equal(mbLinkKeyFromUrl(u), kinds[u], u);
  const map = plain(buildArtistLinksMap({ band: { tags: [], links: { homepage: 'http://linktr.ee/band', deezer: dz, spotify: SP + 'x' } } }, [{ a: ['Band'] }], null, null));
  assert.equal(map.band.linkpage, 'http://linktr.ee/band');
  assert.equal(map.band.homepage, undefined);
});

test('click tracking is dropped from pasted and saved links, nothing else (v19.110)', () => {
  const cases = {
    'https://www.band.example/?utm_content=link_in_bio&fbclid=PAdG_aem_x-1&utm_source=ig&utm_medium=social': 'https://www.band.example/',
    'https://band.example/?page_id=7&utm_source=linktree&lang=en%20us': 'https://band.example/?page_id=7&lang=en%20us',
    'https://band.example/shows?id=3&ref=home': 'https://band.example/shows?id=3&ref=home',
    'https://www.youtube.com/@band?si=hb5PyrDg&feature=shared': 'https://www.youtube.com/@band',
    'https://www.youtube.com/playlist?list=PL1&si=x': 'https://www.youtube.com/playlist?list=PL1',
    'https://music.apple.com/us/artist/x/123?uo=4&itsct=y&ls=1': 'https://music.apple.com/us/artist/x/123',
    'https://linktr.ee/band?utm_source=linktree_profile_share&ltsid=abc': 'https://linktr.ee/band',
  };
  for (const u in cases) assert.equal(L.linkFixParse(u).url, cases[u], u);
  const [homepage] = Object.keys(cases);
  const l = { homepage, youtube: 'https://www.youtube.com/@band?si=x' };
  assert.deepEqual(plain(L.mergeLinkFixes({ x: { t: 1, n: 'X', l } }, null)).x.l, { homepage: cases[homepage], youtube: 'https://www.youtube.com/@band' });
});

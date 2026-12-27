'use strict';
// "Tag on MusicBrainz" / "Add to MusicBrainz" artist-page link (index.html v19.32, MBTAG block).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function load() {
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
  const m = html.match(/\/\/ MBTAG_BEGIN[\s\S]*?\/\/ MBTAG_END/);
  assert.ok(m, 'index.html is missing the MBTAG_BEGIN/END block');
  const ctx = { URLSearchParams, URL };
  vm.createContext(ctx);
  vm.runInContext(html.match(/\/\/ LINKFIX_BEGIN[\s\S]*?\/\/ LINKFIX_END/)[0] + '\n' + m[0] + '\n;globalThis.__m = { mbTagLink, mbCreateLinks, mbSortName, mbMissingLinks, mbAddLinksUrl, mbUrlKey, setMbTagChoices, MB_TAG_CHOICES, MB_TOP_CHOICES, mbConnectResultFromHash };', ctx);
  return Object.assign(ctx.__m.mbTagLink, ctx.__m);
}

const ID = 'a74b1b7f-71a5-4011-9441-d0b5e4122711';

test('known MBID links to the tag page', () => {
  const f = load();
  for (const u of [`https://musicbrainz.org/artist/${ID}`, `https://musicbrainz.org/artist/${ID}/`, `https://musicbrainz.org/artist/${ID.toUpperCase()}`]) {
    const r = f(u, 'Radiohead');
    assert.equal(r.href, `https://musicbrainz.org/artist/${ID}/tags`);
    assert.equal(r.label, 'Tag on MusicBrainz');
  }
});

test('no usable MBID: no tag page; the create form is seeded as band or person', () => {
  const f = load();
  for (const u of [undefined, '', 'https://musicbrainz.org/search?query=x', `https://evil.com/artist/${ID}`,
                   `https://musicbrainz.org.evil.com/artist/${ID}`, `https://musicbrainz.org/artist/${ID}/edit`]) {
    assert.equal(f(u), null, String(u));
  }
  const [band, person] = f.mbCreateLinks(' Sad & Lonely Boys ');
  assert.equal(band.label, 'Add band to MusicBrainz');
  assert.equal(band.href, 'https://musicbrainz.org/artist/create?edit-artist.name=Sad+%26+Lonely+Boys&edit-artist.sort_name=Sad+%26+Lonely+Boys&edit-artist.type_id=2');
  assert.equal(person.label, 'Add person to MusicBrainz');
  assert.equal(new URL(f.mbCreateLinks('Dave Koz')[1].href).searchParams.get('edit-artist.sort_name'), 'Koz, Dave');
  assert.equal(new URL(person.href).searchParams.get('edit-artist.type_id'), '1');
});

test('no name gives nothing', () => {
  const f = load();
  assert.equal(f.mbCreateLinks('').length, 0);
  assert.equal(f.mbCreateLinks(null).length, 0);
});

test('sort names follow the MusicBrainz guideline', () => {
  const { mbSortName } = load();
  const band = { 'The Beatles': 'Beatles, The', 'A Perfect Circle': 'Perfect Circle, A', 'An Epic at Best': 'Epic at Best, An',
    'Los Lobos': 'Lobos, Los', 'Maroon 5': 'Maroon 5', 'Cypress Hill': 'Cypress Hill', 'St. Lunatics': 'Saint Lunatics',
    'Blood  Compact': 'Blood Compact', 'Therapy': 'Therapy', 'A$AP Mob': 'A$AP Mob' };
  for (const n in band) assert.equal(mbSortName(n, false), band[n]);
  const person = { 'Eric Clapton': 'Clapton, Eric', 'DJ Shah': 'Shah, DJ', 'DJ Jazzy Jeff': 'Jazzy Jeff, DJ', 'Mozhgan': 'Mozhgan',
    'Harry Connick, Jr.': 'Connick, Harry, Jr.', 'Harry Connick Jr.': 'Connick, Harry, Jr.', 'Bart Van den Bossche': 'Van den Bossche, Bart',
    'Rebecca St. James': 'Saint James, Rebecca', 'Stevie Ray Vaughan': 'Vaughan, Stevie Ray', 'The Weeknd': 'Weeknd, The',
    'La Do\u00f1a': 'Do\u00f1a, La', 'La Monte Young': 'Young, La Monte' };
  for (const n in person) assert.equal(mbSortName(n, true), person[n]);
});

const LINKS = {
  spotify: 'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb',
  bandcamp: 'https://godstomper.bandcamp.com/',
  homepage: 'http://www.godstomper.com',
  instagram: 'https://www.instagram.com/godstomper',
  musicbrainz: `https://musicbrainz.org/artist/${ID}`,
  lastfm: 'https://www.last.fm/music/Godstomper',
  junk: 'https://example.com/x',
};

test('missing links skip what MB already has (normalized) and unknown keys', () => {
  const { mbMissingLinks } = load();
  const have = ['https://open.spotify.com/intl-de/artist/4Z8W4fKeB5YxbusRsdQVPb?si=1', 'https://godstomper.bandcamp.com'];
  const out = mbMissingLinks(LINKS, have);
  assert.equal(JSON.stringify(out.map(l => [l.key, l.type])), JSON.stringify([["homepage", 183], ["instagram", 192]]));
  assert.equal(mbMissingLinks(LINKS, null).map(l => l.key).join(), 'homepage,spotify,bandcamp,instagram');
  assert.equal(mbMissingLinks({ spotify: 'javascript:alert(1)', homepage: 'ftp://x.com' }, []).length, 0);
  assert.equal(mbMissingLinks(undefined, []).length, 0);
});

test('edit URL seeds url text + link type ids; null when nothing to add', () => {
  const { mbMissingLinks, mbAddLinksUrl } = load();
  const miss = mbMissingLinks(LINKS, ['https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb', 'https://godstomper.bandcamp.com/']);
  const u = new URL(mbAddLinksUrl(LINKS.musicbrainz, miss));
  assert.equal(u.origin + u.pathname, `https://musicbrainz.org/artist/${ID}/edit`);
  assert.equal(u.searchParams.get('edit-artist.url.0.text'), 'http://www.godstomper.com');
  assert.equal(u.searchParams.get('edit-artist.url.0.link_type_id'), '183');
  assert.equal(u.searchParams.get('edit-artist.url.1.text'), 'https://www.instagram.com/godstomper');
  assert.equal(u.searchParams.get('edit-artist.url.1.link_type_id'), '192');
  assert.equal(u.searchParams.get('edit-artist.name'), null);
  assert.equal(mbAddLinksUrl(LINKS.musicbrainz, []), null);
  assert.equal(mbAddLinksUrl('https://example.com/artist/' + ID, miss), null);
});

test('create form also seeds our links', () => {
  const f = load();
  const u = new URL(f.mbCreateLinks('Godstomper', { spotify: LINKS.spotify })[0].href);
  assert.equal(u.pathname, '/artist/create');
  assert.equal(u.searchParams.get('edit-artist.name'), 'Godstomper');
  assert.equal(u.searchParams.get('edit-artist.url.0.text'), LINKS.spotify);
  assert.equal(u.searchParams.get('edit-artist.url.0.link_type_id'), '194');
});

test('picker choices from the feed: validated, per subgenre', () => {
  const { setMbTagChoices, MB_TAG_CHOICES, MB_TOP_CHOICES } = load();
  setMbTagChoices({ 'Shoegaze/Dream Pop': ['dream pop', 'shoegaze'], Techno: ['techno', '<b>x</b>', 7], 'Club/Global': [], Bad: 'x' });
  assert.equal(JSON.stringify(MB_TAG_CHOICES), JSON.stringify({ 'Shoegaze/Dream Pop': ['dream pop', 'shoegaze'], Techno: ['techno'] }));
  setMbTagChoices(undefined);
  assert.equal(Object.keys(MB_TAG_CHOICES).length, 0);
  setMbTagChoices(['x'], { Electronic: ['electronic', '<i>'], Rock: 'rock' });
  assert.equal(JSON.stringify(MB_TOP_CHOICES), '{"Electronic":["electronic"]}', 'genres with no subgenre');
  assert.equal(Object.keys(MB_TAG_CHOICES).length, 0);
});

test('connect result from the redirect fragment', () => {
  const { mbConnectResultFromHash } = load();
  assert.equal(mbConnectResultFromHash('#mb=connected'), 'connected');
  assert.equal(mbConnectResultFromHash('#mb=invalid_state'), 'invalid_state');
  for (const h of ['', '#mb=', '#mb=<x>', '#other=1', '#access_token=abc&mb=connected']) assert.equal(mbConnectResultFromHash(h), null, h);
});

test('a site MB already links is skipped even with a different URL (v19.35)', () => {
  const { mbMissingLinks } = load();
  const ours = {
    spotify: 'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb',
    bandcamp: 'https://godstomper.bandcamp.com/',
    homepage: 'http://www.godstomper.com',
    soundcloud: 'https://soundcloud.com/godstomper',
    instagram: 'https://www.instagram.com/godstomper',
  };
  const mb = [
    { url: 'https://open.spotify.com/artist/0000000000000000000000', type: 'free streaming' },
    { url: 'https://godstomperband.bandcamp.com/', type: 'bandcamp' },
    { url: 'https://godstomper.net/', type: 'official homepage' },
    { url: 'https://www.facebook.com/godstomper', type: 'social network' },
  ];
  assert.equal(mbMissingLinks(ours, mb).map(l => l.key).join(), 'soundcloud,instagram');
  // Bare URL strings still work (exact + by host; homepage needs the type).
  assert.equal(mbMissingLinks(ours, ['https://m.soundcloud.com/other']).map(l => l.key).join(), 'homepage,spotify,bandcamp,instagram');
});

test('artist page: Fix links and Set genre open one at a time; no Tag on MusicBrainz link (v19.79)', () => {
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'index.html'), 'utf8');
  assert.ok(html.includes('{ setGenreOpen(false); setFixOpen(o => !o); }'));
  assert.ok(html.includes('{ setFixOpen(false); setGenreOpen(o => !o); }'));
  assert.ok(html.includes('if (mbTagLink(mbLinks.musicbrainz)) return null;'));
});

test('Add links: checked through the Worker first; a failed check is labelled, not counted (v19.80)', () => {
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'index.html'), 'utf8');
  assert.ok(html.includes("mbApi('urlrels', { mbid: id })"));
  assert.ok(html.includes("'Add links on MusicBrainz (unchecked) ↗'"));
});

// v19.93: mbWatchArtistInfo with a fake page, clock and MusicBrainz.
function watchHarness(results) {
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
  const on = {};
  const target = { addEventListener: (k, f) => { on[k] = f; }, removeEventListener: (k, f) => { if (on[k] === f) delete on[k]; } };
  const h = { on, now: 1e6, timers: [], reads: 0, shown: [], pending: false, document: { ...target, visibilityState: 'visible' } };
  const ctx = {
    URLSearchParams, URL, document: h.document, window: target, Date: { now: () => h.now },
    setTimeout: (f, ms) => { h.timers.push({ f, ms }); return h.timers.length; }, clearTimeout: id => { if (id) h.timers[id - 1] = null; },
  };
  vm.createContext(ctx);
  vm.runInContext(html.match(/\/\/ MBTAG_BEGIN[\s\S]*?\/\/ MBTAG_END/)[0] + '\n;globalThis.__w = mbWatchArtistInfo;', ctx);
  h.stop = ctx.__w(() => Promise.resolve(results[h.reads++]), v => h.shown.push(v), () => h.pending);
  h.flush = () => new Promise(r => setImmediate(r));
  h.leaveAndReturn = async () => {
    h.document.visibilityState = 'hidden'; on.visibilitychange();
    h.now += 30000;
    h.document.visibilityState = 'visible'; on.visibilitychange(); on.focus();
    await h.flush();
  };
  h.fire = async () => { const t = h.timers.findLast(Boolean); h.timers = h.timers.map(() => null); await t.f(); await h.flush(); return t.ms; };
  return h;
}

test('coming back to the app rechecks MusicBrainz once, and a failed recheck keeps what was shown (v19.93)', async () => {
  const h = watchHarness(['old', 'new', null]);
  await h.flush();
  await h.leaveAndReturn();
  assert.deepEqual([h.reads, h.shown], [2, ['old', 'new']]);
  await h.leaveAndReturn();
  assert.deepEqual([h.reads, h.shown], [3, ['old', 'new']]);
  h.stop();
  assert.deepEqual(Object.keys(h.on), []);
});

test('a first check that fails says so, then a return can fix it (v19.93)', async () => {
  const h = watchHarness([null, 'ok']);
  await h.flush();
  await h.leaveAndReturn();
  assert.deepEqual(h.shown, [null, 'ok']);
});

test('after going to add links, looks again at 5 s and 20 s only while some are missing (v19.93)', async () => {
  const h = watchHarness(['a', 'a', 'a', 'b']);
  await h.flush();
  h.pending = true;
  await h.leaveAndReturn();
  assert.equal(await h.fire(), 5000);
  assert.equal(await h.fire(), 15000);
  assert.deepEqual([h.reads, h.shown.at(-1), h.timers.some(Boolean)], [4, 'b', false]);
  const q = watchHarness(['a', 'b']);
  await q.flush();
  await q.leaveAndReturn();
  await q.fire();
  assert.equal(q.reads, 2, 'nothing pending: no extra reads');
});

test('a MusicBrainz artist set by hand brings its links at once (v19.107)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
  const ctx = { URLSearchParams, URL };
  vm.createContext(ctx);
  vm.runInContext(html.match(/\/\/ LINKFIX_BEGIN[\s\S]*?\/\/ LINKFIX_END/)[0] + '\n' + html.match(/\/\/ MBTAG_BEGIN[\s\S]*?\/\/ MBTAG_END/)[0] + '\n;globalThis.__p = { mbPulledLinks, mbPulledSave, mbPulledSaved, mbWithPulled, MB_PULLED_KEEP_MS };', ctx);
  const p = ctx.__p, plain = o => JSON.parse(JSON.stringify(o));
  const fix = { t: 1, l: { musicbrainz: 'https://musicbrainz.org/artist/' + ID, instagram: 'https://www.instagram.com/mine' } };
  const rels = [
    { url: 'https://a.bandcamp.com/', type: 'bandcamp' }, { url: 'https://b.bandcamp.com/', type: 'bandcamp' },
    { url: 'http://a.com/', type: 'official homepage' }, { url: 'https://www.instagram.com/theirs', type: 'social network' },
    { url: 'https://www.wikidata.org/wiki/Q1', type: 'wikidata' }, { url: 'javascript:alert(1)', type: 'official homepage' },
  ];
  const store = p.mbPulledSave({}, 'a', ID, rels, 1000);
  const l = p.mbPulledSaved(store, 'a', fix, 2000);
  assert.deepEqual(plain(l), { bandcamp: 'https://a.bandcamp.com/', homepage: 'http://a.com/', instagram: 'https://www.instagram.com/theirs' });
  // Hand-set links win, then MusicBrainz's, then the feed's.
  const shown = plain(p.mbWithPulled({ g: 'Punk/HC', bandcamp: 'https://old.bandcamp.com/', ...fix.l }, fix, l));
  assert.deepEqual(shown, { g: 'Punk/HC', bandcamp: 'https://a.bandcamp.com/', homepage: 'http://a.com/', ...fix.l });
  // Not for another MB artist, "wrong artist", no fix, or once it is old.
  const other = { t: 1, l: { musicbrainz: 'https://musicbrainz.org/artist/' + ID.replace(/^./, c => c === '0' ? '1' : '0') } };
  for (const f of [other, { ...fix, x: true }, null, { t: 1, l: {} }]) assert.equal(p.mbPulledSaved(store, 'a', f, 2000), null);
  assert.equal(p.mbPulledSaved(store, 'a', fix, 1000 + p.MB_PULLED_KEEP_MS), null);
  // MusicBrainz has none: remembered, so the page doesn't ask on every open.
  assert.deepEqual(plain(p.mbPulledSaved(p.mbPulledSave({}, 'a', ID, [], 1000), 'a', fix, 2000)), {});
});

test('MusicBrainz gets each service under the type its form allows, and never a link page (v19.109)', () => {
  const { mbMissingLinks } = load();
  const ours = {
    homepage: 'https://linktr.ee/band', linkpage: 'https://distrokid.com/hyperfollow/band/song',
    deezer: 'https://www.deezer.com/artist/2481', tidal: 'https://tidal.com/artist/4501', amazon_music: 'https://music.amazon.com/artists/B006QQ51J2',
    youtube_music: 'https://music.youtube.com/channel/UCabc', iheart: 'https://www.iheart.com/artist/band-123/', mixcloud: 'https://www.mixcloud.com/band/',
  };
  const got = Object.fromEntries(mbMissingLinks(ours, []).map(l => [l.key, l.type]));
  assert.deepEqual(got, { deezer: 194, tidal: 978, amazon_music: 978, youtube_music: 1080, iheart: 194, mixcloud: 192 });
  assert.equal(mbMissingLinks({ deezer: 'https://link.deezer.com/s/31aEp', qobuz: 'https://open.qobuz.com/artist/12' }, []).length, 0, 'share links');
  assert.equal(mbMissingLinks({ deezer: ours.deezer, youtube: 'https://www.youtube.com/@band' }, [{ url: 'https://www.deezer.com/artist/9', type: 'free streaming' }, { url: ours.youtube_music, type: 'youtube music' }]).map(l => l.key).join(), 'youtube');
});

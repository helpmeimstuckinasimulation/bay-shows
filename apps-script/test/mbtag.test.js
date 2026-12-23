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
  vm.runInContext(m[0] + '\n;globalThis.__m = { mbTagLink, mbCreateLinks, mbSortName, mbSuggestTags, mbMissingLinks, mbAddLinksUrl, mbUrlKey, setMbTagChoices, MB_TAG_CHOICES, mbPickerTops, mbPickerSubs, mbTagDiff, mbConnectResultFromHash };', ctx);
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

test('picker starts from hand-set subgenres with one clear MB genre', () => {
  const { mbSuggestTags } = load();
  const c = { Hardcore: ['crust punk', 'hardcore punk'], Punk: ['pop punk', 'punk'], 'Shoegaze/Dream Pop': ['dream pop', 'shoegaze'], 'Hip-Hop': ['boom bap'] };
  assert.equal(mbSuggestTags(['Hardcore', 'Punk', 'Shoegaze/Dream Pop', 'Hip-Hop', 'Nope'], c).join('|'), 'hardcore punk|punk');
  assert.equal(mbSuggestTags(null, c).length, 0);
  assert.equal(mbSuggestTags(['Punk'], undefined).length, 0);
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
  const { setMbTagChoices, MB_TAG_CHOICES } = load();
  setMbTagChoices({ 'Shoegaze/Dream Pop': ['dream pop', 'shoegaze'], Techno: ['techno', '<b>x</b>', 7], 'Club/Global': [], Bad: 'x' });
  assert.equal(JSON.stringify(MB_TAG_CHOICES), JSON.stringify({ 'Shoegaze/Dream Pop': ['dream pop', 'shoegaze'], Techno: ['techno'] }));
  setMbTagChoices(undefined);
  assert.equal(Object.keys(MB_TAG_CHOICES).length, 0);
  setMbTagChoices(['x']);
  assert.equal(Object.keys(MB_TAG_CHOICES).length, 0);
});

test('picker tops/subs: only pills that have MB genres, in app order', () => {
  const { mbPickerTops, mbPickerSubs } = load();
  const choices = { 'Shoegaze/Dream Pop': ['shoegaze'], Techno: ['techno'], House: ['house'] };
  const subsByTop = { Electronic: ['Bass', 'Club/Global', 'House', 'Techno'], 'Indie/Alt': ['Indie Pop', 'Shoegaze/Dream Pop'], Comedy: ['Comedy'] };
  assert.equal(mbPickerTops(choices, ['Electronic', 'Indie/Alt', 'Comedy'], subsByTop).join('|'), 'Electronic|Indie/Alt');
  assert.equal(mbPickerSubs('Electronic', choices, subsByTop).join('|'), 'House|Techno');
  assert.equal(mbPickerSubs('Nope', choices, subsByTop).length, 0);
});

test('tag diff: upvote new, withdraw removed, case/dupes ignored', () => {
  const { mbTagDiff } = load();
  const d = mbTagDiff(['Grindcore', 'rock'], ['grindcore', 'powerviolence', 'powerviolence']);
  assert.equal(JSON.stringify(d), JSON.stringify({ up: ['powerviolence'], withdraw: ['rock'] }));
  assert.equal(JSON.stringify(mbTagDiff([], [])), JSON.stringify({ up: [], withdraw: [] }));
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

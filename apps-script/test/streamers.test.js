'use strict';
// Listening links (PWA v19.45 STREAMERS block + ListenButton) and the Apple
// Music lookup (Apps Script v2.60 appleSearchArtist_ / appleEnrichEntry_).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadScript, plain } = require('./harness');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const block = name => {
  const m = html.match(new RegExp(`// ${name}_BEGIN[\\s\\S]*?// ${name}_END`));
  assert.ok(m, `index.html is missing the ${name}_BEGIN/END block`);
  return m[0];
};
function loadApp() {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(block('STREAMERS') + '\n;globalThis.__s = { STREAMERS, pickStreamers, appleMusicUrl, streamerHref, ARTIST_OTHER_LINKS, ARTIST_BACKEND_LINKS, DEFAULT_STREAMER };', ctx);
  return ctx.__s;
}
const S = loadApp();
const SP = 'https://open.spotify.com/artist/x';
const AM = 'https://music.apple.com/us/artist/123';

test('the preferred streamer opens first; otherwise the next one with a link', () => {
  const both = { spotify: SP, apple_music: AM, bandcamp: 'https://b.bandcamp.com/', homepage: 'https://h/' };
  assert.deepEqual(plain(S.pickStreamers(both, 'apple_music')), ['apple_music', 'spotify', 'bandcamp']);
  assert.deepEqual(plain(S.pickStreamers(both, 'spotify')), ['spotify', 'apple_music', 'bandcamp']);
  assert.deepEqual(plain(S.pickStreamers({ spotify: SP, youtube: 'https://y/' }, 'apple_music')), ['spotify', 'youtube'], 'no Apple link: fall back in order');
  assert.deepEqual(plain(S.pickStreamers({ bandcamp: 'https://b/' }, 'apple_music')), ['bandcamp']);
  assert.deepEqual(plain(S.pickStreamers({ homepage: 'https://h/', g: 'Rock' }, 'spotify')), [], 'websites are not streamers');
  assert.deepEqual(plain(S.pickStreamers(both, 'bogus')), ['spotify', 'apple_music', 'bandcamp'], 'unknown pref = default');
  assert.deepEqual(plain(S.pickStreamers(null, 'spotify')), []);
  assert.equal(S.DEFAULT_STREAMER, 'spotify');
});

test('Apple Music links use the US storefront', () => {
  assert.equal(S.appleMusicUrl('https://music.apple.com/gb/artist/998978'), 'https://music.apple.com/us/artist/998978');
  assert.equal(S.appleMusicUrl('https://geo.music.apple.com/de/artist/x/1'), 'https://music.apple.com/us/artist/x/1');
  assert.equal(S.appleMusicUrl(AM), AM);
  assert.equal(S.streamerHref('spotify', SP), SP);
  assert.equal(S.streamerHref('apple_music', 'https://music.apple.com/jp/artist/5'), 'https://music.apple.com/us/artist/5');
});

test('lookup plumbing is owner-only; everyone gets Listen + Website/Instagram', () => {
  assert.deepEqual(plain(S.ARTIST_OTHER_LINKS.map(l => l.key)), ['homepage', 'instagram']);
  assert.deepEqual(plain(S.ARTIST_BACKEND_LINKS.map(l => l.key)), ['discogs']);
  const panel = html.slice(html.indexOf('function ArtistPanel('), html.indexOf('UPCOMING SHOWS ('));
  const everyone = panel.slice(panel.indexOf('React.createElement(ListenButton'), panel.indexOf('fixOpen && isOwner && onSetLinkFix && React.createElement("div"'));
  for (const word of ['MusicBrainz', 'Last.fm', 'Tag genres', 'discogs']) assert.ok(!everyone.includes(word), `${word} in the row everyone sees`);
  const owner = panel.slice(panel.indexOf('fixOpen && isOwner && onSetLinkFix && React.createElement("div"'));
  for (const word of ['MusicBrainz ↗', 'Tag genres', 'ARTIST_BACKEND_LINKS']) assert.ok(owner.includes(word), `${word} missing from the owner box`);
  assert.ok(!owner.includes('Last.fm ↗'), 'v19.62: no Last.fm button');
  assert.ok(html.includes('streamer: prefs.streamer || DEFAULT_STREAMER, onSetStreamer: k => savePrefs({ ...prefs, streamer: k })'));
  assert.ok(/if \(!isOwner \|\| !fixOpen \|\| !mbId/.test(panel), 'MB url-rels fetch only for the owner with the box open');
});

// ── Apple Music lookup (build) ───────────────────────────────────────────────
function setup(props) {
  const ctx = loadScript({ now: '2026-12-20T20:00:00Z', scriptProperties: props || {} });
  ctx.Utilities.sleep = () => {};
  return ctx;
}
function fakeFetch(ctx, reply) {
  const calls = [];
  ctx.UrlFetchApp = { fetch(url) {
    calls.push(url);
    const r = reply(url, calls.length);
    const body = typeof r.body === 'string' ? r.body : JSON.stringify(r.body || {});
    return { getResponseCode: () => r.code, getContentText: () => body, getHeaders: () => ({}) };
  } };
  return calls;
}
const art = (name, id) => ({ wrapperType: 'artist', artistType: 'Artist', artistName: name, artistId: id, artistLinkUrl: `https://music.apple.com/us/artist/x/${id}?uo=4` });

test('Apple: one exact same-name artist or nothing', () => {
  const s = setup();
  const calls = fakeFetch(s, url => {
    const term = decodeURIComponent(/term=([^&]*)/.exec(url)[1]);
    if (term === 'Too $hort') return { code: 200, body: { results: [art('Too $hort', 1), art('Too Short Band', 2)] } };
    if (term === 'Wind-Ups') return { code: 200, body: { results: [art('The Wind-Ups', 3), art('Wind Ups', 4)] } };
    return { code: 200, body: { results: [art('Somebody Else', 9)] } };
  });
  assert.deepEqual(plain(s.appleSearchArtist_('Too $hort')), { status: 'found', url: 'https://music.apple.com/us/artist/1' });
  assert.deepEqual(plain(s.appleSearchArtist_('Wind-Ups')), { status: 'ambiguous', n: 2 });
  assert.equal(s.appleSearchArtist_('Nobody').status, 'none');
  assert.ok(calls[0].startsWith('https://itunes.apple.com/search?entity=musicArtist&media=music&country=US&limit=10&term='));
});

test('Apple: enrich skips linked, recent, event titles and unconfirmed guesses; three 429s stop the run', () => {
  const s = setup();
  let code = 200;
  const calls = fakeFetch(s, () => ({ code, body: { results: [art('Sunblind', 7)] } }));
  const e = { links: { spotify: SP } };
  assert.equal(s.appleEnrichEntry_(e, 'Sunblind', '2026-12-20'), true);
  assert.equal(e.links.apple_music, 'https://music.apple.com/us/artist/7');
  assert.equal(e.amAt, '2026-12-20');
  assert.equal(s.appleEnrichEntry_(e, 'Sunblind', '2026-12-20'), false, 'already linked');
  assert.equal(s.appleEnrichEntry_({ links: {}, amAt: '2026-12-10' }, 'Sunblind', '2026-12-20'), false, 'checked recently');
  assert.equal(s.appleEnrichEntry_({ links: { musicbrainz: 'https://musicbrainz.org/artist/x' } }, 'Stiff', '2026-12-20'), false, 'unconfirmed MB guess');
  assert.equal(s.appleEnrichEntry_({ links: {}, manual: true }, 'Sunblind', '2026-12-20'), false);
  assert.equal(calls.length, 1);
  code = 429;
  const e2 = { links: {} };
  assert.equal(s.appleEnrichEntry_(e2, 'Sunblind', '2026-12-20'), false);
  assert.equal(e2.amAt, undefined, 'a refused search is retried later');
  assert.equal(s.appleState_.stopped, false, 'v2.75: first 429 waits, does not stop');
  assert.equal(s.appleEnrichEntry_({ links: {} }, 'Other', '2026-12-20'), false);
  assert.equal(s.appleState_.stopped, false);
  assert.equal(s.appleEnrichEntry_({ links: {} }, 'Third', '2026-12-20'), false);
  assert.equal(s.appleState_.stopped, true, 'third 429 stops the run');
  assert.equal(s.appleEnrichEntry_({ links: {} }, 'Fourth', '2026-12-20'), false);
  assert.equal(calls.length, 4, 'no more calls after the third 429');
});

test('Apple: per-run cap, daily cap and the off switch', () => {
  const s = setup();
  const calls = fakeFetch(s, () => ({ code: 200, body: { results: [] } }));
  for (let i = 0; i < 30; i++) s.appleEnrichEntry_({ links: {} }, 'Act ' + i, '2026-12-20');
  assert.equal(calls.length, s.APPLE_MAX_PER_RUN);
  const s2 = setup({ APPLE_DAY_COUNT: JSON.stringify({ day: '2026-12-20', n: 250 }) });
  const c2 = fakeFetch(s2, () => ({ code: 200, body: { results: [] } }));
  assert.equal(s2.appleEnrichEntry_({ links: {} }, 'Act', '2026-12-20'), false);
  assert.equal(c2.length, 0);
  const s3 = setup({ APPLE_LOOKUP_OFF: '1' });
  const c3 = fakeFetch(s3, () => ({ code: 200, body: { results: [] } }));
  s3.appleEnrichEntry_({ links: {} }, 'Act', '2026-12-20');
  assert.equal(c3.length, 0);
});

// v2.66: Apple answers Apps Script's Google servers with 403, so with the
// Worker secret set the search goes through the Worker's GET /itunes.
test('Apple: goes through the Worker when FEED_PUSH_SECRET is set', () => {
  const secret = 'x'.repeat(8) + 'y'.repeat(16);
  const s = setup({ FEED_PUSH_SECRET: ' ' + secret + ' ' });
  const seen = [];
  s.UrlFetchApp = { fetch(url, opts) {
    seen.push({ url, auth: opts && opts.headers && opts.headers.Authorization });
    const body = JSON.stringify({ results: [art('Sunblind', 7)] });
    return { getResponseCode: () => 200, getContentText: () => body, getHeaders: () => ({}) };
  } };
  assert.deepEqual(plain(s.appleSearchArtist_('Sunblind')), { status: 'found', url: 'https://music.apple.com/us/artist/7' });
  assert.equal(seen[0].url, 'https://bay-shows-auth.dranahan.workers.dev/itunes?term=Sunblind');
  assert.equal(seen[0].auth, 'Bearer ' + secret);
});

test('Apple: a Worker 401 stops the run with its own reason', () => {
  const s = setup({ FEED_PUSH_SECRET: 'z'.repeat(24) });
  s.UrlFetchApp = { fetch() { return { getResponseCode: () => 401, getContentText: () => '{}', getHeaders: () => ({}) }; } };
  assert.equal(s.appleSearchArtist_('Sunblind').status, 'stopped');
  assert.match(s.appleState_.stopReason, /Worker \/itunes/);
});

test('Apple: after a 429 the next search waits (Retry-After, else 20 s) and can succeed', () => {
  const s = setup();
  const slept = [];
  s.Utilities.sleep = ms => slept.push(ms);
  let n = 0;
  s.UrlFetchApp = { fetch() {
    n++;
    const code = n === 1 ? 429 : 200;
    const body = JSON.stringify({ results: [art('Sunblind', 7)] });
    return { getResponseCode: () => code, getContentText: () => body, getHeaders: () => (n === 1 ? { 'Retry-After': '30' } : {}) };
  } };
  assert.equal(s.appleSearchArtist_('Sunblind').status, 'later');
  assert.equal(s.appleSearchArtist_('Sunblind').status, 'found');
  assert.ok(slept.some(ms => ms > 25000 && ms <= 30000), 'waited about Retry-After: ' + slept.join(','));
});

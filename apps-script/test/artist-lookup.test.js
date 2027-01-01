'use strict';
// Artist lookup accuracy (Apps Script v2.50, ArtistLookup.js + mbLookup /
// inferGenres / buildArtistLinksMap in Code.js). Cases come from the
// 2026-12-08 audit of the live feed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript, plain } = require('./harness');

function setup(props) {
  const ctx = loadScript({ now: '2026-12-08T20:00:00Z', scriptProperties: props || {} });
  ctx.Utilities.sleep = () => {};
  ctx.Utilities.base64Encode = (s) => Buffer.from(String(s)).toString('base64');
  return ctx;
}

// Fake UrlFetchApp: routes(url, opts) -> {code, body, headers}. Records calls.
function fakeFetch(ctx, routes) {
  const calls = [];
  ctx.UrlFetchApp = {
    fetch(url, opts) {
      calls.push(url);
      const r = routes(url, opts || {}, calls.length) || { code: 404, body: '{}' };
      const body = typeof r.body === 'string' ? r.body : JSON.stringify(r.body || {});
      return { getResponseCode: () => r.code, getContentText: () => body, getHeaders: () => r.headers || {} };
    },
  };
  return calls;
}

const MBID = (n) => String(n).padStart(8, '0') + '-0000-0000-0000-000000000000';

test('match keys fold "the", punctuation, accents and &', () => {
  const s = setup();
  assert.equal(s.artistMatchKey_('The Wind-Ups'), s.artistMatchKey_('Wind Ups'));
  assert.equal(s.artistMatchKey_('Chin Chins'), s.artistMatchKey_('The Chin Chins'));
  assert.equal(s.artistMatchKey_('Fleetwood Macramé'), s.artistMatchKey_('Fleetwood Macrame'));
  assert.equal(s.artistMatchKey_('Simon & Garfunkel'), s.artistMatchKey_('Simon and Garfunkel'));
  assert.notEqual(s.artistMatchKey_('Big'), s.artistMatchKey_('Big Country'));
});

test('event titles and whole bills are not looked up; real band names are', () => {
  const s = setup();
  for (const t of ['Italo Frisco w/Nino MSK', 'Open To Close with Axel Boman', 'BFF.FM presents: System Exclusive',
    'Zaarg b2b Dripit', 'Listen | Envelop SF', 'GOODBYE 55: Harjo', 'Jus Dance ft Mr. V', 'r', '+',
    'MAXIMUM INTERVENTION DANCE PARTY', 'THE EDGETONE RECORDS INDEPENDENT MUSIC SHOWCASE',
    'The 2026 GIBBSMO Holiday Craptacular!  Doors 6:30  Show 7:30  $20']) {
    assert.equal(s.looksLikeEventTitle_(t), true, t);
  }
  for (const t of ['Three Dog Night', 'Night Moves', 'Death Valley Girls', 'Sister Nancy & The Steady Rock Band',
    'Party Dozen', 'Blink-182', '311', 'The Tour Guides', 'AG', 'Medeski, Martin & Wood', 'DJ Shadow', 'They Might Be Giants']) {
    assert.equal(s.looksLikeEventTitle_(t), false, t);
  }
});

test('genre tags map by whole words, never by substring', () => {
  const s = setup();
  const b = (t) => s.tagToBucket_(t);
  // The audit's wrong mappings now map to nothing.
  for (const t of ['american', 'dance', 'uk', 'garage', 'r', 'son', 'tech', 'seen live', 'female vocalists']) {
    assert.equal(b(t), null, t);
  }
  assert.equal(b('garage rock'), 'Rock');
  assert.equal(b('indie pop'), 'Indie/Alt');
  assert.equal(b('alternative rock'), 'Indie/Alt');
  assert.equal(b('folk punk'), 'Punk/HC');
  assert.equal(b('dance-punk'), 'Punk/HC');
  assert.equal(b('dark ambient'), 'Ambient/Classical');
  assert.equal(b('hip-hop'), 'Hip-Hop/R&B');
  assert.equal(b('rap'), 'Hip-Hop/R&B');
  assert.equal(b('country'), 'Folk/Americana');
  assert.equal(b('minimal wave'), 'Electronic/Synth');
  assert.equal(b('deep tech house'), 'House');
  assert.equal(b('comedy'), 'Comedy');
  // Votes still weigh tag counts: an "american" tag no longer adds Folk.
  assert.equal(s.tagsToGenre([{ name: 'american', count: 9 }, { name: 'punk', count: 2 }]), 'Punk/HC');
});

test('MusicBrainz candidate needs the same name; locals win ties', () => {
  const s = setup();
  // Quoted search scores names CONTAINING the query 100: no longer accepted.
  assert.equal(s.mbPickCandidate_('Big', [{ id: MBID(1), name: 'Big Country', score: 100, country: 'GB' }], 85), null);
  assert.equal(s.mbPickCandidate_('r', [{ id: MBID(2), name: 'George R. R. Martin', score: 100 }], 85), null);
  assert.equal(s.mbPickCandidate_('Bombshell', [{ id: MBID(3), name: 'Bombshell Rocks', score: 100 }], 85), null);
  const wind = s.mbPickCandidate_('Wind-Ups', [
    { id: MBID(4), name: 'The Wind Ups', score: 100, country: 'US', area: { name: 'Houston' } },
    { id: MBID(5), name: 'The Wind-Ups', score: 100, disambiguation: 'New Zealand', country: 'NZ' },
    { id: MBID(6), name: 'The Wind-Ups', score: 100, disambiguation: 'Northern California Power pop / Punk band', area: { name: 'Chico' }, country: 'US' },
  ], 85);
  assert.equal(wind.artist.id, MBID(6));
  assert.equal(wind.conf, 'local');
  // v2.51: a far-lower-scored California act no longer beats MB's best same-name
  // match ("kuru" on the Castro hyperpop bill vs a Sacramento death metal band).
  const kuru = s.mbPickCandidate_('Kuru', [
    { id: MBID(10), name: 'kuru', score: 100, disambiguation: 'Hyperpop/Digicore, Cloudrap artist', area: { name: 'Washington, D.C.' } },
    { id: MBID(11), name: 'Kuru', score: 98, disambiguation: 'Virginia rock', area: { name: 'Virginia' } },
    { id: MBID(12), name: 'Kuru', score: 93, disambiguation: 'Death Metal, USA', area: { name: 'Sacramento' } },
  ], 85);
  assert.equal(kuru.artist.id, MBID(10));
  assert.equal(kuru.conf, 'top');
  // A Bay Area act within 3 points does win.
  const bay = s.mbPickCandidate_('Kuru', [
    { id: MBID(10), name: 'kuru', score: 100, area: { name: 'Washington, D.C.' } },
    { id: MBID(13), name: 'Kuru', score: 98, area: { name: 'Oakland' } },
  ], 85);
  assert.equal(bay.artist.id, MBID(13));
  // Bare numbers need a unique match.
  assert.equal(s.mbPickCandidate_('11', [
    { id: MBID(14), name: '11', score: 92, disambiguation: 'Korean singer/songwriter', country: 'KR' },
    { id: MBID(15), name: '11', score: 89, disambiguation: 'Serbian group', country: 'RS' }], 85), null);
  assert.equal(s.mbPickCandidate_('311', [{ id: MBID(16), name: '311', score: 100, country: 'US' }], 85).artist.id, MBID(16));
});

test('weak same-name matches are refused (v2.53, cases from the v2.52 recheck)', () => {
  const s = setup();
  const pick = (q, c) => s.mbPickCandidate_(q, c, 85);
  // Foreign, barely tagged, no Bay Area mention.
  assert.equal(pick('Big Boy', [{ id: MBID(20), name: 'Big Boy', score: 100, country: 'PR', disambiguation: 'Latin rap and reggaeton artist', tags: [{ name: 'reggaeton', count: 1 }] }]), null);
  assert.equal(pick('Meadow', [{ id: MBID(21), name: 'Meadow', score: 100, country: 'NO', disambiguation: 'Norwegian contemporary jazz trio' }]), null);
  assert.equal(pick('Basic', [{ id: MBID(22), name: 'Basic', score: 100, country: 'IL', tags: [{ name: 'edm', count: 1 }] }]), null);
  // Alias-only, barely tagged ("Yam" -> "Yam Yam", alias "Yam").
  assert.equal(pick('Yam', [{ id: MBID(23), name: 'Yam Yam', score: 100, aliases: [{ name: 'Yam' }] }]), null);
  // No country or area at all on a short name.
  assert.equal(pick('Rabbit', [{ id: MBID(24), name: 'Rabbit!', score: 100, tags: [{ name: 'pop', count: 1 }] }]), null);
  // Kept: Bay Area mention, a US act, area but no country (kuru), well-tagged foreign act.
  assert.equal(pick('Owl', [{ id: MBID(25), name: 'Owl', score: 100, country: 'US', disambiguation: 'metal/rock/stoner band from Oakland' }]).artist.id, MBID(25));
  assert.equal(pick('Drugs', [{ id: MBID(26), name: 'Drugs', score: 100, country: 'US' }]).artist.id, MBID(26));
  assert.equal(pick('Kuru', [{ id: MBID(10), name: 'kuru', score: 100, area: { name: 'Washington, D.C.' }, tags: [{ name: 'digicore', count: 1 }] }]).artist.id, MBID(10));
  assert.equal(pick('Kraftwerk', [{ id: MBID(27), name: 'Kraftwerk', score: 100, country: 'DE', tags: [{ name: 'electronic', count: 30 }] }]).artist.id, MBID(27));
  // A weak homonym doesn't block a good same-name candidate.
  assert.equal(pick('Owl', [{ id: MBID(28), name: 'Owl', score: 100, country: 'GB' }, { id: MBID(25), name: 'Owl', score: 99, area: { name: 'Oakland' } }]).artist.id, MBID(25));
  const alias = s.mbPickCandidate_('MMW', [{ id: MBID(7), name: 'Medeski, Martin & Wood', score: 95, country: 'US', tags: [{ name: 'jazz', count: 9 }], aliases: [{ name: 'MMW' }] }], 85);
  assert.equal(alias.artist.id, MBID(7));
  assert.equal(alias.conf, 'exact');
  assert.equal(s.mbPickCandidate_('Chin Chins', [{ id: MBID(8), name: 'The Chin Chins', score: 100, country: 'US' }], 85).artist.id, MBID(8));
});

test('mbLookup retries MB 503s and keeps links it fetched', () => {
  const s = setup();
  let searchHits = 0;
  const calls = fakeFetch(s, (url) => {
    if (url.includes('/artist/?')) {
      searchHits++;
      if (searchHits < 3) return { code: 503 };
      return { code: 200, body: { artists: [
        { id: MBID(1), name: 'Empress Of', score: 100, country: 'US', tags: [{ name: 'synthpop', count: 3 }] }] } };
    }
    if (url.includes(MBID(1) + '?')) return { code: 200, body: { relations: [
      { 'target-type': 'url', type: 'free streaming', url: { resource: 'https://open.spotify.com/artist/abc' } },
      { 'target-type': 'url', type: 'bandcamp', url: { resource: 'https://empressof.bandcamp.com/' } }] } };
  });
  const r = s.mbLookup('Empress Of');
  assert.equal(r.mbid, MBID(1));
  assert.equal(r.links.spotify, 'https://open.spotify.com/artist/abc');
  assert.equal(r.links.bandcamp, 'https://empressof.bandcamp.com/');
  assert.equal(r.rp, false);
  assert.equal(calls.filter((u) => u.includes('/artist/?')).length, 3);
});

test('mbLookup: links fetch that never lands is flagged for the next run, not dropped', () => {
  const s = setup();
  fakeFetch(s, (url) => {
    if (url.includes('/artist/?')) return { code: 200, body: { artists: [{ id: MBID(2), name: 'GRiZ', score: 100, country: 'US' }] } };
    return { code: 503 };
  });
  const r = s.mbLookup('Griz');
  assert.equal(r.rp, true);
  const e = s.mbCacheEntryFromResult_(r, '2026-12-08');
  assert.equal(e.rp, 1);
  assert.equal(e.v, 4);
  assert.equal(s.mbNeedsRelink_(e), true);
  // Pre-v2.50 entries are rechecked first (the match may be wrong), not relinked blind.
  const old = { tags: [{ name: 'edm', count: 1 }], links: { musicbrainz: 'https://musicbrainz.org/artist/' + MBID(2) }, ts: '2026-10-01' };
  assert.equal(s.mbNeedsRelink_(old), false);
  assert.equal(s.mbHasOnlyMbLinks_(old), true);
  assert.equal(s.mbHasOnlyMbLinks_({ links: { musicbrainz: 'm', homepage: 'https://x' } }), false);
});

test('mbLookup: MB down entirely means transient (not cached as a miss); titles are skipped', () => {
  const s = setup();
  const calls = fakeFetch(s, () => ({ code: 503 }));
  assert.equal(s.mbLookup('Tove Lo').transient, true);
  assert.equal(s.mbLookup('Italo Frisco w/Nino MSK').skip, true);
  assert.equal(calls.length, 3, 'one search, two retries, nothing for the title');
});

test('Last.fm autocorrect to a different artist is rejected', () => {
  const s = setup({ LASTFM_API_KEY: 'k' });
  let name = 'Knives Out';
  fakeFetch(s, () => ({ code: 200, body: { artist: { name, url: 'https://www.last.fm/music/x', tags: { tag: [{ name: 'rock' }] } } } }));
  assert.equal(s.lastfmLookup('Knives'), null);
  name = 'Knives';
  assert.equal(s.lastfmLookup('Knives').tags[0].name, 'rock');
});

function spotifyRoutes(searchReply) {
  return (url) => {
    if (url.includes('accounts.spotify.com')) return { code: 200, body: { access_token: 'tok', expires_in: 3600 } };
    if (url.includes('api.spotify.com/v1/search')) return searchReply(url);
  };
}

test('Spotify: off without a key', () => {
  const s = setup();
  const calls = fakeFetch(s, () => ({ code: 500 }));
  assert.equal(s.spotifySearchArtist_('Xander Hayden').status, 'stopped');
  assert.equal(calls.length, 0);
});

test('Spotify: one exact-name artist is linked; two are ambiguous and skipped', () => {
  const s = setup({ SPOTIFY_CLIENT_ID: 'id', SPOTIFY_CLIENT_SECRET: 'secret' });
  fakeFetch(s, spotifyRoutes((url) => {
    if (url.includes('Xander')) return { code: 200, body: { artists: { items: [
      { id: 'x1', name: 'Xander Hayden', external_urls: { spotify: 'https://open.spotify.com/artist/x1' } },
      { id: 'h1', name: 'Hayden' }] } } };
    return { code: 200, body: { artists: { items: [{ id: 'w1', name: 'The Wind Ups' }, { id: 'w2', name: 'the Wind-Ups' }] } } };
  }));
  assert.deepEqual(plain(s.spotifySearchArtist_('Xander Hayden')), { status: 'found', url: 'https://open.spotify.com/artist/x1' });
  assert.deepEqual(plain(s.spotifySearchArtist_('Wind-Ups')), { status: 'ambiguous', n: 2 });
  const e = { tags: [], links: {}, ts: '2026-12-01' };
  assert.equal(s.spotifyEnrichEntry_(e, 'Xander Hayden', '2026-12-08'), true);
  assert.equal(e.links.spotify, 'https://open.spotify.com/artist/x1');
  assert.equal(e.spAt, '2026-12-08');
  // Checked recently: no new request.
  const e2 = { tags: [], links: {}, spAt: '2026-12-01' };
  assert.equal(s.spotifyEnrichEntry_(e2, 'Wind-Ups', '2026-12-08'), false);
});

test('Spotify: 429 QUOTA_EXCEEDED stops with no retry and pauses 24 h', () => {
  const props = { SPOTIFY_CLIENT_ID: 'id', SPOTIFY_CLIENT_SECRET: 'secret' };
  const s = setup(props);
  const calls = fakeFetch(s, spotifyRoutes(() => ({ code: 429, body: { error: { status: 429 }, reason: 'QUOTA_EXCEEDED' } })));
  assert.equal(s.spotifySearchArtist_('Anyone').status, 'stopped');
  assert.equal(calls.filter((u) => u.includes('/v1/search')).length, 1);
  const until = Number(s.PropertiesService.getScriptProperties().getProperty('SPOTIFY_PAUSED_UNTIL'));
  assert.ok(until > new Date('2026-12-08T20:00:00Z').getTime() + 23 * 3600 * 1000);
  // Later calls in the run make no requests.
  assert.equal(s.spotifySearchArtist_('Someone Else').status, 'stopped');
  assert.equal(calls.filter((u) => u.includes('/v1/search')).length, 1);
});

test('Spotify: other 429s wait Retry-After and retry; 403 stops the run', () => {
  const s = setup({ SPOTIFY_CLIENT_ID: 'id', SPOTIFY_CLIENT_SECRET: 'secret' });
  const slept = [];
  s.Utilities.sleep = (ms) => slept.push(ms);
  let n = 0;
  fakeFetch(s, spotifyRoutes(() => (++n === 1
    ? { code: 429, headers: { 'Retry-After': '3' }, body: { error: { status: 429 } } }
    : { code: 200, body: { artists: { items: [{ id: 'a', name: 'Dutch Interior' }] } } })));
  assert.equal(s.spotifySearchArtist_('Dutch Interior').status, 'found');
  assert.ok(slept.includes(3000));

  const s2 = setup({ SPOTIFY_CLIENT_ID: 'id', SPOTIFY_CLIENT_SECRET: 'secret' });
  const calls = fakeFetch(s2, spotifyRoutes(() => ({ code: 403, body: { error: { status: 403 } } })));
  assert.equal(s2.spotifySearchArtist_('A').status, 'stopped');
  assert.equal(s2.spotifySearchArtist_('B').status, 'stopped');
  assert.equal(calls.filter((u) => u.includes('/v1/search')).length, 1);
  assert.ok(s2.logs.some((l) => /403/.test(l) && /Premium/.test(l)));
});

test('Spotify: an expired token is refreshed once', () => {
  const s = setup({ SPOTIFY_CLIENT_ID: 'id', SPOTIFY_CLIENT_SECRET: 'secret' });
  let n = 0;
  const calls = fakeFetch(s, spotifyRoutes(() => (++n === 1 ? { code: 401 } : { code: 200, body: { artists: { items: [] } } })));
  assert.equal(s.spotifySearchArtist_('Nobody Here').status, 'none');
  assert.equal(calls.filter((u) => u.includes('accounts.spotify.com')).length, 2);
});

test('override links: JSON, plain URLs, or "none"', () => {
  const s = setup();
  assert.deepEqual(plain(s.parseOverrideLinks_('{"spotify":"https://open.spotify.com/artist/z"}')), { links: { spotify: 'https://open.spotify.com/artist/z' }, clear: false });
  assert.deepEqual(plain(s.parseOverrideLinks_('https://open.spotify.com/artist/z, https://band.bandcamp.com/ https://band.example')),
    { links: { spotify: 'https://open.spotify.com/artist/z', bandcamp: 'https://band.bandcamp.com/', homepage: 'https://band.example' }, clear: false });
  assert.deepEqual(plain(s.parseOverrideLinks_('none')), { links: {}, clear: true });
  assert.deepEqual(plain(s.mergeArtistLinks_({ musicbrainz: 'm', spotify: 'wrong' }, { links: { spotify: 'right' } })), { musicbrainz: 'm', spotify: 'right' });
  assert.deepEqual(plain(s.mergeArtistLinks_({ musicbrainz: 'm' }, { links: {}, clearLinks: true })), {});
});

test('bill genre: headliner first, plus a genre two other acts share', () => {
  const s = setup();
  const cache = {
    'dj shadow': { tags: [{ name: 'hip hop', count: 5 }, { name: 'trip hop', count: 3 }] },
    'metal band': { tags: [{ name: 'death metal', count: 4 }] },
    'punk one': { tags: [{ name: 'hardcore punk', count: 2 }] },
    'punk two': { tags: [{ name: 'punk', count: 2 }] },
  };
  assert.deepEqual(plain(s.inferGenres([], 'Somewhere', ['DJ Shadow', 'Metal Band'], cache, {}, {}, null)), ['Hip-Hop/R&B']);
  assert.deepEqual(plain(s.inferGenres([], 'Somewhere', ['Metal Band', 'Punk One', 'Punk Two'], cache, {}, {}, null)), ['Metal', 'Punk/HC']);
  // Name keywords ("DJ " -> House) now come after the lookup.
  assert.deepEqual(plain(s.inferGenres([], 'Somewhere', ['DJ Unknown'], cache, {}, {}, null)), ['House']);
  // Source tags still win, by whole words.
  assert.deepEqual(plain(s.inferGenres(['uk garage'], 'Somewhere', ['DJ Shadow'], cache, {}, {}, null)), ['Bass Music']);
  assert.deepEqual(plain(s.inferGenres(['american'], 'Somewhere', ['Metal Band'], cache, {}, {}, null)), ['Metal']);
});

test('venue registry genre is the last fallback', () => {
  const s = setup();
  const registry = { 'bottom of the hill': { genre: 'Indie/Alt', regionOverride: 'SF', location: null, website: null, display: null } };
  assert.deepEqual(plain(s.inferGenres([], 'Bottom of the Hill', ['Nobody Known'], {}, registry, {}, null)), ['Indie/Alt']);
  assert.deepEqual(plain(s.inferGenres([], 'Bottom of the Hill', ['Punk Two'], { 'punk two': { tags: [{ name: 'punk', count: 1 }] } }, registry, {}, null)), ['Punk/HC']);
});

test('v2.54: one opener no longer decides the bill; short alias-only matches refused; subgenre by whole words', () => {
  const s = setup();
  const registry = {
    'great american music hall': { genre: 'Indie/Alt', regionOverride: 'SF', location: null, website: null, display: null },
    'stay gold deli': { genre: 'Punk/HC', regionOverride: 'East Bay', location: null, website: null, display: null },
  };
  const cache = {
    'pos': { tags: [{ name: 'hip hop', count: 1 }] },
    'big': { tags: [{ name: 'hip hop', count: 9 }, { name: 'east coast hip hop', count: 5 }] },
    'punk one': { tags: [{ name: 'punk', count: 2 }] },
    'punk two': { tags: [{ name: 'hardcore punk', count: 2 }] },
  };
  // Godstomper bill: headliner unknown, 2nd act P.O.S -> venue genre, not Hip-Hop.
  assert.deepEqual(plain(s.inferGenres([], 'Great American Music Hall', ['Grehound', 'POS', 'Civic Joy Fucks', 'Blood Compact', 'Godstomper'], cache, registry, {}, null)), ['Indie/Alt']);
  // An opener's genre still counts when it is the venue's, or when two acts share it.
  assert.deepEqual(plain(s.inferGenres([], 'Stay Gold Deli', ['Sweat', 'Punk One'], cache, registry, {}, null)), ['Punk/HC']);
  assert.deepEqual(plain(s.inferGenres([], 'Somewhere', ['Unknown', 'Punk One', 'Punk Two'], cache, {}, {}, null)), ['Punk/HC']);
  // A known headliner still leads.
  assert.deepEqual(plain(s.inferGenres([], 'Stay Gold Deli', ['POS', 'Punk One'], cache, registry, {}, null)), ['Hip-Hop/R&B']);
  // "Big" -> The Notorious B.I.G. through the alias "Big": refused although well tagged.
  const biggie = { id: MBID(30), name: 'The Notorious B.I.G.', score: 100, country: 'US', aliases: [{ name: 'Big' }, { name: 'Biggie' }], tags: [{ name: 'hip hop', count: 20 }] };
  assert.equal(s.mbPickCandidate_('Big', [biggie], 85), null);
  assert.equal(s.mbShortAliasOnly_(biggie, 'Big'), true);
  assert.equal(s.mbShortAliasOnly_(biggie, 'Biggie Smalls'), false);
  assert.equal(s.mbPickCandidate_('Biggie Smalls', [Object.assign({}, biggie, { aliases: [{ name: 'Biggie Smalls' }] })], 85).artist.id, MBID(30));
  // Subgenre: whole words only (was "rock" -> "lovers rock" -> Reggae/Dancehall).
  assert.equal(s.mbDerivedSubgenre([{ name: 'rock', count: 5 }, { name: 'progressive rock', count: 4 }]), null);
  assert.equal(s.mbDerivedSubgenre([{ name: 'pop', count: 5 }]), null);
  assert.equal(s.mbDerivedSubgenre([{ name: 'hardcore punk', count: 2 }]), 'Hardcore');
  assert.equal(s.mbDerivedSubgenre([{ name: 'atmospheric black metal', count: 2 }]), 'Black/Death Metal');
  // Subgenre comes from the act that gave the show its genre.
  assert.equal(s.subgenreActTags_(['Grehound', 'POS', 'Punk One'], cache, {}, null, ['Punk/HC'])[0].name, 'punk');
  assert.equal(s.subgenreActTags_(['Grehound', 'POS'], cache, {}, null, ['Indie/Alt']), null);
});

test('feed artist links carry override links and each artist\'s own genre', () => {
  const s = setup();
  const cache = {
    'cursive': { tags: [{ name: 'emo', count: 3 }, { name: 'indie rock', count: 2 }], links: { musicbrainz: 'https://musicbrainz.org/artist/' + MBID(9) } },
    'big': { tags: [{ name: 'new wave', count: 3 }], links: { musicbrainz: 'https://musicbrainz.org/artist/' + MBID(1) } },
  };
  const overrides = { artists: {
    'big': { tags: [], genre: 'Punk/HC', links: {}, clearLinks: true },
    'protoje': { tags: ['reggae'], genre: 'Reggae/Ska', links: { spotify: 'https://open.spotify.com/artist/p' } },
  }, venues: {} };
  const events = [{ a: ['Cursive', 'Big'] }, { a: ['Protoje'] }, { a: ['Nobody'] }];
  const map = plain(s.buildArtistLinksMap(cache, events, overrides, null));
  assert.equal(map.cursive.g, 'Punk/HC');
  assert.equal(map.cursive.musicbrainz, 'https://musicbrainz.org/artist/' + MBID(9));
  assert.deepEqual(map.big, { g: 'Punk/HC' });
  assert.deepEqual(map.protoje, { spotify: 'https://open.spotify.com/artist/p', g: 'Reggae/Ska', np: 1 });
  assert.deepEqual(map.nobody, { np: 1 }, 'v2.94: not looked up yet');
  const v2 = plain(s.buildArtistLinksV2_(map, 't'));
  assert.equal(v2.artistLinks.cursive.g, 'Punk/HC');
  assert.equal(v2.artistLinks.protoje.spotify, 'p');
});

test('backfill: looks up new artists, relinks, rechecks old matches, skips titles, then Spotify', () => {
  const s = setup({ SPOTIFY_CLIENT_ID: 'id', SPOTIFY_CLIENT_SECRET: 'secret' });
  const oldBig = { tags: [{ name: 'new wave', count: 5 }], links: { musicbrainz: 'https://musicbrainz.org/artist/' + MBID(1) }, ts: '2026-11-20', score: 100, manual: false };
  const oldGriz = { tags: [{ name: 'edm', count: 2 }], links: { musicbrainz: 'https://musicbrainz.org/artist/' + MBID(2) }, ts: '2026-11-20', score: 100, manual: false };
  const oldCursive = { tags: [{ name: 'emo', count: 2 }], links: { musicbrainz: 'https://musicbrainz.org/artist/' + MBID(3), homepage: 'https://cursive.example' }, ts: '2026-11-20', score: 100, manual: false };
  const manual = { tags: [{ name: 'reggae', count: 1 }], links: {}, ts: '2026-01-01', manual: true };
  const cache = { big: oldBig, griz: oldGriz, cursive: oldCursive, protoje: manual };
  let saved = null;
  s.loadMbCache = () => cache;
  s.saveMbCache = (c) => { saved = c; };
  s.readJsonFile = (name) => (name === 'bay_shows_merged' ? JSON.stringify({ _meta: { built_at: 't' }, events: [
    { d: '2026-12-10', a: ['Big', 'Griz', 'Cursive', 'Big Boy'] }, { d: '2026-12-11', a: ['Protoje', 'Xander Hayden', 'Italo Frisco w/Nino MSK', 'Kuru'] },
    { d: '2026-11-01', a: ['Past Act'] }] }) : '');
  s.fetchListRaw = () => { throw new Error('sources must not be fetched when the feed is readable'); };
  // Kuru was swapped by v2.50's tie-break: looked up again.
  // v2.52 replacement that fails the weak rule: looked up again, now no match.
  cache['big boy'] = { tags: [{ name: 'reggaeton', count: 1 }], links: { musicbrainz: 'https://musicbrainz.org/artist/' + MBID(20) }, ts: '2026-12-08', v: 2, conf: 'exact', mbid: MBID(20), mbName: 'Big Boy' };
  cache.kuru = { tags: [{ name: 'death metal', count: 1 }], links: { musicbrainz: 'https://musicbrainz.org/artist/' + MBID(12) }, ts: '2026-12-08', v: 2, conf: 'tie', mbid: MBID(12) };
  const calls = fakeFetch(s, (url) => {
    if (url.includes('accounts.spotify.com')) return { code: 200, body: { access_token: 't', expires_in: 3600 } };
    if (url.includes('api.spotify.com')) {
      if (url.includes('Xander')) return { code: 200, body: { artists: { items: [{ id: 'x1', name: 'Xander Hayden', external_urls: { spotify: 'https://open.spotify.com/artist/x1' } }] } } };
      return { code: 200, body: { artists: { items: [] } } };
    }
    if (url.includes('arid')) {
      const q = decodeURIComponent(url);
      const known = { [MBID(1)]: 'Big Country', [MBID(2)]: 'GRiZ', [MBID(3)]: 'Cursive', [MBID(20)]: 'Big Boy' };
      return { code: 200, body: { artists: Object.keys(known).filter((id) => q.includes(id)).map((id) => ({ id, name: known[id], score: 100, country: id === MBID(20) ? 'PR' : 'US' })) } };
    }
    if (url.includes('/artist/?')) {
      if (url.includes('Big%20Boy')) return { code: 200, body: { artists: [{ id: MBID(20), name: 'Big Boy', score: 100, country: 'PR', tags: [{ name: 'reggaeton', count: 1 }] }] } };
      if (url.includes('Kuru')) return { code: 200, body: { artists: [
        { id: MBID(10), name: 'kuru', score: 100, area: { name: 'Washington, D.C.' } },
        { id: MBID(12), name: 'Kuru', score: 93, area: { name: 'Sacramento' } }] } };
      if (url.includes('Big')) return { code: 200, body: { artists: [{ id: MBID(1), name: 'Big Country', score: 100 }] } };
      if (url.includes('Griz')) return { code: 200, body: { artists: [{ id: MBID(2), name: 'GRiZ', score: 100 }] } };
      if (url.includes('Cursive')) return { code: 200, body: { artists: [{ id: MBID(3), name: 'Cursive', score: 100, country: 'US' }] } };
      return { code: 200, body: { artists: [] } };
    }
    if (url.includes(MBID(2) + '?')) return { code: 200, body: { relations: [{ 'target-type': 'url', type: 'free streaming', url: { resource: 'https://open.spotify.com/artist/griz' } }] } };
    return { code: 404 };
  });
  s.backfillMusicBrainz();
  assert.ok(saved, 'cache saved');
  // New artist: no MB match, Spotify finds it.
  assert.equal(saved['xander hayden'].links.spotify, 'https://open.spotify.com/artist/x1');
  assert.equal(saved['xander hayden'].v, 4);
  // Rechecked + relinked: MB match kept, Spotify link from url-rels.
  assert.equal(saved.griz.links.spotify, 'https://open.spotify.com/artist/griz');
  assert.deepEqual(plain(saved.griz.tags), [{ name: 'edm', count: 2 }]);
  // Recheck: Big Country no longer accepted for "Big".
  assert.equal(saved.big.mbid, undefined);
  assert.equal((saved.big.links || {}).musicbrainz, undefined);
  // Recheck: same winner, entry kept and marked.
  assert.equal(saved.cursive.v, 4);
  assert.equal(saved.cursive.links.homepage, 'https://cursive.example');
  // Manual entries untouched; the event title was never searched.
  assert.equal(saved.protoje, manual);
  assert.ok(!calls.some((u) => /Italo|Frisco/.test(decodeURIComponent(u))));
  assert.ok(s.logs.some((l) => /recheck: "Big" was MB .* \(different name\); now no match/.test(l)));
  assert.equal(saved.kuru.mbid, MBID(10));
  assert.equal(saved['big boy'].mbid, undefined);
  assert.ok(s.logs.some((l) => /recheck: "Big Boy" was MB .*\(weak match\); now no match/.test(l)));
  assert.equal(saved.kuru.conf, 'top');
  // v2.52: the batched name check is the first MusicBrainz call of the run.
  assert.ok(calls.find((u) => u.includes('musicbrainz')).includes('arid'), 'name check runs before lookups and relinks');
  // Batched: one name-check search for the three cached ids, not one each.
  assert.equal(calls.filter((u) => u.includes('arid')).length, 1);
  assert.ok(!calls.some((u) => u.includes('musicbrainz') && /Cursive/.test(decodeURIComponent(u))), 'kept match needs no MB search');
  assert.equal(saved['past act'], undefined);
});

test('v2.55: untagged MB matches get a weekly batched tag refresh', () => {
  const s = setup();
  const v = 4;
  const cache = {
    // Right MB artist, untagged, last read 10 days ago: refreshed, now tagged.
    godstomper: { tags: [], links: { musicbrainz: 'https://musicbrainz.org/artist/' + MBID(40) }, ts: '2026-11-29', v, mbid: MBID(40), mbName: 'Godstomper' },
    // Still untagged on MB: marked so it waits a week.
    sweat: { tags: [], links: {}, ts: '2026-11-29', v, mbid: MBID(41), mbName: 'Sweat' },
    // Checked 3 days ago: not due.
    sunblind: { tags: [], links: {}, ts: '2026-11-20', tagAt: '2026-12-05', v, mbid: MBID(42), mbName: 'Sunblind' },
    // Already tagged, manual, or no MB id: never in the refresh.
    cursive: { tags: [{ name: 'emo', count: 2 }], links: {}, ts: '2026-12-01', v, mbid: MBID(3), mbName: 'Cursive' },
    nobody: { tags: [], links: {}, ts: '2026-12-01', v },
  };
  let saved = null;
  s.loadMbCache = () => cache;
  s.saveMbCache = (c) => { saved = c; };
  s.readJsonFile = (name) => (name === 'bay_shows_merged' ? JSON.stringify({ _meta: { built_at: 't' }, events: [
    { d: '2026-12-10', a: ['Godstomper', 'Sweat', 'Sunblind', 'Cursive', 'Nobody'] }] }) : '');
  const calls = fakeFetch(s, (url) => {
    if (url.includes('arid')) {
      const q = decodeURIComponent(url);
      const all = [
        { id: MBID(40), name: 'Godstomper', score: 100, country: 'US', tags: [{ name: 'powerviolence', count: 2 }, { name: 'grindcore', count: 3 }] },
        { id: MBID(41), name: 'Sweat', score: 100, country: 'US' },
        { id: MBID(42), name: 'Sunblind', score: 100, country: 'US' },
      ];
      return { code: 200, body: { artists: all.filter((a) => q.includes(a.id)) } };
    }
    return { code: 200, body: { artists: [] } };
  });
  s.backfillMusicBrainz();
  const arid = calls.filter((u) => u.includes('arid')).map((u) => decodeURIComponent(u));
  assert.equal(arid.length, 1);
  assert.ok(arid[0].includes(MBID(40)) && arid[0].includes(MBID(41)));
  assert.ok(!arid[0].includes(MBID(42)) && !arid[0].includes(MBID(3)));
  assert.deepEqual(plain(saved.godstomper.tags), [{ name: 'grindcore', count: 3 }, { name: 'powerviolence', count: 2 }]);
  assert.equal(saved.godstomper.ts, '2026-12-08');
  assert.equal(saved.sweat.tagAt, '2026-12-08');
  assert.deepEqual(plain(saved.sweat.tags), []);
  assert.equal(saved.sunblind.tagAt, '2026-12-05');
  assert.equal(s.artistOwnGenre_('Godstomper', saved, {}, null), 'Punk/HC');
  assert.ok(s.logs.some((l) => /tags: "Godstomper" now tagged on MB \(grindcore, powerviolence\)/.test(l)));
  assert.ok(s.logs.some((l) => /1 newly tagged \(2 untagged due, 1 calls\)/.test(l)));
});

test('MB busy breaker: after 6 failed calls in a row the run stops calling MusicBrainz', () => {
  const s = setup();
  const calls = fakeFetch(s, () => ({ code: 503 }));
  for (let i = 0; i < 10; i++) s.mbFetchJson_('https://musicbrainz.org/ws/2/artist/?q=' + i);
  assert.equal(calls.length, 6 * 3, 'six calls of 1 try + 2 retries, then nothing');
  assert.equal(s.mbTooBusy_(), true);
  assert.ok(s.logs.some((l) => /busy on 6 calls in a row/.test(l)));
});

test('Spotify (v2.53): long Retry-After pauses across runs; per-run and daily caps; 1 s spacing', () => {
  const NOW = new Date('2026-12-08T20:00:00Z').getTime();
  const s = setup({ SPOTIFY_CLIENT_ID: 'id', SPOTIFY_CLIENT_SECRET: 'secret' });
  fakeFetch(s, spotifyRoutes(() => ({ code: 429, headers: { 'retry-after': '81039' }, body: { error: { status: 429 } } })));
  assert.equal(s.spotifySearchArtist_('A').status, 'stopped');
  const until = Number(s.PropertiesService.getScriptProperties().getProperty('SPOTIFY_PAUSED_UNTIL'));
  assert.equal(until, NOW + 81039 * 1000);

  // Per-run cap and spacing.
  const s2 = setup({ SPOTIFY_CLIENT_ID: 'id', SPOTIFY_CLIENT_SECRET: 'secret' });
  const calls = fakeFetch(s2, spotifyRoutes(() => ({ code: 200, body: { artists: { items: [] } } })));
  for (let i = 0; i < 60; i++) s2.spotifySearchArtist_('Act ' + i);
  assert.equal(calls.filter((u) => u.includes('/v1/search')).length, 40);
  assert.equal(s2.PropertiesService.getScriptProperties().getProperty('SPOTIFY_DAY_COUNT'), '2026-12-08:40');

  // Daily cap carries across runs (new script load, same day).
  const s3 = setup({ SPOTIFY_CLIENT_ID: 'id', SPOTIFY_CLIENT_SECRET: 'secret', SPOTIFY_DAY_COUNT: '2026-12-08:200' });
  const c3 = fakeFetch(s3, spotifyRoutes(() => ({ code: 200, body: { artists: { items: [] } } })));
  assert.equal(s3.spotifySearchArtist_('Anyone').status, 'stopped');
  assert.equal(c3.length, 0);
  // A new Pacific day resets it.
  const s4 = setup({ SPOTIFY_CLIENT_ID: 'id', SPOTIFY_CLIENT_SECRET: 'secret', SPOTIFY_DAY_COUNT: '2026-12-07:200' });
  fakeFetch(s4, spotifyRoutes(() => ({ code: 200, body: { artists: { items: [] } } })));
  assert.equal(s4.spotifySearchArtist_('Anyone').status, 'none');
});

test('v2.59: a DJ opener on a band bill does not make it House', () => {
  const s = setup();
  const registry = { 'bottom of the hill': { genre: 'Punk/HC', regionOverride: 'SF', location: null, website: null, display: null } };
  // Real foopee bills from the 2026-12-20 feed that read House.
  assert.deepEqual(plain(s.inferGenres([], 'Bottom of the Hill', ["Swingin' Utters", 'Western Addiction', 'Seized Up', 'dj Nate'], {}, registry, {}, null)), ['Punk/HC']);
  assert.deepEqual(plain(s.inferGenres([], 'Bottom of the Hill', ['Man Or Astro-Man?', 'Subsonics', 'dj Fuzz'], {}, registry, {}, null)), ['Punk/HC']);
  // No venue genre: no genre, rather than a wrong one.
  assert.deepEqual(plain(s.inferGenres([], 'Somewhere', ['Book Of Love', 'dj Shindog'], {}, {}, {}, null)), []);
  // Other name keywords on the bill still count.
  assert.deepEqual(plain(s.inferGenres([], 'Somewhere', ['Marcus Shelby Quartet', 'dj The Singapore Selector'], {}, {}, {}, null)), ['Jazz/Soul']);
  // Name keywords are whole words.
  assert.equal(s.classifyByArtistName("Swingin' Utters"), null);
  assert.equal(s.classifyByArtistName('Patriot'), null);
  assert.equal(s.classifyByArtistName('The Operators'), null);
  assert.equal(s.classifyByArtistName('Western Swing Band'), 'Jazz/Soul');
  assert.equal(s.classifyByArtistName('Bay Area Sinfonietta'), 'Ambient/Classical');
  assert.equal(s.classifyByArtistName('Hip Hop Night'), 'Hip-Hop/R&B');
  // All-DJ bills keep the DJ keyword.
  assert.deepEqual(plain(s.inferGenres([], 'Somewhere', ['DJ Huffy and D Unico'], {}, {}, {}, null)), ['House']);
  assert.deepEqual(plain(s.inferGenres([], 'Somewhere', ['dj Foodcourt', 'dj Sasquatch Borracho'], {}, {}, {}, null)), ['House']);
});

// v2.69: Last.fm counts only with a MusicBrainz id.
const LFM_MBID = '0000000a-0000-0000-0000-000000000000';
test('Last.fm-only match: kept via its MusicBrainz id, dropped without one', () => {
  const s = setup({ LASTFM_API_KEY: 'k' });
  let lfmMbid = LFM_MBID, mbTags = [{ name: 'dirty south', count: 4 }];
  fakeFetch(s, (url) => {
    if (url.includes('ws/2/artist/?')) return { code: 200, body: { artists: [] } };
    if (url.includes('audioscrobbler')) return { code: 200, body: { artist: { name: 'Master P', mbid: lfmMbid, url: 'https://www.last.fm/music/Master+P', tags: { tag: [{ name: 'rap' }, { name: 'hip-hop' }] } } } };
    if (url.includes('ws/2/artist/' + LFM_MBID)) return { code: 200, body: { id: LFM_MBID, name: 'Master P', tags: mbTags, relations: [{ 'target-type': 'url', type: 'official homepage', url: { resource: 'https://masterp.com/' } }] } };
  });
  let r = s.mbLookup('Master P');
  assert.equal(r.mbid, LFM_MBID);
  assert.equal(r.conf, 'lastfm-mbid');
  assert.deepEqual(plain(r.tags).map(t => t.name), ['dirty south'], 'MB tags first');
  assert.equal(r.links.homepage, 'https://masterp.com/');
  assert.equal(r.links.lastfm, 'https://www.last.fm/music/Master+P');
  assert.equal(r.links.musicbrainz, 'https://musicbrainz.org/artist/' + LFM_MBID);
  mbTags = [];
  r = s.mbLookup('Master P');
  assert.deepEqual(plain(r.tags).map(t => t.name), ['rap', 'hip-hop'], 'MB untagged: Last.fm tags');
  assert.equal(r._src, 'lastfm');
  lfmMbid = '';
  assert.equal(s.mbLookup('Master P'), null, 'no MusicBrainz id: no Last.fm genre');
});

test('lastfmRecheck_: old Last.fm-tagged entries get one fresh lookup', () => {
  const s = setup();
  assert.equal(s.lastfmRecheck_({ _src: 'lastfm', tags: [{ name: 'electronic', count: 8 }] }), true);
  assert.equal(s.lastfmRecheck_({ tags: [{ name: 'rap', count: 8 }, { name: 'hip-hop', count: 7 }] }), true, 'Last.fm count pattern');
  assert.equal(s.lastfmRecheck_({ tags: [{ name: 'rock', count: 3 }] }), false, 'MB tags');
  assert.equal(s.lastfmRecheck_({ _src: 'lastfm', lfm2: 1 }), false);
  assert.equal(s.lastfmRecheck_({ _src: 'lastfm', pin: 'x' }), false);
  assert.equal(s.mbCacheEntryFromResult_(null, '2026-12-22').lfm2, 1);
});

test('a bare role is not an act: no lookup, and old matches go unless a person set them', () => {
  const s = loadScript({ now: '2026-12-22T20:00:00Z' });
  for (const n of ['Band', 'band', 'Live Band', 'his band', 'DJ', 'DJs', 'Special Guests', 'TBA']) assert.equal(s.isBareRole_(n), true, n);
  for (const n of ['The Band', 'Live', 'Friends', 'Dj Quik', 'Band of Horses', 'Steve Miller Band', 'Bandalos Chinos']) assert.equal(s.isBareRole_(n), false, n);
  assert.equal(s.looksLikeEventTitle_('Band'), true);
  const e = () => ({ tags: [{ name: 'rock', count: 1 }], links: {} });
  const out = s.dropBareRoleEntries_({ band: e(), 'the band': e(), dj: { ...e(), pin: 'none' }, low: e() });
  assert.deepEqual(Object.keys(out).sort(), ['dj', 'low', 'the band']);
});

test('old genre names become current ones, without repeats (v2.79)', () => {
  const s = setup();
  assert.deepEqual(plain(s.currentGenreNames_(['Techno', 'House', 'Metal'])), ['Electronic', 'Metal']);
  assert.deepEqual(plain(s.currentGenreNames_(['Pop/EDM'])), ['Pop']);
  assert.deepEqual(plain(s.currentGenreNames_(['Ambient/Classical'])), ['Classical']);
  assert.deepEqual(plain(s.currentGenreNames_(['Pop', 'Latin'])), ['Pop', 'Latin']);
  assert.deepEqual(plain(s.currentGenreNames_(null)), []);
});

// ── v2.95: looser matching, faster backlog ──
const SP = (id) => 'https://open.spotify.com/artist/' + id;
const FEED = (acts) => (name) => (name === 'bay_shows_merged' ? JSON.stringify({ _meta: {}, events: [{ d: '2026-12-10', a: acts }] }) : '');

test('v2.95: a refused lone same-name artist is a suggestion; ties, aliases and numbers are not', () => {
  const s = setup();
  const maybe = (q, c) => { const r = s.mbMaybeCandidate_(q, c, 85); return r && r.id; };
  const kathleen = { id: MBID(50), name: 'Kathleen Edwards', score: 100, country: 'CA', tags: [{ name: 'country', count: 1 }] };
  assert.equal(s.mbPickCandidate_('Kathleen Edwards', [kathleen], 85), null, 'still not a match on its own');
  assert.equal(maybe('Kathleen Edwards', [kathleen]), MBID(50));
  assert.equal(maybe('Danny Avila', [{ id: MBID(51), name: 'Danny Avila', score: 100, country: 'ES' }, { id: MBID(52), name: 'Danny Avila', score: 91 }]), MBID(51));
  assert.equal(maybe('Michiko Ogawa', [{ id: MBID(53), name: 'Michiko Ogawa', score: 100 }, { id: MBID(54), name: 'Michiko Ogawa', score: 97 }]), null);
  assert.equal(maybe('Yam', [{ id: MBID(23), name: 'Yam Yam', score: 100, aliases: [{ name: 'Yam' }] }]), null);
  assert.equal(maybe('11', [{ id: MBID(14), name: '11', score: 100, country: 'KR' }]), null);
  assert.equal(maybe('Nobody', []), null);
});

test('v2.95: possessive names are searched with and without the apostrophe', () => {
  const s = setup();
  assert.equal(s.mbPhraseQuery_('Murphys Law'), '("Murphys Law" OR "Murphy\'s Law")');
  assert.equal(s.mbPhraseQuery_('Murphy’s Law'), '("Murphy\'s Law" OR "Murphys Law")');
  assert.equal(s.mbPhraseQuery_('Osees'), '("Osees" OR "Osee\'s")');
  assert.equal(s.mbPhraseQuery_('Haute & Freddy'), '"Haute & Freddy"');
  assert.equal(s.mbPhraseQuery_('Big "D"'), '"Big D"');
});

test('v2.95: 503 with Retry-After is retried up to 6 tries, and not past the run limit', () => {
  const s = setup();
  const slept = [];
  s.Utilities.sleep = (ms) => slept.push(ms);
  let n = 0;
  const reply = () => (++n < 6 ? { code: 503, headers: { 'retry-after': '1' } } : { code: 200, body: { artists: [] } });
  let calls = fakeFetch(s, reply);
  assert.equal(s.mbFetchJson_('https://musicbrainz.org/x').ok, true);
  assert.equal(calls.length, 6);
  assert.deepEqual(slept, [1100, 1100, 1100, 1100, 1100, 1100]);
  n = -100;
  calls = fakeFetch(s, reply);
  assert.equal(s.mbFetchJson_('https://musicbrainz.org/x').transient, true);
  assert.equal(calls.length, 6);
  s.mbBusyState_.noRetryAfter = 1;
  calls = fakeFetch(s, reply);
  assert.equal(s.mbFetchJson_('https://musicbrainz.org/x').transient, true);
  assert.equal(calls.length, 1);
});

test('v2.95 backfill: old misses share a search; Osees and Murphy\'s Law match; Spotify confirms a suggestion', () => {
  const s = setup();
  const old = (x) => ({ tags: [], links: {}, ts: '2026-12-07', v: 4, ...x });
  const cache = {
    'dead osees': old({ tags: [{ name: 'garage rock', count: 8 }], links: { lastfm: 'https://www.last.fm/music/Osees' }, _src: 'lastfm' }),
    'murphys law': old(), 'nobody here': old(),
    'kathleen edwards': old({ links: { spotify: SP('kat') }, spAt: '2026-12-07' }),
    'big boy': old({ links: { spotify: SP('punkbigboy') }, spAt: '2026-12-07' }),
    'olly james': old(),
  };
  s.loadMbCache = () => cache;
  s.saveMbCache = () => {};
  s.readJsonFile = FEED(['Dead Osees', 'Murphys Law', 'Nobody Here', 'Kathleen Edwards', 'Big Boy', 'Olly James']);
  const tag = (name, count) => [{ name, count }];
  const list = [
    { id: MBID(60), name: 'Dead Osees', score: 100, country: 'US', tags: tag('garage rock', 9) },
    { id: MBID(61), name: 'Murphy\'s Law', score: 60, country: 'US', tags: tag('hardcore punk', 6) },
    { id: MBID(62), name: 'Murphys Law', score: 61, country: 'NO' },
    { id: MBID(63), name: 'Kathleen Edwards', score: 55, country: 'CA', tags: tag('country', 1) },
    { id: MBID(20), name: 'Big Boy', score: 40, country: 'PR', tags: tag('reggaeton', 1) },
    { id: MBID(64), name: 'Olly James', score: 50, country: 'GB' },
  ];
  const rel = (u) => ({ 'target-type': 'url', type: 'free streaming', url: { resource: u } });
  const calls = fakeFetch(s, (url) => {
    if (url.includes('/artist/?')) return { code: 200, body: { count: list.length, artists: list } };
    if (url.includes(MBID(63))) return { code: 200, body: { name: 'Kathleen Edwards', tags: tag('country', 1), relations: [rel(SP('other')), rel(SP('kat')), { ...rel('https://kathleenedwards.example/'), type: 'official homepage' }] } };
    if (url.includes(MBID(20))) return { code: 200, body: { name: 'Big Boy', relations: [rel(SP('reggaeton'))] } };
    return { code: 200, body: { relations: [] } };
  });
  s.backfillMusicBrainz();
  assert.equal(calls.filter((u) => u.includes('/artist/?')).length, 1, 'one search for all six');
  assert.equal(cache['dead osees'].mbid, MBID(60));
  assert.equal(cache['murphys law'].mbid, MBID(61));
  assert.deepEqual([cache['nobody here'].mbid, cache['nobody here'].mw], [undefined, undefined]);
  const k = cache['kathleen edwards'];
  assert.deepEqual([k.mbid, k.conf, k.mw, k.links.spotify, k.links.homepage], [MBID(63), 'spotify', undefined, SP('kat'), 'https://kathleenedwards.example/']);
  assert.deepEqual(plain(k.tags), tag('country', 1));
  // The Gilman hardcore band is not the reggaeton singer: only a suggestion.
  assert.deepEqual([cache['big boy'].mbid, cache['big boy'].mw, cache['big boy'].mwNo, cache['big boy'].links.spotify], [undefined, MBID(20), 1, SP('punkbigboy')]);
  assert.equal(cache['olly james'].mw, MBID(64));
  assert.ok(Object.values(cache).every((e) => !s.mbStaleMiss_(e)), 'one new lookup only');
  // The feed carries suggestions as `mw`, without the artist's links or genre.
  const map = plain(s.buildArtistLinksMap(cache, [{ a: ['Big Boy', 'Olly James', 'Kathleen Edwards'] }], { artists: {}, venues: {} }, null));
  assert.deepEqual(map['olly james'], { mw: MBID(64) });
  assert.equal(map['big boy'].mw, MBID(20));
  assert.equal(map['big boy'].musicbrainz, undefined);
  assert.equal(map['kathleen edwards'].mw, undefined);
  // "Wrong artist" in Fix links hides it.
  const hid = plain(s.buildArtistLinksMap(cache, [{ a: ['Olly James'] }], { artists: { 'olly james': { clearLinks: true } }, venues: {} }, null));
  assert.equal((hid['olly james'] || {}).mw, undefined);
  // The routine re-lookup, weak again, doesn't undo a confirmed match.
  assert.equal(s.mbStillConfirmed_(k, { maybe: MBID(63) }), true);
  assert.equal(s.mbStillConfirmed_(k, { maybe: MBID(1) }), false);
  assert.equal(s.mbStillConfirmed_(k, null), false);
});

test('v2.95: a shared search with more results than one page decides nothing', () => {
  const s = setup();
  fakeFetch(s, () => ({ code: 200, body: { count: 250, artists: [] } }));
  assert.equal(s.mbPrimeSearches_(['Night Moves', 'Death Valley Girls']), false);
  assert.deepEqual(Object.keys(s.mbSearchCache_), []);
  assert.equal(s.mbBatchable_('Porter'), false);
});

test('v2.97: a miss reuses the match saved under another spelling, never a lookalike', () => {
  const s = setup();
  const hit = (n, name, x) => ({ tags: [{ name: 'rock', count: 3 }], links: { musicbrainz: 'https://musicbrainz.org/artist/' + MBID(n) }, ts: '2026-10-22', mbid: MBID(n), mbName: name, ...x });
  const miss = (x) => ({ tags: [], links: {}, ts: '2026-12-05', v: 4, ...x });
  const lastfm = hit(70, undefined, { mbid: undefined, links: { musicbrainz: 'https://musicbrainz.org/artist/' + MBID(70), lastfm: 'https://www.last.fm/music/The+Lemon+Twigs' } });
  const cache = {
    'the lemon twigs': lastfm, 'lemon twigs': miss({ spAt: '2026-12-11' }),
    "murphy's law": hit(71, 'Murphy’s Law', { pin: MBID(71) }), 'murphys law': miss(),
    flatliners: hit(72, 'The Flatliners'), 'the flatliners': miss(),
    dare: hit(73, 'Dare'), 'the dare': miss(),
    'm.u.t.t.': hit(74, 'M.U.T.T.'), mutt: miss(),
    'the struts': hit(75, 'The Struts'), struts: miss({ mr: 1 }),
    'the damned': hit(76, 'The Damned'), damned: miss({ pin: 'none' }),
    'the hip abduction': hit(77, '', { links: { musicbrainz: 'm', spotify: SP('hip') } }), 'hip abduction': miss({ links: { spotify: SP('hip') } }),
  };
  assert.equal(s.mbReuseMatches_(cache, [...Object.keys(cache), 'struts!', 'the struts: live', 'jaws']), 4);
  assert.equal(s.mbIdFromEntry_(cache['lemon twigs']), MBID(70));
  assert.equal(cache['lemon twigs'].spAt, '2026-12-11');
  assert.notEqual(cache['lemon twigs'], lastfm, 'a copy');
  assert.equal(cache['murphys law'].mbid, MBID(71));
  assert.equal(cache['murphys law'].pin, undefined);
  assert.equal(cache['the flatliners'].mbid, MBID(72));
  assert.equal(cache['hip abduction'].mbid, MBID(77));
  for (const k of ['the dare', 'mutt', 'struts', 'damned']) assert.equal(cache[k].mbid, undefined, k);
  assert.equal(cache['struts!'], undefined);
  // An act with no entry yet (the backfill passes the listed names).
  assert.equal(s.mbReuseMatches_(cache, ['the murphy’s law', 'lemon-twigs']), 1);
  assert.equal(s.mbIdFromEntry_(cache['lemon-twigs']), MBID(70));
});

test('v2.101: "DJ X" only suggests X; dotted initials are not a plain word; old ones are looked up again', () => {
  const s = setup();
  fakeFetch(s, (url) => {
    const q = decodeURIComponent(url);
    if (!q.includes('/artist/?')) return { code: 200, body: { relations: [] } };
    const list = [
      { id: MBID(80), name: 'The Warning', score: 100, country: 'US', tags: [{ name: 'hard rock', count: 9 }] },
      { id: MBID(81), name: 'S.P.Y', score: 100, country: 'US', tags: [{ name: 'drum and bass', count: 9 }] },
      { id: MBID(82), name: 'DJ Shadow', score: 100, country: 'US', tags: [{ name: 'trip hop', count: 9 }] },
    ].filter((a) => (/DJ Warning/.test(q) ? false : /Warning/.test(q) ? a.id === MBID(80) : /Spy/.test(q) ? a.id === MBID(81) : /Shadow/.test(q) && a.id === MBID(82)));
    return { code: 200, body: { artists: list } };
  });
  assert.deepEqual(plain(s.mbLookup('DJ Warning')), { tags: [], links: {}, maybe: MBID(80) });
  assert.deepEqual(plain(s.mbLookup('Spy')), { tags: [], links: {}, maybe: MBID(81) });
  assert.equal(s.mbLookup('Warning').mbid, MBID(80));
  assert.equal(s.mbLookup('DJ Shadow').mbid, MBID(82));
  assert.equal(s.mbInitialsDiffer_('J.D. Simo', 'JD Simo'), false);
  assert.equal(s.mbInitialsDiffer_('Kiwi Jr.', 'Kiwi Jr'), false);
  const e = (mbName, conf, x) => ({ mbName, conf, mbid: MBID(1), ...x });
  assert.equal(s.mbNameSuspect_(e('Lightnin’ Hopkins', 'fuzzy'), 'DJ Hopkins'), true);
  assert.equal(s.mbNameSuspect_(e('SiM', 'exact'), 'S.I.M.'), true);
  assert.equal(s.mbNameSuspect_(e('Colette', 'spotify'), 'DJ Colette'), false);
  assert.equal(s.mbNameSuspect_(e('Colette', 'fuzzy', { pin: MBID(1) }), 'DJ Colette'), false);
  assert.equal(s.mbNameSuspect_(e('Brian Posehn', 'fuzzy'), 'host Brian Posehn'), false);
  assert.equal(s.mbNameSuspect_(e('DJ Shadow', 'exact'), 'DJ Shadow'), false);
});

test('v2.104: the leader inside a band name', () => {
  const s = setup();
  const lead = (n) => { const b = s.bandLeader_(n); return b && (b.sure ? b.name : b.name + '?'); };
  const cases = {
    'Jim Campilongo Trio': 'Jim Campilongo', 'Saúl Sierra Sextet': 'Saúl Sierra', 'Gill Brothers Duo': 'Gill Brothers',
    'The Dave Holland Jazz Quintet (early show)': 'Dave Holland', 'bill frisell solo': 'bill frisell', 'Joshua Redman 4tet': 'Joshua Redman',
    'Richard Thompson & Band': 'Richard Thompson', 'Toody Cole and Her Band': 'Toody Cole', 'Jack Kays and His Band': 'Jack Kays',
    'Chuck Prophet & the Make Out Quartet': 'Chuck Prophet', 'Sister Nancy & the Steady Rock Band': 'Sister Nancy',
    'The Anthony Cullins Band': 'Anthony Cullins?', 'Charles Wheal Blues Band': 'Charles Wheal?', 'The Bobby Young Project': 'Bobby Young?',
    'Will Brahm Group': 'Will Brahm?', 'Larry Vuckovich All-Stars': 'Larry Vuckovich?', 'The Kelly Park Big Band': 'Kelly Park?',
    // One word, the word itself, a tribute, an event title, or not at the end.
    'Alkaline Trio': null, 'The Doppler Trio': null, 'Gold Band': null, 'Congres the Band': null, 'Duo Quartet': null, 'The Band': null, 'Trio': null, 'U2 Experience': null,
    'Crossroads - Eric Clapton Tribute Band': null, 'Jazz Mafia: Realistic Orchestra': null, 'George with His Band': null,
    'Noa Levy Quartet Swings Cole Porter': null, 'Medeski, Martin & Wood': null, 'Simon & Garfunkel': null, 'Husband': null,
  };
  for (const [n, want] of Object.entries(cases)) assert.equal(lead(n), want, n);
});

test('v2.104: the leader is looked up only when the listed name finds nothing', () => {
  const s = setup();
  const jazz = [{ name: 'jazz', count: 5 }];
  const all = [
    { id: MBID(90), name: 'Jim Campilongo', score: 100, country: 'US' },
    { id: MBID(91), name: 'Vijay Iyer Trio', score: 100, country: 'US' }, { id: MBID(92), name: 'Vijay Iyer', score: 100, country: 'US', tags: jazz },
    { id: MBID(93), name: 'Hamilton de Holanda Trio', score: 100, country: 'BR' }, { id: MBID(94), name: 'Hamilton de Holanda', score: 100, country: 'BR', tags: jazz },
    { id: MBID(95), name: 'Charles Altura', score: 100 },
    { id: MBID(96), name: 'Bobby Young', score: 100, country: 'US', tags: jazz },
  ];
  const calls = fakeFetch(s, (url) => {
    if (!url.includes('/artist/?')) return { code: 200, body: { relations: [] } };
    const q = decodeURIComponent(url).match(/"([^"]+)"/)[1].toLowerCase();
    return { code: 200, body: { artists: all.filter((a) => a.name.toLowerCase().includes(q)) } };
  });
  const jim = plain(s.mbLookup('Jim Campilongo Trio'));
  assert.deepEqual([jim.mbid, jim.mbName, jim.conf], [MBID(90), 'Jim Campilongo', 'leader']);
  assert.equal(calls.filter((u) => u.includes('/artist/?')).length, 2, 'listed name first');
  assert.equal(s.mbLookup('Vijay Iyer Trio').mbid, MBID(91));
  // The band itself is on MusicBrainz, unconfirmed: still that one.
  assert.deepEqual(plain(s.mbLookup('Hamilton De Holanda Trio')), { tags: [], links: {}, maybe: MBID(93) });
  // Weak on its own, or a looser kind of name: only a suggestion.
  assert.deepEqual(plain(s.mbLookup('Charles Altura Quartet')), { tags: [], links: {}, maybe: MBID(95) });
  assert.deepEqual(plain(s.mbLookup('The Bobby Young Project')), { tags: [], links: {}, maybe: MBID(96) });
  assert.equal(s.mbLookup('Jacob Wendt Quintet'), null);
  fakeFetch(s, (url) => (/Wendt Quintet/.test(decodeURIComponent(url)) ? { code: 200, body: { artists: [] } } : { code: 503 }));
  assert.deepEqual(plain(s.mbLookup('Jacob Wendt Quintet')), { transient: true });
});

test('v2.104: saved misses with a leader get one new lookup, others do not', () => {
  const s = setup();
  const miss = (x) => ({ tags: [], links: {}, ts: '2026-12-31', v: 4, mr: 1, ...x });
  assert.equal(s.mbStaleMiss_(miss(), 'jim campilongo trio'), true);
  assert.equal(s.mbStaleMiss_(miss(), 'jaws'), false);
  assert.equal(s.mbStaleMiss_(miss({ mw: MBID(1) }), 'hamilton de holanda trio'), false);
  assert.equal(s.mbStaleMiss_(miss({ pin: 'none' }), 'jim campilongo trio'), false);
  assert.equal(s.mbStaleMiss_(miss({ mr: undefined }), 'jaws'), true);
  assert.equal(s.mbStaleMiss_(s.mbCacheEntryFromResult_(null, '2027-01-02'), 'jim campilongo trio'), false);
});

test('v2.104 Spotify: the leader only after the listed name, once, and by the same unique-name rule', () => {
  const run = (entry, name, items) => {
    const s = setup({ SPOTIFY_CLIENT_ID: 'i', SPOTIFY_CLIENT_SECRET: 's' });
    const asked = [];
    fakeFetch(s, (url) => {
      if (url.includes('api/token')) return { code: 200, body: { access_token: 't', expires_in: 3600 } };
      const q = decodeURIComponent(url.split('q=')[1]);
      asked.push(q);
      return { code: 200, body: { artists: { items: items.filter((a) => a.name.includes(q)) } } };
    });
    s.spotifyEnrichEntry_(entry, name, '2026-12-08');
    const first = asked.length;
    s.spotifyEnrichEntry_(entry, name, '2026-12-08');
    assert.equal(asked.length, first, 'not asked again');
    return [asked, (entry.links || {}).spotify];
  };
  const a = (id, name) => ({ id, name, external_urls: { spotify: SP(id) } });
  assert.deepEqual(run({ links: {} }, 'Jacob Wendt Quintet', [a('jw', 'Jacob Wendt')]), [['Jacob Wendt Quintet', 'Jacob Wendt'], SP('jw')]);
  assert.deepEqual(run({ links: {} }, 'Lemon City Trio', [a('lc', 'Lemon City'), a('lct', 'Lemon City Trio')]), [['Lemon City Trio'], SP('lct')]);
  // Searched lately under the listed name: only the leader is asked now.
  assert.deepEqual(run({ links: {}, spAt: '2026-12-01' }, 'Jacob Wendt Quintet', [a('jw', 'Jacob Wendt')]), [['Jacob Wendt'], SP('jw')]);
  // Two artists by that name, a looser kind of band name, a band MusicBrainz knows, a "wrong artist" mark.
  assert.deepEqual(run({ links: {} }, 'Jeffrey James Trio', [a('j1', 'Jeffrey James'), a('j2', 'Jeffrey James')]), [['Jeffrey James Trio', 'Jeffrey James'], undefined]);
  assert.deepEqual(run({ links: {} }, 'The Bobby Young Project', [a('by', 'Bobby Young')]), [['The Bobby Young Project'], undefined]);
  assert.deepEqual(run({ links: {}, mbid: MBID(1), conf: 'exact' }, 'Brad Leali Quartet', [a('bl', 'Brad Leali')]), [['Brad Leali Quartet'], undefined]);
  assert.deepEqual(run({ links: {}, pin: 'none' }, 'Jacob Wendt Quintet', [a('jw', 'Jacob Wendt')]), [['Jacob Wendt Quintet'], undefined]);
});

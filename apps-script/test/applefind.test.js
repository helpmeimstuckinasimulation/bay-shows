'use strict';
// Apple Music links looked up from the artist page (PWA v19.99 APPLEFIND block).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadScript, plain } = require('./harness');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const block = n => html.match(new RegExp(`// ${n}_BEGIN[\\s\\S]*?// ${n}_END`))[0];
function loadApp(answer) {
  const ls = {}, calls = [], clock = { now: 1e12 };
  const ctx = {
    URL, AbortController, setTimeout, clearTimeout, console: { warn() {} },
    Date: { now: () => clock.now },
    lsGet: (k, d) => (k in ls ? JSON.parse(ls[k]) : d), lsSet: (k, v) => { ls[k] = JSON.stringify(v); },
    fetch: async (url, opts) => { calls.push({ url, opts }); return answer(url); },
  };
  vm.createContext(ctx);
  vm.runInContext(block('LINKFIX') + '\n' + block('APPLEFIND') + '\n;globalThis.a = { findAppleMusic, appleWorthAsking, applePick, appleNameKey, appleSave, linkFixKey, APPLE_NOT_ACT, APPLE_KEEP_MAX, bandLeader, spotifyWorthAsking, spotifySameName, findSpotifySame };', ctx);
  return { ...ctx.a, ls, calls, clock };
}
const art = (artistName, artistId) => ({ wrapperType: 'artist', artistName, artistId });
const ok = results => ({ ok: true, status: 200, json: async () => ({ resultCount: results.length, results }) });
const worth = (A, name, links, fix, other) => A.appleWorthAsking(name, A.linkFixKey(name), links, fix, !!other);

test('one exact same-name Apple artist, or nothing', () => {
  const A = loadApp(() => ok([]));
  const pick = (name, list) => A.applePick({ results: list }, A.linkFixKey(name));
  assert.equal(pick('Pearl & The Oysters', [art('Pearl and the Oysters', 5), art('Pearl', 6)]), 'https://music.apple.com/us/artist/5');
  assert.equal(pick('Stiff', [art('Stiff', 1), art('STIFF', 2)]), '', 'two artists share the name');
  assert.equal(pick('Stiff', [art('Stiff', 1), art('Stiff', 1)]), 'https://music.apple.com/us/artist/1');
  assert.equal(pick('Stiff', [{ ...art('Stiff', 1), wrapperType: 'track' }, art('Stiff Little Fingers', 3)]), '');
  assert.equal(pick('Stiff', [art('Stiff', 'javascript:1')]), '', 'the id must be a number');
});

test('same name rules as the build', () => {
  const A = loadApp(() => ok([])), s = loadScript({ now: '2026-12-25T12:00:00Z' });
  const names = ['The Beatles', 'Too $hort', 'Pearl & The Oysters', 'Beyoncé', "Guns N' Roses", 'R', '+', 'Band', 'The Band', 'The Live Band', 'his band', 'DJ', 'TBA', 'Special Guests',
    'A w/ B', 'X presents: Y', 'A b2b B', 'Karaoke Night', 'Funhouse Tour 2: Rizo', 'Mark feat. Ana', 'Night Party', 'Ásgeir', 'x'.repeat(46)];
  for (const n of names) {
    assert.equal(A.appleNameKey(A.linkFixKey(n)), s.artistMatchKey_(n), n);
    assert.equal(!worth(A, n, {}), s.looksLikeEventTitle_(n), 'event title: ' + n);
  }
});

test('skips artists that have a link, a wrong-artist mark, only a guess, or no music', () => {
  const A = loadApp(() => ok([]));
  assert.ok(worth(A, 'Sunblind', {}));
  assert.ok(worth(A, 'Sunblind', { spotify: 'https://s', mw: 'id' }));
  assert.ok(!worth(A, 'Sunblind', { apple_music: 'https://a' }));
  assert.ok(!worth(A, 'Sunblind', {}, { x: true }));
  assert.ok(!worth(A, 'Stiff', { mw: 'id', g: 'Rock', gs: ['Punk'] }));
  assert.ok(!worth(A, 'Golden State Warriors', {}, null, true));
});

test('asks once, remembers the answer, and sends nothing but the name', async () => {
  const A = loadApp(() => ok([art('Sunblind', 7)]));
  const [a, b] = await Promise.all([A.findAppleMusic('Sunblind'), A.findAppleMusic('sunblind')]);
  assert.equal(a, 'https://music.apple.com/us/artist/7'); assert.equal(b, a);
  assert.equal(await A.findAppleMusic('Sunblind'), a);
  assert.equal(A.calls.length, 1);
  assert.equal(A.calls[0].url, 'https://itunes.apple.com/search?entity=musicArtist&country=US&limit=10&term=Sunblind');
  assert.ok(!/media=/.test(A.calls[0].url), 'media=music redirects iPhones to the Music app');
  assert.equal(A.calls[0].opts.credentials, 'omit'); assert.equal(A.calls[0].opts.referrerPolicy, 'no-referrer');
  A.clock.now += 91 * 864e5;
  await A.findAppleMusic('Sunblind');
  assert.equal(A.calls.length, 2, 'asked again after 90 days');
});

test('no match is remembered for 30 days; a refusal is not, and pauses the searches', async () => {
  const A = loadApp(() => ok([]));
  assert.equal(await A.findAppleMusic('Nobody'), ''); assert.equal(await A.findAppleMusic('Nobody'), '');
  assert.equal(A.calls.length, 1);
  let up = false;
  const B = loadApp(() => (up ? ok([art('Sunblind', 7)]) : { ok: false, status: 403 }));
  assert.equal(await B.findAppleMusic('Sunblind'), null);
  assert.equal(await B.findAppleMusic('Other Act'), null);
  assert.equal(B.calls.length, 1, 'paused'); assert.deepEqual(plain(B.ls), {});
  up = true; B.clock.now += 6 * 60000;
  assert.equal(await B.findAppleMusic('Sunblind'), 'https://music.apple.com/us/artist/7');
});

test('v19.119: a trio or quartet falls back to its leader, only when nothing is found', async () => {
  const apple = { 'Jim Campilongo': [art('Jim Campilongo', 8)], 'Tara Clerkin Trio': [art('Tara Clerkin Trio', 9)], 'Tara Clerkin': [art('Tara Clerkin', 10)] };
  const A = loadApp(url => ok(apple[decodeURIComponent(url.split('term=')[1])] || []));
  const asked = () => A.calls.splice(0).map(c => decodeURIComponent(c.url.split('term=')[1]));
  // A "nothing found" saved before this version doesn't stop it.
  A.ls['bay-apple-links-v1'] = JSON.stringify({ 'jim campilongo trio': { t: A.clock.now - 864e5, u: '' } });
  assert.equal(await A.findAppleMusic('Jim Campilongo Trio'), 'https://music.apple.com/us/artist/8');
  assert.deepEqual(asked(), ['Jim Campilongo']);
  assert.equal(await A.findAppleMusic('Jim Campilongo Trio'), 'https://music.apple.com/us/artist/8');
  assert.deepEqual(asked(), [], 'both answers are remembered');
  assert.equal(await A.findAppleMusic('Tara Clerkin Trio'), 'https://music.apple.com/us/artist/9');
  assert.deepEqual(asked(), ['Tara Clerkin Trio'], 'the band itself is enough');
  assert.equal(await A.findAppleMusic('Nobody Here Quartet'), '');
  assert.deepEqual(asked(), ['Nobody Here Quartet', 'Nobody Here']);
  assert.equal(await A.findAppleMusic('Gold Band'), '');
  assert.deepEqual(asked(), ['Gold Band']);
  const B = loadApp(() => ({ ok: false, status: 403 }));
  assert.equal(await B.findAppleMusic('Jim Campilongo Trio'), null);
  assert.equal(B.calls.length, 1, 'a refusal is not "nothing found"');
});

test('v19.119: same leader names as the build', () => {
  const A = loadApp(() => ok([])), s = loadScript({ now: '2026-12-25T12:00:00Z' });
  for (const n of ['Jim Campilongo Trio', 'Saúl Sierra Sextet', 'The Dave Holland Jazz Quintet (early show)', 'bill frisell solo', 'Joshua Redman 4tet', 'Richard Thompson & Band',
    'Toody Cole and Her Band', 'Chuck Prophet & the Make Out Quartet', 'Sister Nancy & the Steady Rock Band', 'Mark Hummel Band', 'The Bobby Young Project', 'Alkaline Trio', 'The Doppler Trio',
    'Gold Band', 'Congres the Band', 'Duo Quartet', 'The Band', 'Trio', 'Queen Tribute & Band', 'George with His Band', 'Jazz Mafia: Big Trio', 'Simon & Garfunkel', 'x y '.repeat(11) + 'trio', '', 'a b trio']) {
    const b = s.bandLeader_(n);
    assert.equal(A.bandLeader(n), b && b.sure ? b.name : '', n);
  }
});

test('v19.119: the Listen button may appear while the page is open: every hook comes before its early return', () => {
  const fn = html.match(/function ListenButton\([\s\S]*?\n}\n/)[0], early = fn.indexOf('if (!avail.length) return null;');
  assert.ok(early > 0);
  assert.ok(fn.slice(0, early).includes('useSheetDrag('));
  assert.ok(!/\buse[A-Z]\w*\(/.test(fn.slice(early)));
});

test('the saved list stays small, and the page wires it in', () => {
  const A = loadApp(() => ok([]));
  let st = {};
  for (let i = 0; i < A.APPLE_KEEP_MAX + 5; i++) st = A.appleSave(st, 'k' + i, '', i);
  assert.equal(Object.keys(st).length, A.APPLE_KEEP_MAX); assert.ok(!('k0' in st));
  assert.ok(html.includes('links: listenLinks, onSheet: askApple'));
  // v19.103: Fix links offers the match; it reaches MusicBrainz only once saved.
  assert.ok(html.includes("appleMatch: appleOk ? appleUrl : ''"));
  assert.ok(html.includes("match('apple_music', appleMatch"));
  assert.ok(!/mbMissingLinks\((listenLinks|appleUrl)/.test(html));
  assert.ok(fs.readFileSync(path.join(__dirname, '..', '..', 'sw.js'), 'utf8').includes("url.hostname === 'itunes.apple.com'"));
});

test('Spotify: every exact same-name artist, asked once, for the owner only', async () => {
  const A = loadApp(() => ok([])), id = c => c.repeat(22), url = c => 'https://open.spotify.com/artist/' + id(c);
  const list = [[id('a'), 'Stiff'], [id('b'), 'STIFF'], [id('a'), 'Stiff'], [id('c'), 'Stiff Little Fingers'], ['../x', 'Stiff'], null];
  assert.deepEqual(plain(A.spotifySameName(list, 'stiff')), [url('a'), url('b')]);
  assert.deepEqual(plain(A.spotifySameName(undefined, 'stiff')), []);
  const worthSp = (n, l, other) => A.spotifyWorthAsking(n, A.linkFixKey(n), l, !!other);
  assert.ok(worthSp('Stiff', {})); assert.ok(worthSp('Stiff', { mw: 'id' }), 'an unconfirmed MusicBrainz match is fine: each is checked');
  assert.ok(!worthSp('Stiff', { spotify: url('a') })); assert.ok(!worthSp('A w/ B', {})); assert.ok(!worthSp('Warriors', {}, true));
  let n = 0, down = true;
  const ask = async () => { n++; if (down) throw new Error('spotify_busy'); return list; };
  assert.deepEqual(plain(await A.findSpotifySame('Stiff', ask)), []);
  down = false;
  const got = await Promise.all([A.findSpotifySame('Stiff', ask), A.findSpotifySame('stiff', ask)]);
  assert.deepEqual(plain(got), [[url('a'), url('b')], [url('a'), url('b')]]);
  assert.equal(n, 2, 'a failure is asked again, an answer is kept');
  assert.ok(html.includes('const spotifyOk = fixOpen && !!isOwner'));
});

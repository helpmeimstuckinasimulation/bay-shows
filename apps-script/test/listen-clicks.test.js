'use strict';
// Listens that began with a tap on a listen link in the app (index.html v19.53)
// don't count toward the follow suggestions: LISTEN block + DRIVE_IO sync.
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
;globalThis.__l = { directoryRows, listenArtists, listenSuggestions, listenWhy, addListenClick, mergeListenClicks, sameListenClicks, fetchLbTrips, fetchLbHistory };`, ctx);
const L = ctx.__l;
const plain = o => JSON.parse(JSON.stringify(o));

const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 22, 20);
const TAP = NOW - 2 * DAY, T = TAP / 1000;
const MBID = 'a74b1b7f-71a5-4011-9441-d0b5e4122711';
const ID = 'a'.repeat(22);
const tap = (name, { clicks = {}, streamer = 'spotify', links = {}, hist = null, at = TAP } = {}) => plain(L.addListenClick(clicks, name, streamer, links, hist, at));
const listen = (name, at, mbid) => ({ listened_at: at, track_metadata: { artist_name: name, mbid_mapping: mbid ? { artists: [{ artist_credit_name: name, artist_mbid: mbid }] } : null } });
// ListenBrainz with min_ts: the oldest `count` listens after it, newest first.
const lbServer = listens => {
  const urls = [];
  const get = async url => {
    urls.push(url);
    const q = new URL('https://x' + url).searchParams;
    const after = listens.filter(l => l.listened_at > Number(q.get('min_ts'))).sort((a, b) => a.listened_at - b.listened_at);
    return { status: 200, data: { payload: { listens: after.slice(0, Number(q.get('count'))).reverse() } } };
  };
  return { get, urls };
};
const suggest = (hist, clicks, names) => plain(L.listenSuggestions(hist,
  L.directoryRows(names.map(a => ({ a: [a], d: '2026-12-30', v: 'The Chapel', r: 'sf' })), 'a', { today: '2026-12-22' }), () => ({}), {}, clicks));
const lbHist = (rows, trips, upto = NOW / 1000) => ({ lb: { user: 'u', at: NOW, all: rows, recent: rows, since: 2026, upto: { all: upto, recent: upto, recentFrom: 0 }, trips } });
const names = l => l.map(a => a.name);

test('the visit after a tap: that artist only, until a half-hour gap', async () => {
  const clicks = tap('Low', { links: { musicbrainz: 'https://musicbrainz.org/artist/' + MBID } });
  const { get } = lbServer([
    listen('Low', T - 4000), listen('Low', T + 60), listen('Someone Else', T + 300), listen('LOW (US)', T + 600, MBID), listen('Low', T + 2000),
    listen('Low', T + 2000 + 1801),            // came back later: their own
    listen('Low', T + DAY / 1000),
  ]);
  const r = plain(await L.fetchLbTrips(get, 'u', clicks, null, NOW));
  assert.deepEqual(r.by, { low: { mb: MBID, s: [T + 60, T + 600, T + 2000] } });
  assert.deepEqual(r.done, [], 'a two-day-old tap is checked again: imports can be late');
});

test('a tap without a listen soon after takes nothing away', async () => {
  const r = plain(await L.fetchLbTrips(lbServer([listen('Low', T + 7200)]).get, 'u', tap('Low'), null, NOW));
  assert.deepEqual(r.by, {});
});

test('a visit is capped at three hours, and two taps in it count each listen once', async () => {
  const songs = Array.from({ length: 80 }, (_, i) => listen('Low', T + 240 * (i + 1)));
  const one = plain(await L.fetchLbTrips(lbServer(songs).get, 'u', tap('Low'), null, NOW));
  assert.equal(one.by.low.s.length, 45);
  const two = plain(await L.fetchLbTrips(lbServer(songs.slice(0, 10)).get, 'u', tap('Low', { clicks: tap('Low'), at: TAP + 600000 }), null, NOW));
  assert.equal(two.by.low.s.length, 10);
});

test('settled taps are not fetched again and keep their listens', async () => {
  const old = tap('Low', { at: NOW - 30 * DAY }), t0 = (NOW - 30 * DAY) / 1000;
  const first = plain(await L.fetchLbTrips(lbServer([listen('Low', t0 + 60)]).get, 'u', old, null, NOW));
  assert.equal(first.done.length, 1);
  const { get, urls } = lbServer([]);
  assert.deepEqual(plain(await L.fetchLbTrips(get, 'u', old, first, NOW + DAY)), first);
  assert.equal(urls.length, 0);
});

test('one request covers nearby taps; a full page moves on to the next', async () => {
  let clicks = tap('Low'); clicks = tap('Beths', { clicks, at: TAP + 60000 }); clicks = tap('Wilco', { clicks, at: TAP + DAY });
  const near = lbServer([listen('Low', T + 30), listen('Beths', T + 90), listen('Wilco', T + 86400 + 30)]);
  assert.deepEqual(Object.keys((await L.fetchLbTrips(near.get, 'u', clicks, null, NOW)).by).sort(), ['beths', 'low', 'wilco']);
  assert.equal(near.urls.length, 1);
  const busy = lbServer(Array.from({ length: 1200 }, (_, i) => listen('Radio', T + 1 + i * 60)).concat(listen('Low', T + 30), listen('Beths', T + 90), listen('Wilco', T + 86400 + 30)));
  assert.deepEqual(Object.keys((await L.fetchLbTrips(busy.get, 'u', clicks, null, NOW)).by).sort(), ['beths', 'low', 'wilco']);
  assert.equal(busy.urls.length, 2);
});

test('ListenBrainz errors surface instead of looking like no listens', async () => {
  await assert.rejects(L.fetchLbTrips(async () => ({ status: 503 }), 'u', tap('Low'), null, NOW), /lb_unavailable/);
});

test('curious-only artists are held back, ones played anyway stay, less those plays', () => {
  const trips = { by: { low: { mb: '', s: [T + 1, T + 2, T + 3, T + 4] }, wilco: { mb: '', s: [T + 1, T + 2] } }, done: [] };
  const r = suggest(lbHist([['Low', 4], ['Wilco', 100]], trips), {}, ['Low', 'Wilco']);
  assert.deepEqual(names(r.soon), ['Wilco']);
  assert.equal(r.soon[0].plays, 98);
  assert.match(L.listenWhy(r.soon[0]), /2 plays from Bay Shows not counted/);
  assert.deepEqual(names(r.held), ['Low']);
  assert.equal(r.held[0].n, 1);
});

test('totals older than the listen are left alone', () => {
  const trips = { by: { low: { mb: '', s: [T + 1, T + 2] } }, done: [] };
  const r = suggest(lbHist([['Low', 4]], trips, T - 1000), {}, ['Low']);
  assert.equal(r.soon[0].plays, 4);
});

test('the match works by MusicBrainz id when the names differ', () => {
  const trips = { by: { 'low band': { mb: MBID, s: [T + 1, T + 2] } }, done: [] };
  const a = plain(L.listenArtists(lbHist([['Low', 10, MBID]], trips), {}));
  assert.equal(a[0].plays, 8);
});

const sp = o => ({ sp: { at: NOW, short: [], medium: [], long: [], following: [], saved: [], ...o } });
test('Spotify: a ranking that includes the tap is ignored until the tap ages out of it', () => {
  const clicks = tap('Low');
  const r = suggest(sp({ short: [[ID, 'Low']], medium: [[ID, 'Low']] }), clicks, ['Low']);
  assert.deepEqual([names(r.soon), names(r.held)], [[], ['Low']]);
  assert.match(L.listenWhy(r.held[0]), /since you opened it here/);
  const old = tap('Low', { at: NOW - 40 * DAY });
  assert.deepEqual(names(suggest(sp({ short: [[ID, 'Low']] }), old, ['Low']).soon), ['Low'], 'still a top artist a month later');
  assert.deepEqual(names(suggest(sp({ medium: [[ID, 'Low']] }), old, ['Low']).soon), []);
});

test('Spotify: following, saved songs, own plays or a tap elsewhere keep the artist', () => {
  const short = [[ID, 'Low']], clicks = tap('Low');
  assert.equal(suggest(sp({ short, following: [[ID, 'Low']] }), clicks, ['Low']).soon.length, 1);
  assert.equal(suggest(sp({ short, saved: [[ID, 'Low']] }), clicks, ['Low']).soon.length, 1);
  assert.match(L.listenWhy(suggest({ ...sp({ short }), ...lbHist([['Low', 50]]) }, clicks, ['Low']).soon[0]), /Spotify top artist/);
  assert.equal(suggest(sp({ short }), tap('Low', { streamer: 'bandcamp' }), ['Low']).soon.length, 1);
});

test('an artist already in the history when tapped is known; one there only from a tap is not', () => {
  const hist = sp({ short: [[ID, 'Low']] });
  const known = tap('Low', { hist });
  assert.equal(known.low.o, 1);
  assert.equal(suggest(hist, known, ['Low']).soon.length, 1);
  const again = tap('Low', { clicks: tap('Low'), hist, at: TAP + DAY });
  assert.equal(again.low.o, undefined);
});

test('merge is a union either way round, and stable', () => {
  const a = tap('Low'), b = tap('Low', { streamer: 'bandcamp', at: TAP + 5 }), c = tap('Wilco');
  const m = plain(L.mergeListenClicks(a, { ...b, ...c }));
  assert.deepEqual(m, plain(L.mergeListenClicks({ ...b, ...c }, a)));
  assert.deepEqual(m.low, { n: 'Low', t: [TAP, TAP + 5], p: TAP });
  assert.ok(L.sameListenClicks(m, L.mergeListenClicks(m, a)));
  assert.deepEqual(plain(L.mergeListenClicks({ x: null, y: { n: 'Y', t: 'bad' } }, 'junk')), {});
});

test('two devices end up with both taps; no taps writes no Drive file', async () => {
  const files = {};
  const device = () => {
    const store = {};
    const c = {
      CLICKS_KEY_: 0, console, setTimeout, clearTimeout, AbortController, URLSearchParams, GOOG_CLICKS_FILE: 'clicks.json',
      lsGet: (k, d) => (k in store ? JSON.parse(store[k]) : d), lsSet: (k, v) => { store[k] = JSON.stringify(v); },
    };
    vm.createContext(c);
    vm.runInContext(['FOLLOW', 'DIRECTORY', 'LISTEN', 'DRIVE_IO'].map(block).join('\n') + `
;driveRead = async (t, f) => (files[f] ? JSON.parse(files[f]) : null);
driveWrite = async (t, f, v) => { files[f] = JSON.stringify(v); };
globalThis.__d = { syncListenClicksWithDrive };`.replace(/files/g, '__files'), Object.assign(c, { __files: files }));
    return { store, sync: () => c.__d.syncListenClicksWithDrive('t') };
  };
  const phone = device(), laptop = device();
  await phone.sync();
  assert.deepEqual(files, {});
  phone.store['bay-listen-clicks-v1'] = JSON.stringify(tap('Low'));
  laptop.store['bay-listen-clicks-v1'] = JSON.stringify(tap('Wilco'));
  await phone.sync(); await laptop.sync(); await phone.sync();
  assert.deepEqual(Object.keys(JSON.parse(phone.store['bay-listen-clicks-v1'])), ['low', 'wilco']);
  assert.equal(phone.store['bay-listen-clicks-v1'], laptop.store['bay-listen-clicks-v1']);
});

test('every listen link in the app notes the tap', () => {
  assert.ok(html.includes('onListen: noteListen'));
  assert.ok(html.includes("else onListen(first.key)") && html.includes('onListen(k)'));
  assert.ok(html.includes("trackedSync('clicks'") && html.includes("notePending('clicks')"));
});

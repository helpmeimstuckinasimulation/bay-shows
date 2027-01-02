'use strict';
// Venues read from their own sites (v2.105, VenueSites.js). The fixtures are real
// pages saved 2027-01-02, cut down to a few shows each.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadScript, plain } = require('./harness');

const NOW = '2027-01-02T20:00:00Z', TODAY = '2027-01-02';
const FILES = { kuumbwa: 'site-kuumbwa.json', rancho: 'site-rancho.json', dunord: 'site-dunord.html', moes: 'site-moes.html', guild: 'site-guild.html', sweetwater: 'site-sweetwater.html' };
const page = (key) => fs.readFileSync(path.join(__dirname, 'fixtures', FILES[key]), 'utf8');
const load = (props) => loadScript({ now: NOW, scriptProperties: props || {} });
const site = (g, key) => g.VENUE_SITES.find((s) => s.key === key);
function parsed(key) { const g = load(); const s = site(g, key); return plain(s.parse(page(key), s)); }
const row = (e) => [e.date, e.venue, e.bands.join(' + '), e.meta];

// Runs the real fetch against fake sites: answer(url) gives a body, a status
// number, or throws.
function fetchWith(answer, props) {
  const g = load(props), asked = [], waits = [];
  const respond = (url) => {
    asked.push(url);
    const a = answer(url);
    return { getResponseCode: () => (typeof a === 'number' ? a : 200), getContentText: () => (typeof a === 'number' ? '' : a) };
  };
  g.Utilities.sleep = (ms) => waits.push(ms);
  g.UrlFetchApp = { fetchAll: (reqs) => reqs.map((r) => respond(r.url)), fetch: (url) => respond(url) };
  return { g, asked, waits, r: g.fetchVenueSites_() };
}
const normal = (url) => {
  if (/[?&]page=2\b|\/page\/2\//.test(url)) return 404;
  const g = load();
  return page(g.VENUE_SITES.find((s) => url.includes(s.host)).key);
};

test('Kuumbwa: sets, master classes left out, a show at the Rio under the Rio', () => {
  assert.deepEqual(parsed('kuumbwa').map(row), [
    ['2027-01-11', 'Kuumbwa Jazz Center', 'Nora Brown + Stephanie Coleman + Hannah Lee Thompson', '7pm'],
    ['2027-01-15', 'Kuumbwa Jazz Center', 'Kurt Rosenwinkel + Gerald Clayton', '7pm'],
    ['2027-02-10', 'Rio Theatre', 'Ladysmith Black Mambazo', '7:30pm'],
    ['2027-02-16', 'Kuumbwa Jazz Center', 'Charlie Hunter + Ella Feingold', '7pm'],
    ['2027-02-16', 'Kuumbwa Jazz Center', 'Charlie Hunter + Ella Feingold', '9pm'],
    ['2027-03-30', 'Kuumbwa Jazz Center', 'Meshell Ndegeocello', '7pm'],
  ]);
});

test('Rancho Nicasio: all-day entries have no time, and a beer tasting is not a show', () => {
  const evs = parsed('rancho');
  assert.ok(evs.every((e) => e.meta === '' && /^https:\/\/ci\.ovationtix\.com\//.test(e.lk)));
  assert.deepEqual(evs.map((e) => e.bands.join(' + ')), ['COMPLETE UNKNOWNS', 'JACKIE GREENE',
    'JERRY HANNAN & HIS TALENTED FRIENDS', 'STRANGE DAZE', 'KEYSTONE REVISITED', 'LE JAZZ HOT QUARTET']);
});

test('Cafe du Nord: support, doors, ages and sold out; upstairs is the Swedish American Hall', () => {
  const evs = parsed('dunord');
  assert.deepEqual(evs.map(row), [
    ['2027-01-21', 'Cafe Du Nord', 'Trestles + Slow Coast', '7pm/8pm · All ages'],
    ['2027-01-22', 'Swedish American Hall', 'Atsuko Okatsuka + Alice Wetterlund', '6pm/7pm · 21+'],
    ['2027-04-13', 'Cafe Du Nord', 'Jack & Jack', '7pm/8pm · All ages'],
    ['2027-02-23', 'Cafe Du Nord', 'Alt Bloom + DOUBLECAMP', '7pm/8pm · All ages'],
  ]);
  assert.deepEqual(evs.map((e) => e.so), [false, true, false, false]);
});

test("Moe's Alley: promoter prefixes dropped, price and next page found", () => {
  assert.deepEqual(parsed('moes').map(row), [
    ['2027-01-02', "Moe's Alley", 'Big Sandy & His Fly-Rite Boys + El Brick', '8pm/9pm · $30.31'],
    ['2027-01-14', "Moe's Alley", 'Sister Nancy & The Steady Rock Band + Reggae Angels', '7pm/8pm · $59.61'],
    ['2027-01-29', "Moe's Alley", 'North Mississippi Allstars', '7pm/8pm · $41.64'],
    ['2027-02-04', "Moe's Alley", 'Cha Wa', '7pm/8pm · $29.80'],
    ['2027-01-10', "Moe's Alley", 'Ana Popovic + The Preacher Boy Trio', '6pm/7pm · $35.46'],
  ]);
  assert.equal(load().moesNextPage_(page('moes')), 'https://moesalley.com/page/2/');
});

test('Guild Theatre: the year comes from the hidden list, and past shows there are not listed', () => {
  assert.deepEqual(parsed('guild').map(row), [
    ['2027-01-09', 'Guild Theater', 'L.A. Guns + Red Voodoo', '7pm/8pm'],
    ['2027-02-04', 'Guild Theater', 'Fred Tackett + Scott Sharrard', '7pm/8pm'],
    ['2027-03-12', 'Guild Theater', 'G. Love & Special Sauce + Todd Carey', '7pm/8pm'],
    ['2027-04-10', 'Guild Theater', 'Pete Yorn', '7pm/8pm'],
  ]);
});

test("Sweetwater: the second copy of the list is ignored, free shows link to the venue, another group's talk is left out", () => {
  const evs = parsed('sweetwater');
  assert.deepEqual(evs.map(row), [
    ['2027-01-07', 'Sweetwater Music Hall', 'Spaghetti + Sam Reider + Jim Campilongo + Scott Amendola', '7pm/8pm · All Ages'],
    ['2027-01-12', 'Sweetwater Music Hall', 'Open Mic Night + Caroline DeLone', '7pm · free'],
    ['2027-02-13', 'Sweetwater Music Hall', 'Tommy Castro & The Painkillers', '7pm/8pm · All Ages'],
    ['2027-04-14', 'Sweetwater Music Hall', 'Luke Winslow-King', '7pm/8pm · All Ages'],
    ['2027-01-24', 'Sweetwater Music Hall', 'Marin Bluegrass Sessions', '11:30am/12pm · free'],
  ]);
  assert.match(evs[0].lk, /^https:\/\/www\.etix\.com\//);
  assert.match(evs[1].lk, /^https:\/\/sweetwatermusichall\.org\/event\//);
});

test('titles: one act or several', () => {
  const g = load(), acts = (t, s) => plain(g.siteActs_(t, s));
  for (const t of ['April & Monroe Grisman', 'Big Brother & The Holding Company', 'Chuck Prophet & The Make Out Quartet',
    'Escape From New York', 'Presents', 'DVT', 'Don Bassey & Friends']) assert.deepEqual(acts(t), [t]);
  assert.deepEqual(acts('Kurt Rosenwinkel &amp;#038; Gerald Clayton'), ['Kurt Rosenwinkel', 'Gerald Clayton']);
  assert.deepEqual(acts('Main Act', 'with Opener One, Opener Two and More!'), ['Main Act', 'Opener One', 'Opener Two']);
  assert.deepEqual(acts('Some Promoter Presents: Main Act – 20th Anniversary Tour'), ['Main Act']);
  assert.deepEqual(acts('Main Act - SOLD OUT!'), ['Main Act']);
});

test('later pages wait as the venues ask, and go no further than the last page', () => {
  const f = fetchWith(normal);
  assert.equal(f.asked.length, 8, 'six first pages, then page 2 of two venues');
  assert.deepEqual(f.waits, [10000]);
  assert.deepEqual(plain(f.r.counts), { kuumbwa: 6, rancho: 6, dunord: 4, moes: 5, guild: 4, sweetwater: 5 });
});

test('pages that always offer another one stop after four', () => {
  const f = fetchWith((url) => (url.includes('moesalley') ? page('moes').replace('/page/2/', '/page/' + (+(url.match(/page\/(\d)/) || [0, 1])[1] + 1) + '/') : 404));
  assert.equal(f.asked.filter((u) => u.includes('moesalley')).length, 4);
});

test('one venue down, blocked or redesigned leaves the others alone, and health checks name it', () => {
  const f = fetchWith((url) => {
    if (url.includes('ranchonicasio')) return 403;
    if (url.includes('kuumbwa')) return '<html>not json</html>';
    return normal(url);
  });
  assert.equal(f.r.counts.rancho, 0);
  assert.equal(f.r.counts.kuumbwa, 0);
  assert.equal(f.r.counts.guild, 4);
  const base = { rl: 1, hz: 1, yoshis: 1, paramount: 1, tm: 1, sg: 1, eb: 1, eventim: 1, dice: 1, total: 1, edge: 1 };
  const bad = plain(f.g.evaluateBuildHealth_(Object.assign({}, base, plain(f.r.counts)), []));
  assert.deepEqual(bad.map((p) => p.source + ' ' + p.kind), ['kuumbwa zero', 'rancho zero']);
});

test('fetchAll failing as a whole falls back to one request at a time', () => {
  const g = load();
  g.Utilities.sleep = () => {};
  g.UrlFetchApp = { fetchAll: () => { throw new Error('DNS error'); },
    fetch: (url) => { if (url.includes('guild')) throw new Error('DNS error'); const a = normal(url);
      return { getResponseCode: () => (a === 404 ? 404 : 200), getContentText: () => a }; } };
  const r = g.fetchVenueSites_();
  assert.equal(r.counts.guild, 0);
  assert.equal(r.counts.dunord, 4);
});

test('off switch: all, or some; an off venue is not a health problem', () => {
  assert.equal(fetchWith(normal, { VENUE_SITES_OFF: '1' }).asked.length, 0);
  const f = fetchWith(normal, { VENUE_SITES_OFF: 'moes, guild' });
  assert.deepEqual(Object.keys(f.r.counts), ['kuumbwa', 'rancho', 'dunord', 'sweetwater']);
  const base = { rl: 1, hz: 1, yoshis: 1, paramount: 1, tm: 1, sg: 1, eb: 1, eventim: 1, dice: 1, total: 1, edge: 1 };
  assert.deepEqual(plain(f.g.evaluateBuildHealth_(Object.assign(base, plain(f.r.counts)), [])), []);
});

test('every venue is in the health checks and has a label in the weekly email', () => {
  const g = load();
  g.VENUE_SITES.forEach((s) => assert.ok(g.trendSources_().includes(s.key), s.key));
  const html = plain(g.weeklyHealthReport_({ d: {} }, TODAY)).sources;
  g.VENUE_SITES.forEach((s) => assert.notEqual(html.find((r) => r.key === s.key).label, s.key));
  assert.ok(!g.trendSources_().includes('edge'));
});

test('a show also on The List is listed once, keeps its List name and takes the link', () => {
  const f = fetchWith(normal);
  const list = (date, venue, bands, meta) => ({ date, venue, bands, meta, _listOrigin: 'foopee' });
  const out = plain(f.g.mergeEvents([
    list('2027-01-11', 'Kuumbwa', ['Nora Brown', 'Stephanie Coleman'], '7pm'),
    list('2027-01-02', "Moe's Alley", ['Big Sandy And His Fly-Rite Boys'], '8pm/9pm'),
    list('2027-01-21', 'Cafe Du Nord', ['Trestles'], '7pm/8pm'),
    list('2027-01-09', 'Guild Theatre', ['L.A. Guns'], '7pm/8pm'),
    list('2027-02-13', 'Sweetwater Music Hall', ['Tommy Castro'], '8pm'),
  ], [], TODAY, { events: {} }, f.r.events, [], null));
  const on = (d, v) => out.filter((e) => e.date === d && v.test(e.venue));
  for (const [d, v, kind] of [['2027-01-11', /Kuumbwa/, 'venue'], ['2027-01-02', /Moe/, 'ticket'], ['2027-01-21', /Nord/, 'ticket'],
    ['2027-01-09', /Guild/, 'venue'], ['2027-02-13', /Sweetwater/, 'ticket']]) {
    const hits = on(d, v);
    assert.equal(hits.length, 1, d + ' ' + hits.map((e) => e.bands));
    assert.equal(hits[0]._listOrigin, 'foopee');
    assert.ok(f.g.buildEventLinks('foopee', hits[0].lk)[kind], d + ' link: ' + hits[0].lk);
  }
  assert.equal(on('2027-02-16', /Kuumbwa/).length, 1, 'two sets on one night are one listing, as elsewhere');
});

test('two sets: sold out only when both are, with the link of the set that has tickets', () => {
  const g = load(), set = (so, lk) => ({ date: '2027-04-17', venue: 'Sweetwater Music Hall', bands: ['Martin Sexton'], so, lk });
  const one = (a, b) => plain(g.siteOneListingPerNight_([a, b]).map((e) => [e.so, e.lk]));
  assert.deepEqual(one(set(true, 'early'), set(false, 'late')), [[false, 'late']]);
  assert.deepEqual(one(set(false, 'early'), set(true, 'late')), [[false, 'early']]);
  assert.deepEqual(one(set(true, 'early'), set(true, 'late')), [[true, 'early']]);
});

test('regions and types: Nicasio is North Bay, open mics are not shows, Brooke is not karaoke', () => {
  const f = fetchWith(normal), m = { events: {} };
  const evs = f.g.mergeEvents([], [], TODAY, m, f.r.events, [], null).map((e) => f.g.classifyEvent(e, m, {}, {}, {}, {}));
  const at = (v) => evs.find((e) => e.v === v);
  assert.equal(at('Rancho Nicasio').r, 'North Bay');
  assert.equal(at('Sweetwater Music Hall').r, 'North Bay');
  assert.equal(at('Guild Theater').r, 'Peninsula/South Bay');
  assert.equal(at("Moe's Alley").r, 'Santa Cruz');
  assert.equal(at('Swedish American Hall').r, 'SF');
  assert.equal(evs.find((e) => e.a[0] === 'Open Mic Night').et, 'other');
  assert.equal(f.g.inferEventType('BROOKE ALEXX', ['BROOKE ALEXX'], 'Cafe Du Nord', {}), 'live');
  assert.equal(f.g.inferEventType('LARRY-OKE!!', ['LARRY-OKE!!'], 'Somewhere', {}), 'karaoke');
});

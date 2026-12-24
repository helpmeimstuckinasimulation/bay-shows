'use strict';
// Eventim: which venues are asked for, and which of its listings give a show on
// The List its ticket link (v2.85). Titles are from the 2026-12-24 search results.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript, plain } = require('./harness');

const L = (n) => 'https://www.eventim.com/event/' + n + '/';
const group = (venue, start, name, n, cats) => ({
  categories: (cats || ['Music', 'Indie']).map((c) => ({ name: c })),
  products: [{ name, link: L(n), status: 'Available', typeAttributes: { liveEntertainment: {
    startDate: start + ':00-08:00', location: { name: venue, city: 'X', state: 'CA' } } } }],
});

// The real fetch with a fake API: the SF city query, then one query per venue.
function run(list, { city = [], venues = {} }) {
  const g = loadScript({ now: '2026-12-24T20:00:00Z' });
  g.Utilities.sleep = () => {};
  g.UrlFetchApp = { fetch(url) {
    const m = /search_term=([^&]+)/.exec(url);
    const productGroups = m ? (venues[decodeURIComponent(m[1])] || []) : city;
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ totalPages: 1, productGroups }) };
  } };
  const raw = list.map(([date, venue, town, bands, meta]) => ({ date, venue, _city: town, bands, meta, _listOrigin: 'foopee' }));
  const events = g.fetchEventim();
  return { g, events, out: g.mergeEvents(raw, [], '2026-12-24', { events: {} }, events, [], null) };
}
const RS = 'Rickshaw Stop', GA = 'Great American Music Hall';

test('a List show gets its link when Eventim words the name differently', () => {
  const cases = [
    [RS, 'F16S', 'The F16s'],
    [RS, 'Aces', 'THE ACES'],
    [RS, 'Chris Simpson (Mineral)', 'CHRIS SIMPSON plays the songs of MINERAL'],
    [GA, 'Gibby Haynes', 'Gibby Haynes: Butthole Surfer Mania'],
    [GA, 'Noah Gunderseen', 'Noah Gundersen: Rites of Spring Tour - Spring 2027'],
    [GA, 'Jenny Yang', 'Jenny Yang: GOOD EGG', ['Comedy', 'Stand-Up']],
  ];
  for (const [venue, act, title, cats] of cases) {
    const { out } = run([['2027-04-27', venue, 'San Francisco', [act], '7pm/8pm']],
      { city: [group(venue, '2027-04-27T20:00', title, 1, cats)] });
    assert.equal(out.length, 1, title);
    assert.equal(out[0].lk, L(1), title);
  }
});

test('a different act that night does not lend its link', () => {
  const { out } = run([['2027-03-27', 'Chapel', 'San Francisco', ['TMOTV'], '8pm/9pm']],
    { city: [group('Chapel', '2027-03-27T21:00', 'Victor Jones', 1)] });
  assert.deepEqual([out.length, out[0].lk], [1, undefined]);
});

test('comedy and other non-music listings are not added on their own', () => {
  const { out } = run([], { city: [
    group(GA, '2027-01-21T19:30', 'Jenny Yang: GOOD EGG', 1, ['Comedy', 'Stand-Up']),
    group(GA, '2027-02-05T20:00', 'The Edwardian Ball', 2, ['Miscellaneous', 'Other Content']),
  ] });
  assert.equal(out.length, 0);
});

test("a night's own link wins over a pass listed first", () => {
  const { out } = run([['2027-02-13', GA, 'San Francisco', ['Jonathan Richman'], '7pm/8pm']], { city: [
    group(GA, '2027-02-13T20:00', '*2-DAY PASS* JONATHAN RICHMAN', 1),
    group(GA, '2027-02-13T20:00', 'JONATHAN RICHMAN', 2)] });
  assert.equal(out[0].lk, L(2));
});

test('two HopMonks: each town gets its own link, name and place', () => {
  const { g, out } = run([
    ['2027-02-06', 'Hopmonk', 'Sebastorpl', ['Sol Horizon (tribute)'], '2:30pm/4pm'],
    ['2027-02-06', 'Hopmonk', 'Novato', ['Peter Bradley Adams'], '7pm/8pm'],
    ['2027-03-20', 'Hopmonk', 'Sebastopol', ['Eliza Gikyson'], '7pm/8pm'],
  ], { venues: {
    'HopMonk Sebastopol': [
      group('HopMonk Sebastopol', '2027-02-06T16:00', 'Sol Horizon | Bob Marley Birthday | Outdoor Venue (Tented)', 1),
      group('HopMonk Sebastopol', '2027-03-20T20:00', 'Eliza Gilkyson w/ Nina Gerber', 2)],
    'HopMonk Tavern Novato': [
      group('HopMonk Tavern Novato', '2027-02-06T20:00', 'Peter Bradley Adams', 3),
      group('HopMonk Tavern Novato', '2027-03-20T20:00', 'Second Hand Funk + Funk Nugget', 4),
      group('Some Other Room', '2027-03-21T20:00', 'Not Here', 5)],
  } });
  assert.deepEqual(plain(out.map((e) => e.lk)), [L(1), L(3), L(2), L(4)]);
  const reg = {
    'hopmonk tavern': { genre: 'Folk', display: 'HopMonk Tavern', location: { address: '224 Vintage Way' } },
    'hopmonk tavern sebastopol': { genre: 'Folk', display: 'HopMonk Tavern Sebastopol', location: { address: '230 Petaluma Ave' } },
    'hopmonk tavern novato': { genre: 'Folk', display: 'HopMonk Tavern Novato', location: { address: '224 Vintage Way' } },
  };
  const app = out.map((e) => g.classifyEvent(e, { events: {} }, {}, reg, {}, null));
  g.applyCanonicalVenueNames_(app, reg);
  assert.deepEqual(plain(app.map((e) => [e.v, e.c, e.addr])), [
    ['HopMonk Tavern Sebastopol', 'Sebastopol', '230 Petaluma Ave'],
    ['HopMonk Tavern Novato', 'Novato', '224 Vintage Way'],
    ['HopMonk Tavern Sebastopol', 'Sebastopol', '230 Petaluma Ave'],
    ['HopMonk Tavern Novato', 'Novato', '224 Vintage Way'],
  ]);
  assert.match(app[2].id, /^riotlist-2027-03-20-hopmonk$/, 'ids stay on the name The List uses');
});

test('titles lose their notes, not their acts', () => {
  const g = loadScript(), v = { venue_name: 'Felton Music Hall' };
  for (const [title, want] of [
    ['Willy Porter | Sunday Matinee Series', 'Willy Porter'],
    ['Steve Poltz - SOLD OUT!', 'Steve Poltz'],
    ["Kash'd Out Live at Felton Music Hall", "Kash'd Out"],
    ['The California Honeydrops at Felton Music Hall on 4/16/27', 'The California Honeydrops'],
    ['Crystal Ballers | Lilith Affair', 'Crystal Ballers | Lilith Affair'],
  ]) assert.equal(g.eventimTidyTitle_(title, v), want);
  const ev = g.eventimParseEvent(group('x', '2027-01-17T15:00', 'Big Brother and the Holding Company | Sunday Matinee Series', 1).products[0], {},
    { venue_name: 'HopMonk Tavern Sebastopol', source: 'x', tidy: true });
  assert.deepEqual(plain(ev.bands), ['Big Brother and the Holding Company']);
});

test('what comes before a colon only matches against The List', () => {
  const g = loadScript();
  const a = { date: '2027-01-01', venue: GA, bands: ['Some Fest: Act One'] }, b = { date: '2027-01-01', venue: GA, bands: ['Some Fest: Act Two'] };
  assert.equal(g.dedupeSameShow(a, b), false);
  assert.equal(g.dedupeSameShow({ ...a, _listOrigin: 'foopee', bands: ['Some Fest'] }, { ...b }), true);
});

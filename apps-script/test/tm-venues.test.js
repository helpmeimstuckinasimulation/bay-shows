'use strict';
// Venues whose shows had no ticket link because Ticketmaster was never asked
// for them, or not far enough ahead (v2.83).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript } = require('./harness');

const tmEvent = (name, date, time, url, title) => ({
  name: title || name, url, dates: { start: { localDate: date, localTime: time } },
  _embedded: { attractions: [{ name }] },
});
const list = (venue, date, bands, meta) => ({ date, venue, bands, meta, _listOrigin: 'foopee' });

// Runs the real fetch with a fake API: events by venue id, one page each.
function fetchWith(byVenue) {
  const g = loadScript({ now: '2026-12-24T20:00:00Z', scriptProperties: { TM_API_KEY: 'test' } });
  const urls = [];
  g.Utilities.sleep = () => {};
  g.UrlFetchApp = { fetch(url) {
    urls.push(url);
    const id = /venueId=([^&]+)/.exec(url)[1];
    const end = /endDateTime=(\d{4}-\d{2}-\d{2})/.exec(url)[1];
    const events = (byVenue[id] || []).filter((e) => e.dates.start.localDate <= end);
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ _embedded: { events }, page: { totalPages: 1 } }) };
  } };
  const tm = g.fetchTicketmaster();
  return { g, urls, tm, merge: (l) => g.mergeEvents(l, [], '2026-12-24', { events: {} }, tm, [], null) };
}
const idOf = (source) => loadScript().__exports.TM_VENUES.find((v) => v.source === source).id;
const U = (n) => 'https://www.ticketmaster.com/event/' + n;

for (const [source, listName, feedName, url] of [
  ['fillmore', 'Fillmore', 'The Fillmore', U('A')],
  ['independent', 'Independent', 'The Independent', 'https://www.ticketweb.com/event/x-the-independent-tickets/1'],
  ['uptownnapa', 'Uptown Theater', 'Uptown Theater', U('B')],
]) {
  test(feedName + ': a show on The List takes the ticket link, and an unlisted one is added', () => {
    const r = fetchWith({ [idOf(source)]: [
      tmEvent('Some Band', '2027-01-24', '20:00:00', url),
      tmEvent('Other Band', '2027-01-25', '20:00:00', url),
    ] });
    const out = r.merge([list(listName, '2027-01-24', ['Some Band', 'Opener'], '7pm/8pm')]);
    assert.equal(out.length, 2, 'no second listing for the shared night');
    assert.equal(out[0].lk, url);
    assert.equal(r.g.buildEventLinks('foopee', out[0].lk).ticket, url);
    assert.equal(out[1].venue, feedName);
    assert.equal(r.g.buildEventLinks(source, out[1].lk).ticket, url);
  });
}

test('shows more than six months out get their link (the Greek in August)', () => {
  const r = fetchWith({ [idOf('greek')]: [tmEvent('The Red Clay Strays', '2027-08-12', '19:00:00', U('G'))] });
  const out = r.merge([list('Greek Theater', '2027-08-12', ['Red Clay Strays', 'St. Paul And The Broken Bones'], '7pm')]);
  assert.equal(out.length, 1);
  assert.equal(out[0].lk, U('G'));
});

test("a single night's link wins over a multi-show ticket listed first", () => {
  const r = fetchWith({ [idOf('fillmore')]: [
    tmEvent('Grateful Shred', '2027-04-02', '20:00:00', U('PASS'), 'Grateful Shred 2-Day Ticket'),
    tmEvent('Grateful Shred', '2027-04-02', '20:00:00', U('NIGHT1')),
  ] });
  const out = r.merge([list('Fillmore', '2027-04-02', ['Grateful Shred'], '7pm/8pm')]);
  assert.equal(out.length, 1);
  assert.equal(out[0].lk, U('NIGHT1'));
});

test('multi-show ticket names', () => {
  const g = loadScript();
  for (const n of ['Honeydrops: Three (3) Show Ticket', 'Grateful Shred 2-Day Ticket', 'Two Gallants: Two-Day Pass', 'Wilco 5-Show Ticket']) assert.ok(g.tmIsPackage_(n), n);
  for (const n of ['French 79', 'Two Gallants', 'Three Dog Night', 'Thievery Corporation (2nd show)', undefined]) assert.ok(!g.tmIsPackage_(n), String(n));
});

test("The List's Shoreline name with the city matches Ticketmaster's (v2.84)", () => {
  const r = fetchWith({ [idOf('shoreline')]: [
    tmEvent('Kings of Leon', '2027-09-17', '19:00:00', U('KOL')),
    tmEvent('Lynyrd Skynyrd', '2027-09-19', '18:30:00', U('LS')),
  ] });
  const V = 'Shoreline Amphitheater Mountain View';
  const out = r.merge([list(V, '2027-09-17', ['Kings Of Leon'], '5:30pm/7pm'), list(V, '2027-09-19', ['Lynyrd Skynyrd', 'Foreigner'], '6:30pm')]);
  assert.deepEqual(Array.from(out, (e) => e.lk), [U('KOL'), U('LS')]);
  assert.equal(out[0]._id, 'riotlist-2027-09-17-shoreline-amphitheater-mountain-view', "The List's id is kept");
});

test('a placeholder act gives way to the event name (v2.84)', () => {
  const r = fetchWith({ [idOf('uptownnapa')]: [
    tmEvent('Movie', '2027-01-06', '19:00:00', U('M'), 'Movie Night: Kill Bill 1'),
    tmEvent('The Movies', '2027-01-07', '19:00:00', U('N'), 'The Movies Live'),
  ] });
  assert.deepEqual(Array.from(r.tm, (e) => Array.from(e.bands)), [['Movie Night: Kill Bill 1'], ['The Movies']]);
  assert.equal(r.g.screenEventType_(['Movie Night: Kill Bill 1'], 'Uptown Theater', {}), 'film');
  assert.equal(r.g.screenEventType_(['MOVIE NIGHT KILL BILL 1'], 'Uptown Theater', {}), 'film', 'as Ticketmaster writes it (v2.87)');
  assert.notEqual(r.g.screenEventType_(['Movie Night'], 'The Fillmore', {}), 'film', 'could be a band');
});

'use strict';
// Sold-out and price changes (Tickets.js, Code.js v2.39) and their digest section.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript, plain } = require('./harness');

const NOW = '2026-12-07T10:00:00Z';

test('raw sold-out flag: source flags, The List text, 19hz titles, copies; not community', () => {
  const c = loadScript({ now: NOW });
  assert.equal(c.ticketRawSoldOut_({ meta: 'a/a $36.05 7:30pm/8pm (sold out)' }), true);
  assert.equal(c.ticketRawSoldOut_({ meta: '21+ $50/$60 8pm/9pm' }), false);
  assert.equal(c.ticketRawSoldOut_({ so: true, meta: '' }), true);
  assert.equal(c.ticketRawSoldOut_({ so: false, _soCopy: true }), true);
  assert.equal(c.ticketRawSoldOut_({ title: 'SOLD OUT: Foo @ Bar (San Francisco)', meta: 'x' }), true);
  assert.equal(c.ticketRawSoldOut_({ _source: 'community', meta: 'sold out' }), false);
  assert.equal(c.ticketRawSoldOut_({ so: 'community' }), false);
});

test('price number: ranges, slashes, free', () => {
  const c = loadScript({ now: NOW });
  assert.equal(c.ticketPriceNum_('$20-$25'), 20);
  assert.equal(c.ticketPriceNum_('$50/$60'), 50);
  assert.equal(c.ticketPriceNum_('$36.05'), 36.05);
  assert.equal(c.ticketPriceNum_('free'), 0);
  assert.equal(c.ticketPriceNum_('0'), 0);
  assert.equal(c.ticketPriceNum_(''), null);
  assert.equal(c.ticketPriceNum_('donation'), null);
});

test('track: first sighting records state only; sold out stamps; clears after 2 builds', () => {
  const c = loadScript({ now: NOW });
  const m = {};
  const ev = (so, p, s) => ({ id: 'x', d: '2026-12-20', so, p, s: s || 'foopee' });
  let o = c.ticketTrack_(ev(true, '$20'), m, 'T0');
  assert.equal(o.so, true);
  assert.equal(o.sot, undefined, 'already sold out when first seen: no change');
  const m2 = {};
  c.ticketTrack_(ev(false, '$20'), m2, 'T0');
  o = c.ticketTrack_(ev(true, '$20'), m2, 'T1');
  assert.equal(o.sot, 'T1');
  o = c.ticketTrack_(ev(false, '$20'), m2, 'T2');
  assert.equal(o.so, true, 'one build without the flag keeps it');
  assert.equal(o.sot, 'T1');
  o = c.ticketTrack_(ev(false, '$20'), m2, 'T3');
  assert.equal(o.so, false);
  assert.equal(o.ra, 'T3');
  assert.equal(o.sot, undefined);
  o = c.ticketTrack_(ev(true, '$20'), m2, 'T4');
  assert.equal(o.sot, 'T4');
  assert.equal(o.ra, undefined);
});

test('track: price change within one source, >= $1; source switch rebaselines; SeatGeek ignored', () => {
  const c = loadScript({ now: NOW });
  const m = {};
  const ev = (p, s) => ({ id: 'x', d: '2026-12-20', so: false, p, s: s || 'foopee' });
  c.ticketTrack_(ev('$20'), m, 'T0');
  let o = c.ticketTrack_(ev('$20.50'), m, 'T1');
  assert.equal(o.pt, undefined, 'under $1');
  o = c.ticketTrack_(ev('$25'), m, 'T2');
  assert.deepEqual([o.pp, o.p, o.pt], ['$20.50', '$25', 'T2']);
  o = c.ticketTrack_(ev('$36.05', 'ticketmaster'), m, 'T3');
  assert.equal(o.pt, 'T2', 'other source: new baseline, old change kept');
  assert.equal(m.tk.src, 'ticketmaster');
  o = c.ticketTrack_(ev(''), m, 'T4');
  assert.equal(o.pt, 'T2', 'missing price is not a change');
  const sg = {};
  c.ticketTrack_(ev('$80', 'seatgeek'), sg, 'T0');
  o = c.ticketTrack_(ev('$95', 'seatgeek'), sg, 'T1');
  assert.equal(o.pt, undefined);
});

test('track: recurring and community shows are left alone', () => {
  const c = loadScript({ now: NOW });
  const m = {};
  c.ticketTrack_({ rec: true, so: false, p: '$5' }, m, 'T0');
  c.ticketTrack_({ community: true, so: false, p: '$5' }, m, 'T0');
  assert.equal(m.tk, undefined);
  assert.doesNotThrow(() => c.ticketTrack_({ so: false }, undefined, 'T0'));
});

test('changes since cutoff and their text', () => {
  const c = loadScript({ now: NOW });
  const e = { so: true, sot: '2026-12-07T09:00:00Z', p: '$25', pp: '$20', pt: '2026-12-07T09:00:00Z' };
  const since = Date.parse('2026-12-06T09:00:00Z');
  const ch = c.ticketChangesSince_(e, since);
  assert.deepEqual(plain(ch.map(c.ticketChangeText_)), ['Sold out', 'Price up: $20 → $25']);
  assert.equal(c.ticketChangesSince_(e, Date.parse('2026-12-07T09:30:00Z')).length, 0);
  assert.deepEqual(plain(c.ticketChangesSince_({ so: false, ra: '2026-12-07T09:00:00Z' }, since).map(c.ticketChangeText_)), ['Tickets available again']);
  assert.equal(c.ticketChangeText_({ k: 'price', from: '$20', to: 'free', up: false }), 'Price down: $20 → free');
});

test('starred ids: unstar at least as new wins; legacy truthy stars count', () => {
  const c = loadScript({ now: NOW });
  const got = c.starredIds_({ a: 10, b: 10, c: true, d: 5 }, { b: { t: 10, d: '2026-12-01' }, d: { t: 1, d: '2026-12-01' } });
  assert.deepEqual(Object.keys(got).sort(), ['a', 'c', 'd']);
});

test('ticket digest pick: starred (incl. aka) or followed, upcoming, changed after cutoff', () => {
  const c = loadScript({ now: NOW });
  const T = '2026-12-07T09:00:00Z', since = Date.parse('2026-12-06T09:00:00Z');
  const follows = { 'a:alpha band': { s: 'f', t: 1 } };
  const events = [
    { id: 's1', d: '2026-12-20', a: ['Nobody'], v: 'X', so: true, sot: T },
    { id: 'new', aka: ['old'], d: '2026-12-19', a: ['Other'], v: 'X', so: false, p: '$30', pp: '$25', pt: T },
    { id: 'f1', d: '2026-12-21', a: ['Alpha Band'], v: 'Y', so: true, sot: T },
    { id: 'n1', d: '2026-12-22', a: ['Stranger'], v: 'Z', so: true, sot: T },          // not watched
    { id: 's2', d: '2026-12-01', a: ['Nobody'], v: 'X', so: true, sot: T },             // past
    { id: 's3', d: '2026-12-23', a: ['Nobody'], v: 'X', so: true, sot: '2026-12-01T00:00:00Z' }, // before cutoff
  ];
  const got = c.ticketDigestPick_(events, follows, { s1: 1, old: 1, s2: 1, s3: 1 }, since, '2026-12-07');
  assert.deepEqual(plain(got.map(p => [p.e.id, p.why, p.changes.map(x => x.k)])), [
    ['new', ['★ starred'], ['price']],
    ['s1', ['★ starred'], ['so']],
    ['f1', ['Alpha Band'], ['so']],
  ]);
  assert.equal(c.ticketDigestPick_(events, null, null, since, '2026-12-07').length, 0);
});

test('mail: ticket section first, subject counts both, tickets alone', () => {
  const c = loadScript({ now: NOW });
  const T = '2026-12-07T09:00:00Z';
  const tickets = c.ticketDigestPick_([{ id: 's1', d: '2026-12-20', a: ['<b>'], v: 'X', so: true, sot: T, lk: 'https://t/9' }], null, { s1: 1 }, null, '2026-12-07');
  const shows = [{ e: { id: 'e1', d: '2026-12-21', a: ['Alpha'], v: 'Y' }, why: ['Alpha'] }];
  const m = c.followDigestMail_(shows, { tickets });
  assert.equal(m.subject, 'Bay Shows: 1 new show, 1 ticket change from what you follow');
  assert.ok(m.body.indexOf('Ticket changes') < m.body.indexOf('New shows'));
  assert.match(m.body, /SOLD OUT: <b> @ X/);
  assert.ok(m.htmlBody.includes('&lt;b&gt;') && !m.htmlBody.includes('<b><b>'));
  assert.equal(c.followDigestMail_([], { tickets }).subject, 'Bay Shows: 1 ticket change (sold out / price)');
  assert.equal(c.followDigestMail_(shows).subject, 'Bay Shows: 1 new show from what you follow');
});

test('after-build hook: stars alone are enough; ticket change mailed next day; off switch', () => {
  const props = {};
  const c = loadScript({ now: NOW, scriptProperties: props });
  const files = { 'bay_shows_tags.json': JSON.stringify({ s1: 5 }) };
  c.DriveApp = { getFilesByName: name => { let done = !(name in files); return { hasNext: () => !done, next: () => { done = true; return { isTrashed: () => false, getLastUpdated: () => new Date(0), getBlob: () => ({ getDataAsString: () => files[name] }) }; } }; } };
  const sent = [];
  c.MailApp = { sendEmail: o => sent.push(o) };
  c.Session = { getEffectiveUser: () => ({ getEmail: () => 'owner@example.com' }) };
  const events = [{ id: 's1', d: '2026-12-20', a: ['A'], v: 'X', so: true, sot: '2026-12-07T08:00:00Z' }];
  c.followDigestToday_ = () => '2026-12-06';
  c.sendFollowDigestAfterBuild_(events, Date.parse('2026-12-06T09:00:00Z'));
  assert.equal(sent.length, 0);
  c.followDigestToday_ = () => '2026-12-07';
  c.sendFollowDigestAfterBuild_(events, Date.parse('2026-12-07T09:00:00Z'));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].subject, 'Bay Shows: 1 ticket change (sold out / price)');
  const P = c.PropertiesService.getScriptProperties();
  P.setProperty('TICKET_ALERTS_OFF', '1');
  events[0].sot = '2026-12-07T20:00:00Z';
  c.followDigestToday_ = () => '2026-12-08';
  c.sendFollowDigestAfterBuild_(events, Date.parse('2026-12-08T09:00:00Z'));
  assert.equal(sent.length, 1, 'ticket alerts off and no follows file: nothing to send');
});

test('mergeEvents: a dropped copy passes its sold-out flag to the kept listing', () => {
  const g = loadScript({ now: '2026-12-06T12:00:00Z' });
  const D = '2026-12-12';
  const keep = { date: D, venue: 'The Independent', bands: ['Feeble Little Horse', 'Mop'], meta: 'a/a $25 7:30pm/8pm' };
  const dup = { date: D, venue: 'Independent', bands: ['Feeble Little Horse'], meta: '8:00pm', so: true, _source: 'dice' };
  const out = g.mergeEvents([keep], [], D, { events: {} }, [dup], [], null);
  assert.equal(out.length, 1);
  assert.equal(g.ticketRawSoldOut_(out[0]), true);
  const hzDup = { date: D, title: 'SOLD OUT Feeble Little Horse @ The Independent (San Francisco)', venue: '21+', time_start: '8pm' };
  const keep2 = Object.assign({}, keep, { meta: 'a/a $25 7:30pm/8pm' });
  const out2 = g.mergeEvents([keep2], [hzDup], D, { events: {} }, [], [], null);
  assert.equal(out2.length, 1);
  assert.equal(g.ticketRawSoldOut_(out2[0]), true);
});

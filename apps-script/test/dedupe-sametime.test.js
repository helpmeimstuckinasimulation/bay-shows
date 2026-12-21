'use strict';
// Same-time rule shipped from the shadow trial (Dedupe.js dedupeFindSameTime19hz_,
// mergeEvents, Code.js v2.65): a venue-source listing merges into a 19hz one-off
// at the same venue and exact start time even with no shared names.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript, plain } = require('./harness');

const D = '2026-12-12';
const TODAY = '2026-12-07';
const s = (props) => loadScript({ now: '2026-12-07T12:00:00Z', scriptProperties: props });
const rl = (venue, bands, time) => ({ date: D, venue, bands, meta: time || '', _listOrigin: 'foopee' });
const ven = (venue, bands, time, extra) => Object.assign({ date: D, venue, bands, meta: time || '', _source: 'eventbrite' }, extra);
const hz = (title, time, extra) => Object.assign({ date: D, title, venue: '21+', time_start: time || '' }, extra);
const merge = (g, rlRaw, hzRaw, venueRaw) => g.mergeEvents(rlRaw, hzRaw, TODAY, { events: {} }, venueRaw, [], null);

test('19hz lineup vs venue party name at the same time: one show, ticket link and aka carried', () => {
  const g = s();
  const h = hz('reale, Rent Boy, mach5 @ Monarch (San Francisco)', '9:00pm');
  const v = ven('Monarch', ['majorcrrush'], '9pm', { lk: 'https://www.eventbrite.com/e/majorcrrush-tickets-1' });
  const out = merge(g, [], [h], [v]);
  assert.equal(out.length, 1);
  assert.equal(out[0], h);
  assert.equal(h.lk, 'https://www.eventbrite.com/e/majorcrrush-tickets-1');
  assert.equal(plain(h._aka).length, 1);
  assert.ok(g.logs.some((l) => l.includes('1 venue listings merged into a 19hz listing at the same time')));
});

test('not merged: a different time, no time, a weekly placeholder, The List, two venue listings', () => {
  const g = s();
  assert.equal(merge(g, [], [hz('Zac, JJKO @ Public Works (San Francisco)', '9:00pm')], [ven('Public Works', ['Club Blush'], '9:30pm')]).length, 2);
  assert.equal(merge(g, [], [hz('Alpha @ Monarch (San Francisco)', '')], [ven('Monarch', ['Beta'], '9pm')]).length, 2);
  assert.equal(merge(g, [], [hz('Alpha @ F8 (San Francisco)', '9:00pm', { _recurring: true })], [ven('F8', ['Beta'], '9pm')]).length, 2);
  assert.equal(merge(g, [], [], [ven('Kilowatt', ['Alpha'], '9pm'), ven('Kilowatt', ['Beta'], '9pm', { _source: 'dice' })]).length, 2);
  // The List keeps its own rules: a venue listing at a venue The List covers is still dropped whole-venue,
  // and a 19hz listing at a List venue still folds into The List (unchanged).
  const out = merge(g, [rl('Knockout', ['Alpha'], '9pm')], [], [ven('The Knockout', ['Beta'], '9pm', { _source: 'dice' })]);
  assert.equal(out.length, 2, 'The List vs a venue site is not this rule');
});

test('ambiguous: two 19hz listings at that time, or two venue listings for one 19hz listing', () => {
  const g = s();
  let out = merge(g, [], [hz('Alpha @ DNA Lounge (San Francisco)', '9:00pm'), hz('Beta @ DNA Lounge (San Francisco)', '9:00pm')],
    [ven('DNA Lounge', ['Gamma'], '9pm')]);
  assert.equal(out.length, 3);
  out = merge(g, [], [hz('Alpha @ Public Works (San Francisco)', '9:00pm')],
    [ven('Public Works', ['Gamma'], '9pm'), ven('Public Works', ['Delta'], '9pm', { _source: 'dice' })]);
  assert.equal(out.length, 2, 'the first venue listing merges, the second stays');
});

test('off switch', () => {
  const g = s({ DEDUPE_SAME_TIME_OFF: '1' });
  const out = merge(g, [], [hz('reale, Rent Boy @ Monarch (San Francisco)', '9:00pm')], [ven('Monarch', ['majorcrrush'], '9pm')]);
  assert.equal(out.length, 2);
});

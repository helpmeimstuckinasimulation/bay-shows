'use strict';
// Duplicate matching across sources (Dedupe.js + mergeEvents / assignEventIds in
// Code.js, v2.36). Cases come from the 2026-12-07 audit of the Dec 6 feed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript, plain } = require('./harness');

const D = '2026-12-12';
const s = () => loadScript({ now: '2026-12-06T12:00:00Z' });
// Raw listings as the parsers emit them.
const rl = (venue, bands, time, extra) => Object.assign({ date: D, venue, bands, meta: time || '' }, extra);
const ven = rl;
const hz = (title, time, extra) => Object.assign({ date: D, title, venue: '21+', time_start: time || '' }, extra);

test('venue keys ignore "the", theater/theatre and known nicknames', () => {
  const g = s();
  assert.equal(g.dedupeVenueKey('The Knockout'), g.dedupeVenueKey('Knockout'));
  assert.equal(g.dedupeVenueKey('The Regency Ballroom'), g.dedupeVenueKey('Regency Ballroom'));
  assert.equal(g.dedupeVenueKey('Rio Theater'), g.dedupeVenueKey('Rio Theatre'));
  assert.equal(g.dedupeVenueKey("49'ers Stadium"), g.dedupeVenueKey('Levis Stadium'));
  assert.equal(g.dedupeVenueKey('Great Amercan Music Hall'), g.dedupeVenueKey('The Great American Music Hall'));
  assert.notEqual(g.dedupeVenueKey('Public Works'), g.dedupeVenueKey('Public Works Loft'));
  assert.notEqual(g.dedupeVenueKey('Monarch'), g.dedupeVenueKey('Monarch Lounge'));
});

test('same show across title formats', () => {
  const g = s();
  const same = (a, b) => g.dedupeSameShow(a, b);
  assert.ok(same(rl('Knockout', ['Los Meteors', 'Primo Party', 'Half Send'], '7pm'),
                 ven('The Knockout', ['LOS METEORS!', 'PRIMO PARTY! AND HALF SEND!'], '7pm')));
  assert.ok(same(rl('Knockout', ['Yama Uba', 'Spiral Teeth', 'Skoto'], '5pm'),
                 ven('The Knockout', ['MATINEE SHOW : YAMA UBA', 'SPIRAL TEETH', 'SKOTO'], '5pm')));
  assert.ok(same(ven('Oakland Arena', ['Disney On Ice presents Jump In!', 'Disney On Ice'], '6:30pm'),
                 ven('Oakland Arena', ['Disney On Ice'], '6:30pm')));
  assert.ok(same(hz('Jiggle All The Way Ft. Kevin Aviance, LBXX @ Public Works (San Francisco)', '9:00pm'),
                 ven('Public Works', ['CERTIFIED FREAK: JIGGLE ALL THE WAY', 'KEVIN AVIANCE'], '9pm')));
  assert.ok(same(rl('Rio Theater', ['Snail Mail'], '7pm'),
                 ven('Rio Theatre', ['Snail Mail  :: Rio Theatre :: Santa Cruz 3', '24'], '8pm')));
  assert.ok(same(rl('Regency Ballroom', ['MPH'], '8pm'), hz('Mph @ The Regency Ballroom (San Francisco)', '8:30pm')));
});

test('not the same show', () => {
  const g = s();
  const same = (a, b) => g.dedupeSameShow(a, b);
  // A festival name on two different shows the same day.
  assert.ok(!same(ven('Cobbs Comedy Club', ['SF Sketchfest', 'Janeane Garofalo'], '7pm'),
                  ven('Cobbs Comedy Club', ['Celebrity Autobiography', 'SF Sketchfest'], '7:30pm')));
  // Same program, sessions two hours apart.
  assert.ok(!same(hz('Music For Airports @ Envelop At The Midway (San Francisco)', '7:00pm'),
                  hz('Music For Airports @ Envelop At The Midway (San Francisco)', '9:00pm')));
  // Series prefix only.
  assert.ok(!same(ven('Center for New Music', ['GOODBYE 55: Surround Sound Salon Series'], '4pm'),
                  ven('Center for New Music', ['GOODBYE 55: THE FINAL PARTY AT 55'], '5:30pm')));
  // The venue name in both titles is not a shared act.
  assert.ok(!same(ven('Public Works', ['GASKIN @ Public Works'], '10pm'),
                  ven('Public Works', ['Linen Series Presented by Public Works'], '10pm')));
  // Undisclosed locations.
  assert.ok(!same(hz('Lis Dalton, Yumi @ TBA (San Francisco)', '11:00pm'), hz('Lis Dalton @ TBA (San Francisco)', '11:00pm')));
  // Different rooms.
  assert.ok(!same(ven('Public Works', ['Casa Tulum'], '9pm'), ven('Public Works Loft', ['CASA TULUM'], '9pm')));
  // Same act, other date.
  assert.ok(!same(rl('Knockout', ['Wife'], '8pm'), Object.assign(ven('The Knockout', ['WIFE'], '8pm'), { date: '2026-12-13' })));
});

test('mergeEvents keeps one copy, its ticket link, and the dropped id as aka', () => {
  const g = s();
  const meta = { events: {} };
  const keep = rl('Knockout', ['Los Meteors', 'Primo Party'], '7pm');
  const dup = ven('The Knockout', ['LOS METEORS!', 'PRIMO PARTY!'], '7pm', { lk: 'https://dice.fm/event/x' });
  const out = g.mergeEvents([keep], [], D, meta, [dup], [], null);
  assert.equal(out.length, 1);
  assert.equal(out[0], keep);
  assert.equal(keep.lk, 'https://dice.fm/event/x');
  assert.equal(keep._id, 'riotlist-2026-12-12-knockout');
  assert.deepEqual(plain(keep._aka), ['riotlist-2026-12-12-the-knockout']);
});

test('a dropped copy still counts toward the tiebreaker, so the kept id keeps its suffix', () => {
  const g = s();
  const tm = ven('Oakland Arena', ['Disney On Ice presents Jump In!', 'Disney On Ice'], '6:30pm');
  const sg = ven('Oakland Arena', ['Disney On Ice'], '6:30pm');
  const out = g.mergeEvents([], [], D, { events: {} }, [tm, sg], [], null);
  assert.equal(out.length, 1);
  assert.equal(tm._id, 'riotlist-2026-12-12-oakland-arena--disney-on-ice-presen');   // as before the merge
  assert.deepEqual(plain(tm._aka), ['riotlist-2026-12-12-oakland-arena--disney-on-ice']);
});

test('the whole-venue rule for The List is unchanged and adds no aka', () => {
  const g = s();
  const keep = rl('Public Works', ['Goldie'], '9pm');
  const other = ven('Public Works', ['Linen Series'], '1pm');
  const out = g.mergeEvents([keep], [], D, { events: {} }, [other], [], null);
  assert.equal(out.length, 1);
  assert.equal(keep._aka, undefined);
});

test('a 19hz recurring placeholder gives way to the one-off listing of the same night', () => {
  const g = s();
  const one = hz('Sindustry Sundays w/ Will Be and Jeff Straw @ Butter (San Francisco)', '9:00pm');
  const rec = hz('Sindustry Sundays w/Jeff Straw @ Butter (San Francisco)', '9:00pm', { _recurring: true });
  const out = g.mergeEvents([], [one, rec], D, { events: {} }, [], [], null);
  assert.deepEqual(out, [one]);
});

test('ids are frozen in meta: a show keeps its id when its venue-mate goes away', () => {
  const g = s();
  const meta = { events: {} };
  const a = () => ven('Cobbs Comedy Club', ['Rachel Feinstein'], '7pm');
  const b = () => ven('Cobbs Comedy Club', ['Roast Battle'], '9:30pm');
  const first = g.mergeEvents([], [], D, meta, [a(), b()], [], null);
  assert.equal(first[0]._id, 'riotlist-2026-12-12-cobbs-comedy-club--rachel-feinstein');
  const second = g.mergeEvents([], [], D, meta, [a()], [], null);
  assert.equal(second[0]._id, 'riotlist-2026-12-12-cobbs-comedy-club--rachel-feinstein');
});

test('the kept show takes the earlier first-seen stamp', () => {
  const g = s();
  const meta = { events: {} };
  // Build 1: only DICE lists it.
  g.mergeEvents([], [], D, meta, [ven('The Knockout', ['Wife', 'Drugs'], '8pm')], [], '2026-12-01T12:00:00.000Z');
  // Build 2: The List picks it up too.
  const keep = rl('Knockout', ['Wife', 'Drugs'], '8pm');
  g.mergeEvents([keep], [], D, meta, [ven('The Knockout', ['WIFE', 'DRUGS'], '8pm')], [], '2026-12-06T12:00:00.000Z');
  assert.equal(meta.events[g.metaKey('rl', keep)].fs, '2026-12-01T12:00:00.000Z');
});

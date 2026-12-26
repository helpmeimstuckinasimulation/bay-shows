'use strict';
// Start and end times: reading them (parseRlTimes), keeping a dropped copy's
// (copyTimes_, v2.88) and estimating an end (index.html TIMES block, v19.95).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadScript } = require('./harness');

const D = '2027-09-05';
const build = () => loadScript({ now: '2026-12-25T20:00:00Z' });
const list = (venue, bands, meta) => ({ date: D, venue, bands, meta, _listOrigin: 'foopee' });
const tm = (venue, bands, meta) => ({ date: D, venue, bands, meta, lk: 'https://www.ticketmaster.com/event/1', _source: 'greek' });
const hz = (title, start, end) => ({ date: D, title, venue: '21+', time_start: start, time_end: end });
function merge(rl, hzRaw, venues) {
  const g = build();
  const out = g.mergeEvents(rl, hzRaw, '2026-12-25', { events: {} }, venues, [], null);
  return out.map((ev) => { const e = g.classifyEvent(ev, { events: {} }, {}, {}, {}, null); return { t: e.t, t_show: e.t_show, te: e.te, s: e.s }; });
}

test('times on The List', () => {
  const g = build();
  const cases = {
    'a/a 7pm/8pm': ['7pm', '8pm', ''],
    'a/a $5/$10 noon': ['12pm', '', ''],
    '$30.87 noon/1pm': ['12pm', '1pm', ''],
    'a/a $12 noon': ['12pm', '', ''],
    '12 noon til 4pm': ['12pm', '', '4pm'],
    '21+ $10 5pm/6pm til 9pm (early show)': ['5pm', '6pm', '9pm'],
    '21+ 9pm til 2am': ['9pm', '', '2am'],
    '9pm til midnight': ['9pm', '', '12am'],
    'a/a 6.30pm/7:30pm': ['6:30pm', '7:30pm', ''],
    'a/a $20 30pm': ['', '', ''],
    'a/a $1000+ 7pm/6pm': ['6pm', '7pm', ''],
    '21+ 11pm/12am': ['11pm', '12am', ''],
    '20:00': ['8pm', '', ''],
    '8:30 PM · $25': ['8:30pm', '', ''],
    'a/a $20': ['', '', ''],
  };
  for (const [meta, want] of Object.entries(cases)) {
    const r = g.parseRlTimes(meta);
    assert.deepEqual([r.t, r.t_show, r.te], want, meta);
  }
});

test('an untimed show takes the start from its Ticketmaster copy', () => {
  const out = merge([list('Greek Theater', ['Earth Wind & Fire'], 'a/a')], [], [tm('Greek Theatre', ['Earth, Wind & Fire'], '7pm')]);
  assert.deepEqual(out, [{ t: '7pm', t_show: '', te: '', s: 'foopee' }]);
});

test("the ticket seller's start wins, and a different act that night lends nothing", () => {
  const one = (rl, ...tix) => {
    const out = merge([list('Greek Theater', ['Remi Wolf'], rl)], [], tix.map((t) => tm('Greek Theatre', ['Remi Wolf'], t)));
    assert.equal(out.length, 1, rl + ' vs ' + tix);
    return [out[0].t, out[0].t_show, out[0].te];
  };
  assert.deepEqual(one('6pm/7pm', '7:30pm'), ['6pm', '7:30pm', '']);     // doors stay
  assert.deepEqual(one('7pm/8pm', '6pm'), ['6pm', '', '']);
  assert.deepEqual(one('9pm', '8pm'), ['8pm', '', '']);
  assert.deepEqual(one('8pm', '6pm'), ['6pm', '', '']);                  // Hip Abduction at the Castro, 2 h apart
  assert.deepEqual(one('6pm/7pm', '7pm'), ['6pm', '7pm', '']);
  assert.deepEqual(one('6pm/7pm', '6pm'), ['6pm', '7pm', '']);
  assert.deepEqual(one('7pm', '7pm', '8pm'), ['7pm', '', '']);           // one seller agrees
  assert.deepEqual(one('7:30pm/8pm', '8:01pm'), ['7:30pm', '8pm', '']);
  assert.deepEqual(one('6pm til 9pm', '7pm'), ['7pm', '', '9pm']);
  assert.equal(merge([list('Greek Theater', ['Remi Wolf'], 'a/a')], [], [tm('Greek Theatre', ['Tove Lo'], '7pm')])[0].t, '');
});

test('two sellers with different times for one show leave one listing', () => {
  const eventim = Object.assign(tm('Greek Theatre', ['Remi Wolf at the Greek'], '6pm'), { _source: 'eventim', lk: 'https://www.eventim.com/event/1/' });
  const out = merge([list('Greek Theater', ['Remi Wolf'], '8pm')], [], [tm('Greek Theatre', ['Remi Wolf'], '8pm'), eventim]);
  assert.deepEqual([out.length, out[0].t], [1, '8pm']);
});

test('early and late shows, 19hz and resale', () => {
  const T = (meta, lk) => Object.assign(tm('Greek Theatre', ['Remi Wolf'], meta), lk ? { lk } : {});
  // Two ticketed shows, one line on The List: the far one must not move it.
  assert.equal(merge([list('Greek Theater', ['Remi Wolf'], '7pm')], [], [T('7pm'), T('10pm')])[0].t, '7pm');
  assert.equal(merge([list('Greek Theater', ['Remi Wolf'], '8pm')], [], [T('7:30pm', 'https://seatgeek.com/x')])[0].t, '8pm');
  const h = merge([], [hz('Remi Wolf @ Greek Theatre (Berkeley)', '8:00pm', '11:00pm')], [T('7:30pm')]);
  assert.deepEqual([h.length, h[0].t, h[0].te], [1, '7:30pm', '11:00pm']);
});

test("19hz's end time carries over for the same show only", () => {
  const l = () => [list('Public Works', ['Some DJ'], '9pm')];
  assert.equal(merge(l(), [hz('Some DJ @ Public Works (San Francisco)', '9:00pm', '2:00am')], [])[0].te, '2:00am');
  assert.equal(merge(l(), [hz('Another Party @ Public Works (San Francisco)', '10:00pm', '4:00am')], [])[0].te, '');
});

test("Eventim's midnight placeholder is not a start time", () => {
  const g = build();
  const at = (time) => g.eventimParseEvent({ name: 'Punk Band Karaoke', typeAttributes: { liveEntertainment: {
    startDate: '2027-01-29T' + time + ':00-08:00', location: { name: 'Thee Stork Club', city: 'Oakland' } } } },
    { categories: [{ name: 'Music' }] }).meta;
  assert.ok(!/am|pm/.test(at('00:00')));
  assert.match(at('20:00'), /8pm/);
});

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const block = html.match(/\/\/ TIMES_BEGIN[\s\S]*?\/\/ TIMES_END/)[0];
const ctx = { artistArray: (a) => (Array.isArray(a) ? a : [a]) };
vm.createContext(ctx);
vm.runInContext(block + '\n;globalThis.__t = eventTimings; globalThis.__d = minsToDisplay;', ctx);
// Fri 2027-01-08 unless d is given.
const ends = (v, t, a, extra) => {
  const r = ctx.__t(Object.assign({ d: '2027-01-08', v, t, a, et: 'live' }, extra));
  return ctx.__d(r.endMins);
};

test('estimated ends: concerts', () => {
  assert.equal(ends('Oakland Arena', '8pm', ['Cleo Sol']), '11pm');
  assert.equal(ends('Greek Theater', '7pm', ['Earth Wind & Fire']), '10pm');
  assert.equal(ends('The Masonic', '8pm', ['A']), '10:30pm');
  assert.equal(ends('The Chapel', '8pm', ['A']), '10pm');
  assert.equal(ends('The Chapel', '8pm', ['A', 'B', 'C']), '11:30pm');
  assert.equal(ends('The Chapel', '7pm', ['A'], { t_show: '8pm' }), '10pm');   // counted from the show, not doors
  assert.equal(ends('Thee Stork Club', '10:30pm', ['A', 'B', 'C', 'D', 'E']), '2am');
  assert.equal(ends("Yoshi's", '7:30pm', ['A']), '9pm');
  assert.equal(ends('Mosswood Park', '1pm', 'ABCDEFGH'.split('')), '8pm');
});

test('estimated ends: other kinds of event, club nights, and listed ends', () => {
  assert.equal(ends('Chase Center', '7pm', ['Warriors', 'Nets'], { et: 'sports' }), '9:30pm');
  assert.equal(ends("Levi's Stadium", '1:25pm', ['49ers', 'Eagles'], { et: 'sports' }), '4:40pm');
  assert.equal(ends("Cobb's Comedy Club", '7:30pm', ['A', 'B'], { et: 'comedy' }), '9pm');
  assert.equal(ends('Monarch', '9pm', ['A'], { _isDJ: true }), '2am');
  assert.equal(ends('Monarch', '10pm', ['A'], { _isDJ: true, d: '2027-01-06' }), '2am');
  assert.equal(ends('Oakland Arena', '8pm', ['A'], { te: '10:15pm' }), '10:15pm');
});

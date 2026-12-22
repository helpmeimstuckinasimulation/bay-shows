'use strict';
// Shadow log of the unapplied "same venue, same time, no shared names" rule
// (DedupeShadow.js, Code.js v2.40). It must log candidates and merge nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript, plain } = require('./harness');

const D = '2026-12-12';
const TODAY = '2026-12-07';
const s = () => loadScript({ now: '2026-12-07T12:00:00Z' });
const rl = (venue, bands, time, extra) => Object.assign({ date: D, venue, bands, meta: time || '', _listOrigin: 'foopee' }, extra);
const ven = (venue, bands, time, extra) => Object.assign({ date: D, venue, bands, meta: time || '', _source: 'ticketmaster' }, extra);
const hz = (title, time, extra) => Object.assign({ date: D, title, venue: '21+', time_start: time || '' }, extra);

// Runs the real merge, then fakes the classified shows the build would pass in.
function build(g, rlRaw, hzRaw, venueRaw) {
  const meta = { events: {} };
  const merged = g.mergeEvents(rlRaw, hzRaw, TODAY, meta, venueRaw, [], null);
  const outs = merged.map((ev) => {
    const isHz = !!ev._parsed;
    return {
      id: ev._id, d: ev.date, v: isHz ? ev._parsed.venue : ev.venue, t: ev.time_start || ev.meta || '',
      a: isHz ? ev._parsed.artists : ev.bands, lk: ev.lk || '', s: isHz ? '19hz' : (ev._listOrigin || ev._source),
      rec: !!ev._recurring,
    };
  });
  return { merged, outs };
}

test('logs a cross-source pair at the same venue and time with no shared names, and merges nothing', () => {
  const g = s();
  const { merged, outs } = build(g,
    [],
    [hz('Holiday Rave w/ DJ Foo @ The Midway (San Francisco)', '9:00pm')],
    [ven('Midway', ['Winter Wonderland Party'], '9:30pm', { lk: 'https://tm/x' })]);   // exact same time merges since v2.65
  assert.equal(merged.length, 2, 'both listings stay in the feed');
  const pairs = plain(g.dedupeShadowPairs_(merged, outs, TODAY));
  assert.equal(pairs.length, 1);
  const p = pairs[0];
  assert.equal(p.date, D);
  assert.equal(p.gap, 30);
  assert.deepEqual([p.a.src, p.b.src].sort(), ['19hz', 'ticketmaster']);
  assert.ok(p.key.startsWith(D + '|midway|'));
  assert.ok([p.a.lk, p.b.lk].includes('https://tm/x'));
});

test('skips pairs the live rule or the merge order already rule out', () => {
  const g = s();
  // Shared act name: merged by the live rule, never a shadow candidate.
  let r = build(g, [], [], [ven('Knockout', ['Wife'], '8pm'), ven('The Knockout', ['WIFE', 'Other'], '8pm', { _source: 'dice' })]);
  assert.equal(r.merged.length, 1);
  assert.equal(g.dedupeShadowPairs_(r.merged, r.outs, TODAY).length, 0);
  // Too far apart: early and late shows.
  r = build(g, [], [], [ven('Rickshaw Stop', ['Alpha'], '6pm'), ven('Rickshaw Stop', ['Beta'], '10pm', { _source: 'dice' })]);
  assert.equal(g.dedupeShadowPairs_(r.merged, r.outs, TODAY).length, 0);
  // Two listings from The List, or two 19hz one-offs, are never compared by mergeEvents.
  r = build(g, [rl('Bottom of the Hill', ['Alpha'], '8pm'), rl('Bottom of the Hill', ['Beta'], '8pm')], [], []);
  assert.equal(r.merged.length, 2);
  assert.equal(g.dedupeShadowPairs_(r.merged, r.outs, TODAY).length, 0);
  r = build(g, [], [hz('Alpha @ Public Works (San Francisco)', '10pm'), hz('Beta @ Public Works (San Francisco)', '10pm')], []);
  assert.equal(g.dedupeShadowPairs_(r.merged, r.outs, TODAY).length, 0);
  // Different rooms, placeholder venues, past dates.
  r = build(g, [], [], [ven('Public Works', ['Alpha'], '9pm'), ven('Public Works Loft', ['Beta'], '9pm', { _source: 'dice' })]);
  assert.equal(g.dedupeShadowPairs_(r.merged, r.outs, TODAY).length, 0);
  r = build(g, [], [], [ven('TBA', ['Alpha'], '9pm'), ven('TBA', ['Beta'], '9pm', { _source: 'dice' })]);
  assert.equal(g.dedupeShadowPairs_(r.merged, r.outs, TODAY).length, 0);
  r = build(g, [], [], [ven('Midway', ['Alpha'], '9pm'), ven('Midway', ['Beta'], '9pm', { _source: 'dice' })]);
  assert.equal(g.dedupeShadowPairs_(r.merged, r.outs, '2026-12-13').length, 0);
  r.outs[0]._cancelled = true;
  assert.equal(g.dedupeShadowPairs_(r.merged, r.outs, TODAY).length, 0);
});

test('a listing with no time is logged with a blank gap', () => {
  const g = s();
  const r = build(g, [], [], [ven('Midway', ['Alpha'], ''), ven('Midway', ['Beta'], '9pm', { _source: 'dice' })]);
  const pairs = plain(g.dedupeShadowPairs_(r.merged, r.outs, TODAY));
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].gap, '');
});

test('the pair key is the same whichever order the listings come in', () => {
  const g = s();
  const a = build(g, [], [], [ven('Midway', ['Alpha'], '9pm'), ven('Midway', ['Beta'], '9:30pm', { _source: 'dice' })]);
  const g2 = s();
  const b = build(g2, [], [], [ven('Midway', ['Beta'], '9:30pm', { _source: 'dice' }), ven('Midway', ['Alpha'], '9pm')]);
  assert.equal(g.dedupeShadowPairs_(a.merged, a.outs, TODAY)[0].key, g2.dedupeShadowPairs_(b.merged, b.outs, TODAY)[0].key);
});

test('fold: repeat pairs update Last seen and Builds; new pairs append; hand columns untouched', () => {
  const g = s();
  const pair = (key) => ({ key, date: D, venue: 'Midway', gap: 0,
    a: { src: '19hz', t: '9pm', name: 'A', lk: '' }, b: { src: 'dice', t: '9pm', name: 'B', lk: '' } });
  const existing = [
    ['k1', 'T0', 'T0', 1, D, 'Midway', 0, '19hz', '9pm', 'A', '', 'dice', '9pm', 'B', '', 'same show', 'note'],
    ['k2', 'T0', 'T0', 3, D, 'Midway', 0, '19hz', '9pm', 'A', '', 'dice', '9pm', 'B', ''],
  ];
  const f = plain(g.dedupeShadowFold_(existing, [pair('k2'), pair('k3'), pair('k3')], 'T1'));
  assert.deepEqual(f.changed, [1]);
  assert.equal(f.rows[1][2], 'T1');
  assert.equal(f.rows[1][3], 4);
  assert.equal(f.rows[0][2], 'T0', 'pairs not seen this build keep their Last seen');
  assert.equal(f.rows[0].length, 15, 'only the build columns are carried');
  assert.equal(f.appends.length, 1, 'duplicate pairs in one build append once');
  assert.deepEqual(f.appends[0].slice(0, 4), ['k3', 'T1', 'T1', 1]);
  assert.equal(f.appends[0].length, 15);
});

test('sheet write: appends new rows, rewrites only Last seen / Builds, and never throws', () => {
  const g = s();
  const writes = [];
  const rows = [g.DEDUPE_SHADOW_HEADERS.slice()];
  const sheet = {
    getLastRow: () => rows.length,
    getRange: (r, c, nr, nc) => ({
      getValues: () => rows.slice(r - 1, r - 1 + nr).map((x) => x.slice(c - 1, c - 1 + nc)),
      setValues: (v) => { writes.push({ r, c, nr, nc }); v.forEach((row, i) => { rows[r - 1 + i] = rows[r - 1 + i] || []; row.forEach((x, j) => { rows[r - 1 + i][c - 1 + j] = x; }); }); },
    }),
  };
  g.dedupeShadowSheet_ = () => sheet;
  const r = build(g, [], [], [ven('Midway', ['Alpha'], '9pm'), ven('Midway', ['Beta'], '9pm', { _source: 'dice' })]);
  g.logDedupeShadowAfterBuild_(r.merged, r.outs, TODAY, Date.parse('2026-12-07T12:00:00Z'));
  assert.equal(rows.length, 2);
  assert.equal(rows[1][3], 1);
  rows[1][15] = 'different';
  g.logDedupeShadowAfterBuild_(r.merged, r.outs, TODAY, Date.parse('2026-12-07T18:00:00Z'));
  assert.equal(rows.length, 2, 'seen again: no new row');
  assert.equal(rows[1][3], 1, 'v2.62: a second build the same Pacific day is not another day seen');
  assert.equal(rows[1][2], '2026-12-07 10:00', 'Last seen still moves');
  assert.equal(rows[1][15], 'different', 'verdict kept');
  assert.deepEqual(writes.at(-1), { r: 2, c: 3, nr: 1, nc: 2 });
  g.logDedupeShadowAfterBuild_(r.merged, r.outs, TODAY, Date.parse('2026-12-08T16:00:00Z'));
  assert.equal(rows[1][3], 2, 'next day counts');
  rows[1][2] = new Date('2026-12-08T17:00:00Z');   // Sheets can hand Last seen back as a Date
  g.logDedupeShadowAfterBuild_(r.merged, r.outs, TODAY, Date.parse('2026-12-08T20:00:00Z'));
  assert.equal(rows[1][3], 2, 'Date-typed Last seen, same day');
  // Off switch, and I/O failure, leave the build alone.
  g.dedupeShadowSheet_ = () => { throw new Error('Drive down'); };
  assert.doesNotThrow(() => g.logDedupeShadowAfterBuild_(r.merged, r.outs, TODAY, 0));
  assert.ok(g.logs.some((l) => l.includes('dedupeShadow failed')));
});

test('off switch', () => {
  const g = loadScript({ now: '2026-12-07T12:00:00Z', scriptProperties: { DEDUPE_SHADOW_OFF: '1' } });
  g.dedupeShadowSheet_ = () => { throw new Error('should not be called'); };
  g.logDedupeShadowAfterBuild_([], [], TODAY, 0);
  assert.ok(!g.logs.some((l) => l.includes('dedupeShadow')));
});

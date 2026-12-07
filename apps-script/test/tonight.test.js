'use strict';
// "Tonight near me" on the map (index.html v19.19). The pure helpers come from
// the MAP_BEGIN / MAP_END block; hasEnded is pulled out of index.html with a
// fixed clock so the after-midnight rule is checked as the list runs it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { plain } = require('./harness');

const HTML = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');

function loadMap() {
  const m = HTML.match(/\/\/ MAP_BEGIN[\s\S]*?\/\/ MAP_END/);
  assert.ok(m, 'index.html is missing the MAP_BEGIN/END block');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(m[0] + '\n;globalThis.__c = { MAP_WINDOWS, MAP_NIGHT_END, mapNightOf, mapTonightEvents, mapWindowEvents, mapMiles, mapNearFrame, mapMilesLabel, groupMapPoints };', ctx);
  return ctx.__c;
}

// Minimal eventTimings: t = start minutes (null = no time), te = end minutes.
const timings = e => ({ startMins: e.t == null ? 19 * 60 : e.t, endMins: e.te != null ? e.te : (e.t == null ? 19 * 60 : e.t) + 180, hasTime: e.t != null });
const ids = list => plain(list.map(e => e.id));

test('Tonight is the first window and the night runs until 5 AM', () => {
  const c = loadMap();
  assert.equal(c.MAP_WINDOWS[0].id, 'tonight');
  assert.equal(c.MAP_NIGHT_END, 300);
  assert.equal(c.mapNightOf('2026-12-12', 60), '2026-12-11', '1 AM Saturday is still Friday night');
  assert.equal(c.mapNightOf('2026-12-12', 299), '2026-12-11');
  assert.equal(c.mapNightOf('2026-12-12', 300), '2026-12-12');
  assert.equal(c.mapNightOf('2027-01-01', 30), '2026-12-31', 'New Year crosses the year');
});

test('Tonight at 9 PM Friday: shows still on, plus the 1 AM afterparty filed under Saturday', () => {
  const c = loadMap();
  const ev = [
    { id: 'fri-8pm-band', d: '2026-12-11', t: 20 * 60, te: 23 * 60 },
    { id: 'fri-6pm-over', d: '2026-12-11', t: 18 * 60, te: 20 * 60 + 30 },   // ended 8:30
    { id: 'fri-noTime',   d: '2026-12-11', t: null },                         // 7-10 PM by default
    { id: 'fri-club',     d: '2026-12-11', t: 22 * 60, te: 27 * 60 },        // 10 PM - 3 AM
    { id: 'sat-1am',      d: '2026-12-12', t: 60 },
    { id: 'sat-9pm',      d: '2026-12-12', t: 21 * 60 },
    { id: 'sat-noTime',   d: '2026-12-12', t: null },
    { id: 'thu',          d: '2026-12-10', t: 22 * 60, te: 26 * 60 },
  ];
  assert.deepEqual(ids(c.mapTonightEvents(ev, '2026-12-11', 21 * 60, timings)), ['fri-8pm-band', 'fri-noTime', 'fri-club', 'sat-1am']);
  // Through mapWindowEvents too
  assert.deepEqual(ids(c.mapWindowEvents(ev, 'tonight', '2026-12-11', 21 * 60, timings)), ['fri-8pm-band', 'fri-noTime', 'fri-club', 'sat-1am']);
  // Other windows ignore the clock
  assert.deepEqual(ids(c.mapWindowEvents(ev, 'today', '2026-12-11', 21 * 60, timings)), ['fri-8pm-band', 'fri-6pm-over', 'fri-noTime', 'fri-club']);
});

test('Tonight at 1:30 AM Saturday: Friday club nights still running, Saturday night not yet', () => {
  const c = loadMap();
  const ev = [
    { id: 'fri-band',   d: '2026-12-11', t: 20 * 60, te: 23 * 60 },
    { id: 'fri-club',   d: '2026-12-11', t: 22 * 60, te: 27 * 60 },
    { id: 'sat-1am',    d: '2026-12-12', t: 60, te: 4 * 60 },
    { id: 'sat-12am',   d: '2026-12-12', t: 0, te: 60 },        // ended 1 AM
    { id: 'sat-9pm',    d: '2026-12-12', t: 21 * 60 },
  ];
  assert.deepEqual(ids(c.mapTonightEvents(ev, '2026-12-12', 90, timings)), ['fri-club', 'sat-1am']);
  // 6 AM: a new night, the Saturday evening show counts
  assert.deepEqual(ids(c.mapTonightEvents(ev, '2026-12-12', 6 * 60, timings)), ['sat-9pm']);
});

test('mapMiles: Mission to Oakland is about 9 miles', () => {
  const c = loadMap();
  const mi = c.mapMiles(37.7599, -122.4148, 37.8044, -122.2712);
  assert.ok(mi > 8 && mi < 9.5, String(mi));
  assert.equal(c.mapMiles(37.7, -122.4, 37.7, -122.4), 0);
  assert.equal(c.mapMilesLabel(0.05), 'here');
  assert.equal(c.mapMilesLabel(1.234), '1.2 mi away');
  assert.equal(c.mapMilesLabel(23.6), '24 mi away');
});

test('mapNearFrame: you plus the nearest venues, closest first; null outside the area', () => {
  const c = loadMap();
  const ev = [
    { id: 'a', v: 'Bottom of the Hill', lat: 37.7650, lng: -122.3962 },
    { id: 'b', v: 'Great American',     lat: 37.7851, lng: -122.4189 },
    { id: 'c', v: 'Fox Oakland',        lat: 37.8080, lng: -122.2700 },
    { id: 'd', v: 'Crepe Place',        lat: 36.9790, lng: -122.0080 },
    { id: 'e', v: 'Rickshaw',           lat: 37.7802, lng: -122.4630 },
  ];
  const { points } = c.groupMapPoints(ev, null);
  const me = [37.7599, -122.4148];   // 16th & Mission
  const f = c.mapNearFrame(points, me[0], me[1], 2);
  assert.equal(f.nearest.length, 2);
  assert.ok(f.nearest[0].mi <= f.nearest[1].mi);
  assert.deepEqual(plain(f.nearest.map(n => n.key)), [points.find(p => p.name === 'Bottom of the Hill').key, points.find(p => p.name === 'Great American').key]);
  const [[w, s], [e, n]] = plain(f.bounds);
  assert.ok(w <= me[1] && e >= me[1] && s <= me[0] && n >= me[0], 'frame includes you');
  assert.ok(e < -122.39 && s > 37.75, 'Oakland and Santa Cruz left out');
  // Default count, nothing on: just you
  assert.equal(c.mapNearFrame(points, me[0], me[1]).nearest.length, 4);
  assert.deepEqual(plain(c.mapNearFrame([], me[0], me[1]).bounds), [[me[1], me[0]], [me[1], me[0]]]);
  // Outside the map's box (New York): stay put
  assert.equal(c.mapNearFrame(points, 40.71, -74.0), null);
});

// hasEnded: last night's show running past midnight stays listed until it ends.
function loadHasEnded(nowIso) {
  const m = HTML.match(/function hasEnded\(event\) \{[\s\S]*?\n\}/);
  assert.ok(m, 'hasEnded not found');
  const RealDate = Date;
  const fixed = new RealDate(nowIso).getTime();
  class FakeDate extends RealDate { constructor(...a) { if (a.length) super(...a); else super(fixed); } }
  const ctx = { Date: FakeDate, pad: n => String(n).padStart(2, '0'), eventTimings: timings };
  vm.createContext(ctx);
  vm.runInContext(m[0] + '\n;globalThis.__h = hasEnded;', ctx);
  return ctx.__h;
}

test('hasEnded keeps last night\'s late show until its end, drops everything older', () => {
  // Local wall clock (no Z): 1:30 AM Saturday Dec 12 in whatever TZ the runner uses.
  const h = loadHasEnded('2026-12-12T01:30:00');
  assert.equal(h({ d: '2026-12-11', t: 22 * 60, te: 27 * 60 }), false, 'Friday 10 PM - 3 AM still on');
  assert.equal(h({ d: '2026-12-11', t: 22 * 60, te: 25 * 60 }), true, 'Friday 10 PM - 1 AM over');
  assert.equal(h({ d: '2026-12-11', t: 20 * 60, te: 23 * 60 }), true);
  assert.equal(h({ d: '2026-12-10', t: 22 * 60, te: 27 * 60 }), true, 'two nights ago');
  assert.equal(h({ d: '2026-12-12', t: 21 * 60 }), false);
  assert.equal(h({ d: '2026-12-12', t: 0, te: 60 }), true, 'Saturday 12-1 AM over');
  // Month boundary
  const h2 = loadHasEnded('2027-01-01T02:00:00');
  assert.equal(h2({ d: '2026-12-31', t: 21 * 60, te: 28 * 60 }), false);
});

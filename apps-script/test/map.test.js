'use strict';
// Map view (index.html v19.13; clustering v19.14). The pure helpers come from index.html itself
// (MAP_BEGIN / MAP_END); sw.js map caching is checked by reading it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { plain } = require('./harness');

const ROOT = path.join(__dirname, '..', '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

function loadClient() {
  const m = HTML.match(/\/\/ MAP_BEGIN[\s\S]*?\/\/ MAP_END/);
  assert.ok(m, 'index.html is missing the MAP_BEGIN/END block');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(m[0] + '\n;globalThis.__c = { MAP_LIB, MAP_STYLE_URL, mapAddDays, mapWindowEvents, mapCoord, groupMapPoints };', ctx);
  return ctx.__c;
}

test('mapAddDays crosses months, years and DST', () => {
  const c = loadClient();
  assert.equal(c.mapAddDays('2026-12-28', 6), '2027-01-03');
  assert.equal(c.mapAddDays('2026-03-07', 1), '2026-03-08');
  assert.equal(c.mapAddDays('2026-11-01', 0), '2026-11-01');
});

test('mapWindowEvents: today, 7 days inclusive, all', () => {
  const c = loadClient();
  const ev = ['2026-12-07', '2026-12-08', '2026-12-13', '2026-12-14'].map((d, i) => ({ id: 'e' + i, d }));
  assert.deepEqual(plain(c.mapWindowEvents(ev, 'today', '2026-12-07').map(e => e.id)), ['e0']);
  assert.deepEqual(plain(c.mapWindowEvents(ev, 'week', '2026-12-07').map(e => e.id)), ['e0', 'e1', 'e2']);
  assert.equal(c.mapWindowEvents(ev, 'all', '2026-12-07').length, 4);
});

test('mapCoord rejects missing, junk and far-away coordinates', () => {
  const c = loadClient();
  assert.deepEqual(plain(c.mapCoord({ lat: 37.77, lng: -122.42 })), [37.77, -122.42]);
  assert.deepEqual(plain(c.mapCoord({ lat: '37.77', lng: '-122.42' })), [37.77, -122.42]);
  assert.equal(c.mapCoord({ lat: null, lng: -122.4 }), null);
  assert.equal(c.mapCoord({}), null);
  assert.equal(c.mapCoord({ lat: 0, lng: 0 }), null, 'null island');
  assert.equal(c.mapCoord({ lat: -122.42, lng: 37.77 }), null, 'swapped');
  assert.equal(c.mapCoord({ lat: 'x', lng: 'y' }), null);
});

test('groupMapPoints: one pin per location, aliases merged, flags counted', () => {
  const c = loadClient();
  const ev = [
    { id: 'a', v: 'The Chapel', lat: 37.76051, lng: -122.42101 },
    { id: 'b', v: 'Chapel',     lat: 37.76049, lng: -122.42099 },
    { id: 'c', v: 'The Chapel', lat: 37.7605,  lng: -122.421 },
    { id: 'd', v: 'Knockout',   lat: 37.7414,  lng: -122.4209 },
    { id: 'e', v: 'TBA' },
  ];
  const info = e => ({ starred: e.id === 'b', followed: e.id === 'c', isNew: e.id === 'a', muted: e.id === 'd' });
  const { points, unplaced } = c.groupMapPoints(ev, info);
  assert.deepEqual(plain(unplaced.map(e => e.id)), ['e']);
  assert.equal(points.length, 2);
  const chapel = points.find(p => p.name === 'The Chapel');
  assert.equal(chapel.count, 3);
  assert.deepEqual(plain(chapel.names), ['The Chapel', 'Chapel']);
  assert.equal(chapel.starred, 1); assert.equal(chapel.followed, 1); assert.equal(chapel.isNew, 1);
  assert.equal(chapel.allMuted, false);
  const ko = points.find(p => p.name === 'Knockout');
  assert.equal(ko.allMuted, true);
  assert.equal(points[points.length - 1], chapel, 'starred pin drawn last (on top)');
});

test('map library is pinned with SRI and the dark OpenFreeMap style', () => {
  const c = loadClient();
  assert.match(c.MAP_LIB.js, /^https:\/\/unpkg\.com\/maplibre-gl@\d+\.\d+\.\d+\/dist\/maplibre-gl\.js$/);
  assert.match(c.MAP_LIB.jsSri, /^sha384-[A-Za-z0-9+/=]{64}$/);
  assert.match(c.MAP_LIB.cssSri, /^sha384-[A-Za-z0-9+/=]{64}$/);
  assert.equal(c.MAP_STYLE_URL, 'https://tiles.openfreemap.org/styles/dark');
});

test('sw.js keeps the map cache across releases and never caches the style cache-first', () => {
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  assert.match(sw, /const MAP_CACHE = 'bay-shows-map-v\d+'/);
  assert.match(sw, /k !== CACHE_VERSION && k !== DATA_CACHE && k !== MAP_CACHE/);
  assert.match(sw, /url\.pathname\.startsWith\('\/styles\/'\) \|\| url\.pathname === '\/planet'/);
  // The map branch must come before the catch-all cache-first handler.
  assert.ok(sw.indexOf("tiles.openfreemap.org") < sw.indexOf('// App shell and CDN scripts'));
});

function loadCluster() {
  const m = HTML.match(/\/\/ MAP_BEGIN[\s\S]*?\/\/ MAP_END/);
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(m[0] + '\n;globalThis.__c = { groupMapPoints, clusterMapPoints, mapClusterSplitZoom, mapProject, MAP_CLUSTER_MAX_ZOOM };', ctx);
  return ctx.__c;
}

// Real registry coordinates (bay_shows_venues, Dec 2026).
const SOMA = [
  { id: 'halcyon',  v: 'Halcyon',   lat: 37.7702, lng: -122.4155 },
  { id: 'audio',    v: 'Audio SF',  lat: 37.7702, lng: -122.4156 },
  { id: 'dna',      v: 'DNA Lounge', lat: 37.7701, lng: -122.4133 },
  { id: 'publicw',  v: 'Public Works', lat: 37.7693, lng: -122.4185 },
  { id: 'fox',      v: 'Fox Theater', lat: 37.8069, lng: -122.2682 },
];

test('mapProject matches Web Mercator at 512 px tiles', () => {
  const c = loadCluster();
  const [x, y] = c.mapProject(0, 0, 0);
  assert.equal(x, 256); assert.ok(Math.abs(y - 256) < 1e-9);
  const [x1] = c.mapProject(0, 180, 1);
  assert.equal(x1, 1024);
});

test('clusterMapPoints: SoMa clubs merge when zoomed out, split as you zoom in', () => {
  const c = loadCluster();
  const { points } = c.groupMapPoints(SOMA, () => ({}));
  assert.equal(points.length, 5);
  const far = c.clusterMapPoints(points, 9.5);
  assert.equal(far.length, 2, 'SF cluster + Oakland');
  const sf = far.find(p => p.cluster);
  assert.equal(sf.members.length, 4); assert.equal(sf.count, 4);
  assert.ok(sf.key.startsWith('c:'));
  assert.ok(Math.abs(sf.lat - 37.77) < 0.001 && sf.lng < -122.41 && sf.lng > -122.419);
  assert.equal(far.find(p => !p.cluster).name, 'Fox Theater');
  // Street level: Halcyon and Audio (~9 m apart) still share a pin; the rest are separate.
  const near = c.clusterMapPoints(points, 16);
  assert.equal(near.length, 4);
  assert.deepEqual(plain(near.find(p => p.cluster).names.slice().sort()), ['Audio SF', 'Halcyon']);
});

test('clusterMapPoints keeps flags, and the most important pin draws last', () => {
  const c = loadCluster();
  const info = e => ({ starred: e.id === 'dna', followed: e.id === 'audio', isNew: e.id === 'halcyon', muted: e.id === 'publicw' || e.id === 'fox' });
  const { points } = c.groupMapPoints(SOMA, info);
  const pins = c.clusterMapPoints(points, 9.5);
  const sf = pins.find(p => p.cluster);
  assert.equal(sf.starred, 1); assert.equal(sf.followed, 1); assert.equal(sf.isNew, 1); assert.equal(sf.allMuted, false);
  assert.equal(pins[pins.length - 1], sf);
  assert.equal(pins[0].allMuted, true);
});

test('mapClusterSplitZoom: zoom target, or null for pins that never separate', () => {
  const c = loadCluster();
  const { points } = c.groupMapPoints(SOMA.slice(0, 4), () => ({}));
  const sf = c.clusterMapPoints(points, 9.5)[0];
  const z = c.mapClusterSplitZoom(sf, 9.5);
  assert.ok(z >= 10 && z <= c.MAP_CLUSTER_MAX_ZOOM, String(z));
  assert.ok(c.clusterMapPoints(sf.members, z).length > 1);
  const pair = c.clusterMapPoints(points, 16).find(p => p.cluster);
  assert.equal(c.mapClusterSplitZoom(pair, 16), null);
});

test('groupMapPoints marks pins placed only by automatic lookup as approximate', () => {
  const c = loadCluster();
  const { points } = c.groupMapPoints([
    { id: 'a', v: 'Fluid510', lat: 37.8, lng: -122.27, geo: 1 },
    { id: 'b', v: 'Knockout', lat: 37.7414, lng: -122.4209 },
  ], () => ({}));
  assert.equal(points.find(p => p.name === 'Fluid510').approx, true);
  assert.equal(points.find(p => p.name === 'Knockout').approx, false);
});

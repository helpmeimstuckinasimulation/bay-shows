'use strict';
// Venue geocoding fallback (Geocode.js, v2.38): pure core only; Maps is not stubbed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript, plain } = require('./harness');

const NOW = Date.parse('2026-12-07T12:00:00Z');
const place = (lat, lng, types = ['establishment', 'point_of_interest'], addr = '1 Main St, San Francisco, CA 94110, USA') =>
  ({ geometry: { location: { lat, lng } }, types, formatted_address: addr });

test('placeholder venue names are never looked up', () => {
  const s = loadScript();
  for (const v of ['TBA', 'tbd', 'WAREHOUSE', 'The Basement', 'Secret Location', 'Location TBA', 'Address on RSVP', '', '123'])
    assert.equal(s.geocodeSkip_(v), true, v);
  for (const v of ['Fluid510', 'The Sea Star', 'Hub, 2650 Broadway', 'Golden Gate Park', 'Oasis', 'Basement Bar & Grill'])
    assert.equal(s.geocodeSkip_(v), false, v);
});

test('query adds city and registry address only when the name lacks them', () => {
  const s = loadScript();
  assert.equal(s.geocodeQuery_('Hub, 2650 Broadway', 'Redwood City'), 'Hub, 2650 Broadway, Redwood City, CA');
  assert.equal(s.geocodeQuery_('Dave & Buster\'s Milpitas', 'Milpitas'), 'Dave & Buster\'s Milpitas, CA');
  assert.equal(s.geocodeQuery_('Gilman Brewery', 'Berkeley', '912 Gilman St'), 'Gilman Brewery, 912 Gilman St, Berkeley, CA');
});

test('only a specific place inside the box is accepted', () => {
  const s = loadScript();
  assert.equal(s.geocodePick_([place(37.77, -122.42, ['locality', 'political'])]), null);
  assert.equal(s.geocodePick_([place(37.77, -122.42, ['route'])]), null);
  assert.equal(s.geocodePick_([place(40.7, -74.0)]), null, 'New York');
  assert.equal(s.geocodePick_([]), null);
  assert.deepEqual(plain(s.geocodePick_([place(37.77, -122.42, ['neighborhood', 'political']), place(37.7712345, -122.4123456, ['street_address'])])),
    { lat: 37.77123, lng: -122.41235, addr: '1 Main St, San Francisco, CA 94110' });
});

test('fills events, caches per venue|city, keeps registry coords, honours the lookup cap', () => {
  const s = loadScript();
  const events = [
    { id: 'a1', v: 'Fluid510', c: 'Oakland' },
    { id: 'a2', v: 'fluid510 ', c: 'Oakland' },
    { id: 'b', v: 'Bottom of the Hill', c: 'San Francisco', lat: 37.7643, lng: -122.3971, addr: '1233 17th St' },
    { id: 'c', v: 'TBA', c: 'San Francisco' },
    { id: 'd', v: 'Nowhere Room', c: 'San Jose' },
    { id: 'e', v: 'Third Place', c: 'Berkeley' },
  ];
  const queries = [];
  const lookup = (q) => {
    queries.push(q);
    if (q.startsWith('Fluid510')) return [place(37.8001, -122.2702, ['night_club', 'establishment'], '1 X St, Oakland, CA 94612, USA')];
    return [place(37.33, -121.89, ['locality', 'political'])];
  };
  const cache = {};
  const st = s.applyGeocodes_(events, cache, NOW, lookup, 2);
  assert.deepEqual(queries, ['Fluid510, Oakland, CA', 'Nowhere Room, San Jose, CA'], 'one lookup per venue, cap 2');
  assert.equal(st.looked, 2); assert.equal(st.found, 1); assert.equal(st.missed, 1); assert.equal(st.skipped, 1);
  assert.equal(st.filled, 2); assert.equal(st.dirty, true);
  assert.deepEqual(plain([events[0].lat, events[0].lng, events[0].geo, events[0].addr]), [37.8001, -122.2702, 1, '1 X St, Oakland, CA 94612']);
  assert.equal(events[1].lat, 37.8001);
  assert.equal(events[2].geo, undefined); assert.equal(events[2].lat, 37.7643);
  assert.equal(events[3].lat, undefined); assert.equal(events[4].lat, undefined); assert.equal(events[5].lat, undefined);
  assert.deepEqual(plain(Object.keys(cache).sort()), ['fluid510|oakland', 'nowhere room|san jose']);

  // Next build: cache hits cost nothing; fresh misses are not retried; the capped venue is.
  const ev2 = [{ v: 'Fluid510', c: 'Oakland' }, { v: 'Nowhere Room', c: 'San Jose' }, { v: 'Third Place', c: 'Berkeley' }];
  queries.length = 0;
  const st2 = s.applyGeocodes_(ev2, cache, NOW + 86400000, lookup, 40);
  assert.deepEqual(queries, ['Third Place, Berkeley, CA']);
  assert.equal(ev2[0].lat, 37.8001); assert.equal(st2.filled, 1);

  // A month later the misses are retried.
  queries.length = 0;
  s.applyGeocodes_([{ v: 'Nowhere Room', c: 'San Jose' }], cache, NOW + 31 * 86400000, lookup, 40);
  assert.deepEqual(queries, ['Nowhere Room, San Jose, CA']);
});

test('a geocoder error stops lookups for the build but still applies cached hits', () => {
  const s = loadScript();
  const cache = { 'known|oakland': { lat: 37.8, lng: -122.27, t: NOW } };
  let calls = 0;
  const lookup = () => { calls++; throw new Error('Service invoked too many times for one day: geocode.'); };
  const events = [{ v: 'New One', c: 'Oakland' }, { v: 'New Two', c: 'Oakland' }, { v: 'Known', c: 'Oakland' }];
  const st = s.applyGeocodes_(events, cache, NOW, lookup, 40);
  assert.equal(calls, 1);
  assert.match(st.stopped, /too many times/);
  assert.equal(st.dirty, false);
  assert.equal(events[2].lat, 37.8);
  assert.equal(events[0].lat, undefined);
});

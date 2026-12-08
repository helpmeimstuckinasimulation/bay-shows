// v2.49: Eventbrite shows away from the organizer's home venue use Eventbrite's
// own venue address/coordinates (15Utah's San Jose "WAREHOUSE").
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript } = require('./harness');

const s = loadScript({ now: '2026-12-08T12:00:00-08:00' });
const ORG = { name_hint: '15Utah', city: 'San Francisco', source: '15utah', default_type: 'dj',
  maps: 'https://maps.google.com/?q=15+Utah+St+San+Francisco+CA+94103' };

function ebEvent(venue) {
  return { start: { local: '2026-12-30T20:00:00' }, name: { text: 'BUNT.' }, url: 'https://eventbrite.com/e/1', venue };
}
const WAREHOUSE = { name: 'WAREHOUSE', address: { address_1: '344 Tully Rd', city: 'San Jose', region: 'CA',
  postal_code: '95111', latitude: '37.3138', longitude: '-121.8644' } };

test('away show: Eventbrite address drives the maps link and _venueLoc', () => {
  const ev = s.ebParseEvent(ebEvent(WAREHOUSE), ORG, 'organizer');
  assert.equal(ev.venue, 'WAREHOUSE');
  assert.equal(ev._city, 'San Jose');
  assert.match(ev.maps_url, /344%20Tully%20Rd/);
  assert.deepEqual(JSON.parse(JSON.stringify(ev._venueLoc)), { lat: 37.3138, lng: -121.8644, addr: '344 Tully Rd' });
});

test('home show keeps the org maps link', () => {
  const ev = s.ebParseEvent(ebEvent({ name: '15Utah', address: { address_1: '15 Utah St', city: 'San Francisco',
    latitude: '37.7676', longitude: '-122.4074' } }), ORG, 'organizer');
  assert.equal(ev.maps_url, ORG.maps);
  assert.equal(ev._venueLoc.lat, 37.7676);
});

test('ebVenueLoc_: missing, zero or out-of-box coordinates are dropped', () => {
  assert.equal(s.ebVenueLoc_({}), undefined);
  assert.equal(s.ebVenueLoc_({ latitude: '0', longitude: '0' }), undefined);
  assert.equal(s.ebVenueLoc_({ latitude: '40.7', longitude: '-74.0' }), undefined);
  assert.equal(s.ebVenueLoc_(undefined), undefined);
});

test('withSourceVenueLoc_: registry coordinates win, source fills gaps', () => {
  const loc = { lat: 37.3, lng: -121.8, addr: '344 Tully Rd' };
  const reg = { lat: 37.77, lng: -122.4, addr: '1 Main St', region: 'SF' };
  assert.deepEqual(JSON.parse(JSON.stringify(s.withSourceVenueLoc_(reg, loc))), reg);
  assert.deepEqual(JSON.parse(JSON.stringify(s.withSourceVenueLoc_({ region: 'SF' }, loc))),
    { region: 'SF', lat: 37.3, lng: -121.8, addr: '344 Tully Rd' });
  assert.deepEqual(JSON.parse(JSON.stringify(s.withSourceVenueLoc_({}, undefined))), {});
});

test('classifyEvent: unregistered Eventbrite venue gets its pin', () => {
  const raw = s.ebParseEvent(ebEvent(WAREHOUSE), ORG, 'organizer');
  const out = s.classifyEvent(raw, { events: {} }, {}, {}, {}, null);
  assert.equal(out.v, 'WAREHOUSE');
  assert.equal(out.lat, 37.3138);
  assert.equal(out.lng, -121.8644);
  assert.equal(out.addr, '344 Tully Rd');
  assert.equal(out.r, 'Peninsula/South Bay');
});

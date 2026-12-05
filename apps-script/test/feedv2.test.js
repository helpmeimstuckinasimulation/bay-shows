'use strict';
// Feed v2 (FeedV2.js) must round-trip through index.html's decoder to exactly the
// legacy events, minus the fields the PWA never reads. The decoder is taken from
// index.html itself (between FEED_V2_BEGIN / FEED_V2_END) so the two can't drift.
// feed_sample.legacy.json: 49 events + their artist links from the 2026-12-05 feed,
// picked to cover every source, venues with mixed city/maps_url, and missing fields.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadScript, plain } = require('./harness');

const ROOT = path.join(__dirname, '..', '..');
const sample = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'feed_sample.legacy.json'), 'utf8'));

function loadClient() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const m = html.match(/\/\/ FEED_V2_BEGIN[\s\S]*?\/\/ FEED_V2_END/);
  assert.ok(m, 'index.html is missing the FEED_V2_BEGIN/END block');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(m[0] + '\n;globalThis.__c = { hydrateFeedEvents, expandArtistLinks };', ctx);
  return ctx.__c;
}

const DROPPED = ['ln', 'pit', 'zip', 'region'];
function withoutDropped(ev) {
  const o = {};
  Object.keys(ev).forEach((k) => { if (!DROPPED.includes(k)) o[k] = ev[k]; });
  return o;
}

// What the client sees: serialize like doGet does, then decode.
function roundTrip(s, client, legacy) {
  const wire = JSON.parse(JSON.stringify(s.buildFeedV2_(legacy)));
  return { wire, events: plain(client.hydrateFeedEvents(wire)) };
}

test('sample feed round-trips losslessly', () => {
  const s = loadScript();
  const client = loadClient();
  const { wire, events } = roundTrip(s, client, sample);
  assert.equal(wire._meta.format, 2);
  assert.equal(wire._meta.event_count, sample._meta.event_count);
  assert.deepEqual(wire.regions, sample.regions);
  assert.equal(wire.artistLinks, undefined, 'artist links ship separately');
  assert.deepEqual(events, sample.events.map(withoutDropped));
  const legacyLen = JSON.stringify(sample.events).length;
  // The sample has mostly one event per venue; on the full feed v2 is ~37% of legacy.
  const v2Len = JSON.stringify(wire.events).length + JSON.stringify(wire.venues).length;
  assert.ok(v2Len < legacyLen * 0.8, `v2 events ${v2Len} chars vs legacy ${legacyLen}`);
});

test('edge cases: edited lk, missing fields, per-event venue overrides', () => {
  const s = loadScript();
  const client = loadClient();
  const base = { id: 'x', d: '2026-12-10', v: 'Test Hall', a: ['A'], g: ['Rock'], age: '', p: '', pr: '',
    t_show: '', te: '', n: [], sg: [], dj: false, rec: false, community: false, et: 'live', s: 'foopee' };
  const legacy = { _meta: { built_at: 't' }, events: [
    { ...base, id: '1', addr: '1 Main', city: 'Oakland', c: 'Oakland', r: 'East Bay', maps_url: 'https://m/1',
      links: { ticket: 'https://t/1' }, lk: 'https://t/1' },
    { ...base, id: '2', addr: '1 Main', city: 'Oakland', c: 'Oakland', r: 'East Bay', maps_url: 'https://m/1',
      links: { ticket: 'https://t/2' }, lk: 'https://edited/2' },               // user-edited lk
    { ...base, id: '3', city: 'Oakland', c: 'Berkeley', r: 'East Bay', maps_url: '',  // no addr, odd c, empty maps
      links: {}, lk: '' },
    { ...base, id: '4', addr: '1 Main', city: 'Oakland', c: 'Oakland', r: 'East Bay', maps_url: 'https://m/1',
      rec: true, n: ['note'], community: true, ln: 'x', pit: false, zip: '94612', region: 'East Bay' },  // no lk/links
    { ...base, id: '5', v: '', lk: '', age: 'all ages' },                       // blank venue
  ] };
  const { events } = roundTrip(s, client, legacy);
  assert.deepEqual(events, legacy.events.map(withoutDropped));
});

test('legacy feed passes through the decoder untouched', () => {
  const client = loadClient();
  assert.deepEqual(plain(client.hydrateFeedEvents(sample)), sample.events);
  assert.deepEqual(plain(client.hydrateFeedEvents({ events: [] })), []);
});

test('artist links: shown platforms only, prefixes restored', () => {
  const s = loadScript();
  const client = loadClient();
  const wire = JSON.parse(JSON.stringify(s.buildArtistLinksV2_(sample.artistLinks, 't')));
  const expanded = plain(client.expandArtistLinks(wire));
  const keys = plain(s.ARTIST_LINK_KEYS);
  const expected = {};
  Object.keys(sample.artistLinks).forEach((a) => {
    const o = {};
    keys.forEach((k) => { if (sample.artistLinks[a][k]) o[k] = sample.artistLinks[a][k]; });
    if (Object.keys(o).length) expected[a] = o;
  });
  assert.deepEqual(expanded, expected);
  assert.ok(JSON.stringify(wire).length < JSON.stringify(sample.artistLinks).length * 0.7);
  // A legacy full feed (old Apps Script answering ?part=links) still works.
  assert.deepEqual(plain(client.expandArtistLinks(sample)), sample.artistLinks);
});

test('doGet routing: plain requests keep the legacy feed', () => {
  const s = loadScript();
  assert.equal(s.feedDocForRequest_(undefined), 'bay_shows_merged');
  assert.equal(s.feedDocForRequest_({}), 'bay_shows_merged');
  assert.equal(s.feedDocForRequest_({ v: '2' }), 'bay_shows_feed_v2');
  assert.equal(s.feedDocForRequest_({ v: '2', part: 'links' }), 'bay_shows_artist_links');
  assert.equal(s.feedDocForRequest_({ part: 'links' }), 'bay_shows_artist_links');
  assert.equal(s.feedDocForRequest_({ v: '3' }), 'bay_shows_merged');
});

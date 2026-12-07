'use strict';
// One name per venue (VenueNames.js, Apps Script v2.44): registry Display Name
// renaming, the guarded registry matcher shared with lookupVenueMeta, the feed's
// venueAliases, and venue gaps counting display names as registered.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript, plain } = require('./harness');

// Rows as loadVenueRegistry builds them, in sheet order (order matters for
// containment matches). From the 2026-12-07 bay_shows_venues sheet.
function row(address, city, display) {
  return { genre: 'Indie/Alt', regionOverride: null, location: address ? { address, city } : null, website: null, display: display || null };
}
function registry() {
  return {
    'herbst theatre':            row('401 Van Ness Ave', 'San Francisco'),
    'great american music hall': row("859 O'Farrell St", 'San Francisco', 'Great American Music Hall'),
    'fillmore':                  row('1805 Geary Blvd', 'San Francisco', 'The Fillmore'),
    'the independent':           row('628 Divisadero St', 'San Francisco', 'The Independent'),
    'indpendent':                row('628 Divisadero St', 'San Francisco', 'The Independent'),
    'chapel sf':                 row('777 Valencia St', 'San Francisco', 'The Chapel'),
    'knockout':                  row('3223 Mission St', 'San Francisco', 'The Knockout'),
    "bimbo's":                   row('1025 Columbus Ave', 'San Francisco', "Bimbo's 365 Club"),
    'ivy room':                  row('858 San Pablo Ave', 'Albany', 'Ivy Room'),
    'castro theater':            row('429 Castro St', 'San Francisco', 'Castro Theatre'),
    'the castro theatre':        row('429 Castro St', 'San Francisco', 'Castro Theatre'),
    'catalyst':                  row('1011 Pacific Ave', 'Santa Cruz', 'Catalyst'),
    'catalyst atrium':           row('1011 Pacific Ave', 'Santa Cruz', 'Catalyst Atrium'),
    'chase center':              row('1 Warriors Way', 'San Francisco', 'Chase Center'),
    'shoreline amphitheater':    row('One Amphitheatre Pkwy', 'Mountain View', 'Shoreline Amphitheatre'),
    'oakland arena':             row('7000 Coliseum Way', 'Oakland'),
    'warriors stadium':          row('1 Warriors Way', 'San Francisco', 'Chase Center'),
    'felton music hall':         row('6275 Hwy 9', 'Felton', 'Felton Music Hall'),
    'music hall':                row('6275 Hwy 9', 'Felton', 'Felton Music Hall'),
    'great amercan music hall':  row("859 O'Farrell St", 'San Francisco', 'Great American Music Hall'),
    'knot club':                 row('1900 Stenmark Dr', 'Richmond', 'Knot Club'),
    'a house':                   row('', ''),
  };
}
const key = (s, v) => { const h = s.venueRegistryMatch_(v, registry()); return h && h.key; };

test('splits seen in the live feed fold into one name', () => {
  const s = loadScript();
  const reg = registry();
  const evs = ['Castro', 'Castro Theatre', 'The Castro Theater', 'Chapel', 'The Chapel', 'Knockout', 'The Knockout',
    'Independent', 'Indpendent', 'Warriors Stadium', 'Chase Center', 'Great Amercan Music Hall', 'Music Hall',
    'Shoreline Amphitheater Mountain View', 'Catalyst Atrium', 'Catalyst']
    .map((v, i) => ({ id: 'e' + i, v }));
  const aliases = plain(s.applyCanonicalVenueNames_(evs, reg));
  assert.deepEqual(evs.map(e => e.v), ['Castro Theatre', 'Castro Theatre', 'Castro Theatre', 'The Chapel', 'The Chapel',
    'The Knockout', 'The Knockout', 'The Independent', 'The Independent', 'Chase Center', 'Chase Center',
    'Great American Music Hall', 'Felton Music Hall', 'Shoreline Amphitheatre', 'Catalyst Atrium', 'Catalyst']);
  assert.equal(aliases['Warriors Stadium'], 'Chase Center');
  assert.equal(aliases.Castro, 'Castro Theatre');
  assert.ok(!('Chase Center' in aliases), 'unchanged names are not aliases');
  assert.deepEqual(evs.map(e => e.id), evs.map((_, i) => 'e' + i), 'ids never change');
});

test('a row with no Display Name leaves the name alone', () => {
  const s = loadScript();
  const evs = [{ v: 'Arena' }, { v: 'Oakland Arena' }];
  assert.deepEqual(plain(s.applyCanonicalVenueNames_(evs, registry())), {});
  assert.deepEqual(evs.map(e => e.v), ['Arena', 'Oakland Arena']);
});

test('VENUE_NAMES_OFF = 1 turns renaming off', () => {
  const s = loadScript();
  s.PropertiesService.getScriptProperties().setProperty('VENUE_NAMES_OFF', '1');
  const evs = [{ v: 'Castro' }];
  assert.deepEqual(plain(s.applyCanonicalVenueNames_(evs, registry())), {});
  assert.equal(evs[0].v, 'Castro');
});

test('never throws into the build', () => {
  const s = loadScript();
  assert.deepEqual(plain(s.applyCanonicalVenueNames_(null, registry())), {});
  assert.deepEqual(plain(s.applyCanonicalVenueNames_([{ v: 'Castro' }], null)), {});
  assert.deepEqual(plain(s.applyCanonicalVenueNames_([null, {}, { v: '' }], registry())), {});
});

test('matcher guards: the wrong matches from the 2026-12-07 feed', () => {
  const s = loadScript();
  assert.equal(key(s, 'the'), null, 'too short to be part of a key');
  assert.equal(key(s, '554 Fillmore St'), null, 'street number differs from the row address');
  assert.equal(key(s, 'Knot Club, 1900 Stenmark Drive'), 'knot club', 'same street number still matches');
  assert.equal(key(s, "Bimbo's 365 Club"), "bimbo's", 'a number that is not a street address is ignored');
  assert.equal(key(s, 'a House, 1042 Van Burren Street'), 'a house', 'row without an address');
  assert.equal(key(s, 'Ivy Roomm'), 'ivy room', 'trailing typo letters still match');
  assert.equal(key(s, 'Arena'), 'oakland arena', 'whole trailing word of a key');
  assert.equal(key(s, 'Castro'), 'castro theater', 'whole leading word of a key');
  assert.equal(key(s, 'astro'), null, 'part of a word does not match');
  assert.equal(key(s, 'Supermusic Hall'), null, 'a key must start a word');
  assert.equal(key(s, 'Shoreline Amphitheatre'), 'shoreline amphitheater', 'display names match their row');
});

test('lookupVenueMeta uses the guarded matcher', () => {
  const s = loadScript();
  assert.deepEqual(plain(s.lookupVenueMeta('the', registry())), {});
  assert.equal(s.lookupVenueMeta('Warriors Stadium', registry()).addr, '1 Warriors Way');
  assert.equal(s.lookupVenueMeta('Shoreline Amphitheatre', registry()).city, 'Mountain View');
});

test('feed v2 carries venueAliases', () => {
  const s = loadScript();
  const v2 = plain(s.buildFeedV2_({ _meta: { built_at: 'x' }, venueAliases: { Castro: 'Castro Theatre' }, events: [] }));
  assert.deepEqual(v2.venueAliases, { Castro: 'Castro Theatre' });
});

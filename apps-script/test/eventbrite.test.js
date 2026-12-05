// Eventbrite organizer list: seasonal windows and list sanity.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript } = require('./harness');

const s = loadScript({ now: '2026-12-05T22:00:00Z' });
const MMDD = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

test('ebInSeason_: no season means always in', () => {
  assert.equal(s.ebInSeason_({}, '2026-12-05'), true);
});

test('ebInSeason_: plain window, inclusive at both ends', () => {
  const org = { season: { start: '03-01', end: '06-21' } };
  assert.equal(s.ebInSeason_(org, '2026-02-28'), false);
  assert.equal(s.ebInSeason_(org, '2026-03-01'), true);
  assert.equal(s.ebInSeason_(org, '2026-06-21'), true);
  assert.equal(s.ebInSeason_(org, '2026-06-22'), false);
  assert.equal(s.ebInSeason_(org, '2026-12-05'), false);
});

test('ebInSeason_: window that wraps the new year', () => {
  const org = { season: { start: '11-01', end: '01-15' } };
  assert.equal(s.ebInSeason_(org, '2026-12-31'), true);
  assert.equal(s.ebInSeason_(org, '2027-01-15'), true);
  assert.equal(s.ebInSeason_(org, '2027-01-16'), false);
  assert.equal(s.ebInSeason_(org, '2026-10-31'), false);
});

test('EB_ORGANIZERS: unique ids and sources, valid seasons', () => {
  const orgs = s.__exports.EB_ORGANIZERS;
  const ids = orgs.map((o) => o.id), srcs = orgs.map((o) => o.source);
  assert.equal(new Set(ids).size, ids.length, 'duplicate organizer id');
  assert.equal(new Set(srcs).size, srcs.length, 'duplicate source key');
  orgs.forEach((o) => {
    assert.match(o.id, /^\d+$/, o.keyword);
    if (o.season) {
      assert.match(o.season.start, MMDD, o.keyword);
      assert.match(o.season.end, MMDD, o.keyword);
    }
  });
});

test('EB_ORGANIZERS: dead orgs stay removed', () => {
  const srcs = s.__exports.EB_ORGANIZERS.map((o) => o.source);
  ['noisepop', 'hesherspizza'].forEach((x) => assert.ok(!srcs.includes(x), x));
});

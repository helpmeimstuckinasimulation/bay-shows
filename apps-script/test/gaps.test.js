'use strict';
// extractVenueGaps / extractTaxonomyGaps (Code.js v2.37). Their own time-based
// triggers call them with an Apps Script event object as the first argument;
// v2.28-v2.36 took that for the events array and threw "events.forEach is not a
// function". These run both extractors against fake Drive/Sheets for every way
// they are called: trigger, editor/refreshTodoSheets (no args), and the build.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript, plain } = require('./harness');

// Shape of bay_shows_merged as buildBayShows writes it (v1 feed: events array).
const FEED = {
  _meta: { built_at: '2026-12-06T10:00:00Z' },
  events: [
    { id: 'e1', d: '2026-12-10', v: 'Brand New Room', c: 'Oakland', r: 'East Bay', s: '19hz', sg: ['hyperpop', 'techno'] },
    { id: 'e2', d: '2026-12-11', v: 'Brand New Room', c: 'Oakland', r: 'East Bay', s: 'list', sg: ['hyperpop'] },
    { id: 'e3', d: '2026-12-12', v: 'Known Club', c: 'San Francisco', r: 'SF', s: 'list', sg: ['techno'] },
  ],
};

// A time-driven trigger's event object (fields per Apps Script docs).
const TRIGGER_EVENT = { authMode: 'FULL', triggerUid: '4242', year: 2026, month: 12, 'day-of-month': 6, hour: 2, minute: 33, second: 31, timezone: 'UTC' };

function fakeSheets() {
  const written = {};
  function sheetFor(name) {
    const values = [];
    const range = (r, c) => ({
      setValues(v) { v.forEach((row, i) => { values[r - 1 + i] = row.slice(); }); return this; },
      getValues() { return values.map(x => x.slice()); },
      setBackground() { return this; }, setFontColor() { return this; }, setFontWeight() { return this; },
      setDataValidation() { return this; },
    });
    const sheet = {
      setName() {}, clearContents() { values.length = 0; }, clear() { values.length = 0; },
      getRange: (r, c) => range(r, c), getDataRange: () => range(1, 1),
      setFrozenRows() {}, setColumnWidth() {},
    };
    written[name] = values;
    return { getSheets: () => [sheet], getSheetByName: () => sheet, getUrl: () => 'https://sheet/' + name };
  }
  const byId = {};
  const DriveApp = {
    getFolderById: () => ({
      getFilesByName: (name) => {
        let done = false;
        return { hasNext: () => !done, next: () => { done = true; byId[name] = byId[name] || sheetFor(name); return { getId: () => name }; } };
      },
    }),
  };
  const SpreadsheetApp = {
    openById: (id) => byId[id],
    newDataValidation: () => { const b = { requireValueInList: () => b, setAllowInvalid: () => b, build: () => ({}) }; return b; },
  };
  return { DriveApp, SpreadsheetApp, written };
}

function setup(feed) {
  const ctx = loadScript({ now: '2026-12-07T10:00:00Z' });
  const fake = fakeSheets();
  ctx.DriveApp = fake.DriveApp;
  ctx.SpreadsheetApp = fake.SpreadsheetApp;
  const reads = [];
  ctx.readJsonFile = (name) => { reads.push(name); return JSON.stringify(feed); };
  ctx.loadVenueRegistry = () => ({ 'known club': { genre: 'Electronic' } });
  ctx.loadTaxonomy = () => ({ techno: 'Electronic' });
  return { ctx, fake, reads };
}

const VENUE_SHEET = 'bay_shows_venues_todo';
const TAX_SHEET = 'bay_shows_taxonomy_todo';

function venueRows(fake) { return plain(fake.written[VENUE_SHEET]).slice(1).map(r => [r[0], r[4]]); }
function tagRows(fake) { return plain(fake.written[TAX_SHEET]).slice(1).map(r => [r[0], r[1]]); }

for (const [label, args] of [['time-based trigger (event object)', [TRIGGER_EVENT]], ['no args (editor / refreshTodoSheets)', []]]) {
  test(`extractVenueGaps via ${label} reads the feed file and writes the sheet`, () => {
    const { ctx, fake, reads } = setup(FEED);
    assert.doesNotThrow(() => ctx.extractVenueGaps(...args));
    assert.deepEqual(reads, ['bay_shows_merged']);
    assert.deepEqual(venueRows(fake), [['Brand New Room', 2]]);
  });
  test(`extractTaxonomyGaps via ${label} reads the feed file and writes the sheet`, () => {
    const { ctx, fake, reads } = setup(FEED);
    assert.doesNotThrow(() => ctx.extractTaxonomyGaps(...args));
    assert.ok(reads.includes('bay_shows_merged'));
    assert.deepEqual(tagRows(fake), [['hyperpop', 2]]);
  });
}

test('after a build, the extractors use the in-memory events and do not re-read the feed', () => {
  const { ctx, fake, reads } = setup({ events: [] });
  ctx.extractVenueGaps(FEED.events, { 'known club': {} });
  ctx.extractTaxonomyGaps(FEED.events, { techno: 'Electronic' });
  assert.deepEqual(reads.filter(r => r === 'bay_shows_merged'), []);
  assert.deepEqual(venueRows(fake), [['Brand New Room', 2]]);
  assert.deepEqual(tagRows(fake), [['hyperpop', 2]]);
});

test('a feed file whose events is not an array yields no rows instead of throwing', () => {
  const { ctx, fake } = setup({ _meta: {}, events: { e1: FEED.events[0] } });
  assert.doesNotThrow(() => ctx.extractVenueGaps(TRIGGER_EVENT));
  assert.deepEqual(venueRows(fake), []);
});

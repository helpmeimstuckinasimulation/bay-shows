'use strict';
// "Mine" tab (index.html v19.16): the badge count and the view use the same list,
// and stale local overrides get pruned. Helpers come from the MINE_BEGIN block.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { plain } = require('./harness');

const ROOT = path.join(__dirname, '..', '..');

function loadClient() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const m = html.match(/\/\/ MINE_BEGIN[\s\S]*?\/\/ MINE_END/);
  assert.ok(m, 'index.html is missing the MINE_BEGIN/END block');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(m[0] + '\n;globalThis.__c = { isMyChange, myChangeList, pruneOverrides };', ctx);
  return ctx.__c;
}

const MINE = new Set(['e', 'g']);   // ids this person added (overrides `added`)
const TODAY = '2026-12-07';

test('myChangeList skips past and undated shows, so the count matches the view', () => {
  const c = loadClient();
  const evs = [
    { id: 'a', d: '2026-12-01', _localAdd: true },                 // past local add
    { id: 'b', d: '2026-12-05', _edited: true },                    // past edit
    { id: 'c', _localAdd: true },                                   // undated
    { id: 'd', d: TODAY, _cancelPending: true },                    // today: counts
    { id: 'e', d: '2026-12-20', community: true },                 // mine
    { id: 'f', d: '2026-12-20', community: true },                 // someone else's
    { id: 'g', d: '2026-12-21' },                                   // a source's show, never an add
    { id: 'd', d: TODAY, _edited: true },                           // same id twice
  ];
  assert.deepEqual(plain(c.myChangeList(evs, MINE, TODAY).map(e => e.id)), ['d', 'e']);
  assert.deepEqual(plain(c.myChangeList(evs, new Set(), TODAY).map(e => e.id)), ['d']);
});

test('pruneOverrides drops past adds and edits/cancels for shows gone from the feed', () => {
  const c = loadClient();
  const built = Date.parse('2026-12-07T10:00:00Z');
  const feed = [{ id: 'live', d: '2026-12-10' }, { id: 'old', d: '2026-12-01' }];
  const ov = {
    adds: [{ id: 'manual-1', d: '2026-12-02' }, { id: 'manual-2', d: '2026-12-09' }, { id: 'manual-3' }],
    edits: [
      { event_id: 'live', submittedAt: built - 5000 },
      { event_id: 'old', submittedAt: built - 5000 },
      { event_id: 'gone', submittedAt: built - 5000 },
      { event_id: 'gone2', submittedAt: built + 5000 },    // newer than the feed: keep
      { event_id: 'manual-2', submittedAt: built - 5000 }, // edit of a kept local add
    ],
    cancels: [{ event_id: 'gone', submittedAt: 1 }, { event_id: 'live', submittedAt: 1 }],
  };
  const r = c.pruneOverrides(ov, feed, TODAY, built, 0);
  assert.equal(r.removed, 5);
  assert.deepEqual(plain(r.ov.adds.map(a => a.id)), ['manual-2']);
  assert.deepEqual(plain(r.ov.edits.map(e => e.event_id)), ['live', 'gone2', 'manual-2']);
  assert.deepEqual(plain(r.ov.cancels.map(e => e.event_id)), ['live']);
});

test('pruneOverrides leaves refs alone against a thin feed, and returns null when clean', () => {
  const c = loadClient();
  const ov = { adds: [], edits: [{ event_id: 'x', submittedAt: 1 }], cancels: [] };
  assert.equal(c.pruneOverrides(ov, [{ id: 'y', d: '2026-12-10' }], TODAY, 2, 50), null);
  assert.equal(c.pruneOverrides({ adds: [], edits: [], cancels: [] }, [], TODAY, null, 0), null);
  assert.equal(c.pruneOverrides(null, [], TODAY, null, 0), null);
});

test('pruneOverrides drops an added show once the feed has it, and keeps edits of it', () => {
  const c = loadClient();
  const id = 'uc-add-2026-12-07-0a1b2c3d';
  const ov = { adds: [{ id, d: '2026-12-10' }, { id: 'uc-add-2026-12-07-ffffffff', d: '2026-12-10' }], edits: [{ event_id: id, submittedAt: 1 }], cancels: [] };
  const r = c.pruneOverrides(ov, [{ id, d: '2026-12-10', community: true }], TODAY, 2, 0);
  assert.deepEqual(plain(r.ov.adds.map(a => a.id)), ['uc-add-2026-12-07-ffffffff']);
  assert.equal(r.ov.edits.length, 1);
});

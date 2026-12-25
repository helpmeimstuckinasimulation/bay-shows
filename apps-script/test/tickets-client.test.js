'use strict';
// index.html v19.15 TICKETS block: which price changes the card shows.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function load() {
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
  const m = html.match(/\/\/ TICKETS_BEGIN[\s\S]*?\/\/ TICKETS_END/);
  assert.ok(m, 'index.html is missing the TICKETS_BEGIN/END block');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(m[0] + '\n;globalThis.__t = { ticketPriceChange, withSoldOutMark };', ctx);
  return Object.assign(ctx.__t.ticketPriceChange, ctx.__t);
}
const NOW = Date.parse('2026-12-07T12:00:00Z');

test('recent change up / down', () => {
  const f = load();
  assert.deepEqual({ ...f({ p: '$25', pp: '$20', pt: '2026-12-06T09:00:00Z' }, NOW) }, { from: '20', up: true });
  assert.deepEqual({ ...f({ p: 'free', pp: '$10', pt: '2026-12-06T09:00:00Z' }, NOW) }, { from: '10', up: false });
});

test('nothing shown when old, missing, or not comparable', () => {
  const f = load();
  assert.equal(f({ p: '$25', pp: '$20', pt: '2026-11-20T09:00:00Z' }, NOW), null);
  assert.equal(f({ p: '$25' }, NOW), null);
  assert.equal(f({ p: '$25', pp: 'tba', pt: '2026-12-06T09:00:00Z' }, NOW), null);
  assert.equal(f({ p: '$20', pp: '$20', pt: '2026-12-06T09:00:00Z' }, NOW), null);
});

test('sold out set by hand: applies until the source changes after it', () => {
  const f = load().withSoldOutMark, at = NOW, before = '2026-12-06T12:00:00Z', after = '2026-12-08T12:00:00Z';
  assert.deepEqual({ ...f({ so: true, soAt: at, p: '5' }, { so: false }) }, { so: true, p: '5' });
  assert.deepEqual({ ...f({ so: false, soAt: at }, { so: true, sot: before }) }, { so: false }, 'a wrong label is cleared');
  assert.deepEqual({ ...f({ so: false, soAt: at }, { so: true, sot: after }) }, {}, 'it sold out since');
  assert.deepEqual({ ...f({ so: true, soAt: at }, { so: false, ra: after }) }, {}, 'tickets came back since');
  assert.deepEqual({ ...f({ p: '5' }, {}) }, { p: '5' });
});

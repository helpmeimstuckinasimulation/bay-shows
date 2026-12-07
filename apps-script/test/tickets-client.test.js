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
  vm.runInContext(m[0] + '\n;globalThis.__t = { ticketPriceChange };', ctx);
  return ctx.__t.ticketPriceChange;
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

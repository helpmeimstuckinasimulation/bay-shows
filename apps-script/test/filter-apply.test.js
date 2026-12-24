'use strict';
// Filters apply when the panel closes (index.html v19.84). FILTERAPPLY block.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const m = html.match(/\/\/ FILTERAPPLY_BEGIN[\s\S]*?\/\/ FILTERAPPLY_END/);
assert.ok(m, 'index.html is missing the FILTERAPPLY block');
const ctx = {};
vm.createContext(ctx);
vm.runInContext(m[0] + '\n;globalThis.__f = filterChanges;', ctx);
const changes = (a, b) => JSON.parse(JSON.stringify(ctx.__f(a, b)));

test('opening and closing without a change writes nothing', () => {
  assert.equal(changes({ genres: ['Rock'], freeOnly: false }, { genres: ['Rock'], freeOnly: false }), null);
  // On and off again is no change either.
  assert.equal(changes({ timeRange: [0, 1439] }, { timeRange: [0, 1439] }), null);
});

test('only what changed is written, including clearing a filter', () => {
  assert.deepEqual(changes({ genres: [], freeOnly: false, dateRange: 'today' }, { genres: ['Rock'], freeOnly: false, dateRange: null }),
    { genres: ['Rock'], dateRange: null });
  assert.deepEqual(changes({ picks: undefined }, { picks: ['fa'] }), { picks: ['fa'] });
});

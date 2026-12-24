'use strict';
// Other artists on an artist page's shows (index.html v19.86), COBILL block.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const m = html.match(/\/\/ COBILL_BEGIN[\s\S]*?\/\/ COBILL_END/);
assert.ok(m, 'index.html is missing the COBILL block');
const ctx = {};
vm.createContext(ctx);
vm.runInContext(m[0] + '\n;globalThis.__f = { otherArtists, cobillShown };', ctx);
const { otherArtists, cobillShown } = ctx.__f;
const list = (artists, name) => otherArtists(artists, name).map(o => o.name + o.i).join(' ');

test('leaves out the page\'s own artist and keeps listing order and places', () => {
  assert.equal(list(['A', 'B', 'C'], 'b'), 'A0 C2');
  assert.equal(list(['A'], 'A'), '');
});

test('names each act once', () => {
  assert.equal(list(['A', 'B', 'a', 'b ', 'C', ''], 'A'), 'B1 C4');
});

test('long lineups fold, but never to hide a single name', () => {
  assert.equal(cobillShown(7, false), 7);
  assert.equal(cobillShown(8, false), 6);
  assert.equal(cobillShown(40, true), 40);
});

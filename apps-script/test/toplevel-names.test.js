'use strict';
// index.html is one classic script, so a second top-level function with the same
// name silently replaces the first everywhere (v19.89 broke "Set genre" that way).
// The block tests each load one block alone and can't see it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');

test('no two top-level functions in index.html share a name', () => {
  const names = [...html.matchAll(/^(?:async )?function\*? +([\w$]+)/gm)].map(m => m[1]);
  assert.ok(names.length > 100, 'found the app\'s functions');
  assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), []);
});

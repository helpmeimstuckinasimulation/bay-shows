'use strict';
// Venue website on shows with no link of their own (index.html v19.87), VENUELINK block.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const m = html.match(/\/\/ VENUELINK_BEGIN[\s\S]*?\/\/ VENUELINK_END/);
assert.ok(m, 'index.html is missing the VENUELINK block');
const ctx = {};
vm.createContext(ctx);
vm.runInContext(m[0] + '\n;globalThis.__f = venueSiteLink;', ctx);
const site = ctx.__f;
const W = 'https://www.ivyroom.com';

test('a show with no link gets the venue website', () => {
  assert.equal(site({ website: W, lk: '' }), W);
  assert.equal(site({ website: W, links: {} }), W);
  assert.equal(site({ website: W, links: { ticket: '' } }), W);
});

test('any link of its own wins, resale included', () => {
  assert.equal(site({ website: W, lk: 'https://x.com/e' }), '');
  for (const k of ['ticket', 'venue', 'promoter', 'resale']) assert.equal(site({ website: W, links: { [k]: 'https://x.com/e' } }), '', k);
});

test('no website, or not a web address: no link', () => {
  for (const w of [undefined, '', 'ivyroom.com', 'javascript:alert(1)', 'https://', 'https://x']) assert.equal(site({ website: w }), '', String(w));
  assert.equal(site(null), '');
});

'use strict';
// Search box (index.html v19.18): every word anywhere, accents/punctuation ignored,
// main genre + city + region searched, other-tab matches counted. SEARCH_BEGIN block.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');

function loadClient() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const m = html.match(/\/\/ SEARCH_BEGIN[\s\S]*?\/\/ SEARCH_END/);
  assert.ok(m, 'index.html is missing the SEARCH_BEGIN/END block');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(m[0] + '\n;globalThis.__c = { foldSearchText, parseSearch, matchesSearch, eventOnPage, searchHomePage };', ctx);
  return ctx.__c;
}

const OTHER = new Set(['comedy', 'film', 'sports', 'karaoke', 'happy_hour', 'other']);
const label = e => (e.g === 'Hip-Hop/R&B' ? 'Hip-Hop / R&B' : e.g === 'Metal' ? 'Metal' : '');
const find = (c, e, q) => c.matchesSearch(e, c.parseSearch(q), label);

test('folds case, accents, apostrophes, ampersands and punctuation', () => {
  const c = loadClient();
  assert.equal(c.foldSearchText('Sigur Rós'), 'sigur ros');
  assert.equal(c.foldSearchText('Mø & Røyksopp'), 'mo and royksopp');
  assert.equal(c.foldSearchText("Yoshi’s  Oakland!"), 'yoshis oakland');
  assert.equal(c.foldSearchText('Hip-Hop/R&B'), 'hip hop r and b');
  assert.equal(c.parseSearch('   '), null);
});

test('every word must match, in any order, across fields', () => {
  const c = loadClient();
  const e = { a: ['Sigur Rós', 'Opener'], v: 'Bottom of the Hill', n: '', sg: ['Post-Rock'], g: 'Rock', city: 'San Francisco', r: 'SF' };
  assert.ok(find(c, e, 'sigur ros'));
  assert.ok(find(c, e, 'hill bottom'));
  assert.ok(find(c, e, 'post rock san fran'));
  assert.ok(find(c, e, 'SIGUR hill'));
  assert.ok(!find(c, e, 'sigur oakland'));
});

test('main genre, city and region are searched', () => {
  const c = loadClient();
  const metal = { a: 'Band', v: 'Club', sg: ['Doom'], g: 'Metal', city: 'Oakland', r: 'East Bay' };
  const rnb = { a: 'Singer', v: 'Hall', sg: [], g: 'Hip-Hop/R&B', city: 'Berkeley', r: 'East Bay' };
  assert.ok(find(c, metal, 'metal'));
  assert.ok(find(c, metal, 'oakland'));
  assert.ok(find(c, metal, 'east bay doom'));
  assert.ok(find(c, rnb, 'r&b'));
  assert.ok(find(c, rnb, 'hip hop berkeley'));
  assert.ok(!find(c, rnb, 'metal'));
});

test('punctuation-only queries fall back to the raw text', () => {
  const c = loadClient();
  assert.ok(find(c, { a: '!!!', v: 'Chapel' }, '!!!'));
  assert.ok(!find(c, { a: 'Chk', v: 'Chapel' }, '!!!'));
});

test('tabs: which tab lists a show, and where else a match lives', () => {
  const c = loadClient();
  const dj = { _isDJ: true, et: 'music' }, band = { et: 'music' }, comedy = { et: 'comedy' };
  assert.ok(!c.eventOnPage(dj, 'shows', false, OTHER));
  assert.ok(c.eventOnPage(dj, 'shows', true, OTHER));
  assert.ok(c.eventOnPage(dj, 'club', false, OTHER));
  assert.ok(!c.eventOnPage(comedy, 'shows', true, OTHER));
  assert.ok(c.eventOnPage(comedy, 'events', false, OTHER));
  assert.equal(c.searchHomePage(dj, 'shows', false, OTHER), 'club');
  assert.equal(c.searchHomePage(comedy, 'shows', false, OTHER), 'other');
  assert.equal(c.searchHomePage(band, 'club', false, OTHER), 'shows');
  assert.equal(c.searchHomePage(band, 'shows', false, OTHER), '');
});

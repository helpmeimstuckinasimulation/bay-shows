'use strict';
// Live / Club / Other on venue pages (index.html v19.84), and which shows they
// list (hidden, Not following; v19.85). VENUETAB block, with
// eventOnPage from the SEARCH block.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function load() {
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
  const block = name => {
    const m = html.match(new RegExp(`// ${name}_BEGIN[\\s\\S]*?// ${name}_END`));
    assert.ok(m, `index.html is missing the ${name} block`);
    return m[0];
  };
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(block('SEARCH') + '\n' + block('VENUETAB') + '\n;globalThis.__f = { venueTabs, venuePageMatch, venueVisible };', ctx);
  return ctx.__f;
}
const { venueTabs, venuePageMatch, venueVisible } = load();
const OTHER = new Set(['comedy', 'film']);
const live = { id: 'l', et: 'live' }, dj = { id: 'd', _isDJ: true, et: 'dj' }, film = { id: 'f', et: 'film' };
const ids = r => r.events.map(e => e.id).join('');
const choices = r => r.choices.map(c => c.id + c.n).join(' ');

test('starts on the open tab and offers only the kinds the venue has', () => {
  const r = venueTabs([live, dj, live], '', 'shows', false, OTHER);
  assert.equal(r.tab, 'shows');
  assert.equal(ids(r), 'll');
  assert.equal(choices(r), 'events3 shows2 club1');
  assert.equal(ids(venueTabs([live, dj, film], '', 'club', false, OTHER)), 'd');
  assert.equal(ids(venueTabs([live, dj, film], '', 'events', false, OTHER)), 'ldf');
});

test('a tap beats the open tab', () => {
  assert.equal(ids(venueTabs([live, dj], 'events', 'shows', false, OTHER)), 'ld');
  assert.equal(ids(venueTabs([live, dj], 'club', 'shows', false, OTHER)), 'd');
});

test('shows everything rather than an empty page', () => {
  const r = venueTabs([dj, dj], '', 'shows', false, OTHER);
  assert.equal(ids(r), 'dd');
  assert.equal(r.tab, 'events');
  assert.equal(r.choices.length, 0);
  assert.equal(ids(venueTabs([live, dj], 'other', 'shows', false, OTHER)), 'ld');
  assert.equal(ids(venueTabs([], '', 'shows', false, OTHER)), '');
});

test('"Show DJ / club events" starts Shows on all, but Live still means live', () => {
  assert.equal(ids(venueTabs([live, dj], '', 'shows', true, OTHER)), 'ld');
  assert.equal(ids(venueTabs([live, dj], 'shows', 'shows', true, OTHER)), 'l');
});

const fm = (ma, x = {}) => ({ fa: ma.map(() => false), ma, fv: false, mv: false, followed: false, muted: ma.length > 0 && ma.every(Boolean), mk: [], ...x });
const shows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'h' }];
const fms = { a: fm([false]), b: fm([true, true]), c: fm([true, false]), h: fm([false]) };
const list = (showHidden, mode, m = fms) => venueVisible(shows, { h: 1 }, e => m[e.id], showHidden, mode).map(e => e.id).join('');

test('hidden shows and all-Not-following bills are left out as in the main list', () => {
  assert.equal(list(false, 'grey'), 'abc');   // b is listed greyed
  assert.equal(list(false, 'hide'), 'ac');    // a mixed bill stays
  assert.equal(list(true, 'hide'), 'abch');
  assert.equal(venueVisible(shows, {}, () => null, false, 'hide').length, 4);
});

test('Not following the venue does not empty its own page; a follow still wins', () => {
  const venueMuted = { a: fm([false], { mv: true, muted: true }), b: fm([true], { mv: true }), c: fm([], { mv: true, muted: true }), h: null };
  assert.equal(list(false, 'hide', venueMuted), 'ac');
  assert.equal(venuePageMatch(venueMuted.a).muted, false);
  assert.equal(venuePageMatch(fm([true], { fv: true, followed: true, muted: false })).muted, false);
});

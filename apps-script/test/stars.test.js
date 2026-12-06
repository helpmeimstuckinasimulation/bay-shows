'use strict';
// Star sync between devices (index.html v19.9): mergeStarState from the
// STARS_BEGIN / STARS_END block. Newest action per show wins; ties go to the unstar.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function load() {
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
  const m = html.match(/\/\/ STARS_BEGIN[\s\S]*?\/\/ STARS_END/);
  assert.ok(m, 'index.html is missing the STARS_BEGIN/END block');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(m[0] + '\n;globalThis.__s = { mergeStarState, sameStarState };', ctx);
  return ctx.__s;
}
const plain = o => JSON.parse(JSON.stringify(o));
const TODAY = '2026-12-06';
const D = '2026-12-20';

test('a star on either device shows up on both', () => {
  const { mergeStarState } = load();
  const r = mergeStarState({ a: 100 }, {}, { b: 200 }, {}, TODAY, 400);
  assert.deepEqual(plain(r), { stars: { a: 100, b: 200 }, unstars: {} });
});

test('an unstar beats an older star from a device that missed it', () => {
  const { mergeStarState } = load();
  // Laptop (local) still has a starred at 100; phone unstarred it at 300 (in Drive).
  const r = mergeStarState({ a: 100, b: 150 }, {}, { b: 150 }, { a: { t: 300, d: D } }, TODAY, 400);
  assert.deepEqual(plain(r), { stars: { b: 150 }, unstars: { a: { t: 300, d: D } } });
});

test('starring again after an unstar wins', () => {
  const { mergeStarState } = load();
  const r = mergeStarState({ a: 500 }, {}, {}, { a: { t: 300, d: D } }, TODAY, 400);
  assert.deepEqual(plain(r), { stars: { a: 500 }, unstars: {} });
});

test('ties go to the unstar; legacy non-number stars lose to any unstar', () => {
  const { mergeStarState } = load();
  assert.deepEqual(plain(mergeStarState({ a: 300 }, { a: { t: 300, d: D } }, null, null, TODAY, 400)).stars, {});
  assert.deepEqual(plain(mergeStarState({ a: true }, {}, {}, { a: { t: 5, d: D } }, TODAY, 400)).stars, {});
  assert.deepEqual(plain(mergeStarState({ a: true }, {}, {}, {}, TODAY, 400)).stars, { a: true });
});

test('the newer of two unstar records is kept; old ones are pruned', () => {
  const { mergeStarState } = load();
  const r = mergeStarState({}, { a: { t: 300, d: D }, old: { t: 9, d: '2024-01-01' } }, {}, { a: { t: 400, d: D } }, TODAY, 400);
  assert.deepEqual(plain(r), { stars: {}, unstars: { a: { t: 400, d: D } } });
});

test('merging is symmetric (both devices end up with the same set)', () => {
  const { mergeStarState, sameStarState } = load();
  const A = [{ a: 100, b: 200 }, { c: { t: 250, d: D } }];
  const B = [{ c: 210, d: 50 }, { a: { t: 150, d: D } }];
  const ab = mergeStarState(A[0], A[1], B[0], B[1], TODAY, 400);
  const ba = mergeStarState(B[0], B[1], A[0], A[1], TODAY, 400);
  assert.ok(sameStarState(ab.stars, ba.stars) && sameStarState(ab.unstars, ba.unstars));
  assert.deepEqual(plain(ab.stars), { b: 200, d: 50 });
});

'use strict';
// "This weekend" filter (index.html v19.17, WEEKEND_BEGIN block): the Fri-Sun
// that contains today, or the next one. It used to jump a week ahead on
// Saturday and Sunday. Dates are built from local parts, so any zone works.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function load() {
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
  const m = html.match(/\/\/ WEEKEND_BEGIN[\s\S]*?\/\/ WEEKEND_END/);
  assert.ok(m, 'index.html is missing the WEEKEND_BEGIN/END block');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(m[0] + '\n;globalThis.__w = weekendRange;', ctx);
  return (y, mo, d, h) => Array.from(ctx.__w(new Date(y, mo - 1, d, h || 12)));
}

test('each day of a week maps to the right Fri-Sun', () => {
  const w = load();
  // Mon Dec 7 2026 .. Sun Dec 13 2026, then Mon Dec 14.
  assert.deepEqual(w(2026, 12, 7), ['2026-12-11', '2026-12-13']);
  assert.deepEqual(w(2026, 12, 10), ['2026-12-11', '2026-12-13']);
  assert.deepEqual(w(2026, 12, 11), ['2026-12-11', '2026-12-13']);
  assert.deepEqual(w(2026, 12, 12, 23), ['2026-12-11', '2026-12-13']);   // Saturday night
  assert.deepEqual(w(2026, 12, 13, 0), ['2026-12-11', '2026-12-13']);    // Sunday, just after midnight
  assert.deepEqual(w(2026, 12, 14), ['2026-12-18', '2026-12-20']);
});

test('month/year boundaries and DST weekends', () => {
  const w = load();
  assert.deepEqual(w(2027, 1, 2), ['2027-01-01', '2027-01-03']);   // Sat Jan 2 2027
  assert.deepEqual(w(2026, 12, 30), ['2027-01-01', '2027-01-03']);
  assert.deepEqual(w(2026, 3, 8, 3), ['2026-03-06', '2026-03-08']); // DST starts Sun Mar 8
  assert.deepEqual(w(2026, 11, 1, 1), ['2026-10-30', '2026-11-01']); // DST ends Sun Nov 1
});

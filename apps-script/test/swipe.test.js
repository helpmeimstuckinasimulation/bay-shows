'use strict';
// Swipe left on a show card to hide it (index.html v19.117, SWIPE block): which
// drags count, where the card sits, and what letting go does.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const block = html.match(/\/\/ SWIPE_BEGIN[\s\S]*?\/\/ SWIPE_END/)[0];
const ctx = vm.createContext({});
vm.runInContext(block + '\n;globalThis.f = { swipeAxis, swipeOffset, swipeEnd, SWIPE_LOCK_PX };', ctx);
const { swipeAxis, swipeOffset, swipeEnd, SWIPE_LOCK_PX } = ctx.f;
const W = 390;

test('only a mostly sideways drag to the left starts a swipe', () => {
  assert.equal(swipeAxis(-6, 2, false), null);
  assert.equal(swipeAxis(-20, 5, false), 'x');
  assert.equal(swipeAxis(-20, 19, false), 'y', 'a diagonal scroll stays a scroll');
  assert.equal(swipeAxis(0, 30, false), 'y');
  assert.equal(swipeAxis(30, 0, false), 'y', 'right does nothing yet');
  assert.equal(swipeAxis(30, 0, true), 'x', 'right puts an open button away');
});

test('the card follows the finger from where it was and never goes right', () => {
  assert.equal(swipeOffset(-50, false, W), -50);
  assert.equal(swipeOffset(-50, true, W), -134);
  assert.equal(swipeOffset(200, true, W), 0);
  assert.equal(swipeOffset(-900, false, W), -W);
});

test('letting go: short leaves the button, long hides, a flick back cancels', () => {
  assert.equal(swipeEnd(-20, 0, W), 'close');
  assert.equal(swipeEnd(-60, 0, W), 'open');
  assert.equal(swipeEnd(-20, -1, W), 'open', 'a quick flick shows the button, never hides');
  assert.equal(swipeEnd(-230, 0, W), 'hide');
  assert.equal(swipeEnd(-230, 1, W), 'close');
  assert.equal(swipeEnd(-250, 0, 860), 'open');
  assert.equal(swipeEnd(-270, 0, 860), 'hide', 'no wider than a thumb can reach on a tablet');
});

test('a swipe starts where a long press gives up', () => {
  const hold = html.match(/Math\.hypot\(ev\.clientX - h\.x, ev\.clientY - h\.y\) > (\d+)\) cancel\(\)/);
  assert.equal(SWIPE_LOCK_PX, Number(hold[1]));
});

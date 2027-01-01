'use strict';
// Swipes on a show card, and swiping a sheet down (index.html v19.117, SWIPE
// block): which drags count, where the card sits, and what letting go does.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const block = html.match(/\/\/ SWIPE_BEGIN[\s\S]*?\/\/ SWIPE_END/)[0];
const ctx = vm.createContext({});
vm.runInContext(block + '\n;globalThis.f = { swipeDir, swipeOffset, swipeEnd, swipeFullPx, sheetCloses, SWIPE_LOCK_PX, SWIPE_OPEN_PX };', ctx);
const { swipeDir, swipeOffset, swipeEnd, swipeFullPx, sheetCloses, SWIPE_LOCK_PX, SWIPE_OPEN_PX } = ctx.f;
const W = 390, BOTH = { left: true, right: true };

test('only a mostly sideways drag starts a swipe', () => {
  assert.equal(swipeDir(-6, 2, false, BOTH, 200), null);
  assert.equal(swipeDir(-20, 5, false, BOTH, 200), 'left');
  assert.equal(swipeDir(20, 5, false, BOTH, 200), 'right');
  assert.equal(swipeDir(-20, 19, false, BOTH, 200), 'no', 'a diagonal scroll stays a scroll');
  assert.equal(swipeDir(0, 30, false, BOTH, 200), 'no');
  assert.equal(swipeDir(30, 0, false, BOTH, 5), 'no', 'the phone\'s own Back from the left edge');
});

test('a side with nothing to do is left alone; open buttons can always be put away', () => {
  assert.equal(swipeDir(-20, 0, false, { left: false, right: true }, 200), 'no');
  assert.equal(swipeDir(20, 0, false, { left: true, right: false }, 200), 'no');
  assert.equal(swipeDir(20, 0, true, { left: true, right: false }, 5), 'open');
});

test('the card follows the finger and stays on the side it started on', () => {
  assert.equal(swipeOffset(-50, 'left', W), -50);
  assert.equal(swipeOffset(50, 'left', W), 0);
  assert.equal(swipeOffset(-50, 'open', W), -SWIPE_OPEN_PX - 50);
  assert.equal(swipeOffset(300, 'open', W), 0);
  assert.equal(swipeOffset(-900, 'left', W), -W);
  assert.equal(swipeOffset(-50, 'right', W), 0);
  assert.equal(swipeOffset(900, 'right', W), 112);
});

test('left: short leaves the buttons, long hides, a flick back cancels', () => {
  assert.equal(swipeEnd(-20, 0, W, 'left'), 'close');
  assert.equal(swipeEnd(-60, 0, W, 'left'), 'open');
  assert.equal(swipeEnd(-20, -1, W, 'left'), 'open', 'a quick flick shows the buttons, never hides');
  assert.equal(swipeEnd(-110, 0, W, 'open'), 'close', 'a slow pull back puts open buttons away');
  assert.equal(swipeEnd(-160, 0, W, 'open'), 'open');
  assert.equal(swipeEnd(-240, 0, W, 'left'), 'hide');
  assert.equal(swipeEnd(-240, 1, W, 'left'), 'close');
});

test('hiding always takes a clear pull past the open buttons, and never more than a thumb can reach', () => {
  for (const w of [320, 375, 390, 430, 860]) {
    assert.ok(swipeFullPx(w) >= SWIPE_OPEN_PX + 50, String(w));
    assert.ok(swipeFullPx(w) <= 280, String(w));
  }
});

test('right: stars only past the mark, and not when flicked back', () => {
  assert.equal(swipeEnd(60, 1, W, 'right'), 'close');
  assert.equal(swipeEnd(80, 0, W, 'right'), 'star');
  assert.equal(swipeEnd(80, -1, W, 'right'), 'close');
});

test('a sheet closes on a long pull or a flick, not a nudge', () => {
  assert.equal(sheetCloses(60, 0), false);
  assert.equal(sheetCloses(20, 2), false);
  assert.equal(sheetCloses(50, 1), true);
  assert.equal(sheetCloses(150, 0), true);
});

test('a swipe starts where a long press gives up', () => {
  const hold = html.match(/Math\.hypot\(ev\.clientX - h\.x, ev\.clientY - h\.y\) > (\d+)\) cancel\(\)/);
  assert.equal(SWIPE_LOCK_PX, Number(hold[1]));
});

'use strict';
// v19.114: a star tap redraws one card, not the whole list. That only holds while
// every EventCard prop is about its own show and keeps its identity otherwise.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HTML = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const BLOCK = HTML.match(/\/\/ CARDMEMO_BEGIN[\s\S]*?\/\/ CARDMEMO_END/)[0];

// Just enough of React for one hook-using function called repeatedly.
function load() {
  const cells = []; let at = 0;
  const cell = init => { const i = at++; if (!(i in cells)) cells[i] = init(); return cells[i]; };
  const ctx = vm.createContext({
    useRef: v => cell(() => ({ current: v })),
    useState: f => [cell(f)],
    React: { useLayoutEffect: f => f() },
    isTagged: (e, tags) => tags[e.id] || 0,
  });
  vm.runInContext(BLOCK + '\nthis.api = { cardMarks, useStableFns };', ctx);
  return { ...ctx.api, render: fns => { at = 0; return ctx.api.useStableFns(fns); } };
}

test('starring one show changes only that card\'s marks', () => {
  const { cardMarks } = load();
  const shows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const marks = (tags, tickets, hidden) => shows.map(e => JSON.stringify(cardMarks(e, tags, null, tickets, hidden)));
  const before = marks({ a: 1 }, {}, {}), after = marks({ a: 1, b: 1700000000000 }, {}, {});
  assert.deepEqual(before.map((m, i) => m !== after[i]), [false, true, false]);
  // a re-synced star time or a missing list is not a change
  assert.deepEqual(marks({ a: 99 }, null, undefined), before);
  assert.equal(marks({ a: 1 }, { c: 5 }, { a: 7 })[2], '{"tagged":false,"hasTicket":true,"isHidden":false}');
});

test('stable callbacks keep their identity and run the latest version', () => {
  const t = load(), calls = [];
  const first = t.render({ star: id => calls.push(['old', id]) });
  const second = t.render({ star: id => calls.push(['new', id]) });
  assert.equal(first.star, second.star);
  first.star('x');
  assert.deepEqual(calls, [['new', 'x']]);
});

test('every list card goes through cardPropsOf, with no whole lists or inline callbacks', () => {
  assert.match(HTML, /const EventCard = React\.memo\(function EventCard\(/);
  const uses = [...HTML.matchAll(/createElement\(EventCard, ([^\n]*)/g)].map(m => m[1]);
  assert.equal(uses.length, 3);
  for (const u of uses) assert.match(u, /^(cardPropsOf\(event\)|\{ \.\.\.cardProps, event, showHidden: true \})/);
  const body = HTML.match(/const cardPropsOf = event => event && \{([\s\S]*?)\n  \};/)[1];
  assert.ok(!/=>/.test(body), 'no inline functions');
  assert.ok(!/(^|[,{]\s*)(tags|tickets|hidden|tagIndex|djOverrides|driveUser)\s*[,}]/m.test(body.replace(/cardMarks\([^)]*\)/, '')), 'no whole lists');
});

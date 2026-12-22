'use strict';
// Show edits and cancellations leave the form at once and wait in a saved queue
// for the shared sheet (index.html EDITQ block).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { plain } = require('./harness');

const HTML = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const BLOCK = (HTML.match(/\/\/ EDITQ_BEGIN[\s\S]*?\/\/ EDITQ_END/) || [])[0];
assert.ok(BLOCK, 'EDITQ block');
const ME = 'me@example.com', KEY = 'bay-edit-queue-v1';

// `ls` outlives the app: a second app(ls) is the app reopened.
function app(ls, send) {
  const ctx = {
    lsGet: (k, fb) => (ls.has(k) ? JSON.parse(ls.get(k)) : fb), lsSet: (k, v) => ls.set(k, JSON.stringify(v)),
    submitToServer: send, AbortController, setTimeout, clearTimeout,
  };
  vm.createContext(ctx);
  vm.runInContext(BLOCK + '\n;globalThis.__q = { queueEdit, flushEditQueue, loadEditQueue, setTimeoutMs: ms => { _editSendTimeoutMs = ms; } };', ctx);
  return ctx.__q;
}
const edit = v => ({ type: 'edit', event: { event_id: 'x', v } });

test('sends oldest first, one at a time, including one queued during a send', async () => {
  const ls = new Map(), sent = [];
  let busy = 0;
  const q = app(ls, async (tok, p) => {
    assert.equal(++busy, 1, 'one request at a time');
    await new Promise(r => setTimeout(r, 5));
    sent.push(p.event.v); busy--;
    if (p.event.v === 'a') q.queueEdit(ME, edit('c'), 1);
  });
  q.queueEdit(ME, edit('a'), 1); q.queueEdit(ME, edit('b'), 1);
  await Promise.all([q.flushEditQueue('t', ME), q.flushEditQueue('t', ME)]);
  assert.deepEqual(sent, ['a', 'b', 'c']);
  assert.deepEqual(plain(q.loadEditQueue()), []);
});

test('a failed send keeps that edit and the later ones, in order, across a restart', async () => {
  const ls = new Map(), sent = [];
  const q = app(ls, async (tok, p) => { if (p.event.v === 'b') throw new TypeError('Failed to fetch'); sent.push(p.event.v); });
  for (const v of ['a', 'b', 'c']) q.queueEdit(ME, edit(v), 1);
  await assert.rejects(q.flushEditQueue('t', ME), /edit_send_failed/);
  assert.deepEqual(sent, ['a']);
  const again = app(ls, async (tok, p) => { sent.push(p.event.v); });
  await again.flushEditQueue('t', ME);
  assert.deepEqual(sent, ['a', 'b', 'c']);
});

test('a request that never answers is given up on and does not block the next try', async () => {
  const ls = new Map();
  let hang = true, sent = 0;
  const q = app(ls, (tok, p, signal) => (hang
    ? new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('aborted'))))
    : Promise.resolve(sent++)));
  q.setTimeoutMs(10);
  q.queueEdit(ME, edit('a'), 1);
  await assert.rejects(q.flushEditQueue('t', ME), /edit_send_failed/);
  hang = false;
  await q.flushEditQueue('t', ME);
  assert.equal(sent, 1);
});

test("another account's edits are not sent under this one", async () => {
  const ls = new Map(), sent = [];
  const q = app(ls, async (tok, p) => { sent.push(p.event.v); });
  q.queueEdit('other@example.com', edit('theirs'), 1); q.queueEdit(ME, edit('mine'), 1);
  await q.flushEditQueue('t', ME);
  assert.deepEqual(sent, ['mine']);
  assert.equal(q.loadEditQueue().length, 1);
});

test('a damaged queue does not break the app', async () => {
  const ls = new Map([[KEY, '{"a":1}']]);
  const q = app(ls, async () => {});
  await q.flushEditQueue('t', ME);
  q.queueEdit(ME, edit('a'), 1);
  assert.equal(q.loadEditQueue().length, 1);
});

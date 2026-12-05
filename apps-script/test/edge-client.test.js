'use strict';
// index.html v19.6: fetchEdgeFirst() uses the Worker's edge copy only when it is
// fresh, and otherwise falls back to Apps Script. Runs the EDGE_FETCH_BEGIN/END
// block from index.html against a fake fetch.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const block = html.match(/\/\/ EDGE_FETCH_BEGIN[\s\S]*?\/\/ EDGE_FETCH_END/);
const NOW = Date.parse('2026-12-06T00:00:00Z');
// The block reads these page-level constants; take them from index.html too.
const consts = ['EDGE_TIMEOUT_MS', 'EDGE_MAX_AGE_MS'].map((k) => {
  const m = html.match(new RegExp('const ' + k + ' *= *([^;]+);'));
  return m ? 'const ' + k + ' = ' + m[1] + ';' : '';
}).join('\n');

function client(routes) {
  const calls = [];
  const ctx = {
    console: { info: (m) => calls.push('log:' + m) }, performance: { now: () => 0 }, setTimeout, clearTimeout,
    window: { AbortController }, AbortController,
    Date: class extends Date { static now() { return NOW; } },
    fetch: async (url) => {
      calls.push(url);
      const r = routes[url];
      if (r instanceof Error) throw r;
      if (!r) return { ok: false, status: 404, text: async () => '' };
      return { ok: true, status: 200, text: async () => JSON.stringify(r) };
    },
  };
  vm.createContext(ctx);
  vm.runInContext(consts + '\n' + block[0] + '\n;globalThis.__f = fetchEdgeFirst;', ctx);
  return { fetchEdgeFirst: ctx.__f, calls };
}

const feed = (at) => ({ _meta: { built_at: at, format: 2 }, events: [] });
const EDGE = 'https://edge/feed', ORIGIN = 'https://origin/exec?v=2';

test('index.html has the EDGE_FETCH block and its constants', () => {
  assert.ok(block);
  assert.equal(consts.split('\n').filter(Boolean).length, 2);
});

test('fresh edge copy is used; origin not called', async () => {
  const c = client({ [EDGE]: feed('2026-12-05T23:27:00.000Z'), [ORIGIN]: feed('2026-12-05T23:27:00.000Z') });
  const r = await c.fetchEdgeFirst(EDGE, ORIGIN, null);
  assert.equal(r.via, 'edge');
  assert.deepEqual(c.calls.filter((u) => !u.startsWith('log:')), [EDGE]);
});

test('falls back on 404, network error, too old, or older than the cached feed', async () => {
  const fresh = feed('2026-12-05T23:27:00.000Z');
  for (const [edge, notBefore] of [
    [undefined, null],
    [new Error('net'), null],
    [feed('2026-12-04T12:00:00.000Z'), null],                       // > 26 h old
    [feed('2026-12-05T11:00:00.000Z'), '2026-12-05T23:27:00.000Z'],  // older than cache
  ]) {
    const c = client({ [EDGE]: edge, [ORIGIN]: fresh });
    const r = await c.fetchEdgeFirst(EDGE, ORIGIN, notBefore);
    assert.equal(r.via, 'origin');
    assert.equal(r.parsed._meta.built_at, fresh._meta.built_at);
  }
});

test('origin failure after edge failure surfaces as an error', async () => {
  const c = client({});
  await assert.rejects(c.fetchEdgeFirst(EDGE, ORIGIN, null), /HTTP 404/);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript, plain } = require('./harness');

const healthy = { rl: 884, hz: 413, yoshis: 62, paramount: 6, tm: 574, sg: 156, eb: 238, eventim: 210, dice: 85, total: 2400 };
const hist = [1, 2, 3].map(() => ({ counts: healthy }));

test('healthy run raises nothing', () => {
  const s = loadScript();
  assert.equal(s.evaluateBuildHealth_(healthy, hist).length, 0);
});

test('zero, sharp drop, disabled key; small sources only alert on zero', () => {
  const s = loadScript();
  const p = s.evaluateBuildHealth_({ ...healthy, rl: 0, eb: 100, sg: null, paramount: 2 }, hist);
  assert.deepEqual(plain(p).map((x) => x.source + ':' + x.kind).sort(), ['eb:drop', 'rl:zero', 'sg:disabled']);
});

test('no history: zero still alerts, drops cannot', () => {
  const s = loadScript();
  const p = s.evaluateBuildHealth_({ ...healthy, rl: 0, eb: 1 }, []);
  assert.deepEqual(plain(p).map((x) => x.source + ':' + x.kind), ['rl:zero']);
});

test('dedupe, daily repeat, recovery', () => {
  const s = loadScript();
  const p = s.evaluateBuildHealth_({ ...healthy, rl: 0 }, hist);
  const sig = s.buildHealthSignature_(p), now = Date.now();
  assert.equal(s.buildHealthDecision_(p, {}, now), 'alert');
  assert.equal(s.buildHealthDecision_(p, { lastSig: sig, lastSentAt: now - 3600e3 }, now), 'none');
  assert.equal(s.buildHealthDecision_(p, { lastSig: sig, lastSentAt: now - 21 * 3600e3 }, now), 'alert');
  assert.equal(s.buildHealthDecision_(p, { lastSig: 'tm:zero', lastSentAt: now }, now), 'alert');
  assert.equal(s.buildHealthDecision_([], { lastSig: sig }, now), 'recovered');
  assert.equal(s.buildHealthDecision_([], {}, now), 'none');
});

test('edge push (v2.32): only checked when reported; failure and missing secret alert', () => {
  const s = loadScript();
  assert.equal(s.evaluateBuildHealth_({ ...healthy, edge: 1 }, hist).length, 0);
  const kinds = (c) => plain(s.evaluateBuildHealth_({ ...healthy, edge: c }, hist)).map((x) => x.source + ':' + x.kind);
  assert.deepEqual(kinds(0), ['edge:zero']);
  assert.deepEqual(kinds(null), ['edge:disabled']);
  assert.match(s.describeProblem_({ source: 'edge', kind: 'zero' }), /falls back to Apps Script/);
});

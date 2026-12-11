'use strict';
// Push alerts, app + service worker side (PWA v19.23): index.html PUSH block
// helpers, and sw.js's push / notificationclick handlers in a fake SW scope.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');

function loadBlock() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const m = html.match(/\/\/ PUSH_BEGIN[\s\S]*?\/\/ PUSH_END/);
  assert.ok(m, 'PUSH block');
  const ctx = { atob, btoa, Uint8Array, WORKER_BASE: 'https://w.example' };
  vm.createContext(ctx);
  vm.runInContext(m[0] + '\n;globalThis.__p = { pushB64uToBytes, pushBytesToB64u, pushSupport, pushKeyMatches, pushDeviceLabel, PUSH_API };', ctx);
  return ctx.__p;
}

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const WIN_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const WIN_EDGE = WIN_CHROME + ' Edg/131.0.0.0';

test('base64url round trip of a 65-byte key', () => {
  const p = loadBlock();
  const raw = new Uint8Array(65).map((_, i) => (i * 37 + 4) & 255);
  const s = p.pushBytesToB64u(raw);
  assert.match(s, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(Array.from(p.pushB64uToBytes(s)), Array.from(raw));
  assert.equal(p.PUSH_API, 'https://w.example/push');
});

test('support: iPhone Safari tab needs the home-screen app; PWA and desktop ok', () => {
  const p = loadBlock();
  const win = (ua, extra = {}, standalone = false) => ({
    navigator: { userAgent: ua, serviceWorker: {}, ...extra }, PushManager: 1, Notification: 1,
    matchMedia: () => ({ matches: standalone }),
  });
  assert.equal(p.pushSupport(win(IPHONE)), 'ios-home');
  assert.equal(p.pushSupport(win(IPHONE, { standalone: true })), 'ok');
  assert.equal(p.pushSupport(win(IPHONE, {}, true)), 'ok');
  assert.equal(p.pushSupport(win('Mozilla/5.0 (Macintosh)', { platform: 'MacIntel', maxTouchPoints: 5 })), 'ios-home');   // iPad
  assert.equal(p.pushSupport(win(WIN_CHROME)), 'ok');
  assert.equal(p.pushSupport({ navigator: { userAgent: WIN_CHROME }, matchMedia: () => ({ matches: false }) }), 'unsupported');
});

test('key match and device labels', () => {
  const p = loadBlock();
  const raw = new Uint8Array(65).fill(7);
  const key = p.pushBytesToB64u(raw);
  assert.equal(p.pushKeyMatches({ options: { applicationServerKey: raw.buffer } }, key), true);
  assert.equal(p.pushKeyMatches({ options: { applicationServerKey: new Uint8Array(65).buffer } }, key), false);
  assert.equal(p.pushKeyMatches({ options: {} }, key), false);
  assert.equal(p.pushDeviceLabel(IPHONE), 'iPhone Safari');
  assert.equal(p.pushDeviceLabel(WIN_CHROME), 'Windows Chrome');
  assert.equal(p.pushDeviceLabel(WIN_EDGE), 'Windows Edge');
});

function loadSw() {
  const listeners = {}, shown = [], opened = [], navigated = [];
  const clientsList = [];
  const self = {
    location: { origin: 'https://helpmeimstuckinasimulation.github.io' },
    addEventListener: (t, f) => { listeners[t] = f; },
    registration: { showNotification: async (title, opts) => { shown.push({ title, opts }); } },
    clients: {
      matchAll: async () => clientsList,
      openWindow: async (u) => { opened.push(u); },
      claim: async () => {},
    },
    skipWaiting: () => {},
  };
  const ctx = { self, caches: {}, fetch: () => {}, URL, Request: function() {}, Response: function() {}, console };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8'), ctx);
  const fire = async (type, ev) => { let p; listeners[type]({ ...ev, waitUntil: (x) => { p = x; } }); await p; };
  return { fire, shown, opened, navigated, clientsList };
}

test('sw push: shows the payload; a broken payload still shows something', async () => {
  const s = loadSw();
  await s.fire('push', { data: { json: () => ({ title: '♥ Boris · new show', body: 'Fri', url: 'https://helpmeimstuckinasimulation.github.io/bay-shows/?show=x', tag: 'show-x' }) } });
  assert.equal(s.shown[0].title, '♥ Boris · new show');
  assert.equal(s.shown[0].opts.tag, 'show-x');
  assert.equal(s.shown[0].opts.data.url, 'https://helpmeimstuckinasimulation.github.io/bay-shows/?show=x');
  await s.fire('push', { data: { json: () => { throw new Error('bad'); } } });
  assert.equal(s.shown[1].title, 'Bay Shows');
});

test('sw click: reuses an open app window, else opens one; never leaves the app', async () => {
  const s = loadSw();
  const note = (url) => ({ notification: { close() {}, data: { url } } });
  await s.fire('notificationclick', note('https://helpmeimstuckinasimulation.github.io/bay-shows/?show=x'));
  assert.deepEqual(s.opened, ['https://helpmeimstuckinasimulation.github.io/bay-shows/?show=x']);
  await s.fire('notificationclick', note('https://evil.example/bay-shows/'));
  assert.equal(s.opened[1], 'https://helpmeimstuckinasimulation.github.io/bay-shows/');
  const nav = [];
  s.clientsList.push({ url: 'https://helpmeimstuckinasimulation.github.io/bay-shows/', focus: async () => {}, navigate: async (u) => { nav.push(u); } });
  await s.fire('notificationclick', note('https://helpmeimstuckinasimulation.github.io/bay-shows/?show=y'));
  assert.deepEqual(nav, ['https://helpmeimstuckinasimulation.github.io/bay-shows/?show=y']);
  assert.equal(s.opened.length, 2);
});

test('v19.37: the alerts box only renders for the owner (ADMIN_EMAILS account)', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const uses = html.match(/[^\n]*React\.createElement\(PushAlerts\b[^\n]*/g) || [];
  assert.ok(uses.length >= 1);
  for (const u of uses) assert.match(u, /pushForThisAccount\(\) && React\.createElement\(PushAlerts/);
  const fn = html.match(/function pushForThisAccount\(\) \{[^\n]*\}/)[0];
  for (const [stored, want] of [[true, true], [false, false], [null, false]]) {
    const ctx = { ADMIN_KEY: 'bay-admin-v1', lsGet: (k, d) => (k === 'bay-admin-v1' && stored !== null ? stored : d) };
    vm.createContext(ctx);
    assert.equal(vm.runInContext(fn + ';pushForThisAccount()', ctx), want);
  }
});

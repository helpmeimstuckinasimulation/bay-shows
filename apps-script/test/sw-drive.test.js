'use strict';
// sw.js must never answer Google API calls (Drive reads, userinfo) from Cache
// Storage (v19.39). They used to hit the cache-first app-shell rule, so every
// device synced stars/follows against a Drive copy frozen at its first read
// after a release: a star made on the computer never showed on the phone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, '..', '..', 'sw.js'), 'utf8');

function loadSw() {
  const listeners = {};
  const cached = new Map();
  const ctx = {
    URL, Request, Response, Promise, console,
    self: { addEventListener: (t, f) => { listeners[t] = f; }, skipWaiting() {}, clients: { claim() {} }, location: { origin: 'https://helpmeimstuckinasimulation.github.io' } },
    caches: {
      match: async req => cached.get(typeof req === 'string' ? req : req.url),
      open: async () => ({ put: async (req, res) => { cached.set(req.url, res); }, addAll: async () => {} }),
      keys: async () => [], delete: async () => true,
    },
    fetch: async () => new Response('{"live":true}'),
  };
  ctx.self.caches = ctx.caches;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  const dispatch = (url, mode = 'cors') => {
    let responded = null;
    listeners.fetch({ request: { url, mode, method: 'GET' }, respondWith: p => { responded = p; } });
    return responded;
  };
  return { dispatch, cached };
}

test('Drive file reads, the file list and userinfo are left to the network', () => {
  const sw = loadSw();
  for (const u of [
    'https://www.googleapis.com/drive/v3/files/abc?alt=media',
    "https://www.googleapis.com/drive/v3/files?q=name%3D'bay_shows_tags.json'&fields=files(id,name)",
    'https://www.googleapis.com/oauth2/v3/userinfo',
    'https://content.googleapis.com/drive/v3/files/abc?alt=media',
  ]) {
    assert.equal(sw.dispatch(u), null, `${u} must not be answered by the service worker`);
  }
  assert.equal(sw.cached.size, 0);
});

test('fonts and the app shell are still handled', () => {
  const sw = loadSw();
  assert.ok(sw.dispatch('https://fonts.googleapis.com/css2?family=X'), 'fonts cache-first');
  assert.ok(sw.dispatch('https://helpmeimstuckinasimulation.github.io/bay-shows/', 'navigate'), 'app shell');
});

test('ListenBrainz reads (v19.52) always come from the network, not a cached copy', async () => {
  const sw = loadSw();
  const url = 'https://api.listenbrainz.org/1/user/someone/listen-count';
  sw.cached.set(url, new Response('{"live":false}'));
  assert.equal(await (await sw.dispatch(url)).text(), '{"live":true}');
});

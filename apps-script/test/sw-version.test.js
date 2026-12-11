'use strict';
// The service worker serves index.html cache-first, so installed apps only see a
// new release once sw.js changes. This fails a release that forgot to bump it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');

test('sw.js APP_VERSION matches the index.html release', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const app = (html.match(/BAY SHOWS PWA\s+v([\d.]+)/) || [])[1];
  const swv = (sw.match(/const APP_VERSION\s*=\s*'([\d.]+)'/) || [])[1];
  assert.ok(app, 'no "BAY SHOWS PWA vX" header in index.html');
  assert.equal(swv, app, 'bump APP_VERSION and CACHE_VERSION in sw.js for this release');
});

test('index.html APP_RELEASE (sent to the Worker for the user list) matches the header', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const app = (html.match(/BAY SHOWS PWA\s+v([\d.]+)/) || [])[1];
  const rel = (html.match(/const APP_RELEASE\s*=\s*'([\d.]+)'/) || [])[1];
  assert.equal(rel, app, 'bump APP_RELEASE in index.html with the header');
});

test('sw.js precaches past the HTTP cache', () => {
  // Without cache: 'reload', addAll can store a stale index.html (Pages max-age=600)
  // under the new CACHE_VERSION, and installed apps stay on it until the next bump.
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  assert.match(sw, /cache\.addAll\(STATIC_ASSETS\.map\(\(u\) => new Request\(u, \{ cache: 'reload' \}\)\)\)/);
});

'use strict';
// "Open Spotify links in desktop app" (index.html v19.27, SPOTIFY_BEGIN block).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function load() {
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
  const m = html.match(/\/\/ SPOTIFY_BEGIN[\s\S]*?\/\/ SPOTIFY_END/);
  assert.ok(m, 'index.html is missing the SPOTIFY_BEGIN/END block');
  const ctx = { URL };
  vm.createContext(ctx);
  vm.runInContext(m[0] + '\n;globalThis.__s = { spotifyAppUri, spotifyLinkProps, SPOTIFY_APP_KEY };', ctx);
  return ctx.__s;
}

test('web links become app URIs', () => {
  const { spotifyAppUri } = load();
  assert.equal(spotifyAppUri('https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb'), 'spotify:artist:4Z8W4fKeB5YxbusRsdQVPb');
  assert.equal(spotifyAppUri('https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb?si=abc123'), 'spotify:artist:4Z8W4fKeB5YxbusRsdQVPb');
  assert.equal(spotifyAppUri('https://open.spotify.com/intl-de/album/1DFixLWuPkv3KT3TnV35m3/'), 'spotify:album:1DFixLWuPkv3KT3TnV35m3');
  assert.equal(spotifyAppUri('http://play.spotify.com/track/abcDEF123'), 'spotify:track:abcDEF123');
  assert.equal(spotifyAppUri('https://OPEN.spotify.com/Playlist/37i9dQZF1DXcBWIGoYBM5M'), 'spotify:playlist:37i9dQZF1DXcBWIGoYBM5M');
});

test('anything else is left alone', () => {
  const { spotifyAppUri } = load();
  for (const u of [
    '', null, undefined, 'not a url',
    'https://open.spotify.com/', 'https://open.spotify.com/artist',
    'https://open.spotify.com/artist/abc/extra',
    'https://open.spotify.com/search/foo',
    'https://evil.com/artist/abc', 'https://open.spotify.com.evil.com/artist/abc',
    'https://bandcamp.com/artist/abc', 'javascript:alert(1)',
    'https://open.spotify.com/artist/a%3Ab',
  ]) assert.equal(spotifyAppUri(u), null, String(u));
});

test('only desktop with the setting on gets the app link', () => {
  const { spotifyLinkProps, SPOTIFY_APP_KEY } = load();
  const url = 'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb';
  const web = { href: url, target: '_blank', rel: 'noopener' };
  assert.deepEqual({ ...spotifyLinkProps(url, true, false) }, { href: 'spotify:artist:4Z8W4fKeB5YxbusRsdQVPb' });
  assert.deepEqual({ ...spotifyLinkProps(url, false, false) }, web);
  assert.deepEqual({ ...spotifyLinkProps(url, true, true) }, web);   // phone: iOS opens the app itself
  assert.deepEqual({ ...spotifyLinkProps('https://example.com/x', true, false) }, { href: 'https://example.com/x', target: '_blank', rel: 'noopener' });
  assert.match(SPOTIFY_APP_KEY, /^bay-[a-z-]+-v\d+$/);
});

test('setting is per device, never in the Drive-synced prefs', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
  assert.ok(!/spotifyApp\s*:/.test(html), 'spotifyApp must not be a prefs field (prefs sync through Drive)');
  assert.match(html, /lsSet\(SPOTIFY_APP_KEY,/);
});

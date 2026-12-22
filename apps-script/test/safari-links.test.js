'use strict';
// Web links open in Safari from the iPhone Home Screen app (index.html v19.63, SAFARI block).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const m = html.match(/\/\/ SAFARI_BEGIN[\s\S]*?\/\/ SAFARI_END/);
assert.ok(m, 'index.html is missing the SAFARI_BEGIN/END block');
const ctx = { URL };
vm.createContext(ctx);
vm.runInContext(m[0] + '\n;globalThis.__s = { safariLinksOn, safariHref, installSafariLinks };', ctx);
const S = ctx.__s;
const APP = 'https://helpmeimstuckinasimulation.github.io';
const iphone = v => `Mozilla/5.0 (iPhone; CPU iPhone OS ${v} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148`;
const win = (userAgent, standalone) => ({ navigator: { userAgent, standalone } });

test('on only in the Home Screen app on iOS 17+', () => {
  assert.equal(S.safariLinksOn(win(iphone('18_6'), true)), true);
  assert.equal(S.safariLinksOn(win(iphone('17_0'), true)), true);
  assert.equal(S.safariLinksOn(win('Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X)', true)), true);
  assert.equal(S.safariLinksOn(win(iphone('16_7'), true)), false, 'iOS 16 does not know the scheme');
  assert.equal(S.safariLinksOn(win(iphone('18_6'), false)), false, 'already in Safari');
  assert.equal(S.safariLinksOn(win('Mozilla/5.0 (Linux; Android 15; Pixel 9)', undefined)), false);
  assert.equal(S.safariLinksOn(win('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', true)), false);
});

test('other sites go to Safari with the whole address kept', () => {
  assert.equal(S.safariHref('https://khruangbin.bandcamp.com', APP), 'x-safari-https://khruangbin.bandcamp.com/');
  assert.equal(S.safariHref('https://bandcamp.com/search?q=a%20b&item_type=b#x', APP), 'x-safari-https://bandcamp.com/search?q=a%20b&item_type=b#x');
  assert.equal(S.safariHref('https://notaxs.com/', APP), 'x-safari-https://notaxs.com/');
});

test('sites with their own app, http, app schemes and our own pages are left alone', () => {
  for (const u of ['https://open.spotify.com/artist/x', 'https://music.apple.com/us/artist/1', 'https://www.instagram.com/x',
    'https://www.ticketmaster.com/e/1', 'https://link.dice.fm/x', 'https://www.google.com/maps/search/?api=1&query=x',
    'http://example.com/', 'spotify:artist:x', 'webcal://x/y.ics', 'geo:0,0', '#', '', null, APP + '/bay-shows/auth.html']) {
    assert.equal(S.safariHref(u, APP), null, String(u));
  }
});

test('a tap swaps the link, then restores it', () => {
  let onClick, restore;
  const w = { ...win(iphone('18_6'), true), location: { origin: APP }, setTimeout: f => { restore = f; },
    document: { addEventListener: (t, f, capture) => { assert.equal(t, 'click'); assert.equal(capture, true); onClick = f; } } };
  assert.equal(S.installSafariLinks(w), true);
  const attrs = { href: 'https://x.bandcamp.com', target: '_blank' };
  const a = { get href() { return attrs.href; }, getAttribute: k => attrs[k], setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: k => { delete attrs[k]; } };
  onClick({ target: { closest: () => a } });
  assert.deepEqual(attrs, { href: 'x-safari-https://x.bandcamp.com/' });
  restore();
  assert.deepEqual(attrs, { href: 'https://x.bandcamp.com', target: '_blank' });
  onClick({ target: { closest: () => null } });
});

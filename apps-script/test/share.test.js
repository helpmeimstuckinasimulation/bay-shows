'use strict';
// Share a show (index.html v19.20): the link builder and deep-link lookup come
// from index.html itself (ICS + SHARE blocks); the Worker's /s/<id> preview
// page is exercised through its fetch handler.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..', '..');
const WORKER = pathToFileURL(path.join(ROOT, 'bay-shows-auth-worker.js')).href;
const BASE = 'https://bay-shows-auth.dranahan.workers.dev';
const APP = 'https://helpmeimstuckinasimulation.github.io/bay-shows/';

function loadClient() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const ics = html.match(/\/\/ ICS_BEGIN[\s\S]*?\/\/ ICS_END/);
  const share = html.match(/\/\/ SHARE_BEGIN[\s\S]*?\/\/ SHARE_END/);
  assert.ok(ics && share, 'index.html is missing the ICS or SHARE block');
  const ctx = { URLSearchParams, TextEncoder, btoa };
  vm.createContext(ctx);
  vm.runInContext(ics[0] + '\n' + share[0] + '\n;globalThis.__c = { shareUrl, shareText, sharePayload, shareWhen, readSharedId, findSharedEvent, canShareEvent };', ctx);
  return ctx.__c;
}

const ev = {
  id: 'riotlist-2026-12-12-bottom-of-the-hill', d: '2026-12-12', a: ['Band One', 'Bänd <Two>'], v: 'Bottom of the Hill',
  city: 'San Francisco', p: '20', links: { ticket: 'https://www.ticketweb.com/event/123' },
};
const tm = { startMins: 20 * 60, endMins: 23 * 60, doorsMins: 19 * 60 + 30, showMins: 20 * 60, hasTime: true };
const b64json = s => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));
const b64 = o => Buffer.from(JSON.stringify(o), 'utf8').toString('base64url');

test('share link: Worker /s/<id> with the preview text in d', () => {
  const c = loadClient();
  const u = new URL(c.shareUrl(ev, tm, BASE));
  assert.equal(u.origin + u.pathname, BASE + '/s/riotlist-2026-12-12-bottom-of-the-hill');
  const p = b64json(u.searchParams.get('d'));
  assert.equal(p.t, 'Band One · Bänd <Two>');
  assert.equal(p.v, 'Bottom of the Hill');
  assert.equal(p.d, '2026-12-12');
  assert.equal(p.w, 'Sat, Dec 12 · doors 7:30pm · show 8pm');
  assert.equal(p.c, 'San Francisco · $20');
  assert.equal(p.k, 'https://www.ticketweb.com/event/123');
  assert.equal(c.shareText(ev, tm), 'Band One · Bänd <Two> @ Bottom of the Hill, Sat, Dec 12 · doors 7:30pm · show 8pm');
});

test('no time listed: date only; free and sold out noted', () => {
  const c = loadClient();
  assert.equal(c.shareWhen({ d: '2027-01-01' }, { hasTime: false }), 'Fri, Jan 1');
  const p = c.sharePayload({ id: 'x', d: '2027-01-01', v: 'Venue', p: '0', so: true }, { hasTime: false });
  assert.equal(p.t, 'Venue');
  assert.equal(p.c, 'Free · SOLD OUT');
  assert.equal(p.k, undefined);
});

test('local-only adds and odd ids get no share button', () => {
  const c = loadClient();
  assert.ok(c.canShareEvent(ev));
  assert.ok(!c.canShareEvent({ ...ev, _localAdd: true }));
  assert.ok(!c.canShareEvent({ ...ev, id: 'has space' }));
  assert.ok(!c.canShareEvent({ d: '2026-12-12' }));
});

test('?show=<id> is read and validated', () => {
  const c = loadClient();
  assert.equal(c.readSharedId('?show=riotlist-2026-12-12-x'), 'riotlist-2026-12-12-x');
  assert.equal(c.readSharedId('?foo=1&show=a%40b'), 'a@b');
  assert.equal(c.readSharedId('?show=<script>'), null);
  assert.equal(c.readSharedId(''), null);
});

test('a retired duplicate id finds the show it was merged into', () => {
  const c = loadClient();
  const kept = { id: 'riotlist-2026-12-12-warfield', aka: ['tm-2026-12-12-the-warfield'] };
  const other = { id: 'tm-2026-12-13-x' };
  assert.equal(c.findSharedEvent([other, kept], 'riotlist-2026-12-12-warfield'), kept);
  assert.equal(c.findSharedEvent([other, kept], 'tm-2026-12-12-the-warfield'), kept);
  assert.equal(c.findSharedEvent([other, kept], 'gone'), null);
  // A live id wins over another show's aka entry.
  const live = { id: 'dup' }, merged = { id: 'y', aka: ['dup'] };
  assert.equal(c.findSharedEvent([merged, live], 'dup'), live);
});

async function fetchShare(pathAndQuery, method) {
  const { default: worker } = await import(WORKER);
  return worker.fetch(new Request(BASE + pathAndQuery, { method: method || 'GET' }), {}, { waitUntil() {} });
}

test('Worker preview: OG tags, redirect to the app, escaped text, strict CSP', async () => {
  const d = b64({ t: 'Band <script>alert(1)</script>', v: 'Bottom of the Hill', d: '2099-01-01', w: 'Thu, Jan 1 · 8pm', c: 'San Francisco · $20', k: 'https://www.ticketmaster.com/e/1' });
  const r = await fetchShare('/s/riotlist-2099-01-01-x?d=' + d);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('Content-Type'), /^text\/html/);
  const csp = r.headers.get('Content-Security-Policy');
  const nonce = csp.match(/'nonce-([^']+)'/)[1];
  assert.match(csp, /default-src 'none'/);
  const html = await r.text();
  assert.ok(!html.includes('<script>alert'), 'payload text is escaped');
  assert.match(html, /<meta property="og:title" content="Band &lt;script&gt;alert\(1\)&lt;\/script&gt; @ Bottom of the Hill">/);
  assert.match(html, /<meta property="og:description" content="Thu, Jan 1 · 8pm · Bottom of the Hill · San Francisco · \$20">/);
  assert.ok(html.includes(`<script nonce="${nonce}">location.replace("${APP}?show=riotlist-2099-01-01-x");</script>`));
  assert.ok(html.includes('href="https://www.ticketmaster.com/e/1"'));
  assert.equal((html.match(/<script/g) || []).length, 1);
});

test('Worker preview: unknown ticket hosts and non-https links are dropped', async () => {
  for (const k of ['https://evil.example/login', 'http://www.ticketmaster.com/e/1', 'javascript:alert(1)', 'https://ticketmaster.com.evil.example/']) {
    const r = await fetchShare('/s/abc?d=' + b64({ t: 'T', d: '2099-01-01', k }));
    const html = await r.text();
    assert.ok(!html.includes('Tickets / info'), k);
    assert.ok(!html.includes('evil.example') && !html.includes('javascript:'), k);
  }
});

test('Worker preview: past show stays on the page with its ticket link, no redirect', async () => {
  const r = await fetchShare('/s/old-show?d=' + b64({ t: 'Old Band', d: '2020-01-01', k: 'https://dice.fm/event/x' }));
  const html = await r.text();
  assert.ok(!html.includes('<script'));
  assert.match(html, /already happened/);
  assert.ok(html.includes(`href="${APP}"`));
  assert.ok(html.includes('href="https://dice.fm/event/x"'));
});

test('Worker preview: missing or garbage payload still forwards; bad ids 404', async () => {
  const r = await fetchShare('/s/abc?d=%%%');
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /og:title" content="A show on Bay Shows"/);
  assert.ok(html.includes(`location.replace("${APP}?show=abc")`));
  assert.equal((await fetchShare('/s/' + encodeURIComponent('a b<'))).status, 404);
  assert.equal((await fetchShare('/s/abc', 'POST')).status, 405);
  const head = await fetchShare('/s/abc', 'HEAD');
  assert.equal(head.status, 200);
});

test('Worker preview: brand card as og:image (large card), same image as the app page', async () => {
  const html = await (await fetchShare('/s/abc?d=' + b64({ t: 'T', d: '2099-01-01' }))).text();
  const img = APP + 'og-card.png?v=1';
  assert.ok(html.includes(`<meta property="og:image" content="${img}">`));
  assert.ok(html.includes('<meta property="og:image:width" content="1200">'));
  assert.ok(html.includes('<meta property="og:image:height" content="630">'));
  assert.ok(html.includes('<meta name="twitter:card" content="summary_large_image">'));
  assert.ok(html.includes(`<meta name="twitter:image" content="${img}">`));
  // The app's own page points at the same card, and the file is committed.
  const index = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(index.includes(`<meta property="og:image" content="${img}">`));
  const png = fs.readFileSync(path.join(ROOT, 'og-card.png'));
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
  assert.ok(png.length < 300 * 1024, 'keep the card small: previews fetch it on every share');
});

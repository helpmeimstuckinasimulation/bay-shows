'use strict';
// Add to calendar (index.html v19.8): the ICS builder and Google link are taken
// from index.html itself (ICS_BEGIN / ICS_END); the Worker's /ics echo is
// exercised through its fetch handler.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..', '..');
const WORKER = pathToFileURL(path.join(ROOT, 'bay-shows-auth-worker.js')).href;
const BASE = 'https://bay-shows-auth.dranahan.workers.dev';

function loadClient() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const m = html.match(/\/\/ ICS_BEGIN[\s\S]*?\/\/ ICS_END/);
  assert.ok(m, 'index.html is missing the ICS_BEGIN/END block');
  const ctx = { URLSearchParams, TextEncoder, btoa };
  vm.createContext(ctx);
  vm.runInContext(m[0] + '\n;globalThis.__c = { buildIcs, subEvent, gcalUrl, calRange, icsFileName, icsFold, b64url };', ctx);
  return ctx.__c;
}

const NOW = Date.parse('2026-12-06T22:00:00Z');
const ev = {
  id: 'riotlist-abc123', d: '2026-12-12', a: ['Band One', 'Bänd; Two, Inc'], v: 'Bottom of the Hill',
  addr: '1233 17th St', city: 'San Francisco', state: 'CA', p: '20', age: 'all',
  links: { ticket: 'https://example.com/t?id=1&x=2' },
};
const tm = { startMins: 20 * 60, endMins: 23 * 60 + 30, doorsMins: 19 * 60 + 30, showMins: 20 * 60, hasTime: true, endExplicit: false };
const unfold = s => s.replace(/\r\n /g, '');

test('timed show: LA wall-clock times with VTIMEZONE, escaped text, ticket URL', () => {
  const c = loadClient();
  const ics = c.buildIcs(ev, tm, NOW);
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n'));
  assert.ok(!/[^\r]\n/.test(ics), 'CRLF line endings only');
  const u = unfold(ics);
  assert.match(u, /\r\nDTSTART;TZID=America\/Los_Angeles:20261212T200000\r\n/);
  assert.match(u, /\r\nDTEND;TZID=America\/Los_Angeles:20261212T233000\r\n/);
  assert.match(u, /\r\nTZID:America\/Los_Angeles\r\n/);
  assert.match(u, /\r\nSUMMARY:Band One · Bänd\; Two\\, Inc @ Bottom of the Hill\r\n/);
  assert.match(u, /\r\nLOCATION:Bottom of the Hill\\, 1233 17th St\\, San Francisco\\, CA\r\n/);
  assert.match(u, /\r\nURL:https:\/\/example.com\/t\?id=1&x=2\r\n/);
  assert.match(u, /DESCRIPTION:.*Doors 7:30pm · Show 8pm\\n\(End time is an estimate.\)\\n\$20 · All ages\\nhttps/);
  assert.match(u, /\r\nUID:riotlist-abc123@add.bay-shows\r\n/);
  assert.match(u, /\r\nDTSTAMP:20261206T220000Z\r\n/);
});

test('one-show file never shares a UID with the starred calendar, and keeps its own', () => {
  const c = loadClient();
  const uid = ics => unfold(ics).match(/UID:(.*?)(?:\r\n|$)/)[1];
  const starred = uid(c.subEvent(ev, tm, NOW).v);
  assert.equal(starred, 'riotlist-abc123@bay-shows');
  assert.notEqual(uid(c.buildIcs(ev, tm, NOW)), starred);
  assert.equal(uid(c.buildIcs(ev, tm, NOW)), uid(c.buildIcs(ev, tm, NOW + 60000)));
});

test('late show rolls its end past midnight into the next day', () => {
  const c = loadClient();
  const r = c.calRange({ d: '2026-12-31' }, { startMins: 22 * 60, endMins: 26 * 60, hasTime: true });
  assert.equal(r.start, '20261231T220000');
  assert.equal(r.end, '20270101T020000');
});

test('no listed time: all-day event, no VTIMEZONE', () => {
  const c = loadClient();
  const ics = c.buildIcs({ d: '2026-12-12', v: 'Venue' }, { startMins: 1140, endMins: 1380, hasTime: false }, NOW);
  assert.match(ics, /\r\nDTSTART;VALUE=DATE:20261212\r\nDTEND;VALUE=DATE:20261213\r\n/);
  assert.doesNotMatch(ics, /VTIMEZONE/);
  assert.match(ics, /\r\nSUMMARY:Venue\r\n/);
});

test('lines fold at 75 octets without splitting UTF-8 characters', () => {
  const c = loadClient();
  const long = 'DESCRIPTION:' + 'é'.repeat(100);
  const folded = c.icsFold(long);
  for (const l of folded.split('\r\n')) assert.ok(Buffer.byteLength(l) <= 75, l);
  assert.equal(folded.replace(/\r\n /g, ''), long);
});

test('Google link carries times, zone, location', () => {
  const c = loadClient();
  const u = new URL(c.gcalUrl(ev, tm));
  assert.equal(u.searchParams.get('dates'), '20261212T200000/20261212T233000');
  assert.equal(u.searchParams.get('ctz'), 'America/Los_Angeles');
  assert.equal(u.searchParams.get('location'), 'Bottom of the Hill, 1233 17th St, San Francisco, CA');
  const allDay = new URL(c.gcalUrl({ d: '2026-12-12', v: 'X' }, { hasTime: false }));
  assert.equal(allDay.searchParams.get('dates'), '20261212/20261213');
  assert.equal(allDay.searchParams.get('ctz'), null);
});

test('filename is safe', () => {
  const c = loadClient();
  assert.equal(c.icsFileName(ev), 'Band-One-B-nd-Two-Inc-Bottom-of-the-Hill-20261212.ics');
});

test('Worker /ics: round-trips the app-built calendar as text/calendar', async () => {
  const c = loadClient();
  const { default: worker } = await import(WORKER);
  const ics = c.buildIcs(ev, tm, NOW);
  const r = await worker.fetch(new Request(`${BASE}/ics?f=${encodeURIComponent(c.icsFileName(ev))}&d=${c.b64url(ics)}`), {}, {});
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Content-Type'), 'text/calendar; charset=utf-8');
  assert.equal(r.headers.get('Content-Disposition'), 'attachment; filename="Band-One-B-nd-Two-Inc-Bottom-of-the-Hill-20261212.ics"');
  assert.equal(r.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(await r.text(), ics);
  const allDay = c.buildIcs({ d: '2026-12-12', v: 'V' }, { hasTime: false }, NOW);
  assert.equal((await worker.fetch(new Request(`${BASE}/ics?d=${c.b64url(allDay)}`), {}, {})).status, 200);
});

test('Worker /ics: refuses anything that is not one small VEVENT calendar', async () => {
  const c = loadClient();
  const { default: worker } = await import(WORKER);
  const get = async (text, raw) => (await worker.fetch(new Request(`${BASE}/ics?d=${raw !== undefined ? raw : c.b64url(text)}`), {}, {})).status;
  assert.equal(await get(null, ''), 400);
  assert.equal(await get(null, 'not+base64/'), 400);
  assert.equal(await get('<html><script>alert(1)</script></html>'), 400);
  const ok = c.buildIcs(ev, tm, NOW);
  assert.equal(await get(ok.replace('BEGIN:VEVENT', 'BEGIN:VALARM')), 400);
  assert.equal(await get(ok.replace('END:VCALENDAR', 'ATTACH:https://evil.example/x\r\nEND:VCALENDAR')), 400);
  assert.equal(await get(ok.replace('END:VCALENDAR', 'BEGIN:VEVENT\r\nEND:VEVENT\r\nEND:VCALENDAR')), 400);
  assert.equal(await get(ok.replace('DESCRIPTION:', 'DESCRIPTION:' + 'x'.repeat(9000))), 400);
  const r = await worker.fetch(new Request(`${BASE}/ics?d=${c.b64url(ok)}`, { method: 'POST', body: 'x' }), {}, {});
  assert.equal(r.status, 405);
});

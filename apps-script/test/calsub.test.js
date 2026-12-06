'use strict';
// Starred shows calendar (index.html v19.9): the app's subEvent builder (from the
// ICS_BEGIN / ICS_END block) against the Worker's POST /cal and GET /cal/<token>.ics,
// on an in-memory KV.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..', '..');
const WORKER = pathToFileURL(path.join(ROOT, 'bay-shows-auth-worker.js')).href;
const BASE = 'https://bay-shows-auth.dranahan.workers.dev';
const ORIGIN = 'https://helpmeimstuckinasimulation.github.io';

function loadClient() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const m = html.match(/\/\/ ICS_BEGIN[\s\S]*?\/\/ ICS_END/);
  assert.ok(m);
  const ctx = { URLSearchParams, TextEncoder, btoa, Math };
  vm.createContext(ctx);
  vm.runInContext(m[0] + '\n;globalThis.__c = { buildIcs, subEvent, starredSubEvents, calSig };', ctx);
  return ctx.__c;
}

function fakeKV() {
  const m = new Map();
  return {
    m,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) { m.set(k, v); },
    async delete(k) { m.delete(k); },
  };
}

const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const newSession = () => crypto.randomBytes(32).toString('base64url');

async function setup() {
  const { default: worker } = await import(WORKER);
  const kv = fakeKV();
  const env = { BAY_SHOWS_KV: kv };
  const session = newSession();
  await kv.put('sess:' + sha(session), JSON.stringify({ sub: 'user-1', created: 1 }));
  const post = async (body, opts = {}) => {
    const r = await worker.fetch(new Request(BASE + '/cal', {
      method: 'POST',
      headers: { Origin: opts.origin || ORIGIN, Authorization: 'Bearer ' + (opts.session || session), 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }), env, {});
    return { status: r.status, body: await r.json() };
  };
  const get = async url => worker.fetch(new Request(url), env, {});
  return { worker, kv, env, session, post, get };
}

const tmTimed = { startMins: 20 * 60, endMins: 23 * 60, doorsMins: 19 * 60, showMins: 20 * 60, hasTime: true, endExplicit: true };
const timings = e => (e.notime ? { hasTime: false } : tmTimed);
const future = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const shows = () => [
  { id: 'riotlist-a', d: future(5), a: ['Band A'], v: 'Bottom of the Hill', links: { ticket: 'https://example.com/a' } },
  { id: 'riotlist-b', d: future(9), a: ['Band B'], v: 'The Chapel', notime: true },
  { id: 'riotlist-c', d: future(2), a: ['Band C'], v: 'Rickshaw Stop', _cancelled: true },
  { id: 'riotlist-x', d: future(3), a: ['Not starred'], v: 'Somewhere' },
];
const starred = new Set(['riotlist-a', 'riotlist-b', 'riotlist-c']);

test('client: only starred shows, sorted by date, VEVENT without DTSTAMP, cancelled marked', () => {
  const c = loadClient();
  const evs = c.starredSubEvents(shows(), e => starred.has(e.id), timings);
  assert.deepEqual([...evs.map(e => e.u)], ['riotlist-c@bay-shows', 'riotlist-a@bay-shows', 'riotlist-b@bay-shows']);
  for (const e of evs) {
    assert.ok(e.v.startsWith('BEGIN:VEVENT\r\n') && e.v.endsWith('\r\nEND:VEVENT'));
    assert.doesNotMatch(e.v, /DTSTAMP/);
  }
  assert.match(evs[0].v, /SUMMARY:CANCELLED: Band C @ Rickshaw Stop\r\nSTATUS:CANCELLED/);
  assert.match(evs[2].v, /DTSTART;VALUE=DATE:/);
  // Deterministic: same input, same signature.
  const again = c.starredSubEvents(shows(), e => starred.has(e.id), timings);
  assert.equal(c.calSig(JSON.stringify(evs)), c.calSig(JSON.stringify(again)));
  // The single-show .ics still carries DTSTAMP.
  assert.match(c.buildIcs(shows()[0], tmTimed, Date.parse('2026-12-06T22:00:00Z')), /\r\nDTSTAMP:20261206T220000Z\r\n/);
});

test('/cal: push before enable is a no-op; enable returns a secret link that serves the calendar', async () => {
  const c = loadClient();
  const { post, get } = await setup();
  const evs = c.starredSubEvents(shows(), e => starred.has(e.id), timings);

  assert.deepEqual((await post({ action: 'push', events: evs })).body, { enabled: false });
  assert.deepEqual((await post({ action: 'status' })).body, { enabled: false });

  const en = await post({ action: 'enable', events: evs });
  assert.equal(en.status, 200);
  assert.equal(en.body.enabled, true);
  assert.equal(en.body.count, 3);
  assert.match(en.body.url, /^https:\/\/bay-shows-auth\.dranahan\.workers\.dev\/cal\/[A-Za-z0-9_-]{43}\.ics$/);

  const r = await get(en.body.url);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Content-Type'), 'text/calendar; charset=utf-8');
  const ics = await r.text();
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n'));
  assert.ok(!/[^\r]\n/.test(ics), 'CRLF only');
  assert.match(ics, /X-WR-CALNAME:Bay Shows ★/);
  assert.match(ics, /REFRESH-INTERVAL;VALUE=DURATION:PT1H/);
  assert.equal((ics.match(/BEGIN:VEVENT\r\nDTSTAMP:\d{8}T\d{6}Z\r\n/g) || []).length, 3);
  assert.match(ics, /TZID:America\/Los_Angeles/);

  // Enabling again keeps the same link.
  assert.equal((await post({ action: 'enable' })).body.url, en.body.url);
});

test('/cal: unstarring a future show drops it; past shows a push leaves out are kept', async () => {
  const c = loadClient();
  const { post, get, kv } = await setup();
  const evs = c.starredSubEvents(shows(), e => starred.has(e.id), timings);
  const { body: en } = await post({ action: 'enable', events: evs });
  // Seed a past show directly (the feed would no longer carry it).
  const cal = JSON.parse(await kv.get('cal:user-1'));
  const past = c.subEvent({ id: 'riotlist-old', d: future(-20), a: ['Old Band'], v: 'Gilman' }, tmTimed);
  cal.events.unshift(past);
  await kv.put('cal:user-1', JSON.stringify(cal));

  const fewer = evs.filter(e => e.u !== 'riotlist-a@bay-shows');
  const p = await post({ action: 'push', events: fewer });
  assert.equal(p.body.count, 3);   // c, b, plus the past show
  const ics = await (await get(en.url)).text();
  assert.match(ics, /Old Band @ Gilman/);
  assert.doesNotMatch(ics, /Band A @/);
});

test('/cal: rotate kills the old link; disable kills the new one', async () => {
  const c = loadClient();
  const { post, get } = await setup();
  const evs = c.starredSubEvents(shows(), e => starred.has(e.id), timings);
  const first = (await post({ action: 'enable', events: evs })).body.url;
  const second = (await post({ action: 'rotate' })).body.url;
  assert.notEqual(first, second);
  assert.equal((await get(first)).status, 404);
  assert.equal((await get(second)).status, 200);
  assert.deepEqual((await post({ action: 'disable' })).body, { enabled: false });
  assert.equal((await get(second)).status, 404);
  assert.deepEqual((await post({ action: 'push', events: evs })).body, { enabled: false });
});

test('/cal: needs a session and the app origin; refuses bad events', async () => {
  const c = loadClient();
  const { post, get } = await setup();
  assert.equal((await post({ action: 'status' }, { session: newSession() })).status, 401);
  assert.equal((await post({ action: 'status' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await post('not json')).status, 400);
  assert.equal((await post({ action: 'nope' })).status, 400);
  const ok = c.subEvent(shows()[0], tmTimed);
  const bad = [
    { ...ok, v: ok.v.replace('END:VEVENT', 'BEGIN:VALARM\r\nEND:VALARM\r\nEND:VEVENT') },
    { ...ok, v: ok.v.replace('END:VEVENT', 'ATTACH:https://evil.example/x\r\nEND:VEVENT') },
    { ...ok, v: ok.v.replace('END:VEVENT', 'END:VEVENT\r\nBEGIN:VEVENT\r\nUID:x\r\nEND:VEVENT') },
    { ...ok, v: ok.v + '\r\nEND:VCALENDAR' },
    { ...ok, u: 'other@bay-shows' },
    { ...ok, d: 'tomorrow' },
    { ...ok, v: ok.v.replace(/\r\n/g, '\n') },
    { ...ok, v: ok.v.replace('DESCRIPTION:', 'DESCRIPTION:' + 'x'.repeat(9000)) },
  ];
  for (const b of bad) assert.equal((await post({ action: 'enable', events: [b] })).status, 400, JSON.stringify(b).slice(0, 120));
  assert.equal((await post({ action: 'enable', events: Array(401).fill(ok) })).status, 400);
  assert.equal((await get(BASE + '/cal/short.ics')).status, 404);
  assert.equal((await get(BASE + '/cal/' + 'A'.repeat(43) + '.ics')).status, 404);
});

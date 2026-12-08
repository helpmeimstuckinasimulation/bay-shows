'use strict';
// Apps Script v2.48: the digest leaves out shows already sent as their own push
// alert. Push.js logs what reached a device (PUSH_SENT_LOG, by change stamp);
// Digest.js trims by the same stamps; the build pushes before the digest.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { loadScript, plain } = require('./harness');

const SECRET = crypto.randomBytes(24).toString('base64url');
const follows = { 'a:alpha band': { s: 'f', t: 1, n: 'Alpha Band' }, 'v:dive bar': { s: 'f', t: 1, n: 'Dive Bar' } };
const NEW = '2026-12-07T09:00:00.000Z', OLD = '2026-12-01T09:00:00.000Z', LATER = '2026-12-07T12:00:00.000Z';
const ev = (id, d, a, v, extra) => Object.assign({ id, d, a, v, fs: OLD }, extra || {});
const events = [
  ev('e1', '2026-12-20', ['Alpha Band'], 'Chapel', { fs: NEW }),                          // pushed new show
  ev('e2', '2026-12-21', ['Someone'], 'Dive Bar', { fs: NEW }),                           // venue only: never pushed
  ev('t1', '2026-12-22', ['Nobody'], 'Bar', { so: true, sot: NEW }),                      // starred, sold out: pushed
  ev('t2', '2026-12-23', ['Alpha Band'], 'Bar', { p: '$40', pp: '$30', pt: NEW }),         // price UP: never pushed
];
const starred = { t1: 1 };

function ctxFor(props, codes, bodies) {
  const ctx = loadScript({ scriptProperties: Object.assign({ FEED_PUSH_SECRET: SECRET, PUSH_OWNER_SUB: '1', PUSH_ALERTS: JSON.stringify({ at: '2026-12-05T00:00:00.000Z' }), FOLLOW_DIGEST: JSON.stringify({ at: '2026-12-05T00:00:00.000Z', day: '2026-12-06' }) }, props) });
  const pushed = [], mailed = [];
  ctx.readFollowsFile_ = () => follows;
  ctx.readStarredIds_ = () => starred;
  ctx.readPushPrefs_ = () => ctx.pushPrefsResolve(null);
  ctx.followDigestToday_ = () => '2026-12-07';
  ctx.pushHourPT_ = () => 12;
  ctx.buildHealthRecipient_ = () => 'owner@example.com';
  ctx.MailApp = { sendEmail: o => mailed.push(o) };
  ctx.UrlFetchApp = { fetchAll: reqs => reqs.map(r => {
    pushed.push(JSON.parse(r.payload).message.tag);
    const code = codes ? codes.shift() : 200, body = bodies ? bodies.shift() : '{"devices":1,"sent":1}';
    return { getResponseCode: () => code, getContentText: () => body };
  }) };
  const P = ctx.PropertiesService.getScriptProperties();
  const build = (evs, iso) => { ctx.sendPushAlertsAfterBuild_(evs, Date.parse(iso)); ctx.sendFollowDigestAfterBuild_(evs, Date.parse(iso)); };
  return { ctx, pushed, mailed, P, build, log: () => JSON.parse(P.getProperty('PUSH_SENT_LOG') || '{}') };
}

test('the build pushes before it mails the digest', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'Code.js'), 'utf8');
  const a = code.indexOf('sendPushAlertsAfterBuild_(future'), b = code.indexOf('sendFollowDigestAfterBuild_(future');
  assert.ok(a > 0 && b > 0 && a < b);
});

test('entries: one per single alert, none for a summary', () => {
  const ctx = loadScript();
  const p = [{ e: events[0] }];
  const t = [{ e: Object.assign({}, events[2], { pt: LATER }), changes: [{ k: 'so' }, { k: 'price' }] }];
  assert.deepEqual(plain(ctx.pushSentEntries_(p, t)), [
    [{ id: 'e1', d: '2026-12-20', new: NEW }],
    [{ id: 't1', d: '2026-12-22', so: NEW, price: LATER }],
  ]);
  const four = [0, 1, 2, 3].map(i => ({ e: ev('x' + i, '2026-12-20', ['A'], 'V', { fs: NEW }) }));
  assert.deepEqual(plain(ctx.pushSentEntries_(four, [])), [[]]);
  assert.deepEqual(plain(ctx.pushSentEntries_([], [])), []);
});

test('log: merges per show, drops past shows, caps by soonest date', () => {
  const ctx = loadScript();
  const log = ctx.pushSentLogAdd_({ old: { d: '2026-12-01', new: OLD }, e1: { d: '2026-12-20', new: NEW } },
    [{ id: 'e1', d: '2026-12-20', so: NEW }, { id: 'p', d: '2026-12-02', new: NEW }], '2026-12-07');
  assert.deepEqual(plain(log), { e1: { d: '2026-12-20', new: NEW, so: NEW } });
  const many = [];
  for (let i = 0; i < 160; i++) many.push({ id: 'm' + i, d: '2027-0' + (1 + (i % 9)) + '-01', new: NEW });
  const capped = ctx.pushSentLogAdd_({}, many, '2026-12-07');
  const kept = Object.keys(capped), dropped = many.filter(x => !capped[x.id]);
  assert.ok(kept.length <= 150 && dropped.length >= 10);
  assert.ok(Math.max(...kept.map(id => Date.parse(capped[id].d))) <= Math.min(...dropped.map(x => Date.parse(x.d))));   // soonest kept
  // Long ids and every stamp: trimmed (latest shows first) to fit a Script Property.
  const big = [];
  for (let i = 0; i < 150; i++) big.push({ id: 'some-long-source-event-id-' + String(i).padStart(3, '0'), d: '2027-01-' + String(1 + (i % 28)).padStart(2, '0'), new: NEW, so: NEW, ra: NEW, price: NEW });
  const fit = ctx.pushSentLogAdd_({}, big, '2026-12-07');
  assert.ok(JSON.stringify(fit).length <= 8000);
  assert.ok(Object.keys(fit).length > 20);
  assert.ok(fit['some-long-source-event-id-000']);
});

test('digest leaves out what was pushed; keeps venue-only shows and price rises; notes the rest', () => {
  const h = ctxFor({});
  h.build(events, '2026-12-07T18:00:00Z');
  assert.deepEqual(h.pushed, ['show-e1', 'tix-t1']);
  assert.deepEqual(Object.keys(h.log()).sort(), ['e1', 't1']);
  assert.equal(h.mailed.length, 1);
  const body = h.mailed[0].body;
  assert.match(h.mailed[0].subject, /1 new show, 1 ticket change/);
  assert.match(body, /Someone @ Dive Bar/);
  assert.match(body, /PRICE UP/);
  assert.doesNotMatch(body, /Alpha Band @ Chapel/);
  assert.match(body, /Already sent as push alerts: Alpha Band \(Dec 20, new show\); Nobody \(Dec 22, sold out\)\./);
  assert.match(h.mailed[0].htmlBody, /Already sent as push alerts/);
});

test('nothing left after trimming = no email, cutoff still advances', () => {
  const h = ctxFor({});
  h.build([events[0], events[2]], '2026-12-07T18:00:00Z');
  assert.equal(h.pushed.length, 2);
  assert.equal(h.mailed.length, 0);
  assert.equal(JSON.parse(h.P.getProperty('FOLLOW_DIGEST')).day, '2026-12-07');
});

test('not trimmed: no device reached, failed send, quiet hours, kind off, summary, later change, KEEP_PUSHED', () => {
  const listed = h => (h.mailed[0] ? h.mailed[0].body : '');
  // Worker had no devices.
  let h = ctxFor({}, null, ['{"devices":0,"sent":0}', '{"devices":0,"sent":0}']);
  h.build(events, '2026-12-07T18:00:00Z');
  assert.match(listed(h), /Alpha Band @ Chapel/); assert.match(listed(h), /SOLD OUT/);
  // Push service error on one alert only: the other is still trimmed.
  h = ctxFor({}, [200, 500], ['{"sent":1}', '{"error":"x"}']);
  h.build(events, '2026-12-07T18:00:00Z');
  assert.doesNotMatch(listed(h), /Alpha Band @ Chapel/); assert.match(listed(h), /SOLD OUT/);
  // Quiet hours: held, so the email has it.
  h = ctxFor({});
  h.ctx.pushHourPT_ = () => 23;
  h.build(events, '2026-12-07T18:00:00Z');
  assert.equal(h.pushed.length, 0); assert.match(listed(h), /Alpha Band @ Chapel/);
  // Sold-out alerts turned off in the app.
  h = ctxFor({});
  h.ctx.readPushPrefs_ = () => Object.assign(h.ctx.pushPrefsResolve(null), { so: false });
  h.build(events, '2026-12-07T18:00:00Z');
  assert.match(listed(h), /SOLD OUT/); assert.doesNotMatch(listed(h), /Alpha Band @ Chapel/);
  // Four new shows = one summary alert: all stay in the email.
  const four = [0, 1, 2, 3].map(i => ev('x' + i, '2026-12-2' + i, ['Alpha Band'], 'Hall ' + i, { fs: NEW }));
  h = ctxFor({});
  h.build(four, '2026-12-07T18:00:00Z');
  assert.deepEqual(h.pushed, ['follow-batch']); assert.match(h.mailed[0].subject, /4 new shows/);
  // A later change on an alerted show is new news.
  h = ctxFor({ PUSH_SENT_LOG: JSON.stringify({ t1: { d: '2026-12-22', so: '2026-12-06T09:00:00.000Z' } }) });
  h.ctx.sendFollowDigestAfterBuild_([events[2]], Date.parse('2026-12-07T18:00:00Z'));
  assert.match(listed(h), /SOLD OUT/);
  // Opt out.
  h = ctxFor({ FOLLOW_DIGEST_KEEP_PUSHED: '1' });
  h.build(events, '2026-12-07T18:00:00Z');
  assert.match(listed(h), /Alpha Band @ Chapel/); assert.doesNotMatch(listed(h), /Already sent/);
});

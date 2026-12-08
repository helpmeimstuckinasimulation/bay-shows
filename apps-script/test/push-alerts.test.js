'use strict';
// Push alerts (Push.js, Code.js v2.45): what is picked, the alert text, quiet
// hours, the cutoff plan, and the after-build hook with stubbed Drive/fetch.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { loadScript, plain } = require('./harness');
// Random per run: a literal here trips the repo's gitleaks check.
const SECRET = crypto.randomBytes(24).toString('base64url');

const follows = {
  'a:alpha band': { s: 'f', t: 1, n: 'Alpha Band' },
  'v:dive bar': { s: 'f', t: 1, n: 'Dive Bar' },
  'a:beta band': { s: 'm', t: 1, n: 'Beta Band' },
};
const ev = (id, d, a, v, fsIso, extra) => Object.assign({ id, d, a, v, fs: fsIso }, extra || {});
const NEW = '2026-12-07T09:00:00.000Z', OLD = '2026-12-01T09:00:00.000Z';
const events = [
  ev('e1', '2026-12-20', ['Alpha Band', 'Gamma'], 'The Chapel', NEW, { t_show: '8pm', p: '$25' }),
  ev('e2', '2026-12-21', ['Someone'], 'Dive Bar', NEW),                     // venue only: digest, not push
  ev('e3', '2026-12-22', ['Alpha Band'], 'Elsewhere', OLD),                  // seen before cutoff
  ev('e4', '2026-12-01', ['Alpha Band'], 'Past', NEW),                       // past
  ev('e5', '2026-12-23', ['Beta Band'], 'X', NEW),                           // muted
  ev('e6', '2026-12-24', ['Alpha Band'], 'Weekly', NEW, { rec: true }),      // recurring
];
const SINCE = Date.parse('2026-12-05T00:00:00Z');

test('picks only new upcoming shows with a followed artist', () => {
  const ctx = loadScript();
  const p = plain(ctx.pushPick_(events, follows, SINCE, '2026-12-07'));
  assert.deepEqual(p.map(x => [x.e.id, x.artists]), [['e1', ['Alpha Band']]]);
  assert.deepEqual(plain(ctx.pushPick_(events, {}, SINCE, '2026-12-07')), []);
  assert.deepEqual(plain(ctx.pushPick_(events, follows, null, '2026-12-07')).map(x => x.e.id), ['e1', 'e3']);
});

test('one alert per show up to 3, deep-linked; more becomes one summary', () => {
  const ctx = loadScript();
  const one = plain(ctx.pushMessages_(ctx.pushPick_(events, follows, SINCE, '2026-12-07')));
  assert.deepEqual(one, [{
    title: '♥ Alpha Band · new show',
    body: 'Sun Dec 20 · The Chapel · 8pm · $25\nwith Gamma',
    url: 'https://helpmeimstuckinasimulation.github.io/bay-shows/?show=e1',
    tag: 'show-e1',
  }]);
  const many = [];
  for (let i = 0; i < 8; i++) many.push(ev('m' + i, '2026-12-1' + i, ['Alpha Band'], 'V', NEW));
  const msgs = plain(ctx.pushMessages_(ctx.pushPick_(many, follows, SINCE, '2026-12-07')));
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].title, '♥ 8 new shows from artists you follow');
  assert.match(msgs[0].body, /^Alpha Band \(Dec 10\), .*, …$/);
  assert.equal(msgs[0].url, 'https://helpmeimstuckinasimulation.github.io/bay-shows/');
});

test('quiet hours', () => {
  const ctx = loadScript();
  assert.equal(ctx.pushQuiet_(null, 23), true);
  assert.equal(ctx.pushQuiet_(null, 7), true);
  assert.equal(ctx.pushQuiet_(null, 8), false);
  assert.equal(ctx.pushQuiet_(null, 21), false);
  assert.equal(ctx.pushQuiet_('off', 23), false);
  assert.equal(ctx.pushQuiet_('1-6', 3), true);
  assert.equal(ctx.pushQuiet_('1-6', 7), false);
});

test('plan: first run sets cutoff; quiet holds it; otherwise send and advance', () => {
  const ctx = loadScript();
  const iso = '2026-12-07T18:00:00.000Z';
  assert.deepEqual(plain(ctx.pushPlan_(null, iso, false)), { send: false, since: null, next: { at: iso } });
  const st = { at: '2026-12-07T10:00:00.000Z' };
  const q = ctx.pushPlan_(st, iso, true);
  assert.equal(q.send, false); assert.equal(q.next, st);
  assert.deepEqual(plain(ctx.pushPlan_(st, iso, false)), { send: true, since: Date.parse(st.at), next: { at: iso } });
});

function hookCtx(props, codes) {
  const ctx = loadScript({ scriptProperties: Object.assign({ FEED_PUSH_SECRET: ' ' + SECRET + ' ', PUSH_OWNER_SUB: '1234567890' }, props) });
  const sent = [];
  ctx.readFollowsFile_ = () => follows;
  ctx.followDigestToday_ = () => '2026-12-07';
  ctx.pushHourPT_ = () => 12;
  ctx.UrlFetchApp = { fetchAll: reqs => reqs.map(r => { sent.push(r); return { getResponseCode: () => (codes ? codes.shift() : 200), getContentText: () => '{}' }; }) };
  return { ctx, sent };
}

test('after build: sends, advances the cutoff, never throws', () => {
  const { ctx, sent } = hookCtx({ PUSH_ALERTS: JSON.stringify({ at: '2026-12-05T00:00:00.000Z' }) });
  ctx.sendPushAlertsAfterBuild_(events, Date.parse('2026-12-07T18:00:00Z'));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://bay-shows-auth.dranahan.workers.dev/push/send');
  assert.equal(sent[0].headers.Authorization, 'Bearer ' + SECRET);
  const body = JSON.parse(sent[0].payload);
  assert.equal(body.sub, '1234567890');
  assert.equal(body.message.tag, 'show-e1');
  assert.equal(JSON.parse(ctx.PropertiesService.getScriptProperties().getProperty('PUSH_ALERTS')).at, '2026-12-07T18:00:00.000Z');
  // The same build's shows aren't sent twice.
  sent.length = 0;
  ctx.sendPushAlertsAfterBuild_(events, Date.parse('2026-12-07T19:00:00Z'));
  assert.equal(sent.length, 0);
});

test('after build: a failed send keeps the cutoff so the next build retries', () => {
  const { ctx, sent } = hookCtx({ PUSH_ALERTS: JSON.stringify({ at: '2026-12-05T00:00:00.000Z' }) }, [500]);
  ctx.sendPushAlertsAfterBuild_(events, Date.parse('2026-12-07T18:00:00Z'));
  assert.equal(sent.length, 1);
  assert.equal(JSON.parse(ctx.PropertiesService.getScriptProperties().getProperty('PUSH_ALERTS')).at, '2026-12-05T00:00:00.000Z');
});

test('after build: first run, quiet hours, and off send nothing', () => {
  let h = hookCtx({});
  h.ctx.sendPushAlertsAfterBuild_(events, Date.parse('2026-12-07T18:00:00Z'));
  assert.equal(h.sent.length, 0);
  assert.ok(h.ctx.PropertiesService.getScriptProperties().getProperty('PUSH_ALERTS'));

  h = hookCtx({ PUSH_ALERTS: JSON.stringify({ at: '2026-12-05T00:00:00.000Z' }) });
  h.ctx.pushHourPT_ = () => 23;
  h.ctx.sendPushAlertsAfterBuild_(events, Date.parse('2026-12-08T07:00:00Z'));
  assert.equal(h.sent.length, 0);
  assert.equal(JSON.parse(h.ctx.PropertiesService.getScriptProperties().getProperty('PUSH_ALERTS')).at, '2026-12-05T00:00:00.000Z');

  h = hookCtx({ PUSH_ALERTS_OFF: '1', PUSH_ALERTS: JSON.stringify({ at: '2026-12-05T00:00:00.000Z' }) });
  h.ctx.sendPushAlertsAfterBuild_(events, Date.parse('2026-12-07T18:00:00Z'));
  assert.equal(h.sent.length, 0);

  h = hookCtx({ PUSH_ALERTS: JSON.stringify({ at: '2026-12-05T00:00:00.000Z' }) });
  h.ctx.readFollowsFile_ = () => { throw new Error('drive down'); };
  assert.doesNotThrow(() => h.ctx.sendPushAlertsAfterBuild_(events, Date.parse('2026-12-07T18:00:00Z')));
});

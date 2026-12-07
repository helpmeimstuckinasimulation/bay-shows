'use strict';
// Follow digest (Digest.js, Code.js v2.35): matching is a verbatim copy of
// index.html's FOLLOW block, picking/plan/mail are pure, and the after-build
// hook mails once per day with stubbed Drive/Mail.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadScript, plain } = require('./harness');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const digestSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'Digest.js'), 'utf8');

test('Digest.js matchers are identical to the app\'s (no drift)', () => {
  const app = html.match(/\/\/ FOLLOW_BEGIN[\s\S]*?\/\/ FOLLOW_END/)[0];
  const copy = digestSrc.match(/\/\/ FOLLOW_MATCH_BEGIN[\s\S]*?\/\/ FOLLOW_MATCH_END/)[0];
  const decls = copy.split('\n').filter(l => /^(const|function) /.test(l));
  assert.ok(decls.length >= 8);
  for (const d of decls) {
    const name = d.match(/^(?:const|function) (\w+)/)[1];
    const grab = src => {
      const i = src.indexOf(d);
      assert.ok(i >= 0, `index.html FOLLOW block lacks: ${d}`);
      if (d.trim().endsWith(';')) return d;
      const j = src.indexOf('\n}\n', i);
      return src.slice(i, j + 2);
    };
    assert.equal(grab(copy), grab(app), `${name} differs between Digest.js and index.html`);
  }
});

const NOW = '2026-12-07T10:00:00Z';
const follows = {
  'a:alpha band': { s: 'f', t: 1, n: 'Alpha Band' },
  'v:dive bar': { s: 'f', t: 1, n: 'Dive Bar' },
  'a:beta band': { s: 'm', t: 1, n: 'Beta Band' },
};
const ev = (id, d, a, v, fsIso, extra) => Object.assign({ id, d, a, v, fs: fsIso }, extra || {});
const events = [
  ev('e1', '2026-12-20', ['Alpha Band'], 'Somewhere', '2026-12-07T09:00:00Z', { t: '8pm', lk: 'https://t/1' }),
  ev('e2', '2026-12-10', ['Gamma'], 'Dive Bar', '2026-12-07T09:00:00Z'),
  ev('e3', '2026-12-11', ['Alpha Band'], 'X', '2026-12-01T09:00:00Z'),           // seen before the cutoff
  ev('e4', '2026-12-01', ['Alpha Band'], 'X', '2026-12-07T09:00:00Z'),           // past
  ev('e5', '2026-12-12', ['Beta Band'], 'X', '2026-12-07T09:00:00Z'),            // muted, not followed
  ev('e6', '2026-12-13', ['Alpha Band'], 'X', undefined),                        // no fs
  ev('e7', '2026-12-14', ['Alpha Band'], 'X', '2026-12-07T09:00:00Z', { rec: true }),
];

test('pick: followed, upcoming, first seen after the cutoff; sorted by date', () => {
  const c = loadScript({ now: NOW });
  const got = c.followDigestPick_(events, follows, Date.parse('2026-12-06T09:00:00Z'), '2026-12-07');
  assert.deepEqual(plain(got.map(p => [p.e.id, p.why])), [['e2', ['Dive Bar']], ['e1', ['Alpha Band']]]);
  const all = c.followDigestPick_(events, follows, null, '2026-12-07');
  assert.deepEqual(plain(all.map(p => p.e.id)), ['e2', 'e3', 'e6', 'e1']);
});

test('plan: first run only sets the cutoff; once per day; cutoff moves to this build', () => {
  const c = loadScript({ now: NOW });
  const b = '2026-12-07T09:00:00.000Z';
  assert.deepEqual(plain(c.followDigestPlan_(null, '2026-12-07', b)), { send: false, since: null, next: { at: b, day: '2026-12-07' } });
  const st = { at: '2026-12-06T09:00:00.000Z', day: '2026-12-06' };
  assert.deepEqual(plain(c.followDigestPlan_(st, '2026-12-07', b)), { send: true, since: Date.parse(st.at), next: { at: b, day: '2026-12-07' } });
  const done = { at: b, day: '2026-12-07' };
  assert.equal(c.followDigestPlan_(done, '2026-12-07', '2026-12-07T15:00:00.000Z').send, false);
});

test('mail: subject counts, grouped by day, escaped HTML, links', () => {
  const c = loadScript({ now: NOW });
  const picked = c.followDigestPick_(events, follows, Date.parse('2026-12-06T09:00:00Z'), '2026-12-07');
  picked[0].e.a = ['<script>'];
  const m = c.followDigestMail_(picked);
  assert.equal(m.subject, 'Bay Shows: 2 new shows from what you follow');
  assert.match(m.body, /Thu Dec 10[\s\S]*Sun Dec 20/);
  assert.match(m.body, /https:\/\/t\/1/);
  assert.ok(!m.htmlBody.includes('<script>') && m.htmlBody.includes('&lt;script&gt;'));
  assert.equal(c.followDigestMail_(picked.slice(1), { preview: true }).subject, 'Bay Shows (preview): 1 upcoming show from what you follow');
});

test('after-build hook: first run sets cutoff, next day mails once, same day stays quiet', () => {
  const props = {};
  const c = loadScript({ now: NOW, scriptProperties: props });
  const sent = [];
  let file = JSON.stringify(follows);
  c.DriveApp = { getFilesByName: () => { let done = false; return { hasNext: () => !done, next: () => { done = true; return { isTrashed: () => false, getLastUpdated: () => new Date(0), getBlob: () => ({ getDataAsString: () => file }) }; } }; } };
  c.MailApp = { sendEmail: o => sent.push(o) };
  c.Session = { getEffectiveUser: () => ({ getEmail: () => 'owner@example.com' }) };
  const P = c.PropertiesService.getScriptProperties();
  c.followDigestToday_ = () => '2026-12-06';
  c.sendFollowDigestAfterBuild_(events, Date.parse('2026-12-06T09:00:00Z'));
  assert.equal(sent.length, 0);
  assert.deepEqual(JSON.parse(P.getProperty('FOLLOW_DIGEST')), { at: '2026-12-06T09:00:00.000Z', day: '2026-12-06' });
  c.followDigestToday_ = () => '2026-12-07';
  c.sendFollowDigestAfterBuild_(events, Date.parse('2026-12-07T09:00:00Z'));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'owner@example.com');
  assert.match(sent[0].subject, /2 new shows/);
  c.sendFollowDigestAfterBuild_(events, Date.parse('2026-12-07T15:00:00Z'));
  assert.equal(sent.length, 1, 'once per day');
  P.setProperty('FOLLOW_DIGEST_OFF', '1');
  c.followDigestToday_ = () => '2026-12-08';
  c.sendFollowDigestAfterBuild_(events, Date.parse('2026-12-08T09:00:00Z'));
  assert.equal(sent.length, 1, 'off switch');
});

test('after-build hook never throws (Drive failure)', () => {
  const c = loadScript({ now: NOW });
  c.DriveApp = { getFilesByName: () => { throw new Error('boom'); } };
  assert.doesNotThrow(() => c.sendFollowDigestAfterBuild_(events, Date.now()));
});

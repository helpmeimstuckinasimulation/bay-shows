'use strict';
// Follow / not following (index.html v19.11): the FOLLOW block (name matching,
// per-name merge, calendar unstars) and syncFollowsWithDrive from DRIVE_IO
// against a fake Drive, with two devices.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const block = name => {
  const m = html.match(new RegExp(`// ${name}_BEGIN[\\s\\S]*?// ${name}_END`));
  assert.ok(m, `index.html is missing the ${name}_BEGIN/END block`);
  return m[0];
};
const EXPORTS = 'migrateVenueFollows, clearFollowKeys, followTokens, followNameKey, followKey, mergeFollowState, sameFollowState, setFollow, buildFollowIndex, followMatch, followCalUnstars';
function load() {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(block('FOLLOW') + `\n;globalThis.__f = { ${EXPORTS} };`, ctx);
  return ctx.__f;
}
const plain = o => JSON.parse(JSON.stringify(o));
const F = load();
const NOW = Date.UTC(2026, 11, 7);
const state = recs => Object.fromEntries(recs.map(([kind, name, s, t]) => [F.followKey(kind, name), { s, t, n: name }]));
const match = (e, st) => plain(F.followMatch(e, F.buildFollowIndex(st), new Map()));

test('name keys fold case, accents, punctuation, "&" and a leading "the"', () => {
  assert.equal(F.followNameKey('The Beths'), 'beths');
  assert.equal(F.followNameKey('Sigur Rós'), 'sigur ros');
  assert.equal(F.followNameKey('Mø'), 'mo');
  assert.equal(F.followNameKey('Simon & Garfunkel'), 'simon and garfunkel');
  assert.equal(F.followNameKey('  AC/DC '), 'ac dc');
  assert.equal(F.followNameKey('The The'), 'the');
  assert.equal(F.followNameKey('!!!'), '!!!');
  assert.equal(F.followKey('v', 'The Chapel'), F.followKey('v', 'chapel'));
});

test('artist: exact key, or whole words inside a billing for longer names', () => {
  const st = state([['a', 'DJ Baysik', 'f', 1], ['a', 'Julius Papp', 'f', 2], ['a', 'Low', 'f', 3]]);
  assert.deepEqual(match({ a: ['Get Busy w/DJ Baysik + Zmo + Cold SF'] }, st).fa, [true]);
  assert.deepEqual(match({ a: ['Spectrum Saturdays with Julius Papp & Friends'] }, st).fa, [true]);
  assert.deepEqual(match({ a: ['the low'] }, st).fa, [true], 'exact key works for short names');
  assert.deepEqual(match({ a: ['Low End Theory'] }, st).fa, [false], 'a short one-word name does not match inside titles');
  assert.deepEqual(match({ a: ['DJ Baysikk'] }, st).fa, [false], 'whole words only');
});

test('venue: exact key, or a listed venue that starts with the followed one', () => {
  const st = state([['v', 'Monarch', 'f', 1], ['v', 'The Independent', 'm', 2]]);
  assert.equal(match({ v: 'Monarch - Upstairs Lounge', a: ['X'] }, st).fv, true);
  assert.equal(match({ v: 'Independent', a: ['X'] }, st).mv, true);
  assert.equal(match({ v: 'Monarchy Club', a: ['X'] }, st).fv, false, 'whole words only');
  assert.equal(match({ v: 'Club Monarch', a: ['X'] }, st).fv, false, 'prefix only, not anywhere');
});

test('muted only when the venue is or every artist is; any follow wins', () => {
  const st = state([['a', 'Bad Band', 'm', 1], ['a', 'Worse Band', 'm', 1], ['a', 'Good Band', 'f', 1], ['v', 'Dive Bar', 'm', 1]]);
  assert.equal(match({ a: ['Bad Band', 'Worse Band'], v: 'Elsewhere' }, st).muted, true);
  const partial = match({ a: ['Bad Band', 'Someone'], v: 'Elsewhere' }, st);
  assert.equal(partial.muted, false);
  assert.deepEqual(partial.ma, [true, false]);
  assert.equal(match({ a: ['Someone'], v: 'Dive Bar' }, st).muted, true);
  const both = match({ a: ['Good Band'], v: 'Dive Bar' }, st);
  assert.equal(both.muted, false);
  assert.equal(both.followed, true);
  assert.equal(match({ v: 'Dive Bar' }, st).muted, true, 'no artists listed: venue decides');
});

test('one billing matched by a follow and a mute counts as followed', () => {
  const st = state([['a', 'Spectrum Saturdays', 'm', 5], ['a', 'Julius Papp', 'f', 1]]);
  const m = match({ a: ['Spectrum Saturdays with Julius Papp'] }, st);
  assert.deepEqual([m.fa, m.ma, m.muted, m.calT], [[true], [false], false, 1]);
});

test('calendar times: calT from followed artists, unT from unfollowed/muted ones; cleared venues ignored', () => {
  const st = state([['a', 'Alpha Band', 'f', 100], ['a', 'Beta Band', '', 300], ['v', 'Big Room', 'f', 50]]);
  const m = match({ a: ['Alpha Band', 'Beta Band'], v: 'Big Room' }, st);
  assert.equal(m.calT, 100);
  assert.equal(m.unT, 300);
  assert.equal(match({ a: ['Gamma'], v: 'Big Room' }, st).calT, 0, 'venue follows stay off the calendar');
});

test('merge: per name, newest wins; ties go to clear, then not following', () => {
  const k = F.followKey('a', 'Alpha');
  const r = F.mergeFollowState({ [k]: { s: 'f', t: 100, n: 'Alpha' } }, { [k]: { s: 'm', t: 200, n: 'alpha' } }, NOW, 400);
  assert.deepEqual(plain(r), { [k]: { s: 'm', t: 200, n: 'alpha' } });
  const T = NOW - 1000;
  const tie = F.mergeFollowState({ [k]: { s: 'f', t: T, n: 'A' } }, { [k]: { s: '', t: T, n: 'A' } }, NOW, 400);
  assert.equal(tie[k].s, '');
  const tie2 = F.mergeFollowState({ [k]: { s: 'f', t: T, n: 'A' } }, { [k]: { s: 'm', t: T, n: 'A' } }, NOW, 400);
  assert.equal(tie2[k].s, 'm');
});

test('merge: symmetric, drops junk and old cleared records, keeps old follows', () => {
  const a = { 'a:x': { s: 'f', t: 5, n: 'X' }, 'a:y': { s: '', t: NOW - 500 * 86400000, n: 'Y' }, bogus: { s: 'f', t: 1 }, 'a:z': { s: 'q', t: 1 } };
  const b = { 'v:w': { s: 'm', t: 7, n: 'W' }, 'a:x': { s: 'f', t: 4, n: 'X' } };
  const ab = F.mergeFollowState(a, b, NOW, 400), ba = F.mergeFollowState(b, a, NOW, 400);
  assert.ok(F.sameFollowState(ab, ba));
  assert.deepEqual(Object.keys(ab).sort(), ['a:x', 'v:w']);
});

test('setFollow always moves time forward for a key', () => {
  const s1 = F.setFollow({}, 'a', 'Alpha', 'f', 1000);
  const s2 = F.setFollow(s1, 'a', 'alpha', '', 900);   // clock went backwards
  assert.ok(s2['a:alpha'].t > s1['a:alpha'].t);
  assert.equal(s2['a:alpha'].s, '');
});

test('followCalUnstars: unfollowed artists leave the calendar unless something keeps the show on', () => {
  const st = state([['a', 'Alpha Band', '', 300], ['a', 'Beta Band', 'f', 100]]);
  const idx = F.buildFollowIndex(st), cache = new Map();
  const evs = [
    { id: 'e1', d: '2026-12-20', a: ['Alpha Band'] },
    { id: 'e2', d: '2026-12-21', a: ['Alpha Band', 'Beta Band'] },  // Beta keeps it on
    { id: 'e3', d: '2026-12-22', a: ['Alpha Band'] },               // starred
    { id: 'e4', d: '2026-12-01', a: ['Alpha Band'] },               // past
    { id: 'e5', d: '2026-12-23', a: ['Nobody'] },
  ];
  const fm = new Map(evs.map(e => [e, F.followMatch(e, idx, cache)]));
  const onCal = e => e.id === 'e3' || fm.get(e).calT > 0;
  const out = F.followCalUnstars(evs, e => fm.get(e), onCal, e => e.id + '@x', '2026-12-07');
  assert.deepEqual(plain(out), [{ u: 'e1@x', d: '2026-12-20', t: 300 }]);
});

// ── Sync between two devices through a fake Drive ───────────────────
function fakeDrive(files) {
  const store = { ...files };
  const writes = [];
  const fetch = async (url, opts = {}) => {
    const u = new URL(url);
    const m = (opts.method || 'GET').toUpperCase();
    if (u.pathname === '/drive/v3/files' && m === 'GET') {
      const name = /name='([^']+)'/.exec(u.searchParams.get('q'))[1];
      return Response.json({ files: name in store ? [{ id: 'id:' + name, name }] : [] });
    }
    if (u.pathname === '/drive/v3/files' && m === 'POST') {
      const { name } = JSON.parse(opts.body);
      store[name] = '';
      return Response.json({ id: 'id:' + name });
    }
    const name = decodeURIComponent(u.pathname.split('/').pop()).slice(3);
    if (u.pathname.startsWith('/drive/v3/files/') && m === 'GET') return new Response(store[name] || '', { status: 200 });
    if (u.pathname.startsWith('/upload/') && m === 'PATCH') {
      store[name] = await opts.body.get('file').text();
      writes.push(name);
      return Response.json({ id: 'id:' + name });
    }
    return new Response('?', { status: 400 });
  };
  return { store, writes, fetch, json: n => (store[n] ? JSON.parse(store[n]) : null) };
}
function device(drive, local) {
  const ls = new Map(Object.entries(local || {}).map(([k, v]) => [k, JSON.stringify(v)]));
  const ctx = {
    fetch: drive.fetch, setTimeout, clearTimeout, AbortController, FormData, Blob, Response, URL, encodeURIComponent, Promise, JSON, Object, Array, Math, Date, Error, Set, Map,
    _driveFileIds: {}, _saveFileIdCache() {},
    lsGet: (k, fb = null) => (ls.has(k) ? JSON.parse(ls.get(k)) : fb),
    lsSet: (k, v) => ls.set(k, JSON.stringify(v)),
    FOLLOWS_KEY: 'follows', GOOG_FOLLOWS_FILE: 'bay_shows_follows.json', FOLLOW_KEEP_DAYS: 400,
  };
  vm.createContext(ctx);
  vm.runInContext(block('DRIVE_IO') + '\n' + block('FOLLOW') + '\n;globalThis.__d = { syncFollowsWithDrive, setFollow };', ctx);
  return {
    sync: () => ctx.__d.syncFollowsWithDrive('tok'),
    follows: () => ctx.lsGet('follows', {}),
    set: (kind, name, s, t) => ctx.lsSet('follows', ctx.__d.setFollow(ctx.lsGet('follows', {}), kind, name, s, t)),
  };
}

test('phone follows, laptop mutes something else: both end up with both', async () => {
  const drive = fakeDrive({});
  const phone = device(drive), laptop = device(drive);
  phone.set('a', 'Alpha Band', 'f', Date.now() - 2000);
  laptop.set('v', 'Dive Bar', 'm', Date.now() - 1000);
  await phone.sync(); await laptop.sync(); await phone.sync();
  for (const d of [phone, laptop]) assert.deepEqual(Object.keys(d.follows()).sort(), ['a:alpha band', 'v:dive bar']);
  assert.deepEqual(Object.keys(drive.json('bay_shows_follows.json')).sort(), ['a:alpha band', 'v:dive bar']);
});

test('an unfollow on one device is not undone by the other device\'s stale follow', async () => {
  const drive = fakeDrive({});
  const phone = device(drive), laptop = device(drive);
  const t0 = Date.now() - 10000;
  phone.set('a', 'Alpha Band', 'f', t0);
  await phone.sync(); await laptop.sync();
  laptop.set('a', 'Alpha Band', '', t0 + 5000);
  await laptop.sync(); await phone.sync();
  assert.equal(phone.follows()['a:alpha band'].s, '');
  drive.writes.length = 0;
  await phone.sync();
  assert.deepEqual(drive.writes, [], 'nothing to write once in step');
});

test('followMatch lists the keys behind a mute; clearFollowKeys clears just those', () => {
  const st = state([['a', 'Bad Band', 'm', 10], ['v', 'Dive Bar', 'm', 10], ['a', 'Good Band', 'f', 10]]);
  const m = match({ a: ['Bad Band', 'Someone'], v: 'Dive Bar' }, st);
  assert.deepEqual(m.mk, ['a:bad band', 'v:dive bar']);
  const next = F.clearFollowKeys(st, ['v:dive bar'], 5);
  assert.equal(next['v:dive bar'].s, '');
  assert.ok(next['v:dive bar'].t > 10, 'time moves forward even with an old clock');
  assert.equal(next['v:dive bar'].n, 'Dive Bar');
  assert.equal(next['a:bad band'].s, 'm');
});

// ── ✕-hidden shows through Drive ────────────────────────────────────
function hiddenDevice(drive, local) {
  const ls = new Map(Object.entries(local || {}).map(([k, v]) => [k, JSON.stringify(v)]));
  const ctx = {
    fetch: drive.fetch, setTimeout, clearTimeout, AbortController, FormData, Blob, Response, URL, encodeURIComponent, Promise, JSON, Object, Array, Math, Date, Error, Set, Map,
    _driveFileIds: {}, _saveFileIdCache() {},
    lsGet: (k, fb = null) => (ls.has(k) ? JSON.parse(ls.get(k)) : fb),
    lsSet: (k, v) => ls.set(k, JSON.stringify(v)),
    todayStr: () => '2026-12-07', STAR_UNSTAR_KEEP_DAYS: 400,
    HIDDEN_KEY: 'hid', UNHIDDEN_KEY: 'unhid', GOOG_HIDDEN_FILE: 'bay_shows_hidden.json',
  };
  vm.createContext(ctx);
  vm.runInContext(block('DRIVE_IO') + '\n' + block('STARS') + '\n;globalThis.__d = { syncHiddenWithDrive };', ctx);
  return {
    sync: () => ctx.__d.syncHiddenWithDrive('tok'),
    hidden: () => ctx.lsGet('hid', {}),
    hide: (id, t) => { ctx.lsSet('hid', { ...ctx.lsGet('hid', {}), [id]: t }); const u = { ...ctx.lsGet('unhid', {}) }; delete u[id]; ctx.lsSet('unhid', u); },
    unhide: (id, t) => { const h = { ...ctx.lsGet('hid', {}) }; delete h[id]; ctx.lsSet('hid', h); ctx.lsSet('unhid', { ...ctx.lsGet('unhid', {}), [id]: { t, d: '2026-12-20' } }); },
  };
}

test('✕-hidden shows sync both ways, and an un-hide beats a stale hide', async () => {
  const drive = fakeDrive({});
  const phone = hiddenDevice(drive), laptop = hiddenDevice(drive);
  phone.hide('e1', 100); laptop.hide('e2', 200);
  await phone.sync(); await laptop.sync(); await phone.sync();
  assert.deepEqual(Object.keys(phone.hidden()).sort(), ['e1', 'e2']);
  assert.deepEqual(Object.keys(laptop.hidden()).sort(), ['e1', 'e2']);
  laptop.unhide('e1', 300);
  await laptop.sync(); await phone.sync();
  assert.deepEqual(Object.keys(phone.hidden()), ['e2']);
  assert.deepEqual(Object.keys(drive.json('bay_shows_hidden.json').h), ['e2']);
});

test('v19.22: venue follows move to the name the build now uses', () => {
  const st = state([['v', 'Castro', 'f', 100], ['v', 'Warriors Stadium', 'm', 200], ['a', 'Castro', 'f', 50], ['v', 'Chase Center', 'f', 500]]);
  const out = plain(F.migrateVenueFollows(st, { Castro: 'Castro Theatre', 'Warriors Stadium': 'Chase Center', Ritz: 'The Ritz' }));
  assert.deepEqual(out[F.followKey('v', 'Castro Theatre')], { s: 'f', t: 101, n: 'Castro Theatre' });
  assert.deepEqual(out[F.followKey('v', 'Castro')], { s: '', t: 101, n: 'Castro' });
  assert.equal(out[F.followKey('v', 'Chase Center')].s, 'f', 'a newer record on the new name wins');
  assert.equal(out[F.followKey('v', 'Warriors Stadium')].s, '');
  assert.equal(out[F.followKey('a', 'Castro')].s, 'f', 'artists untouched');
  assert.ok(!(F.followKey('v', 'The Ritz') in out), 'nothing to move');
  assert.equal(match({ a: ['X'], v: 'Castro Theatre' }, out).fv, true);
  // Two devices make the same change, so the Drive merge agrees and a rerun is a no-op.
  assert.deepEqual(plain(F.mergeFollowState(out, plain(F.migrateVenueFollows(st, { Castro: 'Castro Theatre', 'Warriors Stadium': 'Chase Center' })), NOW, 365)),
    plain(F.mergeFollowState(out, out, NOW, 365)));
  const again = F.migrateVenueFollows(out, { Castro: 'Castro Theatre' });
  assert.equal(again, out, 'same object when nothing moved');
  assert.equal(F.migrateVenueFollows(st, null), st);
  assert.equal(F.migrateVenueFollows(st, { 'The Castro': 'Castro' }), st, 'same key after folding');
});

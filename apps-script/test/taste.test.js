'use strict';
// Follow / not following suggestions from stars and hides (index.html TASTE block, v19.118).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const block = name => { const m = html.match(new RegExp(`// ${name}_BEGIN[\\s\\S]*?// ${name}_END`)); assert.ok(m, name); return m[0]; };
const plain = o => JSON.parse(JSON.stringify(o));
const TODAY = '2027-01-01', FILE = 'names.json', KEY = 'bay-marked-names-v1';

function device(drive = {}) {
  const store = {};
  const ctx = {
    TODAY, GOOG_NAMES_FILE: FILE, STAR_UNSTAR_KEEP_DAYS: 400, todayStr: () => TODAY,
    lsGet: (k, fb = null) => (k in store ? JSON.parse(store[k]) : fb), lsSet: (k, v) => { store[k] = JSON.stringify(v); },
    driveRead: async (_, n) => (drive[n] ? JSON.parse(drive[n]) : null),
    driveWrite: async (_, n, v) => { drive[n] = JSON.stringify(v); drive.writes = (drive.writes || 0) + 1; },
    withSyncTimeout: p => p, syncRunTimeoutMs: () => 1000,
  };
  vm.createContext(ctx);
  const sync = html.match(/let _namesSyncChain[\s\S]*?\n}\n/)[0], artistArray = html.match(/const artistArray = [\s\S]*?\n};/)[0];
  vm.runInContext(['STARS', 'FOLLOW', 'MARKS', 'LINKFIX', 'DIRECTORY', 'MBTRIAGE', 'LISTEN', 'TAGID', 'TASTE'].map(block).join('\n') + `\n${artistArray}\n${sync}
;globalThis.__t = { setFollow, directoryRows, mergeMarkedNames, noteMarkedNames, tasteShows, tasteSuggestions, tasteWhy, syncMarkedNamesWithDrive };`, ctx);
  return { store, get: () => ctx.lsGet(KEY, {}), set: v => ctx.lsSet(KEY, v), T: ctx.__t };
}
const { T } = device();

// s: [[date, venue, acts, mark]], mark '*' starred, 'x' hidden, '*x' both, '' neither.
let n = 0;
function run(shows, { follows = {}, ...more } = {}) {
  const events = [], stars = {}, hidden = {};
  for (const [d, v, a, mark] of shows) {
    const id = `riotlist-${d}-${v.toLowerCase().replace(/[^a-z0-9]+/g, '-')}--${++n}`;
    events.push({ id, d, v, a: [].concat(a), r: 'SF', city: 'San Francisco' });
    if (mark.includes('*')) stars[id] = 1;
    if (mark.includes('x')) hidden[id] = 1;
  }
  return plain(T.tasteSuggestions({ events, stars, isStarred: e => stars[e.id], hidden, follows, today: TODAY,
    rows: { a: T.directoryRows(events, 'a', { today: TODAY }), v: T.directoryRows(events, 'v', { today: TODAY }) }, ...more }));
}
const ids = l => l.map(a => a.kind + ':' + a.name).sort();
const acts = l => ids(l.filter(a => a.kind === 'a'));
const follow = (kind, name, s, st = {}) => T.setFollow(st, kind, name, s, 1000);

test('one star is enough for the headliner, an opener needs two shows', () => {
  assert.deepEqual(acts(run([['2027-02-01', 'Kilowatt', ['Low', 'Hum'], '*']]).follow), ['a:Low']);
  const r = run([['2027-02-01', 'Kilowatt', ['Low', 'Hum'], '*'], ['2027-03-01', 'Chapel', ['Slint', 'Hum'], '*'], ['2027-04-01', 'Knockout', ['Hum'], '']]);
  assert.deepEqual(acts(r.follow), ['a:Hum', 'a:Low', 'a:Slint']);
  const hum = r.follow.find(a => a.name === 'Hum');
  assert.equal(T.tasteWhy(hum), 'You starred 2 shows');
  assert.equal(hum.n, 3); assert.equal(hum.next, '2027-02-01');
  assert.deepEqual(r.mute, []);
});

test('a title or "special guests" is not an act to follow; the next name is the headliner', () => {
  assert.deepEqual(acts(run([['2027-02-01', 'Kilowatt', ['KALX presents: Noise Night', 'Hum', 'Special Guests'], '*']]).follow), ['a:Hum']);
});

test('a festival star says nothing about one act on it', () => {
  assert.deepEqual(acts(run([['2027-02-01', 'Park', ['A1', 'B1', 'C1', 'D1', 'E1', 'F1', 'G1'], '*']]).follow), []);
});

test('a venue needs two starred acts; two nights of one act count once', () => {
  assert.deepEqual(ids(run([['2027-02-01', 'Kilowatt', 'Low', '*'], ['2027-03-01', 'Kilowatt', 'Hum', '*']]).follow).filter(x => x[0] === 'v'), ['v:Kilowatt']);
  assert.deepEqual(ids(run([['2027-02-01', 'Kilowatt', 'Low', '*'], ['2027-02-02', 'Kilowatt', 'Low', '*']]).follow).filter(x => x[0] === 'v'), []);
});

test('hides outweigh few stars: "rarely hidden" is three stars to a hide', () => {
  const star = (d, v) => [d, v, 'Low', '*'], hide = ['2027-06-01', 'Ivy', 'Low', 'x'];
  assert.deepEqual(acts(run([star('2027-02-01', 'A'), star('2027-03-01', 'B'), hide]).follow), []);
  const r = run([star('2027-02-01', 'A'), star('2027-03-01', 'B'), star('2027-04-01', 'C'), hide]);
  assert.deepEqual(acts(r.follow), ['a:Low']);
  assert.equal(T.tasteWhy(r.follow[0]), 'You starred 3 shows, hid 1');
});

test('not following an artist: two shows of their own, or four shared bills', () => {
  const own = k => ['2027-02-01', '2027-03-01', '2027-04-01'].slice(0, k).map(d => [d, 'V' + d, 'Dud', 'x']);
  assert.deepEqual(acts(run(own(1)).mute), []);
  const r = run(own(2));
  assert.deepEqual(acts(r.mute), ['a:Dud']);
  assert.equal(T.tasteWhy(r.mute[0], true), 'You hid 2 shows, starred none');
  const shared = k => [1, 2, 3, 4].slice(0, k).map(i => [`2027-0${i}-15`, 'V' + i, ['Dud', 'Other ' + i], 'x']);
  assert.deepEqual(acts(run(shared(3)).mute), []);
  assert.deepEqual(acts(run(shared(4)).mute), ['a:Dud']);
});

test('hiding every night of one run is one hide; a weekly night is one each week', () => {
  const night = d => [d, 'Yoshis', 'Dud', 'x'];
  assert.deepEqual(acts(run(['2027-02-01', '2027-02-02', '2027-02-03'].map(night)).mute), []);
  assert.deepEqual(acts(run(['2027-02-01', '2027-02-08'].map(night)).mute), ['a:Dud']);
});

test('not following a venue: four acts hidden and nothing starred, even a show hidden later', () => {
  const hides = k => [1, 2, 3, 4].slice(0, k).map(i => [`2027-0${i}-15`, 'Barn', 'Act ' + i, 'x']);
  assert.deepEqual(ids(run(hides(3)).mute), []);
  const r = run(hides(4));
  assert.deepEqual(ids(r.mute), ['v:Barn']);
  assert.equal(T.tasteWhy(r.mute[0], true), 'You hid 4 shows here, starred none');
  assert.deepEqual(ids(run([...hides(4), ['2027-06-01', 'Barn', 'Low', '*']]).mute), []);
  assert.deepEqual(ids(run([...hides(4), ['2027-06-01', 'Barn', 'Low', '*x']]).mute), []);
  assert.deepEqual(ids(run([1, 2, 3, 4].map(i => [`2027-0${i}-15`, 'Barn', 'Trivia Night', 'x'])).mute), ['a:Trivia Night'], 'one weekly night is not the venue');
  assert.deepEqual(ids(run([1, 2, 3, 4].map(i => [`2027-0${i}-15`, 'TBA', 'Act ' + i, 'x'])).mute), []);
});

test('a hide already explained by a mute is not held against the other side', () => {
  const at = [1, 2, 3, 4].map(i => [`2027-0${i}-15`, 'Barn', 'Act ' + i, 'x']);
  assert.deepEqual(ids(run(at, { follows: follow('a', 'Act 1', 'm') }).mute), []);
  const dud = ['2027-02-01', '2027-03-01'].map(d => [d, 'Barn', 'Dud', 'x']);
  assert.deepEqual(ids(run(dud, { follows: follow('v', 'Barn', 'm') }).mute), []);
});

test('followed, not followed and dismissed names are left out', () => {
  const shows = [['2027-02-01', 'Kilowatt', 'Low', '*'], ['2027-03-01', 'Kilowatt', 'Hum', '*']];
  for (const s of ['f', 'm', '']) {
    let st = follow('a', 'Low', s); st = follow('v', 'Kilowatt', s, st);
    assert.deepEqual(ids(run(shows, { follows: st }).follow), ['a:Hum'], JSON.stringify(s));
  }
});

test('past shows: saved names count in full; without them the id still gives the venue', () => {
  const events = [{ id: 'riotlist-2027-02-01-f8-1192-folsom', d: '2027-02-01', v: 'F8', a: ['X'] }];
  const stars = { 'riotlist-2026-11-01-f8-1192-folsom--abc': 1, 'riotlist-2026-11-08-old-name': 1, 'riotlist-2026-12-01-nowhere-known': 1, 'riotlist-2027-05-01-f8-1192-folsom': 1 };
  const names = { 'riotlist-2026-11-08-old-name': { d: '2026-11-08', v: 'Old Name', a: ['Low'] } };
  const o = { events, stars, isStarred: () => 0, hidden: {}, names, aliases: { 'Old Name': 'F8' }, follows: {}, today: TODAY };
  assert.deepEqual(plain(T.tasteShows(o)), [
    { d: '2026-11-01', v: 'F8', a: [], star: true, hide: false },
    { d: '2026-11-08', v: 'F8', a: ['Low'], star: true, hide: false }]);
  const r = plain(T.tasteSuggestions(o));
  assert.deepEqual(ids(r.follow), ['a:Low', 'v:F8']);
  assert.equal(r.follow.find(a => a.name === 'Low').n, 0);
});

test('past hides with no names: four on one weekday could be one weekly night', () => {
  const events = [{ id: 'riotlist-2027-02-01-barn', d: '2027-02-01', v: 'Barn', a: ['X'] }];
  const past = ds => plain(T.tasteSuggestions({ events, isStarred: () => 0, hidden: Object.fromEntries(ds.map(d => [`19hz-2026-12-${d}-barn`, 1])), today: TODAY })).mute;
  assert.deepEqual(ids(past(['01', '08', '15', '22'])), []);
  assert.deepEqual(ids(past(['01', '09', '17', '25'])), ['v:Barn']);
});

test('names are saved for marked shows only, and not rewritten when nothing changed', () => {
  const e = [{ id: 'a', d: '2027-02-01', v: 'Barn', a: ['Low'] }, { id: 'b', d: '2027-02-01', v: 'Barn', a: 'Hum' }, { id: 'c', d: '2027-02-02', v: 'Barn', a: ['No'] }];
  const marked = x => x.id !== 'c';
  const one = T.noteMarkedNames({}, e, marked, TODAY);
  assert.deepEqual(plain(one), { a: { d: '2027-02-01', v: 'Barn', a: ['Low'] }, b: { d: '2027-02-01', v: 'Barn', a: ['Hum'] } });
  assert.equal(T.noteMarkedNames(one, e, marked, TODAY), one);
  e[0].a = ['Low', 'Slint'];
  assert.deepEqual(plain(T.noteMarkedNames(one, e, marked, TODAY).a.a), ['Low', 'Slint'], 'the fuller bill wins');
});

test('saved names: old ones and broken ones go, newest 1,500 stay, order of merging does not matter', () => {
  const r = (d, a) => ({ d, v: 'Barn', a }), x = { old: r('2025-01-01', ['A']), bad: { d: 'x' }, k: r('2027-02-01', ['B']) }, y = { k: r('2027-02-01', ['C']) };
  assert.deepEqual(plain(T.mergeMarkedNames(x, y, TODAY)), { k: r('2027-02-01', ['B']) });
  assert.deepEqual(plain(T.mergeMarkedNames(y, x, TODAY)), { k: r('2027-02-01', ['B']) });
  const many = Object.fromEntries(Array.from({ length: 1600 }, (_, i) => ['s' + i, r(i < 100 ? '2026-06-01' : '2027-01-01', ['A'])]));
  const kept = T.mergeMarkedNames(many, {}, TODAY);
  assert.equal(Object.keys(kept).length, 1500); assert.equal(kept.s5, undefined);
});

test('two devices end up with the same names, and a settled sync writes nothing', async () => {
  const drive = {}, phone = device(drive), laptop = device(drive), r = (d, a) => ({ d, v: 'Barn', a });
  await phone.T.syncMarkedNamesWithDrive('t');
  assert.equal(drive[FILE], undefined, 'no file for someone with no marks');
  phone.set({ a: r('2027-02-01', ['Low']) }); laptop.set({ b: r('2027-02-02', ['Hum']) });
  await phone.T.syncMarkedNamesWithDrive('t'); await laptop.T.syncMarkedNamesWithDrive('t'); await phone.T.syncMarkedNamesWithDrive('t');
  assert.deepEqual(Object.keys(phone.get()).sort(), ['a', 'b']);
  assert.deepEqual(phone.get(), laptop.get());
  const w = drive.writes; await phone.T.syncMarkedNamesWithDrive('t'); await laptop.T.syncMarkedNamesWithDrive('t');
  assert.equal(drive.writes, w);
});

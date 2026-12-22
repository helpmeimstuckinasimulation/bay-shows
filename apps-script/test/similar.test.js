'use strict';
// Similar-artist suggestions: the app side (index.html LISTEN block, v19.54) and
// the ListenBrainz lookup that feeds it (apps-script/src/Similar.js, v2.67).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadScript } = require('./harness');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const block = name => {
  const m = html.match(new RegExp(`// ${name}_BEGIN[\\s\\S]*?// ${name}_END`));
  assert.ok(m, `index.html is missing the ${name}_BEGIN/END block`);
  return m[0];
};
const ctx = {};
vm.createContext(ctx);
vm.runInContext(['FOLLOW', 'DIRECTORY', 'LISTEN'].map(block).join('\n') + `
;globalThis.__l = { setFollow, directoryRows, similarSuggestions, similarWhy, listenSuggestions, listenFollows, listenPageSuggestions, listenScope };`, ctx);
const L = ctx.__l;
const plain = o => JSON.parse(JSON.stringify(o));

const ev = (a, d = '2026-12-30') => ({ a: [].concat(a), d, v: 'The Chapel', r: 'sf', city: 'San Francisco' });
const lb = all => ({ lb: { user: 'u', at: 1, all, recent: [], since: 2026 } });
// {listed: [[close names], [wider names]]} -> the payload the Worker serves.
const payload = lists => {
  const names = [], idx = n => (names.includes(n) ? names.indexOf(n) : names.push(n) - 1), sim = {};
  for (const k in lists) sim[k.toLowerCase()] = lists[k].map(l => l.map(idx));
  return { names, sim };
};
const run = (lists, { hist = {}, follows = {}, events, links = {}, clicks } = {}) => plain(L.similarSuggestions(payload(lists), n => n.toLowerCase(), hist,
  L.directoryRows(events || Object.keys(lists).map(n => ev(n)), 'a', { today: '2026-12-21' }), n => links[n], follows, clicks));
const names = l => l.map(a => a.name);
const follow = (...ns) => ns.reduce((st, n) => L.setFollow(st, 'a', n, 'f', 1000), {});

test('one close match is enough, a single wider one is not', () => {
  const r = run({ Codeine: [['Low'], []], Hum: [[], ['Low']], Bedhead: [[], ['Low', 'Slint']] }, { hist: lb([['Low', 400], ['Slint', 300]]) });
  assert.deepEqual(names(r), ['Codeine', 'Bedhead']);
  assert.equal(L.similarWhy(r[0]), 'because you play Low');
  assert.equal(r[0].next, '2026-12-30');
});

test('follows alone are enough, with no listening history', () => {
  const r = run({ Codeine: [['Low'], []] }, { follows: follow('Low') });
  assert.equal(L.similarWhy(r[0]), 'because you follow Low');
  assert.deepEqual(run({ Codeine: [['Low'], []] }), []);
});

test('the reason names the three strongest artists, played ones first', () => {
  const via = (name, plays) => ({ name, plays });
  assert.equal(L.similarWhy({ via: [via('Mogwai', false), via('Low', true), via('Slint', true), via('Hum', true)] }), 'because you play Low and Slint, and follow Mogwai');
  assert.equal(L.similarWhy({ via: [via('A', true), via('B', true), via('C', true)] }), 'because you play A, B and C');
});

test('already played, followed, not followed, or dismissed artists are left out', () => {
  let st = follow('Low', 'Codeine');
  st = L.setFollow(st, 'a', 'Hum', '', 1000);
  st = L.setFollow(st, 'a', 'Duster', 'm', 1000);
  const one = [['Low'], []];
  assert.deepEqual(names(run({ Codeine: one, Hum: one, Duster: one, Bedhead: one, Seam: one }, { follows: st, hist: lb([['Bedhead', 50]]) })), ['Seam']);
});

test('an artist set to not following is not a reason; a few plays are not either', () => {
  const st = L.setFollow({}, 'a', 'Low', 'm', 1000);
  assert.deepEqual(run({ Codeine: [['Low'], []] }, { hist: lb([['Low', 900]]), follows: st }), []);
  assert.deepEqual(run({ Codeine: [['Low'], []] }, { hist: lb([['Low', 2]]) }), []);
});

test('not following set while the list is open applies at once, follows and dismissals wait', () => {
  const base = follow('Low'), f = (st, n, s) => L.setFollow(st, 'a', n, s, 2000);
  const now = f(f(f(base, 'Codeine', 'm'), 'Hum', 'f'), 'Seam', '');
  const lists = { Codeine: [['Low'], []], Hum: [['Low'], []], Seam: [['Low'], []] };
  assert.deepEqual(names(run(lists, { follows: L.listenFollows(base, now) })).sort(), ['Hum', 'Seam']);
  assert.deepEqual(run(lists, { follows: L.listenFollows(base, f(base, 'Low', 'm')) }), [], 'and it stops being a reason');
  const rows = L.directoryRows([ev('Codeine'), ev('Hum')], 'a', { today: '2026-12-21' });
  assert.deepEqual(names(plain(L.listenSuggestions(lb([['Codeine', 50], ['Hum', 50]]), rows, () => ({}), L.listenFollows(base, now)).soon)), ['Hum']);
});

test('not following covers other spacings, and the name the person plays it by', () => {
  const muted = n => L.setFollow(follow('Low'), 'a', n, 'm', 2000), one = [['Low'], []];
  assert.deepEqual(run({ 'Hell Bound Pound': one }, { follows: muted('Hellbound Pound') }), []);
  const id = 's'.repeat(22), hist = { sp: { at: 1, short: [], medium: [], long: [], following: [], saved: [] }, lb: { all: [['Too $hort', 1, M('a')]], recent: [] } };
  assert.deepEqual(run({ 'Too Short': one }, { hist, follows: muted('Too $hort'), links: { 'Too Short': { spotify: 'https://open.spotify.com/artist/' + id, musicbrainz: 'https://musicbrainz.org/artist/' + M('a') } } }), []);
});

test('one tab: its artists, counts and dates; "no shows yet" means none on any tab', () => {
  const club = e => e.et === 'dj', at = (a, d, et) => ({ ...ev(a, d), et });
  const events = [at('Both', '2026-12-24', 'dj'), at('Both', '2026-12-30', 'live'), at('Clubber', '2026-12-25', 'dj'), at('Bander', '2026-12-26', 'live')];
  const rows = pageOk => L.directoryRows(events, 'a', { today: '2026-12-21', pageOk });
  const hist = lb([['Both', 50], ['Clubber', 60], ['Bander', 70], ['Nowhere', 80]]), all = rows(null);
  const lists = r => { const x = plain(L.listenPageSuggestions(hist, r, all, () => ({}), {}, {})); return [x.soon.map(a => [a.name, a.n, a.next]), names(x.later)]; };
  assert.deepEqual(lists(rows(e => !club(e))), [[['Bander', 1, '2026-12-26'], ['Both', 1, '2026-12-30']], ['Nowhere']]);
  assert.deepEqual(lists(rows(club)), [[['Clubber', 1, '2026-12-25'], ['Both', 1, '2026-12-24']], ['Nowhere']]);
  assert.deepEqual(lists(all)[0].map(a => a[0]), ['Bander', 'Clubber', 'Both']);
  assert.deepEqual(['shows', 'club', 'other', 'events', undefined].map(p => L.listenScope(p)), ['shows', 'club', 'events', 'events', 'events']);
});

test('listens that began here do not make an artist a reason', () => {
  const hist = lb([['Low', 5]]);
  hist.lb.upto = { all: 9999 };
  hist.lb.trips = { by: { low: { s: [10, 20, 30, 40, 50] } } };
  assert.deepEqual(run({ Codeine: [['Low'], []] }, { hist }), []);
});

test('an artist similar to everyone counts for less than a specific one', () => {
  const lists = { Specific: [['Slint'], []], General: [['Radiohead'], []] };
  for (let i = 0; i < 40; i++) lists['Band ' + i] = [['Radiohead'], []];
  assert.equal(run(lists, { hist: lb([['Radiohead', 5000], ['Slint', 5000]]) })[0].name, 'Specific');
});

test('no payload yet, or an empty one, gives an empty list', () => {
  assert.deepEqual(plain(L.similarSuggestions(null, n => n, {}, [], () => ({}), follow('Low'))), []);
  assert.deepEqual(run({}, { follows: follow('Low') }), []);
});

// ── Apps Script side ─────────────────────────────────────────────
const M = c => `${c.repeat(8)}-${c.repeat(4)}-${c.repeat(4)}-${c.repeat(4)}-${c.repeat(12)}`;
const NOW = '2026-12-22T18:00:00.000Z';
const answer = list => Object.fromEntries(list.map(([c, name]) => [M(c), [{ similar_artist_mbid: M(c), similar_artist_name: name, recording_mbid: 'x', total_listen_count: 1 }]]));

test('plan: only trusted ids, fewest passes first, unlisted and re-matched artists reset', () => {
  const s = loadScript({ now: NOW });
  const cache = {
    low: { mbid: M('a'), tags: [{ name: 'slowcore', count: 3 }], links: {} },
    hum: { mbid: M('b'), tags: [{ name: 'rock', count: 1 }] },
    stiff: { mbid: M('c'), tags: [], links: { musicbrainz: 'x' } },   // weak match
    none: { tags: [] },
    done: { mbid: M('d'), pin: M('d') }, moved: { mbid: M('e'), pin: M('e') }, quiet: { mbid: M('f'), pin: M('f') },
  };
  const state = {
    low: { m: M('a'), p: 1, t: '2026-12-20', c: [], o: ['Slint'] },
    done: { m: M('d'), p: 5, t: '2026-12-01', c: ['X'], o: [] },
    moved: { m: M('0'), p: 5, t: '2026-12-01', c: ['Wrong'], o: [] },
    quiet: { m: M('f'), p: 1, t: '2026-12-01', c: [], o: [] },
    gone: { m: M('9'), p: 5, t: '2026-12-01', c: ['X'], o: [] },
  };
  const artists = Object.fromEntries(Object.keys(cache).map(k => [k, k]));
  const r = plain(s.similarPlan_(state, artists, cache, '2026-10-23', '2026-11-22'));
  assert.deepEqual(r.due, ['hum', 'moved', 'low']);
  assert.deepEqual(Object.keys(r.state).sort(), ['done', 'hum', 'low', 'moved', 'quiet']);
  assert.deepEqual(r.state.moved.c, []);
  assert.ok(plain(s.similarPlan_(state, artists, cache, '2026-12-01', '2026-12-01')).due.includes('quiet'), 'empty ones are asked again later');
});

test('plan: equal passes go by next show, not by name; unknown dates last', () => {
  const s = loadScript({ now: NOW });
  const cache = Object.fromEntries(['alpha', 'beta', 'zulu', 'yankee'].map((k, i) => [k, { mbid: M(String(i)), pin: M(String(i)) }]));
  const artists = Object.fromEntries(Object.keys(cache).map(k => [k, k]));
  const events = [{ d: '2027-03-01', a: ['Alpha', 'Zulu'] }, { d: '2026-12-23', a: ['Zulu'] }, { d: '2026-12-01', a: ['Beta'] }, { d: '2027-01-01', a: ['Yankee', ''] }];
  const next = plain(s.similarNextShows_(events, '2026-12-22'));
  assert.deepEqual(next, { alpha: '2027-03-01', zulu: '2026-12-23', yankee: '2027-01-01' });
  assert.deepEqual(plain(s.similarPlan_({}, artists, cache, '', '', next)).due, ['zulu', 'yankee', 'alpha', 'beta']);
  const asked = { zulu: { m: M('2'), p: 1, t: '2026-12-22', c: [], o: ['X'] } };
  assert.deepEqual(plain(s.similarPlan_(asked, artists, cache, '', '', next)).due, ['yankee', 'alpha', 'beta', 'zulu']);
});

test('passes add up: a close pass promotes, a refresh starts over but survives an empty answer', () => {
  const s = loadScript({ now: NOW });
  const add = (st, list) => plain(s.similarAdd_(st, answer(list), '2026-12-22'));
  let st = { m: M('a'), p: 0, t: '', c: [], o: [] };
  st = add(st, [['a', 'Low'], ['b', 'Slint'], ['c', 'Hum']]);        // wide
  assert.deepEqual([st.c, st.o, st.p], [[], ['Slint', 'Hum'], 1]);
  st = add(st, [['a', 'Low'], ['b', 'Slint'], ['d', 'Codeine']]);    // close
  assert.deepEqual([st.c, st.o, st.p], [['Slint', 'Codeine'], ['Hum'], 2]);
  st = { ...st, p: 5 };
  assert.deepEqual(add(st, []), { ...st, t: '2026-12-22' });
  assert.deepEqual(add(st, [['e', 'New']]), { m: M('a'), p: 1, t: '2026-12-22', c: [], o: ['New'] });
});

test('payload: names once, empty artists left out, readable by the app', () => {
  const s = loadScript({ now: NOW });
  const p = plain(s.similarPayload_({ codeine: { c: ['Low'], o: ['constructor'] }, hum: { c: [], o: ['Low'] }, nil: { c: [], o: [] } }, NOW));
  assert.deepEqual(p, { _meta: { built_at: NOW, format: 1 }, names: ['Low', 'constructor'], sim: { codeine: [[0], [1]], hum: [[], [0]] } });
  const r = L.similarSuggestions(p, n => n.toLowerCase(), {}, L.directoryRows([ev('Codeine')], 'a', { today: '2026-12-21' }), () => ({}), follow('Low'));
  assert.deepEqual(names(plain(r)), ['Codeine']);
});

function live(respond) {
  const s = loadScript({ now: NOW }), saved = {}, pushed = [];
  s.readJsonFile = n => saved[n] || '';
  s.writeJsonFile = (n, t) => { saved[n] = t; };
  s.pushFeedToEdge_ = (parts, at) => { pushed.push([parts, at]); return 1; };
  s.Utilities.sleep = () => {};
  const batches = [];
  s.UrlFetchApp = { fetchAll: reqs => { batches.push(reqs); return reqs.map(q => { const [code, body] = respond(q.url); return { getResponseCode: () => code, getContentText: () => body }; }); } };
  return { s, saved, pushed, batches };
}
const cacheOf = n => Object.fromEntries(Array.from({ length: n }, (_, i) => ['band' + i, { mbid: `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`, tags: [{ name: 'rock', count: 1 }] }]));

test('a run gives every artist all its passes when there is time, then pushes', () => {
  const t = live(() => [200, JSON.stringify(answer([['b', 'Slint']]))]), cache = cacheOf(12);
  const r = plain(t.s.similarRefresh_(Object.fromEntries(Object.keys(cache).map(k => [k, k])), cache, '2026-12-22'));
  assert.deepEqual(r, { calls: 60, due: 0, have: 12 });
  assert.ok(t.batches.every(b => b.length <= 10));
  assert.match(t.batches[0][0].url, /\/lb-radio\/artist\/00000000-0000-4000-8000-000000000000\?mode=easy&max_similar_artists=50&/);
  assert.equal(JSON.parse(t.saved.bay_shows_similar).band0.p, 5);
  const [parts, at] = t.pushed[0];
  assert.equal(JSON.parse(parts.similar)._meta.built_at, at);
});

test('a rate limit stops the run, keeps what it has, and never throws', () => {
  let n = 0;
  const t = live(() => (++n <= 10 ? [200, JSON.stringify(answer([['b', 'Slint']]))] : [429, ''])), cache = cacheOf(30);
  const artists = Object.fromEntries(Object.keys(cache).map(k => [k, k]));
  assert.equal(plain(t.s.similarRefresh_(artists, cache, '2026-12-22')).calls, 20);
  assert.equal(Object.values(JSON.parse(t.saved.bay_shows_similar)).filter(x => x.p === 1).length, 10);
  t.s.UrlFetchApp = { fetchAll: () => { throw new Error('quota'); } };
  assert.equal(t.s.similarRefresh_(artists, cache, '2026-12-22'), null);
  assert.ok(JSON.parse(t.saved.bay_shows_similar).band0, 'a failed run leaves the saved lists alone');
});

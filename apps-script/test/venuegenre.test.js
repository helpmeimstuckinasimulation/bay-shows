'use strict';
// Venue page: the venue's default genre sits by its name, not on each show that
// has nothing better (PWA v19.81 VENUEGENRE block; Apps Script v2.81 vg / gv).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadScript } = require('./harness');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const block = n => html.match(new RegExp(`// ${n}_BEGIN[\\s\\S]*?// ${n}_END`))[0];
const plain = o => JSON.parse(JSON.stringify(o));

const registry = {
  'bottom of the hill': { genre: 'Indie/Alt', region: 'SF' },
  'chase center': { genre: 'Pop/EDM', region: 'SF' },
  'mystery room': { region: 'SF' },
};
const show = (s, venue, bands, extra, overrides) => plain(s.classifyEvent(
  { date: '2026-12-28', venue, bands, meta: 'a/a $10 8pm', _source: 'foopee', ...extra },
  { events: {} }, { 'known act': { tags: [{ name: 'metal', count: 5 }] } }, registry, overrides || { artists: {}, venues: {} }, null));

test('build: gv marks a genre that is only the venue\'s; vg is the venue default', () => {
  const s = loadScript({ now: '2026-12-23T12:00:00Z' });
  const none = show(s, 'Bottom of the Hill', ['Nobody Known']);
  assert.deepEqual([none.g, none.gv, none.vg], [['Indie/Alt'], 1, 'Indie/Alt']);
  const act = show(s, 'Bottom of the Hill', ['Known Act']);
  assert.deepEqual([act.g, act.gv, act.vg], [['Metal'], undefined, 'Indie/Alt']);
  const byHand = show(s, 'Bottom of the Hill', ['Nobody Known'], {}, { artists: { 'nobody known': { genre: 'Indie/Alt' } }, venues: {} });
  assert.deepEqual([byHand.g, byHand.gv], [['Indie/Alt'], undefined], 'same genre, but set for the act');
  assert.equal(show(s, 'Chase Center', ['Nobody Known']).vg, 'Pop', 'old names become current ones');
  const blank = show(s, 'Mystery Room', ['Nobody Known']);
  assert.deepEqual([blank.g, blank.gv, blank.vg], [[], undefined, undefined]);
  const ov = show(s, 'Bottom of the Hill', ['Nobody Known'], {}, { artists: {}, venues: { 'bottom of the hill': { genre: 'Rock' } } });
  assert.deepEqual([ov.g, ov.gv, ov.vg], [['Rock'], 1, 'Rock'], 'overrides Venues tab beats the registry');
});

test('build: an edited genre is not the venue\'s; an edited venue drops the old default', () => {
  const s = loadScript({ now: '2026-12-23T12:00:00Z' });
  const a = { id: 'a', v: 'X', g: ['Rock'], gv: 1, vg: 'Rock' }, b = { id: 'b', v: 'X', g: ['Rock'], gv: 1, vg: 'Rock' };
  s.applyUserChanges([a, b], { a: { fields: { g: 'Metal' } }, b: { fields: { v: 'Y' } } }, {});
  assert.deepEqual([a.g[0], a.gv, a.vg], ['Metal', undefined, 'Rock']);
  assert.deepEqual([b.v, b.gv, b.vg], ['Y', 1, undefined]);
});

test('feed v2: vg is sent once per venue and comes back on every show', () => {
  const s = loadScript({ now: '2026-12-23T12:00:00Z' });
  const events = [show(s, 'Bottom of the Hill', ['Nobody Known']), show(s, 'Bottom of the Hill', ['Known Act'])];
  const v2 = plain(s.buildFeedV2_({ _meta: {}, events }));
  assert.equal(v2.venues['Bottom of the Hill'].vg, 'Indie/Alt');
  assert.ok(v2.events.every(e => !('vg' in e)));
  const ctx = {}; vm.createContext(ctx);
  vm.runInContext(block('FEED_V2') + '\n;globalThis.h = hydrateFeedEvents;', ctx);
  assert.deepEqual(plain(ctx.h(v2)).map(e => [e.vg, e.gv]), [['Indie/Alt', 1], ['Indie/Alt', undefined]]);
});

test('app: the venue page shows the default once', () => {
  const ctx = {
    GENRES: { rock: { label: 'Rock', color: '#a00' }, metal: { label: 'Metal', color: '#0a0' } },
    GENRE_KEYS_SET: new Set(['rock', 'metal']), SUBGENRES_BY_TOP: {},
    resolveGenre: g => ({ Rock: 'rock', Metal: 'metal' }[g] || 'other'),
  };
  vm.createContext(ctx);
  vm.runInContext(block('CLUTTER') + '\n;globalThis.t = { venueGenreBadge, venueShowChips };', ctx);
  const labels = e => plain(ctx.t.venueShowChips(e)).map(c => c.label);
  assert.equal(ctx.t.venueGenreBadge([{ g: ['Metal'] }, { vg: 'Rock' }]).label, 'Rock');
  assert.equal(ctx.t.venueGenreBadge([{ g: ['Metal'] }]), null);
  assert.deepEqual(labels({ g: ['Rock'], gv: 1 }), []);
  assert.deepEqual(labels({ g: ['Rock'], gv: 1, sg: ['karaoke'] }), ['karaoke'], 'a tag from the listing stays');
  assert.deepEqual(labels({ g: ['Rock'] }), ['Rock']);
  assert.ok(html.includes('...venueShowChips(e).map('));
  assert.ok(html.includes('if (nonEmpty.g) delete out.gv;'));
});

test('app: a hand-set artist genre replaces the venue default even when it is the same genre', () => {
  const ctx = { URL }; vm.createContext(ctx);
  vm.runInContext(block('LINKFIX') + '\n;globalThis.f = applyGenreFixesToEvents;', ctx);
  const [e] = plain(ctx.f([{ a: ['Stiff'], g: ['Rock'], sg: [], gv: 1 }], { stiff: { t: 1, l: {}, g: 'Rock' } }));
  assert.equal(e.gv, undefined);
  assert.deepEqual(e.g, ['Rock']);
});

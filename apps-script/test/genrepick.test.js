'use strict';
// One genre control on artist pages (PWA v19.82, GENREPICK block): pick
// MusicBrainz genres, file the artist under a Bay Shows genre and subgenre, and
// know which picks MusicBrainz lacks.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const m = html.match(/\/\/ GENREPICK_BEGIN[\s\S]*?\/\/ GENREPICK_END/);
assert.ok(m, 'index.html is missing the GENREPICK block');
const ctx = {};
vm.createContext(ctx);
vm.runInContext(m[0] + '\n;globalThis.__g = { genreOptions, genrePicksFromFix, genreFixFromPicks, toggleGenrePick, mbWantedGenres, mbMissingGenres, mbAutoVotes, searchGenres, genreEnterPick, genrePickLabel, mbShownName };', ctx);
const G = ctx.__g;
const plain = o => JSON.parse(JSON.stringify(o));
const O = G.genreOptions(['Punk/HC', 'Indie/Alt', 'Electronic'],
  { 'Punk/HC': ['Hardcore', 'Punk'], 'Indie/Alt': ['Shoegaze/Dream Pop'], Electronic: ['Techno'] },
  { Hardcore: ['crust punk', 'hardcore punk'], Punk: ['pop punk', 'punk'], 'Shoegaze/Dream Pop': ['dream pop', 'shoegaze'], Techno: ['acid techno', 'techno'] },
  { Electronic: ['electronic'] });
const opt = mb => O.find(o => o.mb === mb);

test('options: the plain genre first; app-only where MusicBrainz has no single name', () => {
  assert.deepEqual(plain(O.filter(o => o.sub === 'Hardcore').map(G.genrePickLabel)), ['hardcore punk', 'crust punk']);
  assert.deepEqual(plain(O.filter(o => o.sub === 'Shoegaze/Dream Pop')), [
    { mb: '', top: 'Indie/Alt', sub: 'Shoegaze/Dream Pop' }, { mb: 'dream pop', top: 'Indie/Alt', sub: 'Shoegaze/Dream Pop' }, { mb: 'shoegaze', top: 'Indie/Alt', sub: 'Shoegaze/Dream Pop' }]);
  assert.deepEqual(plain(O.filter(o => o.top === 'Electronic' && !o.sub)), [{ mb: 'electronic', top: 'Electronic', sub: '' }]);
});

test('one tap files a MusicBrainz genre under the app genre and subgenre', () => {
  const fix = plain(G.genreFixFromPicks(G.toggleGenrePick([], opt('crust punk'))));
  assert.deepEqual(fix, { g: 'Punk/HC', s: ['Hardcore'], m: ['crust punk'] });
  let picks = G.genrePicksFromFix(fix, O);
  picks = G.toggleGenrePick(picks, opt('pop punk'));
  picks = G.toggleGenrePick(picks, opt('shoegaze'));
  assert.deepEqual(plain(G.genreFixFromPicks(picks)), { g: 'Punk/HC', s: ['Hardcore', 'Punk'], m: ['crust punk', 'pop punk', 'shoegaze'] }, 'the first pick sets the app genre');
  picks = G.toggleGenrePick(picks, opt('crust punk'));
  picks = G.toggleGenrePick(picks, opt('pop punk'));
  assert.deepEqual(plain(G.genreFixFromPicks(picks)), { g: 'Indie/Alt', s: ['Shoegaze/Dream Pop'], m: ['shoegaze'] });
  assert.equal(G.genreFixFromPicks(G.toggleGenrePick(picks, opt('shoegaze'))).g, '', 'nothing left = automatic');
});

test('genres set before v19.82 still show, and a MusicBrainz genre refines them', () => {
  const old = { g: 'Punk/HC', s: ['Hardcore'] };
  const picks = G.genrePicksFromFix(old, O);
  assert.deepEqual(plain(picks), [{ mb: '', top: 'Punk/HC', sub: 'Hardcore' }]);
  assert.deepEqual(plain(G.mbWantedGenres(old, O)), ['hardcore punk']);
  assert.deepEqual(plain(G.genreFixFromPicks(G.toggleGenrePick(picks, opt('crust punk')))), { g: 'Punk/HC', s: ['Hardcore'], m: ['crust punk'] });
  assert.deepEqual(plain(G.genrePicksFromFix({ g: 'Punk/HC' }, O)), [{ mb: '', top: 'Punk/HC', sub: '' }]);
  assert.deepEqual(plain(G.genrePicksFromFix({ g: 'Punk/HC', m: ['gone'] }, O)), [{ mb: 'gone', top: 'Punk/HC', sub: '' }], 'a genre since dropped from the sheet');
  assert.equal(G.genrePicksFromFix(null, O).length, 0);
});

test('offered to MusicBrainz only when missing there', () => {
  const fix = { g: 'Punk/HC', s: ['Hardcore', 'Punk'], m: ['crust punk', 'pop punk'] };
  const want = G.mbWantedGenres(fix, O);
  assert.deepEqual(plain(want), ['crust punk', 'pop punk']);
  assert.deepEqual(plain(G.mbMissingGenres(want, ['punk', 'crust punk'])), ['pop punk']);
  assert.deepEqual(plain(G.mbMissingGenres(want, ['pop punk', 'crust punk'])), []);
  assert.deepEqual(plain(G.mbWantedGenres({ g: 'Indie/Alt', s: ['Shoegaze/Dream Pop'] }, O)), [], 'a combined subgenre names no one genre');
  assert.deepEqual(plain(G.mbWantedGenres(null, O)), []);
});

test('a genre picked now that MusicBrainz has is voted for; nothing else is', () => {
  const v = (...a) => plain(G.mbAutoVotes(...a));
  assert.deepEqual(v(['punk', 'punk'], ['punk'], ['punk', 'rock'], [], []), ['punk']);
  assert.deepEqual(v([], ['punk'], ['punk'], [], []), [], 'set earlier: no automatic vote');
  assert.deepEqual(v(['crust punk'], ['crust punk'], ['punk'], [], []), [], 'missing there: the Add button');
  assert.deepEqual(v(['punk'], [], ['punk'], [], []), [], 'removed again');
  assert.deepEqual(v(['punk'], ['punk'], ['punk'], ['punk'], []), [], 'already voted');
  assert.deepEqual(v(['punk'], ['punk'], ['punk'], [], ['punk']), [], 'undone or failed');
  assert.deepEqual(v(['punk'], ['punk'], null, [], []), [], 'check failed');
});

test('typing finds genres: exact first, any spelling, any word', () => {
  const f = q => plain(G.searchGenres(q, O, 10).map(G.genrePickLabel));
  assert.equal(f('punk')[0], 'punk');
  assert.ok(f('punk').includes('crust punk'));
  assert.deepEqual(f('punk hard'), ['hardcore punk']);
  assert.deepEqual(f('Dream-Pop')[0], 'dream pop');
  assert.deepEqual(f('dreampop')[0], 'dream pop');
  assert.deepEqual(f('zzz'), []);
  assert.deepEqual(f('  '), []);
});

test('typing finds any part of a word, after names and words that start with it', () => {
  const o = ['shoegaze', 'metalcore', 'post-hardcore', 'hardcore punk', 'coregrind', 'dark core'].map(mb => ({ mb, top: 'X', sub: '' }));
  const f = (q, max) => plain(G.searchGenres(q, o, max || 10).map(G.genrePickLabel));
  assert.deepEqual(f('gaze'), ['shoegaze']);
  assert.deepEqual(f('core'), ['coregrind', 'dark core', 'metalcore', 'hardcore punk', 'post-hardcore']);
  assert.deepEqual(f('core pun'), ['hardcore punk'], 'every typed word must match');
  assert.deepEqual(f('core', 2), ['coregrind', 'dark core'], 'inside-word matches never push out better ones');
});

test('Enter picks only an obvious first result', () => {
  const o = ['doomgaze', 'shoegaze', 'punk', 'pop punk'].map(mb => ({ mb, top: 'X', sub: '' }));
  const enter = q => G.genreEnterPick(q, G.searchGenres(q, o, 40));
  assert.equal(enter('gaze'), false, 'two inside-word matches');
  assert.equal(enter('shoeg'), true);
  assert.equal(enter('hoeg'), true, 'the only match');
  assert.equal(enter('Punk'), true);
  assert.equal(enter('zzz'), false);
});

test('MusicBrainz "dixieland" is shown as trad jazz but saved and sent under its own name', () => {
  const o = G.genreOptions(['Jazz/Soul'], { 'Jazz/Soul': ['Jazz'] }, { Jazz: ['cool jazz', 'dixieland', 'free jazz', 'jazz', 'vocal jazz'] }, {});
  const labels = l => plain(l.map(G.genrePickLabel));
  assert.deepEqual(labels(o.filter(p => p.sub)), ['jazz', 'cool jazz', 'free jazz', 'trad jazz', 'vocal jazz'], 'listed under the name shown');
  for (const q of ['trad', 'trad jazz', 'traditional jazz', 'New Orleans', 'dixieland']) {
    const found = G.searchGenres(q, o, 40);
    assert.deepEqual(labels(found.slice(0, 1)), ['trad jazz'], q);
    assert.equal(G.genreEnterPick(q, found), true, q);
  }
  assert.equal(G.searchGenres('jazz', o, 40).filter(p => p.mb).length, 5, 'listed once, not once per name');
  const fix = G.genreFixFromPicks([o.find(p => p.mb === 'dixieland')]);
  assert.deepEqual(plain(fix), { g: 'Jazz/Soul', s: ['Jazz'], m: ['dixieland'] });
  assert.deepEqual(plain(G.mbWantedGenres(fix, o)), ['dixieland']);
  assert.equal(G.mbShownName('punk'), 'punk');
  assert.ok(html.includes("mbShownName(t) + '\\u201d'"), 'the MusicBrainz line uses the shown name');
});

test('wired up: one control, no Tag genres button', () => {
  assert.ok(!html.includes("'Tag genres ▾'"));
  assert.ok(!html.includes('MbTagPicker({'));
  assert.ok(html.includes('setMbTagChoices(taxonomy && taxonomy.mb, taxonomy && taxonomy.mbTop)'));
});

'use strict';
// Subgenres picked under several genres at once (index.html v19.89). SUBGENREFILTER block.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const m = html.match(/\/\/ SUBGENREFILTER_BEGIN[\s\S]*?\/\/ SUBGENREFILTER_END/);
assert.ok(m, 'index.html is missing the SUBGENREFILTER block');
const ctx = {};
vm.createContext(ctx);
vm.runInContext(m[0] + '\n;globalThis.__t = toggleGenreFilter; globalThis.__p = genreFilterPasses; globalThis.__s = setTagSubgenres;', ctx);
const SUBS = {
  Metal: ['Doom/Sludge/Stoner', 'Thrash'],
  'Indie/Alt': ['Indie Pop', 'Shoegaze/Dream Pop'],
  Electronic: ['House', 'Techno'],
};
const passes = (genre, sg, genres, subs) => ctx.__p(genre, sg, genres, subs, SUBS);
const toggle = (genres, subs, g) => JSON.parse(JSON.stringify(ctx.__t(genres, subs, g, SUBS)));

test('subgenres of different genres: a show with either one passes', () => {
  const genres = ['Metal', 'Indie/Alt'], subs = ['Doom/Sludge/Stoner', 'Shoegaze/Dream Pop'];
  assert.equal(passes('Metal', ['Doom/Sludge/Stoner'], genres, subs), true);
  assert.equal(passes('Indie/Alt', 'Shoegaze/Dream Pop', genres, subs), true);
  assert.equal(passes('Metal', ['Thrash'], genres, subs), false);
  assert.equal(passes('Indie/Alt', undefined, genres, subs), false);
  assert.equal(passes('Electronic', ['House'], genres, subs), false);
});

test('a genre with no subgenre picked shows everything in it', () => {
  const genres = ['Metal', 'Indie/Alt'], subs = ['Shoegaze/Dream Pop'];
  assert.equal(passes('Metal', ['Thrash'], genres, subs), true);
  assert.equal(passes('Metal', undefined, genres, subs), true);
  assert.equal(passes('Indie/Alt', ['Indie Pop'], genres, subs), false);
});

test('a picked subgenre matches in any case, whichever genre the show is filed under', () => {
  assert.equal(passes('Noise/Experimental', ['IDM', 'techno'], ['Electronic'], ['Techno']), true);
});

test('no genre picked: everything passes; a subgenre without its genre is ignored', () => {
  assert.equal(passes('Metal', [], [], []), true);
  assert.equal(passes('Metal', [], undefined, undefined), true);
  assert.equal(passes('Metal', ['Thrash'], ['Metal'], ['House']), true);
});

test('adding a genre keeps picked subgenres; removing one drops only its own', () => {
  assert.deepEqual(toggle(['Metal'], ['Thrash'], 'Indie/Alt'), { genres: ['Metal', 'Indie/Alt'], subgenres: ['Thrash'] });
  assert.deepEqual(toggle(['Metal', 'Indie/Alt'], ['Thrash', 'Indie Pop'], 'Metal'), { genres: ['Indie/Alt'], subgenres: ['Indie Pop'] });
});

test('narrower tags count as their subgenre once the feed says so (v19.90)', () => {
  assert.equal(passes('Electronic', ['tech house'], ['Electronic'], ['House']), false);   // older feed
  ctx.__s({ 'tech house': 'House', bad: 3 });
  assert.equal(passes('Electronic', ['Tech House'], ['Electronic'], ['House']), true);
  assert.equal(passes('Electronic', ['tech house'], ['Electronic'], ['Techno']), false);
  assert.equal(passes('Electronic', ['bad', 'constructor'], ['Electronic'], ['House']), false);
  ctx.__s(undefined);
  assert.equal(passes('Electronic', ['tech house'], ['Electronic'], ['House']), false);
  assert.ok(html.includes('setTagSubgenres(taxonomy && taxonomy.tagSub)'));
});

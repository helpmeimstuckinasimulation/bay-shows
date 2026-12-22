'use strict';
// v2.72: 19hz's "hardcore" (rave) is not the punk kind. splitHardcoreTags_ in
// ArtistLookup.js renames it "hard dance"; punk shows keep "hardcore".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadScript, plain } = require('./harness');

const s = loadScript({ now: '2026-12-22T20:00:00Z' });
// The sheet's mapping as loadTaxonomy() returns it, for the tags used here.
const tx = Object.assign({}, s.__exports.SG2G);
['hard dance', 'happy hardcore', 'gabber', 'hardstyle', 'uptempo', 'house', 'techno', 'hard techno', 'juke', 'footwork',
  'drum and bass', 'jungle', 'club', 'hyperpop', 'electronic', 'trance'].forEach(t => { tx[t] = 'Electronic'; });
const split = (tags, hz, bill) => plain(s.splitHardcoreTags_(tags, hz, bill || [], tx));

test('rave tags: "hardcore" becomes "hard dance", once', () => {
  assert.deepEqual(split(['hard dance', 'hardcore', 'happy hardcore'], true), ['hard dance', 'happy hardcore']);
  assert.deepEqual(split(['hardcore', 'juke', 'footwork'], true), ['hard dance', 'juke', 'footwork']);
  assert.deepEqual(split(['hardcore', 'hard dance'], true), ['hard dance']);
  assert.deepEqual(split(['hardcore'], true), ['hard dance'], 'horsegiirL: nothing else to go on, 19hz tag');
  assert.deepEqual(split(['Hardcore', 'gabber'], false), ['hard dance', 'gabber'], 'other sources go by the other tags');
});

test('punk keeps "hardcore"', () => {
  assert.deepEqual(split(['hardcore', 'punk'], true), ['hardcore', 'punk']);
  assert.deepEqual(split(['hardcore', 'punk', 'electronic'], true), ['hardcore', 'punk', 'electronic'], 'a tie stays punk');
  assert.deepEqual(split(['hardcore'], true, ['Punk/HC']), ['hardcore'], 'a punk bill 19hz also lists');
  assert.deepEqual(split(['hardcore'], true, ['Metal']), ['hardcore']);
  assert.deepEqual(split(['hardcore'], false), ['hardcore'], 'not a 19hz tag');
  assert.deepEqual(split(['house', 'happy hardcore'], true), ['house', 'happy hardcore'], 'no bare "hardcore": untouched');
});

test('every "hardcore" listing in the 19hz fixture comes out Electronic, not Punk/HC', () => {
  const rows = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', '19hz.expected.json'), 'utf8'));
  const list = (Array.isArray(rows) ? rows : rows.oneOff).map(r => plain(s.parse19hzTitle(r.title))).filter(p => p.genres.includes('hardcore'));
  assert.ok(list.length >= 8, 'fixture has them');
  list.forEach(p => {
    const tags = split(p.genres, true);
    assert.ok(!tags.includes('hardcore'), p.artists[0]);
    const g = plain(s.inferGenres(tags, 'Somewhere', p.artists, {}, {}, {}, tx));
    assert.ok(g.includes('Electronic') && !g.includes('Punk/HC'), `${p.artists[0]}: ${g}`);
  });
});

test('built show: genre and chips agree', () => {
  const build = (title, mbCache) => {
    const parsed = s.parse19hzTitle(title);
    const ev = { _parsed: parsed, date: '2027-01-02', title, venue: '', area: '', time_start: '', time_end: '' };
    return plain(s.classifyEvent(ev, { events: {} }, mbCache || {}, {}, {}, tx));
  };
  const rave = build('Rave: Briggs, Zero @ TBA (San Francisco)hardcore, juke');
  assert.deepEqual([rave.g, rave.sg], [['Electronic'], ['hard dance', 'juke']]);
  const punk = build('Gorilla Biscuits @ 924 Gilman (Berkeley)hardcore', { 'gorilla biscuits': { tags: [{ name: 'hardcore punk', count: 5 }] } });
  assert.deepEqual([punk.g, punk.sg], [['Punk/HC'], ['hardcore']]);
});

test('artists: a gabber DJ is Electronic; a band with some electronic tags stays punk', () => {
  const g = tags => s.tagsToGenreWithTaxonomy(tags.map(([name, count]) => ({ name, count })), tx);
  assert.equal(g([['speedcore', 8], ['hardcore', 7], ['gabber', 6]]), 'Electronic');
  assert.equal(g([['hardcore', 8], ['electronic', 3]]), 'Punk/HC');
  assert.equal(g([['hardcore punk', 7], ['hardcore', 2]]), 'Punk/HC');
});

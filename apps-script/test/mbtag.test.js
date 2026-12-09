'use strict';
// "Tag on MusicBrainz" / "Add to MusicBrainz" artist-page link (index.html v19.32, MBTAG block).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function load() {
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
  const m = html.match(/\/\/ MBTAG_BEGIN[\s\S]*?\/\/ MBTAG_END/);
  assert.ok(m, 'index.html is missing the MBTAG_BEGIN/END block');
  const ctx = { URLSearchParams };
  vm.createContext(ctx);
  vm.runInContext(m[0] + '\n;globalThis.__m = { mbTagLink };', ctx);
  return ctx.__m.mbTagLink;
}

const ID = 'a74b1b7f-71a5-4011-9441-d0b5e4122711';

test('known MBID links to the tag page', () => {
  const f = load();
  for (const u of [`https://musicbrainz.org/artist/${ID}`, `https://musicbrainz.org/artist/${ID}/`, `https://musicbrainz.org/artist/${ID.toUpperCase()}`]) {
    const r = f(u, 'Radiohead');
    assert.equal(r.href, `https://musicbrainz.org/artist/${ID}/tags`);
    assert.equal(r.label, 'Tag on MusicBrainz');
  }
});

test('no MBID opens the seeded create form', () => {
  const f = load();
  for (const u of [undefined, '', 'https://musicbrainz.org/search?query=x', `https://evil.com/artist/${ID}`,
                   `https://musicbrainz.org.evil.com/artist/${ID}`, `https://musicbrainz.org/artist/${ID}/edit`]) {
    const r = f(u, ' Sad & Lonely Boys ');
    assert.equal(r.label, 'Add to MusicBrainz', String(u));
    assert.equal(r.href, 'https://musicbrainz.org/artist/create?edit-artist.name=Sad+%26+Lonely+Boys');
  }
});

test('no MBID and no name gives nothing', () => {
  const f = load();
  assert.equal(f(undefined, ''), null);
  assert.equal(f(null, null), null);
});

'use strict';
// The public user guide and change log (docs/*.md, copied to Google Docs by
// PublicDocs.js) keep up with the app, and the app links to the same Docs.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadScript, plain } = require('./harness');

const ROOT = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('index.html'), guide = read('docs/USER_GUIDE.md'), log = read('docs/CHANGELOG.md');
const release = html.match(/const APP_RELEASE\s*=\s*'([\d.]+)'/)[1];

test('the change log starts with this release', () => {
  assert.equal((log.match(/^- \*\*([\d.]+)\*\*/m) || [])[1], release,
    `add "- **${release}** What changed, in plain words." at the top of docs/CHANGELOG.md`);
});

test('the user guide has been checked for this release', () => {
  assert.equal((guide.match(/^Covers version ([\d.]+\d)/m) || [])[1], release,
    `update docs/USER_GUIDE.md for what changed, then set "Covers version ${release}"`);
});

function fakes() {
  const docs = {}, fetched = [];
  const files = { 'USER_GUIDE.md': guide, 'CHANGELOG.md': log };
  let status = 200;
  const s = loadScript();
  s.Utilities.DigestAlgorithm = { SHA_256: 1 };
  s.Utilities.Charset = { UTF_8: 1 };
  s.Utilities.computeDigest = (_, t) => [...crypto.createHash('sha256').update(t, 'utf8').digest()].map((b) => (b > 127 ? b - 256 : b));
  s.UrlFetchApp = { fetch: (u) => { fetched.push(u); return { getResponseCode: () => status, getContentText: () => files[u.split('/').pop()] }; } };
  s.LockService = { getUserLock: () => ({ tryLock: () => true, releaseLock() {} }) };
  const cache = {};
  s.CacheService = { getScriptCache: () => ({ get: (k) => cache[k] || null, put: (k, v) => { cache[k] = v; } }) };
  const el = (kind, text) => {
    const e = { kind, text, bold: [], links: [], setHeading(h) { e.heading = h; return e; }, setGlyphType() { return e; } };
    const inside = (a, b) => assert.ok(a >= 0 && b >= a && b < text.length, 'range inside the text');
    e.editAsText = () => ({
      setAttributes(a, b) { inside(a, b); },
      setBold(a, b) { inside(a, b); e.bold.push(text.slice(a, b + 1)); },
      setLinkUrl(a, b, u) { inside(a, b); e.links.push([text.slice(a, b + 1), u]); },
    });
    return e;
  };
  s.DocumentApp = {
    ParagraphHeading: { HEADING1: 1, HEADING2: 2, HEADING3: 3, NORMAL: 0 }, GlyphType: { BULLET: 'b' },
    Attribute: { BOLD: 'B', LINK_URL: 'L', UNDERLINE: 'U', FOREGROUND_COLOR: 'F' },
    openById: (id) => {
      const d = docs[id] = docs[id] || { kids: [el('p', '')], saves: 0 };
      const add = (e) => { d.kids.push(e); return e; };
      return { saveAndClose() { d.saves++; }, getBody: () => ({
        clear() { assert.equal(d.kids[d.kids.length - 1].kind, 'p', 'ends in a paragraph'); d.kids = [el('p', '')]; }, getNumChildren: () => d.kids.length, getChild: (i) => d.kids[i],
        removeChild(e) { d.kids.splice(d.kids.indexOf(e), 1); },
        appendParagraph: (t) => add(el('p', t)), appendListItem: (t) => add(el('li', t)),
      }) };
    },
  };
  return { s, docs, files, fetched, fail: () => { status = 500; } };
}

test('both files are written whole, with no Markdown left over', () => {
  const { s, docs } = fakes();
  const out = plain(s.syncPublicDocs_());
  for (const [f, src] of [['USER_GUIDE.md', guide], ['CHANGELOG.md', log]]) {
    assert.equal(out[f], crypto.createHash('sha256').update(src).digest('hex'));
    const kids = docs[s.PUBLIC_DOCS_.find((d) => d.file === f).id].kids;
    assert.equal(kids.length, src.split('\n').filter((l) => l.trim()).length);
    assert.equal(kids[0].heading, 1);
    for (const k of kids) {
      assert.doesNotMatch(k.text, /\*\*|\]\(|^#|^- /, k.text);
      for (const [, u] of k.links) assert.match(u, /^https:\/\//);
    }
  }
});

test('bold and links land on the right words; the files link to each other as Docs', () => {
  const { s } = fakes();
  const b = plain(s.parsePublicDoc_('- **Star it.** See the [change log](CHANGELOG.md).'))[0];
  assert.equal(b.type, 'li');
  assert.equal(b.text, 'Star it. See the change log.');
  assert.deepEqual(b.marks[0], { s: 0, e: 7, bold: true });
  assert.equal(b.text.slice(b.marks[1].s, b.marks[1].e + 1), 'change log');
  assert.match(b.marks[1].url, /docs\.google\.com\/document\/d\/1RmbBXX/);
});

test('unchanged files are left alone; a failed or odd download never empties a Doc', () => {
  const f = fakes();
  f.s.syncPublicDocs_(); f.s.syncPublicDocs_();
  const all = () => Object.values(f.docs);
  assert.deepEqual(all().map((d) => d.saves), [1, 1]);
  f.files['CHANGELOG.md'] = 'Not found';
  assert.equal(f.s.syncPublicDocs_().failed, 'Error: HTTP 200, 9 characters');
  f.fail();
  assert.equal(f.s.syncPublicDocs_().failed.includes('HTTP 500'), true);
  assert.deepEqual(all().map((d) => d.saves), [1, 1]);
});

test('a Doc that ends in a bullet can be written again', () => {
  const f = fakes();
  f.s.syncPublicDocs_();
  f.files['CHANGELOG.md'] = log + '\n- One more.';
  const out = f.s.syncPublicDocs_();
  assert.equal(out.failed, undefined);
  const kids = f.docs[f.s.PUBLIC_DOCS_[1].id].kids;
  assert.equal(kids[kids.length - 1].text, 'One more.');
});

test('the public URL copies main only, once a minute', () => {
  const f = fakes();
  assert.ok(f.s.publicDocsRequest_()['CHANGELOG.md']);
  assert.deepEqual(plain(f.s.publicDocsRequest_()), { wait: true });
  assert.equal(f.fetched.length, 2);
  for (const u of f.fetched) assert.match(u, /\/bay-shows\/main\/docs\//);
});

const ctx = vm.createContext({});
vm.runInContext(html.match(/\/\/ VERSION_BEGIN[\s\S]*?\/\/ VERSION_END/)[0] +
  '\n;globalThis.x = { USER_GUIDE_URL, CHANGELOG_URL, versionIn, versionNewer, versionStatus };', ctx);

test('the app links to the Docs the script writes', () => {
  const { s } = fakes();
  assert.deepEqual([ctx.x.USER_GUIDE_URL, ctx.x.CHANGELOG_URL], plain(s.PUBLIC_DOCS_).map((d) => s.publicDocUrl_(d.id)));
});

test('live version check', () => {
  const { versionIn, versionNewer, versionStatus } = ctx.x;
  assert.equal(versionIn(read('sw.js')), release);
  assert.equal(versionIn('<html>'), null);
  assert.ok(versionNewer('19.100', '19.99') && versionNewer('20', '19.99'));
  assert.ok(!versionNewer('19.75', '19.75') && !versionNewer('19.9', '19.75'));
  assert.match(versionStatus('19.75', '19.76'), /19\.76 is live/);
  assert.match(versionStatus('19.75', '19.75'), /This is the live version/);
  assert.match(versionStatus('19.75', ''), /Could not check/);
});

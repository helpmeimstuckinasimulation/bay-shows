/**
 * Public user guide and change log (v2.76).
 *
 * docs/USER_GUIDE.md and docs/CHANGELOG.md on main are the originals. This copies
 * them into two Google Docs in the project's Drive folder (link-shared, read
 * only; the app links to them), in place, so their links never change. Edits
 * made in the Docs themselves are overwritten the next time the file changes.
 *
 * Runs after each build, and when .github/workflows/publish-docs.yml calls
 * /exec?docs=sync after a merge. That URL is public, so it takes no input: it
 * only ever copies main, at most once a minute. Off: PUBLIC_DOCS_OFF=1.
 */
var PUBLIC_DOCS_RAW_ = 'https://raw.githubusercontent.com/helpmeimstuckinasimulation/bay-shows/main/docs/';
var PUBLIC_DOCS_ = [
  { file: 'USER_GUIDE.md', id: '140OiYomSI4CDOl-UcvqiewL6YeXI-WATvI_0Vgivm1s' },
  { file: 'CHANGELOG.md',  id: '1RmbBXX-5Ju2zLP6wpYbP1gsWi0f3d-qRu7s74r1y6Dg' },
];
function publicDocUrl_(id) { return 'https://docs.google.com/document/d/' + id + '/edit?usp=sharing'; }

function publicDocHash_(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)
    .map(function(b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}

// Inline Markdown -> {text, marks: [{s, e, bold | url}]}, e inclusive. Only what
// the two files use: **bold** and [text](url), links allowed inside bold.
function parseDocInline_(src) {
  var text = '', marks = [], boldFrom = -1, re = /\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g, last = 0, m;
  while ((m = re.exec(src))) {
    text += src.slice(last, m.index);
    last = re.lastIndex;
    if (m[0] === '**') {
      if (boldFrom < 0) boldFrom = text.length;
      else { if (text.length > boldFrom) marks.push({ s: boldFrom, e: text.length - 1, bold: true }); boldFrom = -1; }
    } else {
      var other = PUBLIC_DOCS_.filter(function(d) { return d.file === m[2]; })[0];
      marks.push({ s: text.length, e: text.length + m[1].length - 1, url: other ? publicDocUrl_(other.id) : m[2] });
      text += m[1];
    }
  }
  return { text: text + src.slice(last), marks: marks };
}

// Markdown -> [{type: 'h1' | 'h2' | 'h3' | 'li' | 'p', text, marks}]. One line per
// block; blank lines are skipped.
function parsePublicDoc_(md) {
  return md.split(/\r?\n/).filter(function(l) { return l.trim(); }).map(function(l) {
    var h = /^(#{1,3})\s+(.*)$/.exec(l), li = /^\s*-\s+(.*)$/.exec(l);
    var block = parseDocInline_((h ? h[2] : li ? li[1] : l).trim());
    block.type = h ? 'h' + h[1].length : li ? 'li' : 'p';
    return block;
  });
}

function writePublicDoc_(id, blocks) {
  var doc = DocumentApp.openById(id), body = doc.getBody(), H = DocumentApp.ParagraphHeading, A = DocumentApp.Attribute;
  var heads = { h1: H.HEADING1, h2: H.HEADING2, h3: H.HEADING3 };
  // A new paragraph can take on the one before it (a bold or linked ending).
  var plain = {};
  [A.BOLD, A.LINK_URL, A.UNDERLINE, A.FOREGROUND_COLOR].forEach(function(k) { plain[k] = null; });
  // clear() can refuse a Doc that ends in a bullet, as the change log does.
  body.appendParagraph('');
  body.clear();
  blocks.forEach(function(b) {
    var el = b.type === 'li' ? body.appendListItem(b.text).setGlyphType(DocumentApp.GlyphType.BULLET) : body.appendParagraph(b.text);
    el.setHeading(heads[b.type] || H.NORMAL);
    var t = el.editAsText();
    t.setAttributes(0, b.text.length - 1, plain);
    b.marks.forEach(function(k) { if (k.bold) t.setBold(k.s, k.e, true); else t.setLinkUrl(k.s, k.e, k.url); });
  });
  // clear() leaves one empty paragraph, which is now the first.
  if (body.getNumChildren() > blocks.length) body.removeChild(body.getChild(0));
  doc.saveAndClose();
}

// Copies each file that changed since it was last published. Returns
// {file: sha256 of what the Doc now holds}, which the workflow waits for.
function syncPublicDocs_() {
  var props = PropertiesService.getScriptProperties(), out = {};
  if (props.getProperty('PUBLIC_DOCS_OFF') === '1') return { off: true };
  var lock = LockService.getUserLock();
  if (!lock.tryLock(1000)) return { busy: true };
  try {
    PUBLIC_DOCS_.forEach(function(d) {
      var key = 'PUBLIC_DOC_SHA_' + d.file, done = props.getProperty(key);
      try {
        var r = UrlFetchApp.fetch(PUBLIC_DOCS_RAW_ + d.file, { muteHttpExceptions: true });
        var md = r.getResponseCode() === 200 ? r.getContentText('UTF-8') : '';
        if (!/^# Bay Shows /.test(md) || md.length < 500) throw new Error('HTTP ' + r.getResponseCode() + ', ' + md.length + ' characters');
        var sha = publicDocHash_(md);
        if (sha !== done) {
          writePublicDoc_(d.id, parsePublicDoc_(md));
          props.setProperty(key, sha);
          done = sha;
          Logger.log('publicDocs: updated ' + d.file);
        }
      } catch (e) { Logger.log('publicDocs: ' + d.file + ' not updated: ' + e); out.failed = String(e).slice(0, 200); }
      out[d.file] = done || null;
    });
  } finally { lock.releaseLock(); }
  return out;
}

function syncPublicDocsAfterBuild_() {
  try { syncPublicDocs_(); } catch (e) { Logger.log('publicDocs: ' + e); }
}

// GET /exec?docs=sync
function publicDocsRequest_() {
  var cache = CacheService.getScriptCache();
  if (cache.get('public-docs-sync')) return { wait: true };
  cache.put('public-docs-sync', '1', 60);
  return syncPublicDocs_();
}

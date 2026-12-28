// ─── Act name capitalization (v2.96) ──────────────────────────────────────────
// Some sources shout (The Knockout and Halcyon type everything on DICE in caps)
// and The List capitalizes every word ("Book Of Love"). Runs in buildBayShows on
// classified shows, before user edits, so a name someone typed is never changed.
// Only the capitals of `a` change: ids, meta keys, follows and lookups all ignore
// case, so nothing else moves. In order:
//   1. The act's confirmed MusicBrainz name when it has the same letters and is in
//      mixed case (Andy McKee, Los Inquietos del Norte). MusicBrainz names all in
//      caps or lower case are not taken: many are only a logo's style (CAKE). But
//      a one-word name in caps there too (MIKE) stays in caps.
//   2. Shouted names in heading case. A phrase always counts as shouting. A single
//      word may be a chosen style (GVBE, JTVK), so it counts only when it's long and
//      reads as a word, or when most names from that venue's source are in caps.
//   3. Small words inside a name go lower case.
// All-lowercase names (fakemink) are left alone: they are nearly always on purpose.
// Off: Script Property NAME_CASE_OFF=1.

var NAME_CASE_SMALL_ = /^(?:and|or|of|the|in|on|at|for|to|from|with|a|an)$/i;
var NAME_CASE_KEEP_ = {};
('DJ MC SF LA NYC NYE NYD USA UK VIP TRL EDM TV EP LP LGBTQ LGBTQIA NCAA NBA WNBA LOVB BBQ BYOB SJ AI AC DC ' +
 'II III IV VI VII VIII IX SFJAZZ KQED JUSTB').split(' ').forEach(function(w) { NAME_CASE_KEEP_[w] = true; });
var NAME_CASE_ABBR_ = /^(?:DR|MR|MRS|MS|JR|SR|ST|VS|FT|PT|MT)$/;   // no vowel, but not initials
var NAME_CASE_ORDINAL_ = /^\d+(?:st|nd|rd|th|s|mm)$/i;
var NAME_CASE_WORD_ = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu;
var NAME_CASE_INITIALS_ = /^[^\p{L}]*\p{L}(?:\.\p{L})+\.?[^\p{L}]*$/u;   // H.E.R., T.K.O.
var NAME_CASE_LOUD_MIN_ = 4;

function nameCaseLetters_(s) { return String(s || '').replace(/[^\p{L}]/gu, ''); }
function nameCaseIsUpper_(s) { var l = nameCaseLetters_(s); return !!l && l === l.toUpperCase() && l !== l.toLowerCase(); }
function nameCaseVowels_(w) { return (w.normalize('NFD').match(/[aeiouy]/gi) || []).length; }

// One shouted word in heading case; initials and codes come back unchanged.
function nameCaseWord_(w) {
  if (NAME_CASE_ORDINAL_.test(w)) return w.toLowerCase();
  if (/\p{N}/u.test(w) || w.length < 2 || NAME_CASE_KEEP_[w]) return w;
  if (w === 'DJS' || w === 'MCS') return w.slice(0, 2) + 's';
  if (w.length <= 3 && !nameCaseVowels_(w) && !NAME_CASE_ABBR_.test(w)) return w;
  var pre = /^(?:[OD]['’]|MC(?=[B-DF-HJ-NP-TV-Z]\p{L}{2}))/u.exec(w);   // O'Brien, D'Angelo, McGee
  var head = pre ? pre[0].charAt(0) + pre[0].slice(1).toLowerCase() : '';
  var rest = w.slice(head.length);
  return head + rest.charAt(0) + rest.slice(1).toLowerCase();
}

// A lone shouted word that is long and reads as a word: INTERZONE, not ARMNHMR.
function nameCaseReadable_(w) { return !/\p{N}/u.test(w) && w.length >= 6 && nameCaseVowels_(w) >= 2 && !NAME_CASE_KEEP_[w]; }

// Words of s: {w, i (offset), gap (text since the previous word)}.
function nameCaseWords_(s) {
  var out = [], end = 0;
  s.replace(NAME_CASE_WORD_, function(w, i) { out.push({ w: w, i: i, gap: s.slice(end, i) }); end = i + w.length; return w; });
  return out;
}

// loud: this venue's source types most names in caps.
function fixNameCase_(name, loud) {
  var s = String(name || '');
  var words = nameCaseWords_(s);
  if (!words.length || nameCaseLetters_(s) === nameCaseLetters_(s).toLowerCase()) return s;

  // Shouted runs: neighboring caps words with only spaces and light punctuation between.
  var runs = [], run = null;
  words.forEach(function(x) {
    var numeric = !/\p{L}/u.test(x.w) || (NAME_CASE_ORDINAL_.test(x.w) && !nameCaseIsUpper_(x.w));
    var caps = !numeric && nameCaseIsUpper_(x.w);
    if (run && (caps || numeric) && /^[\s.,&+'’"*-]*$/.test(x.gap)) { run.push(x); return; }
    run = caps ? [x] : null;
    if (run) runs.push(run);
  });
  var whole = nameCaseIsUpper_(s);
  runs.forEach(function(r) {
    var spelled = r.filter(function(x) { return nameCaseLetters_(x.w).length > 1 && !/\p{N}/u.test(x.w); });
    var longest = spelled.reduce(function(n, x) { return Math.max(n, x.w.length); }, 0);
    var one = spelled.length === 1 ? spelled[0].w : '';
    // Three short words (THE LOW FOG) are a phrase too; two (DJ EZ) may be initials.
    var shout = (spelled.length > 1 && longest >= 4) || (spelled.length > 2 && spelled.every(function(x) { return nameCaseVowels_(x.w) > 0; })) || (one && nameCaseReadable_(one)) ||
                (loud && whole && longest >= 4 && spelled.some(function(x) { return nameCaseVowels_(x.w) > 0; }));
    if (!shout) return;
    r.forEach(function(x) {
      var from = s.lastIndexOf(' ', x.i) + 1, to = s.indexOf(' ', x.i);
      if (NAME_CASE_INITIALS_.test(s.slice(from, to === -1 ? s.length : to))) return;
      x.out = nameCaseWord_(x.w);
    });
  });

  // Small words between two others, not after a break ("Purge: The", "A + The B", "DJ The").
  return words.map(function(x, i) {
    var w = x.out || x.w, prev = words[i - 1], next = words[i + 1];
    if (NAME_CASE_SMALL_.test(w) && w !== w.toLowerCase() && (w !== w.toUpperCase() || w.length === 1) &&
        prev && next && /^\s+(?:&\s+)?$/.test(x.gap) && /^\s/.test(next.gap) && !/^\s*[-–—|:•+]/.test(next.gap) &&
        !/^(?:dj|mc)$/i.test(prev.w) &&
        // "Vitamin A Band": a lone A is an article only after a small word or "It's".
        (w !== 'A' || NAME_CASE_SMALL_.test(prev.w) || /['’]s$/i.test(prev.w))) w = w.toLowerCase();
    return x.gap + w;
  }).join('') + s.slice(words[words.length - 1].i + words[words.length - 1].w.length);
}

// The act's confirmed MusicBrainz name when only its capitals differ, or ''.
function mbNameCase_(name, mbCache) {
  var e = mbCache && mbCache[artistCacheKey(name)];
  if (!e || !e.mbName || weakLookupLinks_(e)) return '';
  return e.mbName.toLowerCase() === String(name).toLowerCase() ? e.mbName : '';
}

function actNameCase_(name, loud, mbCache) {
  var s = String(name || ''), letters = nameCaseLetters_(s);
  var upper = nameCaseIsUpper_(s), oneWord = upper && !/\s/.test(s.trim());
  // Short codes (NSQK, ALO): a same-name match in mixed case is likely someone else.
  var code = oneWord && (letters.length < 4 || !nameCaseVowels_(letters));
  // A one-word name already in normal case stays too (Lisa, not LiSA).
  var mb = code || (!upper && !/\s/.test(s.trim())) ? '' : mbNameCase_(s, mbCache);
  if (mb) {
    if (oneWord && nameCaseIsUpper_(mb)) return s;
    var first = letters && nameCaseLetters_(mb).charAt(0);
    if (first && first !== first.toLowerCase() && !nameCaseIsUpper_(mb)) return fixNameCase_(mb, false);
  }
  return fixNameCase_(s, loud);
}

// Rewrites `a` on classified shows in place. Never throws.
function applyNameCase_(events, mbCache) {
  try {
    if (PropertiesService.getScriptProperties().getProperty('NAME_CASE_OFF') === '1') { Logger.log('nameCase: off'); return 0; }
    var key = function(ev) { return ev.s + '|' + ev.v; }, seen = {};
    events.forEach(function(ev) {
      if (ev.community) return;
      var g = seen[key(ev)] || (seen[key(ev)] = { all: {}, up: {} });
      (ev.a || []).forEach(function(a) {
        if (nameCaseLetters_(a).length < 4) return;
        g.all[a] = 1;
        if (nameCaseIsUpper_(a)) g.up[a] = 1;
      });
    });
    var changed = {};
    events.forEach(function(ev) {
      if (ev.community || !Array.isArray(ev.a)) return;
      var g = seen[key(ev)], up = Object.keys(g.up).length;
      var loud = up >= NAME_CASE_LOUD_MIN_ && up * 2 > Object.keys(g.all).length;
      ev.a = ev.a.map(function(a) {
        var out = actNameCase_(a, loud, mbCache);
        if (out !== a) changed[a] = out;
        return out;
      });
    });
    var list = Object.keys(changed);
    Logger.log('nameCase: ' + list.length + ' names: ' + list.slice(0, 40).map(function(a) { return a + ' -> ' + changed[a]; }).join('; '));
    return list.length;
  } catch (e) {
    Logger.log('nameCase failed (names stay as listed): ' + e);
    return 0;
  }
}

// ─── Cross-source duplicate matching (v2.36) ───────────────────────────────────
// Used by mergeEvents (Code.js). Matching only: event ids and meta keys still come
// from venueSlug() and the first act, exactly as before, so stars, hidden shows,
// calendar UIDs and first-seen (NEW / digest) stamps keep their keys.
//
// Two listings are the same show when, on the same date:
//   - their venues share a dedupe venue key (venueSlug without a leading "the",
//     theater == theatre, no punctuation, plus DEDUPE_VENUE_ALIASES), and
//   - they share an act name (dedupeActParts: names split on / , w/ & + b2b ::,
//     promoter prefixes and "presents"/"presented by" tails dropped), and
//   - their start times are at most DEDUPE_MAX_TIME_GAP_MINS apart (doors vs show
//     differ by 30-60 min; the guard keeps an early and a late show of the same
//     program apart). A listing without a time passes the time check.
// Series words (SF Sketchfest, NYE, matinee, ...) never count as a shared act.
// A same-time rule for listings that share no names was audited and deliberately
// left out (multi-room venues, twin shows): see the 2026-12-07 duplicate audit.

var DEDUPE_MAX_TIME_GAP_MINS = 90;

// Extra venue keys (after normalization) that name the same room.
var DEDUPE_VENUE_ALIASES = {
  'kuumbwajazzcenter':      'kuumbwa',
  '49sstadium':             'levisstadium',
  '49ersstadium':           'levisstadium',
  'levisstadiumsantaclara': 'levisstadium',
  'greatamercanmusichall':  'greatamericanmusichall',   // The List typo
  'shedaatpier48':          'pier48',
  'shorelineamphitheatremountainview': 'shorelineamphitheatre',   // The List, with the city
};

// Name parts that say what kind of night it is, not who plays.
var DEDUPE_SERIES_WORDS = {
  sfsketchfest: 1, sketchfest: 1, nye: 1, newyearseve: 1, newyearsday: 1, nyd: 1,
  matinee: 1, matineeshow: 1, freematineeshow: 1, tba: 1, tbd: 1, more: 1, guests: 1,
  specialguest: 1, specialguests: 1, djs: 1, dj: 1, live: 1, livemusic: 1, dancparty: 1,
  earlyshow: 1, lateshow: 1, danceparty: 1, holidayparty: 1, christmasparty: 1, halloween: 1, comedy: 1,
};

// Placeholder venues: two listings "at TBA" are not the same place.
var DEDUPE_NO_VENUE = { tba: 1, tbd: 1, tbaannounced: 1, secretlocation: 1, undisclosed: 1, various: 1 };

function dedupeVenueKey(name) {
  var k = venueSlug(name || '').replace(/^the-/, '').replace(/theater/g, 'theatre').replace(/-/g, '');
  return DEDUPE_VENUE_ALIASES[k] || k;
}

function dedupeVenueOf(ev) {
  if (ev._parsed) return ev._parsed.venue || '';
  if (ev.title !== undefined) return parse19hzTitle(ev.title).venue || '';   // 19hz: ev.venue is another column
  return ev.venue || '';
}

function dedupeCityOf(ev) {
  if (ev._parsed) return ev._parsed.city || '';
  if (ev.title !== undefined) return parse19hzTitle(ev.title).city || '';
  return ev._city || '';
}

function dedupeActsOf(ev) {
  if (ev._parsed) return ev._parsed.artists || [];
  if (ev.title !== undefined) return parse19hzTitle(ev.title).artists || [];
  return ev.bands || [];
}

// Act-name keys for one listing. venueKey parts are dropped ("@ Public Works",
// "Presented by Public Works") so a venue name can't make two shows match.
// v2.85: a leading "The" doesn't count ("THE ACES" / "Aces"), and a name with a
// note in parentheses also counts without it. lead (optional array) collects what
// comes before a colon ("Gibby Haynes: Butthole Surfer Mania" -> gibbyhaynes),
// which dedupeSameShow uses only against The List.
function dedupeActParts(acts, venueKey, lead) {
  var out = [];
  function add(p, into) {
    var k = rlBandKey(String(p).trim().replace(/^the\s+(?=\S)/i, ''));
    if (k.length < 3 || !/[a-z]/.test(k) || DEDUPE_SERIES_WORDS[k]) return;
    if (venueKey && (k === venueKey || k.indexOf(venueKey) !== -1)) return;
    if (into.indexOf(k) === -1) into.push(k);
  }
  (acts || []).forEach(function(raw) {
    var s = String(raw || '');
    var dc = s.indexOf('::');                         // "Snail Mail :: Rio Theatre :: Santa Cruz 3 / 24"
    if (dc > 0) s = s.substring(0, dc);
    s = s.replace(/\s+(?:presented by|presents|live at|@)\s+.*$/i, '');
    s.split(/\s*(?:\/|,|\||\+|•|·|>|\bw\/|\bwith\b|\bfeat\.?|\bft\.?|\bb2b\b|\bvs\.?|&|\band\b|\s[–—-]\s)\s*/i).forEach(function(p) {
      var colon = lead && p.match(/^([^:]*\S)\s*:\s+\S/);
      if (colon) add(colon[1], lead);
      p = p.replace(/^[^:]*\S\s*:\s+(?=\S)/, '');     // "CERTIFIED FREAK: JIGGLE ALL THE WAY" -> the act
      p = p.replace(/^(?:an evening with|a night with|evening with|(?:free )?matinee show|nye|new year'?s eve)\b\s*[:\-]?\s*/i, '');
      add(p, out);
      var bare = p.replace(/\s*[(\[][^)\]]*[)\]]?/g, ' ').trim();
      if (bare && bare !== p) add(bare, out);
    });
  });
  return out;
}

function dedupePartsMatch(pa, pb) {
  if (!pa.length || !pb.length) return false;
  var i, j;
  for (i = 0; i < pa.length; i++) if (pb.indexOf(pa[i]) !== -1) return true;
  var ja = pa.join('|'), jb = pb.join('|');
  for (i = 0; i < pa.length; i++) if (pa[i].length >= 6 && jb.indexOf(pa[i]) !== -1) return true;
  for (j = 0; j < pb.length; j++) if (pb[j].length >= 6 && ja.indexOf(pb[j]) !== -1) return true;
  // v2.85: one letter off in a long name ("Eliza Gikyson"). Not names with digits
  // ("night1" / "night2").
  for (i = 0; i < pa.length; i++) for (j = 0; j < pb.length; j++) {
    if (Math.min(pa[i].length, pb[j].length) >= 8 && !/\d/.test(pa[i] + pb[j]) && mbEditDistance1(pa[i], pb[j])) return true;
  }
  return false;
}

// Start time in minutes after midnight, or null. 19hz: time_start; venue sources
// and The List: first clock time in meta ("7pm/8pm · All ages", "8:00 PM · $25").
function dedupeStartMins(ev) {
  var t = ev.time_start || ev.tStart || ev.meta || ev.time || '';
  var m = String(t).toLowerCase().match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)/);
  if (!m) return null;
  var h = parseInt(m[1], 10) % 12 + (m[3] === 'pm' ? 12 : 0);
  return h * 60 + (m[2] ? parseInt(m[2], 10) : 0);
}

function dedupeTimesClose(a, b, maxGap) {
  var ta = dedupeStartMins(a), tb = dedupeStartMins(b);
  if (ta === null || tb === null) return true;
  var gap = Math.abs(ta - tb);
  gap = Math.min(gap, 1440 - gap);                    // 11:30pm vs 12:30am
  return gap <= (maxGap === undefined ? DEDUPE_MAX_TIME_GAP_MINS : maxGap);
}

// Cached per-listing match info: {vk, parts}. Kept off the event object because
// updateMeta fingerprints the raw event (a new field would mark every show modified).
var _dedupeCache = new WeakMap();
function dedupeInfo(ev) {
  var info = _dedupeCache.get(ev);
  if (!info) {
    var v = dedupeVenueOf(ev), inTown = venueInTown_(v, dedupeCityOf(ev));   // v2.85
    var vk = dedupeVenueKey(inTown ? inTown.name : v), lead = [];
    info = { vk: vk, parts: dedupeActParts(dedupeActsOf(ev), vk, lead), lead: lead };
    _dedupeCache.set(ev, info);
  }
  return info;
}

function dedupeSameShow(a, b) { return dedupeTimesClose(a, b) && dedupeSameActs(a, b); }

// Same night, venue and a shared act, whatever the times.
function dedupeSameActs(a, b) {
  if (a.date !== b.date) return false;
  var ia = dedupeInfo(a), ib = dedupeInfo(b);
  if (!ia.vk || ia.vk !== ib.vk || DEDUPE_NO_VENUE[ia.vk]) return false;
  if (dedupePartsMatch(ia.parts, ib.parts)) return true;
  // v2.85: the act before a colon, only between The List and another source (two
  // listings from one seller can share a series name: "Fest: A", "Fest: B").
  if (!a._listOrigin === !b._listOrigin) return false;
  return a._listOrigin ? dedupePartsMatch(ia.parts, ib.lead) : dedupePartsMatch(ia.lead, ib.parts);
}

// Index of kept listings by date|venue key, for dedupeFind.
function dedupeIndexAdd(index, ev) {
  var k = ev.date + '|' + dedupeInfo(ev).vk;
  (index[k] = index[k] || []).push(ev);
}

function dedupeFind(index, ev) {
  var list = index[ev.date + '|' + dedupeInfo(ev).vk] || [];
  for (var i = 0; i < list.length; i++) if (list[i] !== ev && dedupeSameShow(list[i], ev)) return list[i];
  return null;
}

// ─── Same-time rule: 19hz vs a venue's own listing (v2.65) ─────────────────────
// The one part of "same venue, same time, no shared names" that the shadow log
// (DedupeShadow.js, 2026-12-07 to 12-21) showed is safe: a 19hz one-off and a
// listing from a venue source (TM, SG, Eventbrite, DICE, Eventim, venue sites) at
// the same dedupe venue key with exactly the same start time. 24 of 24 such pairs
// were the same night (19hz lists the lineup, the venue lists the party name).
// Not applied to: The List, 19hz weekly placeholders, two venue-source listings,
// untimed listings, or a gap of any size (Public Works' two rooms 30 min apart).
// Only when exactly one 19hz listing fits, and each 19hz listing takes at most one
// venue listing this way, so two rooms at 9 PM can't both fold into one.
// Off with Script Property DEDUPE_SAME_TIME_OFF = 1.
function dedupeSameTimeOn_() {
  try { return !PropertiesService.getScriptProperties().getProperty('DEDUPE_SAME_TIME_OFF'); }
  catch (e) { return true; }
}

// used: Set of 19hz listings already matched this way in this merge.
function dedupeFindSameTime19hz_(hzIndex, ev, used) {
  var info = dedupeInfo(ev);
  if (!info.vk || DEDUPE_NO_VENUE[info.vk]) return null;
  var t = dedupeStartMins(ev);
  if (t === null) return null;
  var hits = (hzIndex[ev.date + '|' + info.vk] || []).filter(function(h) {
    return h !== ev && !h._recurring && dedupeStartMins(h) === t;
  });
  if (hits.length !== 1 || used.has(hits[0])) return null;
  used.add(hits[0]);
  return hits[0];
}

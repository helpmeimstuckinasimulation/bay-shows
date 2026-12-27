// ─── One name per venue (v2.44) ───────────────────────────────────────────────
// Sources spell the same room differently ("Castro" / "Castro Theatre", "Warriors
// Stadium" / "Chase Center"), which split one venue across the venue page,
// follows, map pins and the digest. On 2026-12-07, 43 venues had 2+ names and
// 142 shows sat under a name other than the venue's main one.
//
// The registry sheet (bay_shows_venues) gets column M "Display Name". After
// classifying, every show whose venue matches a registry row with a Display
// Name is filed under that name (ev.v). Rows with M blank change nothing, so a
// venue merges only once someone fills its rows in. Give alias rows the same
// Display Name as the main row; give a separate room its own (Catalyst Atrium).
//
//   - Ids, meta keys (first-seen / NEW, ticket tracking) and dedupe all ran on
//     the source's own name before this step, so none of them move.
//   - The feed carries venueAliases {old name: new name} for this build so the
//     app can carry a follow / not following set under an old name across.
//   - Display names count as registry names too (lookupVenueMeta, venue gaps),
//     so a Display Name that isn't also a key ("Shoreline Amphitheatre") still
//     gets its address and doesn't land on bay_shows_venues_todo.
//   - Script Property VENUE_NAMES_OFF = 1 turns the renaming off. Never throws.
//
// Matching (shared with lookupVenueMeta) is the old rule, exact key first, then
// the first row in sheet order where one name contains the other, plus guards
// for the wrong matches the 2026-12-07 feed showed:
//   - the row's key must start a word inside the show's venue ("music hall"
//     inside "great amercan music hall" still matches, which is why that typo
//     gets its own row; "ivy roomm" still finds "ivy room");
//   - a show venue that is only part of a key must be 4+ letters and a whole
//     leading or trailing part of it ("Castro" -> "castro theater"; "the" no
//     longer lands on "herbst theatre");
//   - a venue naming a street number ("554 Fillmore St") doesn't match a row
//     whose address has a different number (The Fillmore is 1805 Geary).

var VENUE_NAMES_OFF_PROP = 'VENUE_NAMES_OFF';

var _venueDisplayIdx = null, _venueDisplayIdxFor = null;
function venueDisplayIndex_(registry) {
  if (_venueDisplayIdxFor === registry && _venueDisplayIdx) return _venueDisplayIdx;
  var idx = {};
  Object.keys(registry).forEach(function(k) {
    var d = registry[k] && registry[k].display;
    if (d) { var dl = String(d).toLowerCase().trim(); if (dl && !idx[dl]) idx[dl] = k; }
  });
  _venueDisplayIdx = idx; _venueDisplayIdxFor = registry;
  return idx;
}

function venueWordChar_(c) { return !!c && /[a-z0-9]/.test(c); }

// Street numbers named in a venue string: "Knot Club, 1900 Stenmark Drive" -> ['1900'].
// Only a number followed by a street within 3 words counts ("Bimbo's 365 Club" doesn't).
var VENUE_STREET_RE_ = /(?:^|[^a-z0-9])(\d{2,5})\s+(?:[a-z0-9.'-]+\s+){0,3}?(?:st|street|ave|avenue|blvd|boulevard|rd|road|way|dr|drive|pl|place|ln|lane|ct|court|hwy|highway)\b/g;
function venueStreetNumbers_(s) {
  var out = [], re = new RegExp(VENUE_STREET_RE_.source, 'g'), m;
  while ((m = re.exec(s))) out.push(m[1]);
  return out;
}

function venueFwdOk_(vl, key, entry) {
  var at = vl.indexOf(key);
  if (at === -1) return false;
  if (venueWordChar_(vl.charAt(at - 1))) return false;
  var nums = venueStreetNumbers_(vl).filter(function(n) { return key.indexOf(n) === -1; });
  var addr = entry && entry.location && entry.location.address;
  var an = addr && String(addr).match(/^\s*(\d+)/);
  if (nums.length && an && nums.indexOf(an[1]) === -1) return false;
  return true;
}

function venueRevOk_(vl, key) {
  if (vl.replace(/[^a-z0-9]/g, '').length < 4) return false;
  return key.indexOf(vl + ' ') === 0 || key.slice(-(vl.length + 1)) === ' ' + vl;
}

// {key, entry, kind: 'exact' | 'display' | 'fwd' | 'rev'} or null.
function venueRegistryMatch_(venue, registry) {
  if (!venue || !registry) return null;
  var vl = String(venue).toLowerCase().trim();
  if (!vl) return null;
  if (registry[vl]) return { key: vl, entry: registry[vl], kind: 'exact' };
  var dk = venueDisplayIndex_(registry)[vl];
  if (dk) return { key: dk, entry: registry[dk], kind: 'display' };
  var keys = Object.keys(registry);
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    if (vl.indexOf(k) !== -1) { if (venueFwdOk_(vl, k, registry[k])) return { key: k, entry: registry[k], kind: 'fwd' }; }
    else if (k.indexOf(vl) !== -1 && venueRevOk_(vl, k)) return { key: k, entry: registry[k], kind: 'rev' };
  }
  return null;
}

function canonicalVenueName_(venue, registry) {
  var hit = venueRegistryMatch_(venue, registry);
  return (hit && hit.entry && hit.entry.display) || null;
}

// v2.94: registry column N "Size", by capacity: S under 300, M 300 to 999,
// L 1,000 to 4,999, XL 5,000 and up. Anything else is no size.
function venueSize_(x) {
  var s = String(x === undefined || x === null ? '' : x).trim().toUpperCase();
  return /^(S|M|L|XL)$/.test(s) ? s : null;
}

// A size on any row of a venue counts for all its rows (same Display Name), so
// spelling-variant rows needn't repeat it. A row's own size wins.
function fillVenueSizes_(registry) {
  var by = {};
  Object.keys(registry).forEach(function(k) {
    var e = registry[k];
    if (e.display && e.size && !by[e.display]) by[e.display] = e.size;
  });
  Object.keys(registry).forEach(function(k) {
    var e = registry[k];
    if (!e.size && e.display && by[e.display]) e.size = by[e.display];
  });
  return registry;
}

function venueNamesOff_() {
  try { return PropertiesService.getScriptProperties().getProperty(VENUE_NAMES_OFF_PROP) === '1'; }
  catch (e) { return false; }
}

// v2.61: "Deluxe, 1511 Haight Street" -> "Deluxe". The List (foopee) often
// writes a one-off venue as "Name, <street address>"; the address is already
// on the show (addr / map pin), so the card only needs the name. The part
// before the first comma that is followed by a street number, when it has a
// letter in it. Pure addresses ("125 Quint St") and names with no address are
// left alone. Only used when the registry has no Display Name for the venue.
var VENUE_ADDR_SUFFIX_RE_ = /^(.*?[a-z].*?)\s*,\s*\d{1,5}[a-z]?\s+[a-z].*$/i;
function venueNameWithoutAddress_(v) {
  var m = String(v || '').match(VENUE_ADDR_SUFFIX_RE_);
  var name = m ? m[1].trim() : '';
  return name.length >= 3 && name !== v ? name : null;
}
function venuePlaceKey_(ev) {
  return String((ev && (ev.addr || ev.city)) || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// Renames ev.v in place; returns {old name: new name} for the names it changed.
function applyCanonicalVenueNames_(events, registry) {
  var aliases = {};
  try {
    if (!registry || venueNamesOff_()) return aliases;
    var memo = {};
    // v2.61: a shortened name must not land on a different place that already
    // uses it (two "Odd Fellows Hall"s): name -> place keys seen this build.
    var places = {};
    (events || []).forEach(function(ev) {
      if (!ev || !ev.v) return;
      (places[ev.v] = places[ev.v] || {})[venuePlaceKey_(ev)] = true;
    });
    (events || []).forEach(function(ev) {
      var v = ev && ev.v;
      if (!v) return;
      if (!Object.prototype.hasOwnProperty.call(memo, v)) memo[v] = canonicalVenueName_(v, registry);
      var to = memo[v];
      if (!to) {
        var short = venueNameWithoutAddress_(v);
        var here = venuePlaceKey_(ev), seen = short && places[short];
        if (short && (!seen || Object.keys(seen).every(function(k) { return !k || !here || k === here; }))) to = short;
      }
      if (!to || to === v) return;
      ev.v = to;
      aliases[v] = to;
    });
    var n = Object.keys(aliases).length;
    if (n) Logger.log('applyCanonicalVenueNames_: ' + n + ' venue names renamed');
  } catch (e) {
    Logger.log('applyCanonicalVenueNames_ failed (names left as sourced): ' + e);
  }
  return aliases;
}

// ─── Same name, different town (v2.85) ───────────────────────────────────────
// The List writes a venue's name and town separately, so both HopMonk Taverns
// arrive as "Hopmonk" and were filed as one venue at the Novato address. A name
// here is resolved with its town (town is a prefix test: The List has written
// "Sebastorpl"). {name, city} or null. Each name needs its own registry row.
var VENUE_IN_TOWN_ = [
  { re: /^hopmonk(?: tavern)?(?: sebastopol)?$/i, town: /^seb/i,  name: 'HopMonk Tavern Sebastopol', city: 'Sebastopol' },
  { re: /^hopmonk(?: tavern)?(?: novato)?$/i,     town: /^nov/i,  name: 'HopMonk Tavern Novato',     city: 'Novato' },
  { re: /^(?:felton )?music hall$/i,              town: /^felt/i, name: 'Felton Music Hall',         city: 'Felton' },
];
function venueInTown_(venue, city) {
  var v = String(venue || '').trim(), c = String(city || '').trim();
  if (!v || !c) return null;
  for (var i = 0; i < VENUE_IN_TOWN_.length; i++) {
    if (VENUE_IN_TOWN_[i].re.test(v) && VENUE_IN_TOWN_[i].town.test(c)) return VENUE_IN_TOWN_[i];
  }
  return null;
}

// ── Non-live-music screen (v2.58) ────────────────────────────────────────────
// Which tab a show lands on comes from its event type (et): 'dj' goes to Bay
// Club, comedy/theater/dance/film/sports/karaoke/happy_hour/other go to Bay Other, 'live'
// stays on Bay Shows. Venue scrapers (Kilowatt, Stork Club, Paramount, Castro,
// Eventim, arenas) put DJ nights, ballet, film screenings and ice shows on Bay
// Shows because inferEventType only knew a few title words. The 2026-12-20
// audit of the live feed found ~60 such shows. screenEventType_ is called from
// inferEventType just before the 'live' fallback; it returns a type or null.
//
// Signals, strongest first:
//  1. Ticketmaster segment/genre and SeatGeek taxonomy (the ticket seller's
//     own category), set by the parsers as ev._tmSeg/_tmGenre and ev._sgType.
//  2. Title words, per act (acts are split on ';' upstream, so matching one
//     act at a time keeps a band name and an opener's name from combining).
// Off switch: Script Property EVENT_SCREEN_OFF=1.

var NON_MUSIC_TITLE_RES_ = [
  // [type, regex]
  ['film',  /\b(?:16|35|70)\s?mm\b/i],
  ['film',  /^movie night\b\W*\w/i],   // v2.84, v2.87: Uptown Theater Napa ("MOVIE NIGHT KILL BILL 1")
  ['dance', /\b(?:line|folk) danc(?:e|ing)\b/i],   // v2.85: HopMonk; v2.106: Ashkenaz
  ['comedy', /^mortified\W*$/i],   // storytelling show
  ['other', /^open mic\b/i],
  ['dance', /\bnutcracker\b|\bballet\b/i],
  ['other', /\bon ice\b|\bwrestling\b|\bdrag race\b|\bmagic of lights\b|\bcirque du soleil\b|\byoga\b|\bpodcast\b|\bin conversation\b/i],
];

// A club night named for what's played: "Latin Night", "Darkwave Party",
// "Queer Club Classics", "Emo Night Brooklyn", "The Ultimate 2000's Throwback
// Party". A descriptor word is required so bands named "... Night" / "... Party"
// (Three Dog Night, Straight Tequila Night, Party Force) stay live.
var CLUB_NIGHT_RE_ = /\b(?:dance|disco|throwback|reggaeton|latin[ao]?|goth|darkwave|new wave|emo|italo|queer|club|y2k|\d0'?s|(?:19|20)\d0'?s|hip[- ]?hop|r&b|techno|house music|vinyl|dancehall|cumbia|salsa|bachata|k-?pop)\b[^;]*?\b(?:party|nightz?|classics|takeover)\b/i;
var CLUB_WEEKLY_RE_ = /^\S+(?:\s\S+)?\s(?:mon|tues|wednes|thurs|fri|satur|sun)days\b/i;  // "PURA Saturdays"
var CLUB_DISCO_RE_ = /^(?:winter|spring|summer|fall|autumn|holiday|silent|roller) disco\b/i;   // v2.107: Ivy Room
var CLUB_TAKEOVER_RE_ = /\bsound\s?system\b[^;]*\btakeover\b|\btakeover\b[^;]*\bsound\s?system\b/i;
var DJ_ACT_RE_ = /(?:^|[\s(])djs?(?:$|[\s).,:!*&])/i;

// "Freakyoke", "LARRY-OKE!!": karaoke nights named <word>-oke. Stems of real
// words ending in -oke (smoke, broke, yoke...) are excluded.
var OKE_RE_ = /^([a-z]+)-?oke\b/i;
var OKE_STEMS_ = ['sm', 'br', 'sp', 'j', 'str', 'w', 'c', 'p', 'ch', 'y', 'bl', 'ev', 'inv',
  'prov', 'rev', 'artich', 'keystr', 'bro', 'co', 'ro', 'b', 'm', 'st', 'h', 't', 'l', 'r', 'n', 'kar'];

var eventScreenOffCache_ = null;   // read once per run (called for every event)
function eventScreenOff_() {
  if (eventScreenOffCache_ === null) {
    try { eventScreenOffCache_ = PropertiesService.getScriptProperties().getProperty('EVENT_SCREEN_OFF') === '1'; }
    catch (e) { eventScreenOffCache_ = false; }
  }
  return eventScreenOffCache_;
}

// The ticket seller's own category: a type, or null for no opinion.
function sellerEventType_(ev) {
  var seg = String(ev._tmSeg || '').toLowerCase();
  var genre = String(ev._tmGenre || '').toLowerCase();
  if (seg === 'film') return 'film';
  if (seg === 'arts & theatre') {
    if (genre === 'comedy') return 'comedy';
    // TM files symphonies, opera and some concerts under Arts & Theatre.
    if (!genre || /classical|opera|music|undefined/.test(genre)) return null;
    if (genre === 'dance') return 'dance';
    if (/theat(?:re|er)/.test(genre)) return 'theater';
    return 'other';   // Magic, Circus, Spectacular...
  }
  if (seg === 'miscellaneous') {
    if (!genre || /festival|music|undefined/.test(genre)) return null;
    return 'other';   // Family (Disney On Ice), Lecture/Seminar, Hobby expos...
  }
  var sg = String(ev._sgType || '').toLowerCase();
  if (sg === 'comedy') return 'comedy';
  if (sg === 'film') return 'film';
  if (sg === 'theater' || sg === 'broadway_tickets_national') return 'theater';
  if (sg === 'dance_performance_tour') return 'dance';
  if (sg === 'family' || sg === 'cirque_du_soleil') return 'other';
  return null;
}

function screenEventType_(artists, venue, ev) {
  if (eventScreenOff_()) return null;
  ev = ev || {};
  var acts = (artists || []).map(function (a) { return String(a || '').trim(); }).filter(Boolean);
  var vl = String(venue || '').toLowerCase();

  var seller = sellerEventType_(ev);
  if (seller) return seller;

  for (var i = 0; i < acts.length; i++) {
    for (var j = 0; j < NON_MUSIC_TITLE_RES_.length; j++) {
      if (NON_MUSIC_TITLE_RES_[j][1].test(acts[i])) return NON_MUSIC_TITLE_RES_[j][0];
    }
    // Castro sing-alongs are movie screenings.
    if (vl.indexOf('castro') !== -1 && /\bsing[- ]?a[- ]?long\b/i.test(acts[i])) return 'film';
  }

  // One act (a trailing "12/21" date doesn't count).
  var solo = acts.filter(function (a) { return !/^\d{1,2}\/\d{1,2}$/.test(a); });
  if (solo.length === 1) {
    var m = solo[0].match(OKE_RE_);
    if (m && m[1].length >= 3 && OKE_STEMS_.indexOf(m[1].toLowerCase()) === -1) return 'karaoke';
  }

  for (var k = 0; k < acts.length; k++) {
    if (CLUB_NIGHT_RE_.test(acts[k]) || CLUB_DISCO_RE_.test(acts[k]) || CLUB_TAKEOVER_RE_.test(acts[k])) return 'dj';
  }
  if (acts.length && CLUB_WEEKLY_RE_.test(acts[0])) return 'dj';
  // Every act is a DJ ("LETTUCE ROCK DJs", "DJ Huffy and D Unico"). A live
  // bill with a DJ opener has at least one act that isn't.
  if (billIsAllDjs_(acts)) return 'dj';
  return null;
}

// v2.89: a show only 19hz lists goes to Bay Club, since 19hz is a club calendar.
// Not when its genres and its acts both say otherwise (Big Sean + Leon Thomas,
// tagged hip-hop / R&B). Darin (2026-12-25) chose this narrow test: going by the
// acts alone would have moved 53 club nights, nearly all wrongly, because DJs and
// parties share names with bands. All of:
//  - 19hz gives at least one genre we know, and none is electronic;
//  - 2+ acts have their own (looked-up or hand-set) genre, and none is electronic.
// The app reads the result as `lv` (classifyDJ in index.html).
function liveActsOn19hz_(tags, artists, mbCache, overrides, tx) {
  if (eventScreenOff_()) return false;
  var electronic = function (g) { return !!ELECTRONIC_BUCKETS_[g] || currentGenreNames_([g])[0] === 'Electronic'; };
  var listed = (tags || []).map(function (t) { return tagToBucket_(t, tx); }).filter(Boolean);
  if (!listed.length || listed.some(electronic)) return false;
  var own = {};
  (artists || []).forEach(function (a) {
    var g = a && artistOwnGenre_(a, mbCache || {}, overrides || {}, tx);
    if (g) own[artistCacheKey(a)] = g;
  });
  var keys = Object.keys(own);
  return keys.length >= 2 && !keys.some(function (k) { return electronic(own[k]); });
}

// An act named as a DJ ("dj Nate", "LETTUCE ROCK DJs", "DJ Huffy and D Unico").
function isDjActName_(name) { return DJ_ACT_RE_.test(String(name || '').trim()); }

// True when the bill has acts and every one is a DJ.
function billIsAllDjs_(artists) {
  var acts = (artists || []).map(function (a) { return String(a || '').trim(); }).filter(Boolean);
  return acts.length > 0 && acts.every(isDjActName_);
}

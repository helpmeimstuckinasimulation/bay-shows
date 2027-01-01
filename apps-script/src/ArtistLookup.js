// ─── Artist lookup accuracy (v2.50) ───────────────────────────────────────────
// Helpers for mbLookup / backfillMusicBrainz / inferGenres in Code.js. The
// 2026-12-08 audit (3,153 upcoming artists: 54% linked, 26% Spotify) found:
//   - MusicBrainz answers 503 to about a third of calls; the url-rels fetch
//     dropped links silently and the entry was not retried for 90 days.
//   - The search took the first candidate scoring >= 85 with no name check, and
//     a quoted search scores any name CONTAINING the query 100 ("Big" -> Big
//     Country, "r" -> George R. R. Martin).
//   - Genre tags matched by substring in both directions ("american" -> Folk via
//     "americana", "uk" -> Bass Music via "uk garage", "dance" -> Club/Global).
//   - Most small local acts are not in MusicBrainz at all; Spotify search
//     (optional, SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET) finds many of them.
// Tests: apps-script/test/artist-lookup.test.js.

var ARTIST_LOOKUP_VERSION = 4;  // v2.54: 4 (short alias rule); v2.53 wrote 3, v2.50-v2.52 wrote 2

// ── Name matching ────────────────────────────────────────────────────────────
// Looser than artistCacheKey: also folds "&"/"and", punctuation and a leading
// "the", so "Chin Chins" = "The Chin Chins" and "Wind-Ups" = "The Wind Ups".
function artistMatchKey_(name) {
  var s = artistCacheKey(name || '');
  s = s.replace(/&/g, ' and ').replace(/[‘’'`".]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  s = s.replace(/^the\s+/, '');
  return s;
}

// Names that are an event title or a whole bill, not one act. Looking these up
// only finds wrong artists ("Funhouse Tour 2: Rizo"), so they are skipped.
// Deliberately narrow: "night", "party", "tour" alone are real band words.
var EVENT_TITLE_RES_ = [
  /\bw\/|\swith\s/i, /\bpresents?\b|\bpres\.\s/i, /\bb2b\b|\sb\s?2\s?b\s|\svs\.?\s/i, /\|/,
  /\bdance\s+party\b|\bkaraoke\b|\bopen\s+mic\b|\bshowcase\b|\banniversary\b|\bhappy\s+hour\b|\bafter\s?party\b/i,
  /:/, /\bfeat\.?\s|\bft\.?\s/i, /\bdoors\s+\d|\$\d/i
];
// v2.74: a bare role, not an act: "DJ Quik with band" is billed as "Dj Quik" and
// "Band", and "Band" matched The Band. "The Band" itself still matches; names
// that are also real acts (Live, Friends, Others) aren't listed.
var BARE_ROLE_RE_ = /^(?:(?:a|his|her|their|the)\s+)?(?:(?:live|full|house)\s+)?band$|^(?:live\s+)?djs?$|^(?:special\s+)?guests?$|^support$|^tb[ad]$/i;
function isBareRole_(name) {
  var s = String(name || '').trim();
  return !/^the\s+band$/i.test(s) && BARE_ROLE_RE_.test(s);
}
// Matches made before v2.74 go too, unless a person set them.
function dropBareRoleEntries_(mbCache) {
  Object.keys(mbCache).forEach(function(k) {
    if (isBareRole_(k) && !mbCache[k].manual && !mbCache[k].pin) delete mbCache[k];
  });
  return mbCache;
}
function looksLikeEventTitle_(name) {
  var s = String(name || '').trim();
  if (isBareRole_(s)) return true;
  var mk = artistMatchKey_(s);
  if (mk.replace(/\s/g, '').length < 2) return true;  // "r", "+"
  if (s.length > 45) return true;
  for (var i = 0; i < EVENT_TITLE_RES_.length; i++) if (EVENT_TITLE_RES_[i].test(s)) return true;
  return false;
}

// ── MusicBrainz ──────────────────────────────────────────────────────────────
var MB_UA_ = { 'User-Agent': 'BayShowsApp/2.55 (helpmeimstuckinasimulation.github.io)' };
// v2.51: shorter waits (was 2.5/6/12 s). A call that still fails is retried on
// the next run, and after MB_BUSY_LIMIT_ calls in a row fail the run stops
// asking MusicBrainz (the first v2.50 run spent most of its time waiting).
var MB_RETRY_WAITS_MS_ = [2000, 5000];
var MB_BUSY_LIMIT_ = 6;
var mbBusyState_ = { streak: 0 };
function mbTooBusy_() { return mbBusyState_.streak >= MB_BUSY_LIMIT_; }

// GET a MusicBrainz URL with the 1 req/s pacing, retrying 503/429 (MB's "slow
// down") with backoff. Returns {ok, data} on 200, {ok:false, notFound} on 404,
// {ok:false, transient:true} when it never got through.
function mbFetchJson_(url) {
  if (mbTooBusy_()) return { ok: false, transient: true };
  var r = mbFetchJsonOnce_(url);
  mbBusyState_.streak = r.transient ? mbBusyState_.streak + 1 : 0;
  if (mbTooBusy_() && r.transient) Logger.log('MusicBrainz busy on ' + MB_BUSY_LIMIT_ + ' calls in a row; no more MB calls this run');
  return r;
}

// v2.95: a busy reply that says when to come back ("Retry-After: 1", sent while
// the whole site is shedding load) is retried then, up to MB_QUICK_TRIES_ tries.
// mbBusyState_.noRetryAfter (set by the backfill) ends retries near its time limit.
var MB_QUICK_TRIES_ = 6;
function mbRetryAfterMs_(resp) {
  var h = (resp.getHeaders && resp.getHeaders()) || {}, v = 0;
  Object.keys(h).forEach(function(k) { if (k.toLowerCase() === 'retry-after') v = Number(h[k]); });
  return v > 0 && v <= 5 ? Math.max(1100, v * 1000) : 0;
}
function mbFetchJsonOnce_(url) {
  var quick = 0;
  for (var attempt = 0; attempt <= (quick ? MB_QUICK_TRIES_ - 1 : MB_RETRY_WAITS_MS_.length); attempt++) {
    if (attempt && mbBusyState_.noRetryAfter && Date.now() > mbBusyState_.noRetryAfter) break;
    Utilities.sleep(attempt === 0 ? 1100 : quick || MB_RETRY_WAITS_MS_[Math.min(attempt, MB_RETRY_WAITS_MS_.length) - 1]);
    var resp;
    quick = 0;
    try { resp = UrlFetchApp.fetch(url, { muteHttpExceptions: true, headers: MB_UA_ }); }
    catch (e) { continue; }
    var code = resp.getResponseCode();
    if (code === 503 || code === 429) quick = mbRetryAfterMs_(resp);
    if (code === 200) {
      try { return { ok: true, data: JSON.parse(resp.getContentText()) }; }
      catch (e2) { return { ok: false, transient: true }; }
    }
    if (code === 404) return { ok: false, notFound: true };
    if (code !== 503 && code !== 429 && code < 500) return { ok: false };
  }
  return { ok: false, transient: true };
}

// v2.51: only a Bay Area / Northern California mention counts (area,
// begin-area or disambiguation). v2.50 also counted all of California and
// country US, which swapped the right "kuru" (hyperpop, D.C., no country in
// search results) for a Sacramento death metal band.
var MB_LOCAL_RE_ = /\b(san francisco|oakland|berkeley|san jose|bay area|northern california|norcal|santa cruz|alameda|richmond|vallejo|petaluma|santa rosa|palo alto|san mateo|fremont|hayward|marin|emeryville|daly city|sf)\b/i;
function mbGeoScore_(c) {
  var text = [c.area && c.area.name, c['begin-area'] && c['begin-area'].name, c.disambiguation].filter(Boolean).join(' | ');
  return MB_LOCAL_RE_.test(text) ? 1 : 0;
}

function mbCandidateNames_(c) {
  var names = [c.name || ''];
  (c.aliases || []).forEach(function(a) { if (a && a.name) names.push(a.name); });
  return names;
}

// Pick the MB artist whose name (or an alias) matches `query` exactly after
// artistMatchKey_. v2.51: among same-name artists, only those within 3 points
// of the best MB score are in the running; of those a Bay Area one wins, else
// MusicBrainz's own order (score). conf: 'exact' (one same-name artist),
// 'top' (the best-scored of several), 'local' (picked for a Bay Area mention).
function mbPickCandidate_(query, candidates, minScore) {
  var qk = artistMatchKey_(query);
  if (!qk) return null;
  var hits = [];
  (candidates || []).forEach(function(c, i) {
    if ((c.score || 0) < minScore) return;
    var match = mbCandidateNames_(c).some(function(n) { return artistMatchKey_(n) === qk; });
    if (match && !mbWeakMatch_(c, query)) hits.push({ c: c, score: c.score || 0, geo: mbGeoScore_(c), i: i });
  });
  if (!hits.length) return null;
  if (hits.length === 1) return { artist: hits[0].c, conf: 'exact' };
  // A bare number ("11" matched a Korean singer) needs a unique match; 311 has one.
  if (/^[0-9 ]+$/.test(qk)) return null;
  var top = Math.max.apply(null, hits.map(function(h) { return h.score; }));
  var near = hits.filter(function(h) { return h.score >= top - 3; });
  near.sort(function(a, b) { return (b.geo - a.geo) || (b.score - a.score) || (a.i - b.i); });
  return { artist: near[0].c, conf: near[0].geo && !near.every(function(h) { return h.geo; }) ? 'local' : 'top' };
}

// v2.53: a same-name MB artist that nothing ties to this show. The v2.52
// recheck rightly dropped containment matches (Arthur "Big Boy" Crudup, Dead
// Meadow, Owl City) but then took the only same-name MB artist, usually a
// foreign act nobody tags: "Big Boy" on a 924 Gilman hardcore bill -> a Puerto
// Rican reggaeton artist, "Meadow" -> a Norwegian jazz trio, "Basic" -> Israeli
// psytrance. Weak = no Bay Area mention, under 3 tag votes, and either matched
// only through an alias, or from outside the US, or with no country or area at
// all on a one- or two-word name. Well-tagged touring acts and local acts pass.
function mbWeakMatch_(c, query) {
  if (c && mbInitialsDiffer_(c.name, query)) return true;
  if (!c || mbGeoScore_(c)) return false;
  if (mbShortAliasOnly_(c, query)) return true;
  var tagWeight = (c.tags || []).reduce(function(s, t) { return s + (t.count || 0); }, 0);
  if (tagWeight >= 3) return false;
  var qk = artistMatchKey_(query);
  if (artistMatchKey_(c.name || '') !== qk) return true;  // alias-only ("Yam" -> "Yam Yam")
  var country = c.country || (c.area && c.area.name === 'United States' ? 'US' : '');
  if (country && country !== 'US') return true;
  if (!country && !c.area && qk.split(' ').length <= 2) return true;
  return false;
}

// v2.101: dotted initials and a plain word are different names ("Spy" on a punk
// bill matched the drum and bass act S.P.Y, techno's "S.I.M." matched SiM).
function mbInitialsDiffer_(a, b) {
  var dotted = function(s) { return /^([a-z]\.){2,}[a-z]?$/i.test(String(s || '').trim()); };
  return !/\s/.test(String(b || '').trim()) && dotted(a) !== dotted(b);
}

// v2.101: a saved match the two rules above and in mbLookup ("DJ X" is not X)
// would no longer make: gets one new lookup. Confirmed ones stay.
function mbNameSuspect_(e, listed) {
  if (!e || e.manual || e.pin || !e.mbName || e.conf === 'spotify' || e.conf === 'lastfm-mbid') return false;
  return mbInitialsDiffer_(e.mbName, listed) || (e.conf === 'fuzzy' && /^dj\s/i.test(listed) && !/\bdj\b/i.test(e.mbName));
}

// v2.95: the same-name artist mbWeakMatch_ refused, when it is the only one in
// the running and the name is its own (not an alias). In a 2026-12-27 sample
// most of these were the right act (Kathleen Edwards, Olly James, Mr. Belt &
// Wezol: foreign or no country, 0-1 tags), but not all ("Murphys Law" -> a
// Norwegian youth act), so it is only a suggestion (entry `mw`, the app's
// "MusicBrainz?") until mbConfirmMaybes_ or a person confirms it.
function mbMaybeCandidate_(query, candidates, minScore) {
  var qk = artistMatchKey_(query);
  if (!qk || /^[0-9 ]+$/.test(qk)) return null;
  var hits = (candidates || []).filter(function(c) {
    return (c.score || 0) >= minScore && artistMatchKey_(c.name || '') === qk && !MB_FUZZY_BLOCKLIST[(c.name || '').toLowerCase().trim()];
  });
  var top = Math.max.apply(null, hits.map(function(c) { return c.score; }));
  var near = hits.filter(function(c) { return c.score >= top - 3; });
  return near.length === 1 ? near[0] : null;
}

// v2.95: MusicBrainz's search treats "&" and "and" alike and ignores capitals,
// but "Murphys Law" doesn't find "Murphy's Law". Names with a word ending in "s"
// and no apostrophe are searched both ways, and names with one also without.
function mbPhrases_(name) {
  var n = String(name || '').replace(/["\\]/g, ' ').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
  var alt = /'/.test(n) ? n.replace(/'(?=s\b)/gi, '') : n.replace(/([a-z]{2,}[a-rt-z])s\b/gi, "$1's");
  return alt !== n ? [n, alt] : [n];
}
function mbPhraseQuery_(name) {
  var p = mbPhrases_(name).map(function(x) { return '"' + x + '"'; });
  return p.length > 1 ? '(' + p.join(' OR ') + ')' : p[0];
}

// v2.104: the leader's name inside a band name, for a backup search when the
// listed name finds nothing ("Jim Campilongo Trio" -> Jim Campilongo). Returns
// {name, sure} or null. sure: a size word (trio, quartet, ...), or "X & Band",
// "X and His Band", "X & the ... Quartet"; X counts as the match by the same rules
// as a listed name. Not sure: "X Band / Group / Project / Experience / Ensemble /
// Orchestra / All-Stars". Those are as often a band of their own (in the
// 2027-01-01 feed "Blue River Band" gave a British pop group, "The Bobby Young
// Project" a rapper), so X is only suggested (`mw`). X needs two words or more:
// "Alkaline Trio" is not Alkaline, "Gold Band" not Gold.
var BAND_SIZE_ = '(?:solo|duo|trio|quartet|quintet|sextet|septet|octet|nonet|tentet|[3-9]tet)';
var BAND_STYLE_ = '(?:(?:jazz|blues|organ|piano|guitar|string|vocal|acoustic|electric|latin|brass|big)\\s+)*';
var BAND_AND_RE_ = new RegExp('^(.+?)\\s+(?:&|\\+|and)\\s+(?:(?:the|his|her|their)\\s+(?:[^&+,]+\\s+)?)?' + BAND_STYLE_ + '(?:' + BAND_SIZE_ + '|band)$', 'i');
var BAND_SIZE_RE_ = new RegExp('^(.+?)\\s+' + BAND_STYLE_ + BAND_SIZE_ + '$', 'i');
var BAND_LOOSE_RE_ = new RegExp('^(.+?)\\s+' + BAND_STYLE_ + '(?:band|group|project|experience|ensemble|orchestra|all[- ]?stars)$', 'i');
function bandLeader_(artist) {
  var s = String(artist || '').replace(/\s*\([^)]*\)/g, '').trim();
  if (!s || /\btribute\b/i.test(s) || looksLikeEventTitle_(s)) return null;
  var m = s.match(BAND_AND_RE_) || s.match(BAND_SIZE_RE_), sure = !!m;
  if (!m) m = s.match(BAND_LOOSE_RE_);
  if (!m) return null;
  var name = m[1].replace(/^the\s+/i, '').replace(/(?:[\s,]+|\s+the)+$/i, '');   // "Congres the Band"
  if (artistMatchKey_(name).split(' ').length < 2 || looksLikeEventTitle_(name)) return null;
  return { name: name, sure: sure };
}
// The backup search itself -> {artist} (a match), {maybe: id} (a suggestion),
// {transient: true}, or null.
function mbLeaderLookup_(queryName) {
  var b = bandLeader_(queryName);
  if (!b) return null;
  var r = mbSearchCandidates_(mbPhraseQuery_(b.name));
  if (!r.ok) return r.transient ? { transient: true } : null;
  var pick = mbPickCandidate_(b.name, r.candidates, MB_MIN_SCORE), a = pick && pick.artist;
  if (a && MB_FUZZY_BLOCKLIST[(a.name || '').toLowerCase().trim()]) return null;
  if (a && b.sure) { Logger.log('MB leader: "' + queryName + '" -> "' + a.name + '"'); return { artist: a }; }
  if (!a) a = mbMaybeCandidate_(b.name, r.candidates, MB_MIN_SCORE);
  return a ? { maybe: a.id } : null;
}

// v2.95: one search for several names, so a backlog of ~1,600 old misses takes
// days, not months (one search each got through ~70 acts a day). Fills
// mbSearchCache_, which mbSearchCandidates_ reads first. Each name gets only its
// same-name artists, rescored so its best is 100 (scores in a shared search
// depend on the other names). When MusicBrainz has more results than one page
// nothing is saved and the names are searched one by one as before.
var MB_SEARCH_BATCH = 8;
var mbSearchCache_ = {};
function mbQueriesFor_(artist) {
  var q = normalizeArtistForLookup(artist);
  if (!q) return [];
  var pre = preNormalizeArtistForFuzzy(q), out = [q, q.replace(/^the\s+/i, '')];
  if (pre) out.push(pre.query);
  var leader = bandLeader_(q);
  if (leader) out.push(leader.name);
  return out.filter(function(x, i) { return x && out.indexOf(x) === i; });
}
function mbBatchable_(artist) {
  return !looksLikeEventTitle_(artist) && /\s/.test(artistMatchKey_(artist));  // one-word names fill the page
}
function mbPrimeSearches_(artists) {
  var queries = [], phrases = [];
  artists.forEach(function(a) { mbQueriesFor_(a).forEach(function(q) { if (queries.indexOf(q) === -1) queries.push(q); }); });
  queries.forEach(function(q) { mbPhrases_(q).forEach(function(p) { if (phrases.indexOf(p) === -1) phrases.push(p); }); });
  if (!phrases.length) return false;
  var r = mbFetchJson_('https://musicbrainz.org/ws/2/artist/?fmt=json&limit=100&query=artist:' +
                       encodeURIComponent('(' + phrases.map(function(p) { return '"' + p + '"'; }).join(' OR ') + ')'));
  var list = (r.ok && r.data && r.data.artists) || null;
  if (!list || !(r.data.count <= list.length)) return false;
  queries.forEach(function(q) {
    var qk = artistMatchKey_(q);
    var same = list.filter(function(c) { return mbCandidateNames_(c).some(function(n) { return artistMatchKey_(n) === qk; }); });
    var top = Math.max.apply(null, same.map(function(c) { return c.score || 1; }));
    mbSearchCache_[mbPhraseQuery_(q)] = same.map(function(c) {
      var o = {};
      Object.keys(c).forEach(function(k) { o[k] = c[k]; });
      o.score = Math.round(100 * (c.score || 1) / top);
      return o;
    });
  });
  return true;
}

// v2.95: a suggestion (`mw`) becomes the match when that MusicBrainz artist's
// page links to the Spotify artist the app already shows for this act (found by
// exact, unique name). MB may list several Spotify pages. Checked once.
function mbConfirmMaybes_(mbCache, keys, today, timeUp, max) {
  var out = { confirmed: 0, checked: 0, transient: 0 };
  var spId = function(u) { var m = String(u || '').match(/open\.spotify\.com\/(?:intl-\w+\/)?artist\/([A-Za-z0-9]+)/); return m ? m[1] : ''; };
  for (var i = 0; i < keys.length && !timeUp() && !mbTooBusy_() && !(max && out.checked + out.transient >= max); i++) {
    var e = mbCache[keys[i]], ours = e && !e.manual && !e.pin && e.mw && !e.mwNo && !mbIdFromEntry_(e) ? spId(e.links && e.links.spotify) : '';
    if (!ours) continue;
    var r = mbFetchJson_(MB_LOOKUP_BASE + e.mw + '?fmt=json&inc=url-rels+tags');
    if (!r.ok && !r.notFound) { out.transient++; continue; }
    out.checked++;
    var rels = (r.ok && r.data.relations) || [], links = {};
    var same = rels.some(function(rel) { return rel.url && spId(rel.url.resource) === ours; });
    if (!same) { e.mwNo = 1; continue; }
    rels.forEach(function(rel) {
      if (rel['target-type'] !== 'url' || !rel.url || !rel.url.resource) return;
      var k = MB_LINK_TYPES[rel.type] || mbLinkKeyFromUrl(rel.url.resource);
      if (k && !links[k]) links[k] = rel.url.resource;
    });
    Object.keys(e.links).forEach(function(k) { links[k] = e.links[k]; });
    links.musicbrainz = 'https://musicbrainz.org/artist/' + e.mw;
    var tags = mbTagsFromArtist_(r.data);
    e.links = links; e.mbid = e.mw; e.mbName = String(r.data.name || ''); e.conf = 'spotify'; e.ts = e.tagAt = today;
    if (tags.length) e.tags = tags;
    delete e.mw; out.confirmed++;
  }
  return out;
}
// A later routine lookup finds the same artist, still weak on its own: keep it confirmed.
function mbStillConfirmed_(prev, result) {
  return !!(prev && prev.conf === 'spotify' && result && result.maybe && result.maybe === prev.mbid);
}

// v2.54: a short one-word name that matches only an MB alias, never the
// artist's own name. "Big" on a Stay Gold Deli punk bill matched The Notorious
// B.I.G. (alias "Big"), and the 3-tag exemption above let it through because
// Biggie is well tagged. Short alias-only matches are refused however famous
// the artist; longer aliases ("Wu-Tang") and all-caps initials ("MMW") still count.
function mbShortAliasOnly_(c, query) {
  if (!c || mbGeoScore_(c)) return false;
  var raw = String(query || '').trim();
  if (/[A-Z]/.test(raw) && !/[a-z]/.test(raw)) return false;
  var qk = artistMatchKey_(query);
  if (!qk || artistMatchKey_(c.name || '') === qk) return false;
  return qk.indexOf(' ') === -1 && qk.replace(/[^a-z0-9]/g, '').length < 6;
}

// v2.51 recheck of pre-v2.50 entries in batches: one MB search returns up to
// 100 artists by id (arid:(a OR b ...)). An entry is kept when its MB artist has
// the artist's name or an alias; otherwise it gets a full new lookup. The old
// same-name pick is kept as is (no re-ranking), so a recheck only drops the
// "Big" -> Big Country kind of match. Returns {ok, names: {mbid: [names]},
// artists: {mbid: search result}} (v2.53: the artist, for mbWeakMatch_).
var MB_RECHECK_BATCH = 40;
function mbNamesByIds_(ids) {
  var q = 'arid:(' + ids.join(' OR ') + ')';
  var r = mbFetchJson_('https://musicbrainz.org/ws/2/artist/?fmt=json&limit=100&query=' + encodeURIComponent(q));
  if (!r.ok) return { ok: false, transient: !!r.transient };
  var names = {}, artists = {};
  ((r.data && r.data.artists) || []).forEach(function(a) { names[a.id] = mbCandidateNames_(a); artists[a.id] = a; });
  return { ok: true, names: names, artists: artists };
}

// url-rels for one MB artist -> {links} (keys as mbLinkKeyFromUrl), or null if
// MusicBrainz never answered (caller keeps the entry marked rp: 1 for retry).
function mbFetchLinks_(mbid) {
  var r = mbFetchJson_(MB_LOOKUP_BASE + mbid + '?fmt=json&inc=url-rels');
  if (!r.ok) return r.notFound ? { links: {} } : null;
  var links = {};
  (r.data.relations || []).forEach(function(rel) {
    if (rel['target-type'] !== 'url' || !rel.url || !rel.url.resource) return;
    var url = rel.url.resource;
    var k = MB_LINK_TYPES[rel.type] || mbLinkKeyFromUrl(url);
    if (k && !links[k]) links[k] = url;
  });
  return { links: links };
}

// The old-cache entry's MB id, from its musicbrainz link.
function mbIdFromEntry_(entry) {
  if (!entry) return null;
  if (entry.mbid) return entry.mbid;
  var u = entry.links && entry.links.musicbrainz;
  var m = u && String(u).match(/artist\/([0-9a-f-]{36})/i);
  return m ? m[1].toLowerCase() : null;
}

// v2.55: weekly tag refresh for MB-matched artists that have no tags yet
// (Godstomper, Sweat: right MB artist, nobody had tagged it). Tags someone
// adds on MusicBrainz now reach the app within about a week instead of at the
// 30-day re-lookup. Uses the batched id search (40 artists per call), at most
// MB_TAG_REFRESH_MAX_CALLS calls per backfill run.
var MB_TAG_REFRESH_DAYS = 7;
var MB_TAG_REFRESH_MAX_CALLS = 5;
function mbNeedsTagRefresh_(entry, sinceDate) {
  if (!entry || entry.manual || (entry.tags && entry.tags.length)) return false;
  if (!mbIdFromEntry_(entry)) return false;
  var last = entry.tagAt || entry.ts || '';
  return !last || last <= sinceDate;
}
function mbTagsFromArtist_(a) {
  return ((a && a.tags) || []).slice().sort(function(x, y) { return (y.count || 0) - (x.count || 0); })
    .slice(0, MB_MAX_TAGS).map(function(t) { return { name: String(t.name || '').toLowerCase(), count: t.count || 0 }; })
    .filter(function(t) { return t.name; });
}

// True when a v2.50 entry's url-rels fetch never landed (rp flag). Older
// entries go through the recheck first, which fetches links for a kept match
// that has none (mbHasOnlyMbLinks_), so a wrong match is never relinked.
function mbNeedsRelink_(entry) {
  if (!entry || entry.manual || !mbIdFromEntry_(entry)) return false;
  return !!entry.rp && entry.v >= ARTIST_LOOKUP_VERSION;
}

function mbHasOnlyMbLinks_(entry) {
  var keys = Object.keys((entry && entry.links) || {}).filter(function(k) { return k !== 'lastfm' && k !== 'musicbrainz'; });
  return keys.length === 0;
}

// ── Spotify (optional) ───────────────────────────────────────────────────────
// Personal-tier Web API app, Client Credentials (public data only), GET /search
// (in the Personal OpenAPI spec; limit max 10). Off unless both Script
// Properties are set. The cache stores only the artist URL (needed to show the
// link) and the date checked; no Spotify names, images or metadata.
// 429 with reason QUOTA_EXCEEDED pauses Spotify for 24 h (SPOTIFY_PAUSED_UNTIL)
// with no retry; other 429s wait Retry-After (max 2 retries). 403 stops Spotify
// for the run and logs the likely causes.
var SPOTIFY_SEARCH_URL_ = 'https://api.spotify.com/v1/search';
var SPOTIFY_TOKEN_URL_ = 'https://accounts.spotify.com/api/token';
var SPOTIFY_RECHECK_DAYS = 30;
// v2.53: the first busy evening (six manual backfills in ~90 min, ~550 searches
// back to back) got a 429 with Retry-After 81039 s. Searches are now spaced
// 1 s apart and capped per run and per Pacific day; a long Retry-After pauses
// Spotify for that long across runs (SPOTIFY_PAUSED_UNTIL), not just this run.
var SPOTIFY_GAP_MS = 1000;
var SPOTIFY_MAX_PER_RUN = 40;
var SPOTIFY_MAX_PER_DAY = 200;
var spotifyState_ = { token: null, expires: 0, stopped: false, stopReason: '', runCount: 0, lastAt: 0 };

function spotifyPauseFor_(seconds, why) {
  PropertiesService.getScriptProperties().setProperty('SPOTIFY_PAUSED_UNTIL', String(Date.now() + seconds * 1000));
  spotifyStop_(why + '; paused until ' + new Date(Date.now() + seconds * 1000).toISOString());
}

// Per-Pacific-day request count in SPOTIFY_DAY_COUNT ("yyyy-MM-dd:n").
function spotifyDayCount_(add) {
  var p = PropertiesService.getScriptProperties(), today = formatLocalDate(new Date());
  var raw = String(p.getProperty('SPOTIFY_DAY_COUNT') || ''), m = raw.match(/^(\d{4}-\d{2}-\d{2}):(\d+)$/);
  var n = m && m[1] === today ? Number(m[2]) : 0;
  if (add) { n += add; p.setProperty('SPOTIFY_DAY_COUNT', today + ':' + n); }
  return n;
}

function spotifyCreds_() {
  var p = PropertiesService.getScriptProperties();
  var id = p.getProperty('SPOTIFY_CLIENT_ID'), secret = p.getProperty('SPOTIFY_CLIENT_SECRET');
  return id && secret ? { id: id, secret: secret } : null;
}

function spotifyAvailable_() {
  if (spotifyState_.stopped || !spotifyCreds_()) return false;
  var until = PropertiesService.getScriptProperties().getProperty('SPOTIFY_PAUSED_UNTIL');
  if (until && Date.now() < Number(until)) { spotifyStop_('paused until ' + new Date(Number(until)).toISOString()); return false; }
  if (spotifyState_.runCount >= SPOTIFY_MAX_PER_RUN) { spotifyStop_(SPOTIFY_MAX_PER_RUN + ' searches this run (cap)'); return false; }
  if (spotifyDayCount_(0) >= SPOTIFY_MAX_PER_DAY) { spotifyStop_(SPOTIFY_MAX_PER_DAY + ' searches today (daily cap)'); return false; }
  return true;
}

function spotifyStop_(reason) {
  if (!spotifyState_.stopped) Logger.log('Spotify lookups stopped for this run: ' + reason);
  spotifyState_.stopped = true;
  spotifyState_.stopReason = reason;
}

function spotifyToken_(force) {
  if (!force && spotifyState_.token && Date.now() < spotifyState_.expires) return spotifyState_.token;
  var c = spotifyCreds_();
  if (!c) return null;
  var resp;
  try {
    resp = UrlFetchApp.fetch(SPOTIFY_TOKEN_URL_, {
      method: 'post', muteHttpExceptions: true,
      payload: { grant_type: 'client_credentials' },
      headers: { Authorization: 'Basic ' + Utilities.base64Encode(c.id + ':' + c.secret) },
    });
  } catch (e) { Logger.log('Spotify token request failed: ' + e); return null; }
  var code = resp.getResponseCode();
  if (code !== 200) {
    spotifyStop_('token request returned ' + code + (code === 400 || code === 401 ? ' (check SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET)' : ''));
    return null;
  }
  var data = JSON.parse(resp.getContentText());
  spotifyState_.token = data.access_token;
  spotifyState_.expires = Date.now() + Math.max(60, (data.expires_in || 3600) - 60) * 1000;
  return spotifyState_.token;
}

function spotifyHeader_(resp, name) {
  var h = resp.getHeaders ? resp.getHeaders() : {};
  for (var k in h) if (k.toLowerCase() === name.toLowerCase()) return h[k];
  return null;
}

// -> {status: 'found', url} | {status: 'none'} | {status: 'ambiguous', n} |
//    {status: 'error'} | {status: 'stopped'}
function spotifySearchArtist_(name) {
  if (!spotifyAvailable_()) return { status: 'stopped' };
  var qk = artistMatchKey_(name);
  if (!qk) return { status: 'none' };
  var url = SPOTIFY_SEARCH_URL_ + '?type=artist&limit=10&q=' + encodeURIComponent(String(name).slice(0, 200));
  var retried401 = false;
  for (var attempt = 0; attempt < 3; attempt++) {
    var token = spotifyToken_(false);
    if (!token) return { status: 'stopped' };
    var resp, gap = spotifyState_.lastAt + SPOTIFY_GAP_MS - Date.now();
    if (gap > 0) Utilities.sleep(gap);
    spotifyState_.lastAt = Date.now();
    spotifyState_.runCount++;
    spotifyDayCount_(1);
    try { resp = UrlFetchApp.fetch(url, { muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + token } }); }
    catch (e) { Logger.log('Spotify search failed for "' + name + '": ' + e); return { status: 'error' }; }
    var code = resp.getResponseCode();
    if (code === 200) {
      var items = ((JSON.parse(resp.getContentText()).artists || {}).items) || [];
      var hits = items.filter(function(a) { return a && artistMatchKey_(a.name) === qk; });
      if (!hits.length) return { status: 'none' };
      var ids = {};
      hits.forEach(function(a) { ids[a.id] = a; });
      var uniq = Object.keys(ids);
      if (uniq.length > 1) return { status: 'ambiguous', n: uniq.length };
      var a = ids[uniq[0]];
      return { status: 'found', url: (a.external_urls && a.external_urls.spotify) || ('https://open.spotify.com/artist/' + a.id) };
    }
    if (code === 401 && !retried401) { retried401 = true; spotifyToken_(true); attempt--; continue; }
    if (code === 429) {
      var reason = '';
      try { reason = (JSON.parse(resp.getContentText()) || {}).reason || ''; } catch (e) {}
      if (String(reason).toUpperCase() === 'QUOTA_EXCEEDED') {
        spotifyPauseFor_(24 * 3600, '429 QUOTA_EXCEEDED, no retry');
        return { status: 'stopped' };
      }
      var wait = Number(spotifyHeader_(resp, 'Retry-After')) || 2;
      if (wait > 30) { spotifyPauseFor_(wait, '429 rate limit, Retry-After ' + wait + ' s'); return { status: 'stopped' }; }
      Utilities.sleep(wait * 1000);
      continue;
    }
    if (code === 403) {
      spotifyStop_('403 forbidden. Likely: the app owner\'s Spotify Premium lapsed, or the app was disabled in the developer dashboard');
      return { status: 'stopped' };
    }
    if (code >= 500) { Utilities.sleep(1000); continue; }
    Logger.log('Spotify search "' + name + '" returned ' + code);
    return { status: 'error' };
  }
  return { status: 'error' };
}

// Adds a Spotify link to a cache entry when it has none and is due a check.
// Returns true if it made a request.
function spotifyEnrichEntry_(entry, name, today) {
  if (!entry || entry.manual || (entry.links && entry.links.spotify)) return false;
  // v2.100: looked up again since v2.95 (mr) and has a MusicBrainz artist or
  // suggestion: before v2.100 that lookup could drop the link but keep spAt.
  // Searched once more (sp2).
  var again = !!(entry.mr && !entry.sp2 && (entry.mw || mbIdFromEntry_(entry)));
  var due = again || !entry.spAt || entry.spAt <= offsetDate(-SPOTIFY_RECHECK_DAYS);
  // v2.104: nothing under the listed name -> the leader's ("X Trio" -> X), once
  // per search of the listed name (spb). Same rule: the only artist so named. Not
  // when MusicBrainz knows the band itself.
  var b = entry.pin || (mbIdFromEntry_(entry) && entry.conf !== 'leader') ? null : bandLeader_(name), leader = b && b.sure ? b.name : '';
  if (!due && !(leader && !entry.spb)) return false;
  if (looksLikeEventTitle_(name)) return false;
  var take = function(r) {
    if (r.status !== 'found' || (entry.notSp && spotifyIdFromUrl_(r.url) === entry.notSp)) return;
    entry.links = entry.links || {}; entry.links.spotify = r.url;
  };
  var r;
  if (due) {
    r = spotifySearchArtist_(name);
    if (r.status === 'stopped' || r.status === 'later' || r.status === 'error') return r.status === 'error';
    entry.spAt = today;
    if (again) entry.sp2 = 1;
    delete entry.spb;
    take(r);
    if (!leader || r.status !== 'none') { if (leader) entry.spb = 1; return true; }
  }
  r = spotifySearchArtist_(leader);
  if (r.status === 'stopped' || r.status === 'later' || r.status === 'error') return due || r.status === 'error';
  entry.spb = 1;
  take(r);
  return true;
}

// ── Apple Music (v2.58) ──────────────────────────────────────────────────────
// Free iTunes Search API (no key): GET itunes.apple.com/search?entity=
// musicArtist&country=US. Same rule as Spotify: the one artist whose name
// matches exactly (artistMatchKey_), else nothing. Apple asks for about 20
// calls a minute, so searches are 3.2 s apart, 25 per run, 250 per Pacific day
// (APPLE_DAY_COUNT). A 403/429 stops Apple for the run. The cache stores only
// the artist URL (music.apple.com/us/artist/<id>) and the date checked (amAt).
// Script Property APPLE_LOOKUP_OFF = 1 turns it off.
var APPLE_SEARCH_URL_ = 'https://itunes.apple.com/search';
var APPLE_EDGE_URL_ = 'https://bay-shows-auth.dranahan.workers.dev/itunes';
var APPLE_RECHECK_DAYS = 30;
var APPLE_GAP_MS = 3200;
var APPLE_MAX_PER_RUN = 25;
var APPLE_MAX_PER_DAY = 250;
var appleState_ = { stopped: false, stopReason: '', runCount: 0, lastAt: 0, refusals: 0 };
// v2.75: a 429 (shared cloud servers over Apple's limit) no longer ends the run
// at once: wait 20 s, then 40 s, and stop on the third refusal. The wait comes
// out of the backfill's existing time cap (no extra trigger runtime past it).
var APPLE_MAX_REFUSALS = 3;
var APPLE_BACKOFF_MS = 20000;

function appleStop_(reason) {
  if (!appleState_.stopped) Logger.log('Apple Music lookups stopped for this run: ' + reason);
  appleState_.stopped = true;
  appleState_.stopReason = reason;
}
function appleDayCount_(add) {
  var props = PropertiesService.getScriptProperties();
  var day = Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyyy-MM-dd');
  var cur = {};
  try { cur = JSON.parse(props.getProperty('APPLE_DAY_COUNT') || '{}') || {}; } catch (e) {}
  var n = cur.day === day ? (cur.n || 0) : 0;
  if (add) props.setProperty('APPLE_DAY_COUNT', JSON.stringify({ day: day, n: n + add }));
  return n + (add || 0);
}
function appleAvailable_() {
  if (appleState_.stopped) return false;
  if (PropertiesService.getScriptProperties().getProperty('APPLE_LOOKUP_OFF')) { appleStop_('APPLE_LOOKUP_OFF is set'); return false; }
  if (appleState_.runCount >= APPLE_MAX_PER_RUN) { appleStop_(APPLE_MAX_PER_RUN + ' searches this run (cap)'); return false; }
  if (appleDayCount_(0) >= APPLE_MAX_PER_DAY) { appleStop_(APPLE_MAX_PER_DAY + ' searches today (daily cap)'); return false; }
  return true;
}
function appleArtistUrl_(a) {
  return a && a.artistId ? 'https://music.apple.com/us/artist/' + a.artistId : null;
}
function appleSearchArtist_(name) {
  if (!appleAvailable_()) return { status: 'stopped' };
  var qk = artistMatchKey_(name);
  if (!qk) return { status: 'none' };
  // v2.66: through the Worker (GET /itunes) when FEED_PUSH_SECRET is set: Apple
  // answers Apps Script's shared Google servers with 403 after a few searches.
  var secret = String(PropertiesService.getScriptProperties().getProperty('FEED_PUSH_SECRET') || '').trim();
  var term = encodeURIComponent(String(name).slice(0, 200));
  var url = secret ? APPLE_EDGE_URL_ + '?term=' + term
    : APPLE_SEARCH_URL_ + '?entity=musicArtist&media=music&country=US&limit=10&term=' + term;
  var opts = { muteHttpExceptions: true };
  if (secret) opts.headers = { Authorization: 'Bearer ' + secret };
  var gap = appleState_.lastAt + APPLE_GAP_MS - Date.now();
  if (gap > 0) Utilities.sleep(gap);
  appleState_.lastAt = Date.now();
  appleState_.runCount++;
  appleDayCount_(1);
  var resp;
  try { resp = UrlFetchApp.fetch(url, opts); }
  catch (e) { Logger.log('Apple Music search failed for "' + name + '": ' + e); return { status: 'error' }; }
  var code = resp.getResponseCode();
  if (code === 429 && appleState_.refusals + 1 < APPLE_MAX_REFUSALS) {
    appleState_.refusals++;
    var ra = Number((resp.getHeaders && (resp.getHeaders()['Retry-After'] || resp.getHeaders()['retry-after'])) || 0);
    var wait = ra > 0 && ra <= 60 ? ra * 1000 : APPLE_BACKOFF_MS * appleState_.refusals;
    appleState_.lastAt = Date.now() + wait - APPLE_GAP_MS;   // the next search waits it out
    Logger.log('Apple Music: 429' + (secret ? ' via Worker' : '') + ', waiting ' + Math.round(wait / 1000) + ' s (refusal ' + appleState_.refusals + ')');
    return { status: 'later' };
  }
  if (code === 403 || code === 429) { appleStop_(code + ' from iTunes Search (rate limit)' + (secret ? ' via Worker' : '') + (code === 429 ? ', ' + APPLE_MAX_REFUSALS + ' refusals' : '')); return { status: 'stopped' }; }
  if (secret && (code === 401 || code === 503 || code === 404)) { appleStop_(code + ' from the Worker /itunes (secret or deploy)'); return { status: 'stopped' }; }
  if (code !== 200) { Logger.log('Apple Music search "' + name + '" returned ' + code); return { status: 'error' }; }
  var results;
  try { results = (JSON.parse(resp.getContentText()) || {}).results || []; } catch (e) { return { status: 'error' }; }
  var ids = {};
  results.forEach(function(a) {
    if (a && a.wrapperType === 'artist' && a.artistId && artistMatchKey_(a.artistName) === qk) ids[a.artistId] = a;
  });
  var uniq = Object.keys(ids);
  if (!uniq.length) return { status: 'none' };
  if (uniq.length > 1) return { status: 'ambiguous', n: uniq.length };
  return { status: 'found', url: appleArtistUrl_(ids[uniq[0]]) };
}
// Adds an Apple Music link to a cache entry when it has none and is due a
// check. Returns true if it made a request. Entries the build holds back as
// unconfirmed (weakLookupLinks_) are skipped: a same-name guess on top of a
// guess would look confirmed.
function appleEnrichEntry_(entry, name, today) {
  if (!entry || entry.manual || (entry.links && entry.links.apple_music)) return false;
  if (entry.amAt && entry.amAt > offsetDate(-APPLE_RECHECK_DAYS)) return false;
  if (looksLikeEventTitle_(name) || weakLookupLinks_(entry)) return false;
  var r = appleSearchArtist_(name);
  if (r.status === 'stopped' || r.status === 'later' || r.status === 'error') return r.status === 'error';
  entry.amAt = today;
  if (r.status === 'found' && r.url) { entry.links = entry.links || {}; entry.links.apple_music = r.url; }
  return true;
}

// ── Genre tags -> top genre ──────────────────────────────────────────────────
// Tags that are places or listening notes, never genres.
var GENRE_TAG_STOPLIST_ = {
  'american': 1, 'british': 1, 'uk': 1, 'usa': 1, 'us': 1, 'english': 1, 'canadian': 1, 'australian': 1,
  'california': 1, 'bay area': 1, 'san francisco': 1, 'oakland': 1, 'seen live': 1,
  'male vocalists': 1, 'female vocalists': 1, 'favorites': 1, 'favourites': 1, 'live': 1
};
var tagBucketMemo_ = { tx: null, map: {}, keys: null };

function genreTagNorm_(t) {
  return String(t || '').toLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
}

// One tag -> taxonomy bucket. Exact match first; otherwise the longest taxonomy
// key contained in the tag as whole words ("garage rock" -> rock, "indie pop" ->
// indie), ties to the rightmost ("folk punk" -> punk). Never the other way round
// (a short tag is not matched to a longer key: "uk" is not "uk garage").
function tagToBucket_(tag, tx) {
  tx = tx || SG2G;
  if (tagBucketMemo_.tx !== tx) {
    tagBucketMemo_ = { tx: tx, map: {}, keys: Object.keys(tx).map(function(k) { return { k: k, n: genreTagNorm_(k) }; }) };
  }
  var raw = String(tag || '').toLowerCase().trim();
  if (!raw) return null;
  if (raw in tagBucketMemo_.map) return tagBucketMemo_.map[raw];
  var t = genreTagNorm_(raw), out = null;
  if (tx[raw]) out = tx[raw];
  else if (!GENRE_TAG_STOPLIST_[t]) {
    var padded = ' ' + t + ' ', best = null;
    tagBucketMemo_.keys.forEach(function(e) {
      if (!e.n) return;
      if (e.n === t) { best = { b: tx[e.k], len: 1e9, pos: 0 }; return; }
      var pos = padded.lastIndexOf(' ' + e.n + ' ');
      if (pos === -1) return;
      var cand = { b: tx[e.k], len: e.n.length, pos: pos + e.n.length };
      if (!best || cand.len > best.len || (cand.len === best.len && cand.pos > best.pos)) best = cand;
    });
    out = best ? best.b : null;
  }
  tagBucketMemo_.map[raw] = out;
  return out;
}

// ── Two kinds of "hardcore" (v2.72) ──────────────────────────────────────────
// 19hz is an electronic calendar: its bare "hardcore" tag means the rave kind
// (gabber, happy hardcore), but the taxonomy files "hardcore" under Punk/HC, so
// raves came out as punk shows. Darin (2026-12-22): punk keeps "hardcore", the
// electronic kind gets another name. "hard dance" is 19hz's own umbrella tag for
// it and is already mapped to Electronic.
var RAVE_HARDCORE_LABEL_ = 'hard dance';
var ELECTRONIC_BUCKETS_ = { 'Electronic': 1, 'House': 1, 'Techno': 1, 'Trance': 1, 'Bass Music': 1,
  'Club/Global': 1, 'Electronic/Synth': 1, 'Pop/EDM': 1, 'Hard Dance': 1 };
var PUNK_METAL_BUCKETS_ = { 'Punk/HC': 1, 'Metal': 1 };
// Tags only the rave kind goes with. An artist's own tags need one of these: a
// band like Enter Shikari carries both "hardcore" and plain "electronic".
var RAVE_TAG_RE_ = /\b(gabber|gabba|speedcore|extratone|frenchcore|uptempo|hardstyle|hard dance|hard bounce|happy hardcore|uk hardcore|hardcore techno|industrial hardcore)\b/;

function isBareHardcore_(tag) { return genreTagNorm_(tag) === 'hardcore'; }

// A show's source tags, with a rave "hardcore" renamed. The other tags decide by
// majority (a tie stays punk). With nothing to go on, a 19hz tag is the rave kind
// unless the acts' own genres are punk or metal; any other source's is punk.
function splitHardcoreTags_(tags, from19hz, billGenres, tx) {
  if (!(tags || []).some(isBareHardcore_)) return tags;
  var elec = 0, punk = 0;
  tags.forEach(function(t) {
    if (isBareHardcore_(t)) return;
    var b = tagToBucket_(t, tx);
    if (ELECTRONIC_BUCKETS_[b]) elec++;
    else if (PUNK_METAL_BUCKETS_[b]) punk++;
  });
  var rave = elec || punk ? elec > punk
    : !!from19hz && !(billGenres || []).some(function(g) { return PUNK_METAL_BUCKETS_[g]; });
  if (!rave) return tags;
  var out = [], has = false;
  tags.forEach(function(t) {
    var x = isBareHardcore_(t) ? RAVE_HARDCORE_LABEL_ : t;
    if (genreTagNorm_(x) === RAVE_HARDCORE_LABEL_) { if (has) return; has = true; }
    out.push(x);
  });
  return out;
}

// The same for an artist's looked-up tags (a gabber DJ is not Punk/HC).
function raveHardcoreArtist_(tags) {
  return (tags || []).some(function(t) { return RAVE_TAG_RE_.test(genreTagNorm_(tagName(t))); });
}

// An artist's own genre: override sheet first, then its cached lookup tags.
function artistOwnGenre_(name, mbCache, overrides, tx) {
  var key = artistCacheKey(name);
  var ov = overrides && overrides.artists && overrides.artists[key];
  if (ov && ov.genre) return ov.genre;
  if (ov && ov.tags && ov.tags.length) {
    var g0 = _tagsToGenreWithMap(ov.tags.map(function(t) { return { name: t, count: 1 }; }), tx);
    if (g0) return g0;
  }
  var entry = mbCache && mbCache[key];
  if (!entry || !entry.tags || !entry.tags.length) return null;
  return _tagsToGenreWithMap(entry.tags, tx);
}

// v2.79: genre names from before the v2 taxonomy, still used by the venue sheet
// and the name keywords, -> today's names. The app shows an unknown name as "Other".
var OLD_GENRE_NAMES_ = {
  'House': 'Electronic', 'Techno': 'Electronic', 'Trance': 'Electronic', 'Hard Dance': 'Electronic',
  'Bass Music': 'Electronic', 'Club/Global': 'Electronic', 'Electronic/Synth': 'Electronic', 'Disco/Funk': 'Electronic',
  'Pop/EDM': 'Pop',                  // only arena defaults (Chase Center, Shoreline) still use it
  'Ambient/Classical': 'Classical',  // symphony halls, cathedrals
  'Ska/Reggae': 'Reggae/Ska'
};
function currentGenreNames_(genres) {
  var out = [];
  (genres || []).forEach(function(g) {
    var n = OLD_GENRE_NAMES_.hasOwnProperty(g) ? OLD_GENRE_NAMES_[g] : g;
    if (out.indexOf(n) === -1) out.push(n);
  });
  return out;
}

// Genres for a bill from the acts' own genres: the headliner's (first act with
// one), plus any other genre at least two acts share. Max 2. Replaces the old
// union of every act, which gave DJ nights "Electronic/Metal/Punk".
// v2.54: when the headliner has no genre, one opener no longer decides the bill
// alone (Godstomper's grindcore bill read Hip-Hop because the 2nd act matched
// P.O.S): a non-headliner genre counts only if 2+ acts share it or it is the
// venue's genre. Otherwise [] and the caller falls back to the venue.
function billGenresFromArtists_(artists, mbCache, overrides, tx, venueGenre) {
  var per = [], headG = null;
  (artists || []).forEach(function(a, i) {
    if (!a) return;
    var g = artistOwnGenre_(a, mbCache, overrides, tx);
    if (!g) return;
    if (i === 0) headG = g; else per.push(g);
  });
  var counts = {};
  per.forEach(function(g) { counts[g] = (counts[g] || 0) + 1; });
  var ranked = Object.keys(counts).sort(function(a, b) { return counts[b] - counts[a]; });
  var out = [];
  if (headG) out.push(headG);
  ranked.forEach(function(g) {
    if (out.length >= 2 || out.indexOf(g) !== -1) return;
    if (counts[g] >= 2 || (!headG && !out.length && venueGenre && g === venueGenre)) out.push(g);
  });
  return out;
}

// v2.80: an act's own subgenres under its genre `top`, for its artist page. First
// the one its shows would get (mbDerivedSubgenre), then any other with at least a
// third of the strongest one's votes. Max 3, so a stray tag doesn't add a chip.
function artistOwnSubgenres_(tags, top) {
  var first = tags && tags.length && top ? mbDerivedSubgenre(tags, top) : null;
  if (!first) return [];
  var map = SUBGENRE_ACTIVE_ || TAG_TO_SUBGENRE, votes = {};
  tags.forEach(function(tag) {
    var sg = subgenreFromTag_(tagName(tag), map);
    if (!sg || ((SUB_TO_TOP_ACTIVE_ || {})[sg] || top) !== top) return;
    votes[sg] = (votes[sg] || 0) + (tagCount(tag) || 0);
  });
  var most = Math.max.apply(null, Object.keys(votes).map(function(k) { return votes[k]; }));
  var rest = Object.keys(votes).filter(function(k) { return k !== first && votes[k] > 0 && votes[k] * 3 >= most; })
    .sort(function(a, b) { return votes[b] - votes[a]; });
  return [first].concat(rest).slice(0, 3);
}

// v2.54: the act whose tags give a show's subgenre chip: the first act whose own
// genre is one of the show's genres (was: first act with any tags, so an
// opener's tags labeled the whole bill).
function subgenreActTags_(artists, mbCache, overrides, tx, genres) {
  for (var i = 0; i < (artists || []).length; i++) {
    var a = artists[i];
    if (!a) continue;
    var e = mbCache && mbCache[artistCacheKey(a)];
    if (!e || !e.tags || !e.tags.length) continue;
    var g = artistOwnGenre_(a, mbCache, overrides, tx);
    if (g && (genres || []).indexOf(g) !== -1) return e.tags;
  }
  return null;
}

// v2.54: whole-word subgenre lookup (was substring both ways, so "rock" hit
// "lovers rock" -> Reggae/Dancehall on a Pineapple Thief show, and "pop" hit
// "pop soul" -> R&B/Soul). Longest whole-word key in the tag wins.
function subgenreFromTag_(tag, map) {
  var t = genreTagNorm_(String(tag || '').toLowerCase().trim());
  if (!t) return null;
  if (map[t]) return map[t];
  if (GENRE_TAG_STOPLIST_[t]) return null;
  var padded = ' ' + t + ' ', best = null, bestLen = 0;
  Object.keys(map).forEach(function(k) {
    var n = genreTagNorm_(k);
    if (n && n.length > bestLen && padded.indexOf(' ' + n + ' ') !== -1) { best = map[k]; bestLen = n.length; }
  });
  return best;
}

// ── Manual overrides: links column ───────────────────────────────────────────
// bay_shows_overrides > Artists, column D. Accepts a JSON object
// ({"spotify": "https://..."}), or plain URLs separated by spaces, commas or
// new lines (sorted by host), or "none" to hide every looked-up link for a
// wrong-artist match. Returns {links, clear}.
function parseOverrideLinks_(raw) {
  var s = String(raw || '').trim();
  if (!s) return { links: {}, clear: false };
  if (/^none$/i.test(s)) return { links: {}, clear: true };
  if (s.charAt(0) === '{') {
    try {
      var o = JSON.parse(s), links = {};
      Object.keys(o).forEach(function(k) { if (o[k]) links[k] = String(o[k]); });
      return { links: links, clear: false };
    } catch (e) { return { links: {}, clear: false }; }
  }
  var out = {};
  s.split(/[\s,]+/).forEach(function(u) {
    if (!/^https?:\/\//i.test(u)) return;
    var k = mbLinkKeyFromUrl(u) || (/musicbrainz\.org/i.test(u) ? 'musicbrainz' : /last\.fm/i.test(u) ? 'lastfm' : 'homepage');
    if (!out[k]) out[k] = u;
  });
  return { links: out, clear: false };
}

// v2.98: a link filed under Website (or YouTube) that belongs to one of the kinds
// added in v2.98 moves there: records the app saved before v19.109, the sheet's
// column D, a Linktree that MusicBrainz lists as the official homepage, and the
// YouTube Music links in cache entries from before. Changes and returns `links`.
// LINK_PAGE_HOSTS_ = the app's LINK_PAGE_HOSTS (linkfix.test.js compares them).
var LINK_PAGE_HOSTS_ = [
  'album.link', 'allmylinks.com', 'ampl.ink', 'amu.se', 'artist.link', 'artists.landr.com', 'band.link', 'beacons.ai', 'bfan.link', 'biglink.to',
  'bio.link', 'backl.ink', 'bruit.app', 'bstlnk.to', 'distrokid.com', 'ditto.fm', 'drum.io', 'eventlink.to', 'fanbase.to', 'fanlink.to',
  'ffm.bio', 'ffm.to', 'found.ee', 'frontl.ink', 'fty.li', 'fur.ly', 'gate.fm', 'gyro.to', 'hypeddit.com', 'hypel.ink',
  'hyperfollow.com', 'hyperurl.co', 'imusician.pro', 'instabio.cc', 'koji.game', 'koji.sh', 'laburbain.com', 'li.sten.to', 'linkco.re', 'lnkfi.re',
  'linkfly.to', 'linkin.bio', 'linktr.ee', 'listen.lt', 'lnk.bio', 'lnk.site', 'lnk.to', 'lsnto.me', 'many.link', 'mez.ink',
  'music.indiefy.net', 'musics.link', 'musics.to', 'mylink.page', 'myurls.bio', 'odesli.co', 'onerpm.link', 'orcd.co', 'paa.ge', 'podlink.to',
  'pods.link', 'push.fm', 'share.amuse.io', 'smarturl.it', 'snd.click', 'social.tunecore.com', 'song.link', 'songwhip.com', 'soundon.global', 'spinnup.link',
  'spread.link', 'streamerlinks.com', 'streamlink.to', 'strm.to', 'tourlink.to', 'trac.co', 'unitedmasters.com', 'untd.io', 'vyd.co', 'withkoji.com',
  'campsite.bio', 'hoo.be', 'solo.to', 'taplink.cc',
];
var LINK_REFILE_RES_ = {
  youtube_music: /^https?:\/\/music\.youtube\.com\/(channel\/|@)/i,
  tidal: /^https?:\/\/((desktop|listen|www)\.)?tidal\.com\/(browse\/)?artist\/\d/i,
  amazon_music: /^https?:\/\/music\.amazon\.[a-z.]+\/artists\//i,
  deezer: /^https?:\/\/((www\.)?deezer\.com\/([a-z-]+\/)?artist\/\d|link\.deezer\.com\/.)/i,
  qobuz: /^https?:\/\/((open|play)\.qobuz\.com\/artist|(www\.)?qobuz\.com\/([a-z-]+\/)?interpreter)\//i,
  pandora: /^https?:\/\/(www\.)?pandora\.com\/artist\//i,
  iheart: /^https?:\/\/(www\.)?iheart\.com\/artist\//i,
  audiomack: /^https?:\/\/(www\.)?audiomack\.com\/[^\/]+\/?$/i,
  mixcloud: /^https?:\/\/(www\.)?mixcloud\.com\/[^\/]+\/?$/i
};
function isLinkPageUrl_(url) {
  var m = String(url || '').match(/^https?:\/\/([^\/?#:]+)/i), h = m ? m[1].toLowerCase() : '';
  return !!h && LINK_PAGE_HOSTS_.some(function(x) { return h === x || h.slice(-x.length - 1) === '.' + x; });
}
function refileArtistLinks_(links) {
  ['homepage', 'youtube'].forEach(function(from) {
    var url = links[from];
    if (!url) return;
    var to = Object.keys(LINK_REFILE_RES_).filter(function(k) { return LINK_REFILE_RES_[k].test(url); })[0] || (isLinkPageUrl_(url) ? 'linkpage' : '');
    if (!to) return;
    delete links[from];
    if (!links[to]) links[to] = url;
  });
  return links;
}

// Looked-up links with the sheet's links on top. clear: drop the looked-up ones.
function mergeArtistLinks_(cacheLinks, ov) {
  var out = {};
  if (!(ov && ov.clearLinks)) Object.keys(cacheLinks || {}).forEach(function(k) { if (cacheLinks[k]) out[k] = cacheLinks[k]; });
  if (ov && ov.links) Object.keys(ov.links).forEach(function(k) { if (ov.links[k]) out[k] = ov.links[k]; });
  return out;
}

// ── Links fixed in the app (v2.57) ───────────────────────────────────────────
// The owner's artist page has "Fix links" (PWA v19.42): paste a link, mark a
// lookup match wrong, or confirm an unconfirmed MusicBrainz match. The app saves
// these to bay_shows_artist_fixes.json in the owner's Drive (read like
// Digest.js reads the follows file): {<artist key>: {t, n, l: {kind: url},
// x: true = hide the looked-up links}}. A record with no links and no x is a
// reset (kept so other devices pick it up). Fixes go on top of the overrides
// sheet row: the app's link wins per kind, and x works like the sheet's "none".
// v2.63: "Set genre" (PWA v19.48) adds g (a top genre) and s (up to 3 of its
// subgenres). g replaces the sheet's Artists genre (column C), so it beats every
// other genre source in inferGenres; s goes on as ov.subs (overrideSubgenres_).
var ARTIST_FIXES_FILE = 'bay_shows_artist_fixes.json';
var ARTIST_FIX_KINDS_ = { spotify: 1, bandcamp: 1, homepage: 1, apple_music: 1, youtube: 1, soundcloud: 1, instagram: 1, discogs: 1, musicbrainz: 1, lastfm: 1,
  youtube_music: 1, tidal: 1, amazon_music: 1, deezer: 1, qobuz: 1, pandora: 1, iheart: 1, audiomack: 1, mixcloud: 1, linkpage: 1 };
function applyAppLinkFixes_(overrides, fixes) {
  if (!overrides || !fixes || typeof fixes !== 'object' || Array.isArray(fixes)) return 0;
  overrides.artists = overrides.artists || {};
  var n = 0;
  Object.keys(fixes).forEach(function(raw) {
    var r = fixes[raw];
    if (!r || typeof r !== 'object') return;
    var src = r.l && typeof r.l === 'object' ? r.l : {}, links = {};
    Object.keys(src).forEach(function(k) {
      var u = String(src[k] || '');
      if (ARTIST_FIX_KINDS_[k] === 1 && /^https:\/\/\S+$/i.test(u) && u.length <= 400) links[k] = u;
    });
    var clear = r.x === true;
    var g = appFixGenreName_(r.g), subs = [];
    if (g && Array.isArray(r.s)) r.s.forEach(function(x) {
      var sg = appFixGenreName_(x);
      if (sg && subs.indexOf(sg) === -1 && subs.length < APP_FIX_MAX_SUBS_) subs.push(sg);
    });
    if (!clear && !Object.keys(links).length && !g) return;
    var key = artistCacheKey(String(raw));
    if (!key) return;
    var ov = overrides.artists[key] || { tags: [], genre: '', links: {}, clearLinks: false };
    var merged = {};
    Object.keys(ov.links || {}).forEach(function(k) { merged[k] = ov.links[k]; });
    Object.keys(links).forEach(function(k) { merged[k] = links[k]; });
    var next = { tags: ov.tags || [], genre: g || ov.genre || '', links: merged, clearLinks: !!ov.clearLinks || clear };
    if (g) next.subs = subs; else if (ov.subs) next.subs = ov.subs;
    overrides.artists[key] = next;
    n++;
  });
  return n;
}

var APP_FIX_MAX_SUBS_ = 3;
function appFixGenreName_(x) {
  var s = typeof x === 'string' ? x.trim() : '';
  return s && s.length <= 60 ? s : '';
}

// v2.63: subgenres set by hand ("Set genre") for a show: those of each act whose
// hand-set genre is one of the show's genres, in bill order. [] when none.
function overrideSubgenres_(artists, overrides, genres) {
  var out = [], ovA = (overrides && overrides.artists) || {};
  (artists || []).forEach(function(a) {
    if (!a) return;
    var ov = ovA[artistCacheKey(a)];
    if (!ov || !ov.genre || !ov.subs || !ov.subs.length) return;
    if ((genres || []).indexOf(ov.genre) === -1) return;
    ov.subs.forEach(function(sg) { if (out.indexOf(sg) === -1) out.push(sg); });
  });
  return out;
}
// A person set links (sheet column D or Fix links), not just a genre.
function overrideHasLinks_(ov) {
  return !!(ov && (ov.clearLinks || Object.keys(ov.links || {}).length));
}

// v2.64: a MusicBrainz link set in the app's Fix links re-points the artist's
// cache entry, so its genre, tags and other links (Spotify, Bandcamp, ...) come
// from that MB artist on the next backfill, not from the lookup's own pick. The
// entry is pinned (pin: mbid) and the name lookup / recheck leave it alone.
// "Wrong artist" with no MB link pins an empty entry (pin: 'none'), so the
// wrong match's tags stop setting the genre. Taking the fix away unpins the
// entry and dates it back, so the next backfill looks the name up again.
// fixes null (file unreadable) changes nothing. Returns {pinned, cleared,
// unpinned, pending}; pending = MB calls that failed (tried again next run).
var MB_PIN_MAX_PER_RUN = 15;
// {artist key: the MB id its cache entry should be pinned to, or 'none'}.
function mbWantedPins_(fixes) {
  var want = {};
  if (!fixes || typeof fixes !== 'object' || Array.isArray(fixes)) return want;
  Object.keys(fixes).forEach(function(raw) {
    var r = fixes[raw];
    if (!r || typeof r !== 'object') return;
    var key = artistCacheKey(String(raw));
    if (!key) return;
    var id = mbIdFromUrl_(r.l && r.l.musicbrainz);
    if (id) want[key] = id;
    else if (r.x === true) want[key] = 'none';
  });
  return want;
}
// v2.93: a build that runs after a fix but before the backfill pins it must not
// use the wrong artist's links and tags (it put the new MB link on top of the
// old artist's Spotify, website, ...). Empties those entries in the build's own
// copy of the cache, which is never saved. An entry with no MB match keeps its
// links: they came from a name search, not from the artist that was replaced.
function mbDropReplaced_(mbCache, fixes) {
  var want = mbWantedPins_(fixes), n = 0;
  Object.keys(want).forEach(function(key) {
    var e = mbCache && mbCache[key];
    if (!e || e.pin === want[key]) return;
    var has = mbIdFromEntry_(e);
    if (want[key] !== 'none' && (!has || String(has).toLowerCase() === want[key])) return;
    mbCache[key] = { tags: [], links: {}, ts: e.ts, score: null, manual: !!e.manual, v: e.v };
    n++;
  });
  return n;
}
function spotifyIdFromUrl_(u) {
  var m = String(u || '').match(/spotify\.com\/(?:intl-[a-z-]+\/)?artist\/([A-Za-z0-9]+)/i);
  return m ? m[1] : '';
}
// The replaced MB artist's own Spotify id (kept as notSp on the pinned entry), so
// the name search can't bring it back. A link with spAt came from that search
// rather than from MusicBrainz, so it isn't tied to the wrong artist.
function mbReplacedSpotify_(old, id) {
  if (!old) return '';
  var was = mbIdFromEntry_(old);
  if (was && String(was).toLowerCase() !== id && !old.spAt) return spotifyIdFromUrl_(old.links && old.links.spotify) || old.notSp || '';
  return old.notSp || '';
}
function mbPinFromAppFixes_(mbCache, fixes, today) {
  var out = { pinned: 0, cleared: 0, unpinned: 0, pending: 0 };
  if (!mbCache || !fixes || typeof fixes !== 'object' || Array.isArray(fixes)) return out;
  var want = mbWantedPins_(fixes);
  var calls = 0;
  Object.keys(want).forEach(function(key) {
    var id = want[key], old = mbCache[key];
    if (old && old.pin === id) return;
    var keep = old && old.spAt, notSp = mbReplacedSpotify_(old, id);
    if (id === 'none') {
      mbCache[key] = { tags: [], links: {}, ts: today, score: null, manual: false, v: ARTIST_LOOKUP_VERSION, pin: 'none' };
      if (keep) mbCache[key].spAt = keep;
      if (notSp) mbCache[key].notSp = notSp;
      out.cleared++;
      return;
    }
    if (calls >= MB_PIN_MAX_PER_RUN || mbTooBusy_()) { out.pending++; return; }
    calls++;
    var r = mbFetchJson_(MB_LOOKUP_BASE + id + '?fmt=json&inc=url-rels+tags');
    if (!r.ok || !r.data) { out.pending++; return; }
    var links = {};
    (r.data.relations || []).forEach(function(rel) {
      if (rel['target-type'] !== 'url' || !rel.url || !rel.url.resource) return;
      var k = MB_LINK_TYPES[rel.type] || mbLinkKeyFromUrl(rel.url.resource);
      if (k && !links[k]) links[k] = rel.url.resource;
    });
    links.musicbrainz = 'https://musicbrainz.org/artist/' + id;
    mbCache[key] = { tags: mbTagsFromArtist_(r.data), links: links, ts: today, score: 100, manual: false,
                     v: ARTIST_LOOKUP_VERSION, mbid: id, mbName: String(r.data.name || ''), pin: id, tagAt: today };
    // A Spotify link from MB stands; otherwise keep the last Spotify search date.
    if (keep && !links.spotify) mbCache[key].spAt = keep;
    if (notSp && spotifyIdFromUrl_(links.spotify) !== notSp) mbCache[key].notSp = notSp;
    out.pinned++;
  });
  Object.keys(mbCache).forEach(function(key) {
    var e = mbCache[key];
    if (!e || !e.pin || want[key]) return;
    delete e.pin;
    e.ts = '2000-01-01';
    out.unpinned++;
  });
  return out;
}

// v2.69: Last.fm match with a MusicBrainz id -> the MB artist's entry (tags,
// url-rels), Last.fm's tags only if MB has none, plus the Last.fm link.
// MusicBrainz down -> transient (retried); id unknown to MB -> no match.
function lastfmViaMb_(lfm) {
  var r = mbFetchJson_(MB_LOOKUP_BASE + lfm.mbid + '?fmt=json&inc=url-rels+tags');
  if (!r.ok) return r.notFound ? null : { transient: true };
  var links = {};
  ((r.data && r.data.relations) || []).forEach(function(rel) {
    if (rel['target-type'] !== 'url' || !rel.url || !rel.url.resource) return;
    var k = MB_LINK_TYPES[rel.type] || mbLinkKeyFromUrl(rel.url.resource);
    if (k && !links[k]) links[k] = rel.url.resource;
  });
  Object.keys(lfm.links || {}).forEach(function(k) { if (!links[k]) links[k] = lfm.links[k]; });
  links.musicbrainz = 'https://musicbrainz.org/artist/' + lfm.mbid;
  var mbTags = mbTagsFromArtist_(r.data);
  return { tags: mbTags.length ? mbTags : (lfm.tags || []), links: links, score: null, mbid: lfm.mbid,
           mbName: String((r.data && r.data.name) || ''), conf: 'lastfm-mbid', _src: mbTags.length ? undefined : 'lastfm' };
}
// v2.69: entries looked up before the refined rule whose tags came from
// Last.fm (marked _src, or Last.fm's 8,7,6... tag counts) get one fresh lookup.
function lastfmRecheck_(e) {
  if (!e || e.manual || e.pin || e.lfm2) return false;
  if (e._src === 'lastfm') return true;
  var t = e.tags || [];
  return t.length > 0 && t.every(function(x, i) { return x && x.count === 8 - i; });
}

// A miss looked up under older rules gets one new lookup, after new artists.
// v2.94: those from before v2.50, when a busy MusicBrainz (503) was saved as "no
// match". v2.95: every miss without `mr`, because the older rules also dropped
// right matches (see mbMaybeCandidate_) and Last.fm-only entries like Osees were
// never tried again. v2.104 (rules 2): only names with a leader to fall back on
// (bandLeader_; `name` = the listed name or its cache key) and no suggestion yet.
var MB_MISS_RULES = 2;
function mbStaleMiss_(e, name) {
  if (!e || e.manual || e.pin || mbIdFromEntry_(e) || !e.ts) return false;
  return !(e.mr >= 1) || (e.mr < 2 && !e.mw && !!bandLeader_(name));
}

// v2.97: the cache is keyed by the listed spelling, so "Lemon Twigs" started from
// nothing while "The Lemon Twigs" was already matched. A miss from before the
// current rules (or, in the backfill, an act not looked up yet) takes over that
// match when the matched artist's real name is the listed one, give or take a
// missing "The", "&"/"and", apostrophes, hyphens and accents. Other differences
// are often someone else: "The Dare" is not Dare, "Mutt" is not M.U.T.T. The real
// name is MusicBrainz's, or Last.fm's for matches saved before names were; the
// same Spotify artist on both also counts. The copy keeps the source's date and
// version, so the usual rechecks still apply.
function mbStrictName_(name) {
  return artistCacheKey(name || '').replace(/&/g, ' and ').replace(/[‘’'`]/g, '').replace(/[-\s]+/g, ' ').trim();
}
function mbRealName_(e) {
  if (e.mbName) return e.mbName;
  var m = String((e.links && e.links.lastfm) || '').match(/last\.fm\/music\/([^\/?#]+)/i);
  try { return m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : ''; } catch (err) { return ''; }
}
function mbReuseMatches_(mbCache, keys) {
  var donors = {}, n = 0;
  Object.keys(mbCache).forEach(function(k) {
    var e = mbCache[k];
    if (!e || e.manual || !mbIdFromEntry_(e) || weakLookupLinks_(e)) return;
    var mk = artistMatchKey_(k);
    (donors[mk] = donors[mk] || []).push(e);
  });
  keys.forEach(function(k) {
    var old = mbCache[k];
    if (old ? !mbStaleMiss_(old) : looksLikeEventTitle_(k)) return;
    var want = mbStrictName_(k), sp = old && old.links && old.links.spotify;
    var ok = (donors[artistMatchKey_(k)] || []).filter(function(d) {
      var real = mbStrictName_(mbRealName_(d));
      return (real && (real === want || real === 'the ' + want)) || (sp && d.links && d.links.spotify === sp);
    });
    var ids = {};
    ok.forEach(function(d) { ids[mbIdFromEntry_(d)] = 1; });
    if (Object.keys(ids).length !== 1) return;
    var e = JSON.parse(JSON.stringify(ok[0]));
    delete e.pin; delete e.manual;
    if (old && old.spAt && !e.spAt) e.spAt = old.spAt;
    mbCache[k] = e; n++;
  });
  return n;
}

// v2.94: Spotify and Apple Music links on an entry without a MusicBrainz artist
// came from a search by name, not from MusicBrainz, so a new lookup that brings
// none of its own keeps them (spAt / amAt would hold off a new search for weeks).
function mbKeepNameSearchLinks_(old, next) {
  if (!old || !next || mbIdFromEntry_(old)) return;
  ['spotify', 'apple_music'].forEach(function(k) {
    var u = old.links && old.links[k];
    if (!u || (next.links && next.links[k])) return;
    next.links = next.links || {};
    next.links[k] = u;
    // spAt also says the link came from the name search (mbReplacedSpotify_).
    if (k === 'spotify' && old.spAt) next.spAt = old.spAt;
  });
  if (old.amAt && !next.amAt) next.amAt = old.amAt;
}

// v2.57: a lookup match that nothing confirms. The 2026-12-20 audit found ~91
// artists whose only links were MusicBrainz / Discogs / Last.fm, with no tags
// and no Spotify: mostly 19hz DJs given an unrelated same-name US act ("Stiff",
// "moth") and sports teams. Their links are held back from the artist page and
// the MBID goes out as `mw`, which the page offers as an unconfirmed match (one
// tap in "Fix links" confirms it). Tags, or any other kind of link (Spotify,
// Bandcamp, Instagram, a website), make the match count. The cache is unchanged.
var WEAK_LINK_KINDS_ = { musicbrainz: 1, discogs: 1, lastfm: 1 };
function weakLookupLinks_(entry) {
  if (!entry || entry.pin || (entry.tags && entry.tags.length)) return false;
  var l = entry.links && typeof entry.links === 'object' ? entry.links : {};
  var kinds = Object.keys(l).filter(function(k) { return l[k]; });
  return kinds.length > 0 && kinds.every(function(k) { return WEAK_LINK_KINDS_[k] === 1; });
}
function mbIdFromUrl_(u) {
  var m = String(u || '').match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
  return m ? m[1].toLowerCase() : '';
}

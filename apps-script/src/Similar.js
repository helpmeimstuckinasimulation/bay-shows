// ─── Similar artists from ListenBrainz (v2.67) ───────────────────────────────
// For each listed artist with a MusicBrainz id, which artists ListenBrainz users
// play alongside it. The app (index.html v19.54, similarSuggestions) matches
// these against what a person plays or follows: "because you play X".
//
// Why look up the LISTED artists here, not each person's artists in the app:
// ListenBrainz keeps the top 100 per artist, and a big act's 100 are other big
// acts. A local band's 100 name the bigger acts its listeners play, so this side
// finds the small shows. It's also one lookup for everybody.
//
// Source: GET api.listenbrainz.org/1/lb-radio/artist/<mbid> (no key, 30 requests
// per 10 s). It's made for radio playlists, so it doesn't return the list itself:
// it picks at random. In "easy" mode max_similar_artists=N draws N times from the
// top 2N, about 44% of them per call, without scores. So each artist gets several
// passes that add up: "wide" (N=50, the whole top 100) and "close" (N=10, the top
// 20). Seen in a close pass = close.
//
// Runs inside backfillMusicBrainz for at most SIMILAR_RUN_MS (SIMILAR_FIRST_MS
// until every artist has had one pass). State is in Drive
// (bay_shows_similar): {artist cache key: {m: mbid, p: passes done, t: day of the
// last one, c: [close names], o: [other names]}}. Off: Script Property
// SIMILAR_OFF = 1.

var SIMILAR_DOC_NAME    = 'bay_shows_similar';
var SIMILAR_URL_        = 'https://api.listenbrainz.org/1/lb-radio/artist/';
var SIMILAR_PASSES      = ['wide', 'close', 'wide', 'close', 'wide'];   // ~82% of the top 100, ~69% of the top 20 marked close
var SIMILAR_N_          = { wide: 50, close: 10 };
var SIMILAR_RUN_MS      = 60 * 1000;
var SIMILAR_FIRST_MS    = 120 * 1000;   // while some artists have never been asked about
var SIMILAR_BATCH       = 10;     // requests at once
var SIMILAR_BATCH_MS    = 4000;   // at least this long per batch: 25 per 10 s
var SIMILAR_REDO_DAYS   = 60;     // start over (similarity is recomputed as people listen)
var SIMILAR_EMPTY_DAYS  = 30;     // ListenBrainz had nothing: ask again

// Pure. The MusicBrainz id to look up, '' when there is none to trust.
function similarMbid_(entry) {
  if (!entry) return '';
  if (!entry.pin && !entry.manual && weakLookupLinks_(entry)) return '';
  return mbIdFromEntry_(entry) || '';
}

// Pure. Drops artists no longer listed or matched to another id; returns
// {state, due: [cache keys]}: fewest passes first so every artist gets one early,
// then the soonest next show (v2.73; it was alphabetical, so for the first days
// the app only had artists starting with a digit, A or B).
//   nextShow {cache key: 'yyyy-mm-dd'}; an artist missing from it goes last.
function similarPlan_(state, artists, mbCache, redoBefore, emptyBefore, nextShow) {
  var out = {}, due = [];
  Object.keys(artists).forEach(function(k) {
    var m = similarMbid_(mbCache[k]);
    if (!m) return;
    var s = state[k];
    if (!s || s.m !== m) s = { m: m, p: 0, t: '', c: [], o: [] };
    out[k] = s;
    var empty = s.p > 0 && !s.c.length && !s.o.length;
    if (empty ? s.t <= emptyBefore : s.p < SIMILAR_PASSES.length || s.t <= redoBefore) due.push(k);
  });
  var next = function(k) { return (nextShow && nextShow[k]) || '9999'; };
  var left = function(k) { return out[k].p % SIMILAR_PASSES.length; };
  // A finished list that is due again comes after the unfinished ones.
  due.sort(function(a, b) {
    var fa = out[a].p >= SIMILAR_PASSES.length, fb = out[b].p >= SIMILAR_PASSES.length;
    return (fa - fb) || (left(a) - left(b)) || (next(a) < next(b) ? -1 : next(a) > next(b) ? 1 : a < b ? -1 : 1);
  });
  return { state: out, due: due };
}

function similarPassOf_(s) { return SIMILAR_PASSES[s.p % SIMILAR_PASSES.length]; }

// Pure. Adds one answer ({mbid: [{similar_artist_mbid, similar_artist_name}]}).
function similarAdd_(s, answer, today) {
  var pass = similarPassOf_(s), restart = s.p >= SIMILAR_PASSES.length;
  var c = restart ? [] : s.c.slice(), o = restart ? [] : s.o.slice(), n = 0;
  Object.keys(answer || {}).forEach(function(id) {
    var r = answer[id] && answer[id][0], name = r && r.similar_artist_name;
    if (!name || id === s.m) return;   // the artist itself is always in there
    n++;
    if (pass === 'close') {
      if (c.indexOf(name) === -1) c.push(name);
      var i = o.indexOf(name); if (i !== -1) o.splice(i, 1);
    } else if (c.indexOf(name) === -1 && o.indexOf(name) === -1) o.push(name);
  });
  // A due list whose first new answer is empty keeps what it had.
  if (restart && !n) return { m: s.m, p: s.p, t: today, c: s.c, o: s.o };
  return { m: s.m, p: restart ? 1 : s.p + 1, t: today, c: c, o: o };
}

// Pure. What the app downloads: names once, lists as indexes into them.
function similarPayload_(state, builtAt) {
  var names = [], at = {}, sim = {};
  var idx = function(n) { if (!Object.prototype.hasOwnProperty.call(at, n)) { at[n] = names.length; names.push(n); } return at[n]; };
  Object.keys(state).sort().forEach(function(k) {
    var s = state[k];
    if (s.c.length || s.o.length) sim[k] = [s.c.map(idx), s.o.map(idx)];
  });
  return { _meta: { built_at: builtAt, format: 1 }, names: names, sim: sim };
}

// Pure. {artist cache key: day of its next show} from the built feed's events.
function similarNextShows_(events, today) {
  var out = {};
  (events || []).forEach(function(ev) {
    if (!ev || !ev.d || ev.d < today) return;
    (ev.a || []).forEach(function(a) {
      if (!a || !String(a).trim()) return;
      var k = artistCacheKey(a);
      if (!out[k] || ev.d < out[k]) out[k] = ev.d;
    });
  });
  return out;
}

// Called by backfillMusicBrainz. Never throws.
function similarRefresh_(artists, mbCache, today) {
  try {
    if (String(PropertiesService.getScriptProperties().getProperty('SIMILAR_OFF') || '') === '1') return null;
    var t0 = Date.now(), saved = {};
    try { saved = JSON.parse(readJsonFile(SIMILAR_DOC_NAME) || '{}') || {}; }
    catch (e) { Logger.log('similar: saved lists unreadable, starting over: ' + e); }
    var nextShow = {};
    try { nextShow = similarNextShows_((JSON.parse(readJsonFile(OUTPUT_DOC_NAME) || '{}') || {}).events, today); }
    catch (e) { Logger.log('similar: no show dates (' + e + '), going alphabetically'); }
    var plan = similarPlan_(saved, artists, mbCache, offsetDate(-SIMILAR_REDO_DAYS), offsetDate(-SIMILAR_EMPTY_DAYS), nextShow);
    var state = plan.state, due = plan.due, calls = 0, stopped = '';
    var budget = due.length && state[due[0]].p === 0 ? SIMILAR_FIRST_MS : SIMILAR_RUN_MS;
    // An artist with passes left rejoins the end of the line, so a short list
    // can finish in one run.
    while (due.length && !stopped && Date.now() - t0 < budget) {
      var batch = due.splice(0, SIMILAR_BATCH), b0 = Date.now();
      var resps = UrlFetchApp.fetchAll(batch.map(function(k) {
        return {
          url: SIMILAR_URL_ + encodeURIComponent(state[k].m) + '?mode=easy&max_similar_artists=' + SIMILAR_N_[similarPassOf_(state[k])] +
               '&max_recordings_per_artist=1&pop_begin=0&pop_end=100',
          headers: MB_UA_, muteHttpExceptions: true
        };
      }));
      var bad = 0;
      resps.forEach(function(r, i) {
        var code = r.getResponseCode(), data = null;
        calls++;
        if (code === 429) stopped = 'HTTP 429';
        if (code === 200) { try { data = JSON.parse(r.getContentText()); } catch (e) { data = null; } }
        if (!data) { bad++; if (!stopped && bad > SIMILAR_BATCH / 2) stopped = 'HTTP ' + code; return; }
        var s = state[batch[i]] = similarAdd_(state[batch[i]], data, today);
        if (s.p < SIMILAR_PASSES.length && (s.c.length || s.o.length)) due.push(batch[i]);
      });
      var wait = SIMILAR_BATCH_MS - (Date.now() - b0);
      if (wait > 0 && due.length && !stopped) Utilities.sleep(wait);
    }
    writeJsonFile(SIMILAR_DOC_NAME, JSON.stringify(state));
    var payload = similarPayload_(state, new Date().toISOString()), have = Object.keys(payload.sim).length;
    var pushed = have ? pushFeedToEdge_({ similar: JSON.stringify(payload) }, payload._meta.built_at) : null;
    Logger.log('similar: ' + calls + ' ListenBrainz calls, ' + due.length + ' artists still due, ' + have + ' of ' + Object.keys(state).length +
               ' artists with an id have similar artists' + (stopped ? ', stopped early (' + stopped + ')' : '') + ', push ' + pushed);
    return { calls: calls, due: due.length, have: have };
  } catch (e) {
    Logger.log('similar: failed (lookups unaffected): ' + e);
    return null;
  }
}

// Manual (run from the editor): one pass now.
function refreshSimilarArtists() {
  similarRefresh_(backfillArtistsFromFeed_() || {}, loadMbCache(), formatLocalDate(new Date()));
}

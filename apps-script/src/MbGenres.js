// ─── MusicBrainz genre tagging support (v2.56) ───────────────────────────────
// The app lets the user vote genre tags onto MusicBrainz artists by tapping the
// app's own genre/subgenre pills (Worker POST /mb). Each subgenre pill offers
// the MB genres that the Tag Mapping sheet already files under it, so:
//   - only real MB genre names are ever sent (never "Punk/HC" or "Club/Global"),
//   - whatever is tagged maps back to the same pill on the next lookup refresh.
// The feed carries those choices as taxonomy.mb {subgenre: [mb genre, ...]}.
//
// Subgenre chips (mbDerivedSubgenre) now read the same sheet mapping, with the
// hand-made TAG_TO_SUBGENRE as fallback, and skip a subgenre whose top genre
// isn't the show's (a "rock" tag no longer gives an Indie/Alt show a
// Classic/Hard Rock chip).

var MB_GENRES_FILE_ = 'bay_shows_mb_genres';
var MB_GENRES_URL_ = 'https://musicbrainz.org/ws/2/genre/all?fmt=txt';
var MB_GENRES_MAX_AGE_MS_ = 7 * 24 * 3600 * 1000;
var MB_GENRES_MIN_ = 500;   // a shorter list is a bad response, not MB's list

var SUBGENRE_ACTIVE_ = null;     // tag -> subgenre (sheet over TAG_TO_SUBGENRE)
var SUB_TO_TOP_ACTIVE_ = null;   // subgenre -> top genre (sheet)

// MB's genre list, one name per line, lowercased.
function parseMbGenreList_(text) {
  var seen = {}, out = [];
  String(text || '').split(/\r?\n/).forEach(function(line) {
    var g = line.trim().toLowerCase();
    if (g && !seen[g]) { seen[g] = 1; out.push(g); }
  });
  return out;
}

// Cached in Drive (bay_shows_mb_genres), refetched weekly. A failed fetch keeps
// the old list; no list at all = [] (the app then just hides the picker).
function loadMbGenres_() {
  var cached = null;
  try { cached = JSON.parse(readJsonFile(MB_GENRES_FILE_) || 'null'); } catch (e) { cached = null; }
  var list = cached && Array.isArray(cached.list) ? cached.list : [];
  var at = cached && cached.at ? new Date(cached.at).getTime() : 0;
  if (list.length >= MB_GENRES_MIN_ && Date.now() - at < MB_GENRES_MAX_AGE_MS_) return list;
  try {
    var resp = UrlFetchApp.fetch(MB_GENRES_URL_, { muteHttpExceptions: true, headers: MB_UA_ });
    if (resp.getResponseCode() === 200) {
      var fresh = parseMbGenreList_(resp.getContentText());
      if (fresh.length >= MB_GENRES_MIN_) {
        writeJsonFile(MB_GENRES_FILE_, JSON.stringify({ at: new Date().toISOString(), list: fresh }));
        Logger.log('loadMbGenres_: ' + fresh.length + ' MusicBrainz genres');
        return fresh;
      }
    }
    Logger.log('loadMbGenres_: MB answered ' + resp.getResponseCode() + '; keeping ' + list.length + ' cached');
  } catch (e) {
    Logger.log('loadMbGenres_: ' + e + '; keeping ' + list.length + ' cached');
  }
  return list;
}

// bay_shows_taxonomy 'Tag Mapping' (tag | subgenre | top) and 'Subgenres'
// (subgenre | top) tabs. Same reading as writeTaxonomyJSON.
function loadTagMapping_() {
  var folder = DriveApp.getFolderById(FOLDER_ID);
  var iter = folder.getFilesByName(TAXONOMY_SHEET_NAME);
  var out = { tagToSub: {}, subToTop: {}, topOnly: {} };
  if (!iter.hasNext()) return out;
  var ss = SpreadsheetApp.openById(iter.next().getId());
  var tm = ss.getSheetByName('Tag Mapping');
  if (tm) {
    var rows = tm.getDataRange().getValues();
    for (var i = 1; i < rows.length; i++) {
      var tag = String(rows[i][0] || '').trim().toLowerCase(), sub = String(rows[i][1] || '').trim(), top = String(rows[i][2] || '').trim();
      if (tag && sub) out.tagToSub[tag] = sub;
      else if (tag && top) out.topOnly[tag] = top;   // 'electronic', 'latin': a genre, no subgenre
      if (sub && top && !out.subToTop[sub]) out.subToTop[sub] = top;
    }
  }
  var sg = ss.getSheetByName('Subgenres');
  if (sg) {
    var srows = sg.getDataRange().getValues();
    for (var j = 1; j < srows.length; j++) {
      var s = String(srows[j][0] || '').trim(), t = String(srows[j][1] || '').trim();
      if (s && t) out.subToTop[s] = t;
    }
  }
  return out;
}

function setActiveSubgenreMaps_(tm) {
  var merged = {};
  Object.keys(TAG_TO_SUBGENRE).forEach(function(k) { merged[k] = TAG_TO_SUBGENRE[k]; });
  Object.keys((tm && tm.tagToSub) || {}).forEach(function(k) { merged[k] = tm.tagToSub[k]; });
  SUBGENRE_ACTIVE_ = merged;
  SUB_TO_TOP_ACTIVE_ = (tm && tm.subToTop) || null;
}

// {subgenre: [MB genre names]} for the app's picker: sheet tags that are MB
// genres, alphabetical. Subgenres with none are left out (the app hides them).
function mbTagChoices_(tagToSub, mbGenres) {
  var isGenre = {};
  (mbGenres || []).forEach(function(g) { isGenre[String(g).toLowerCase()] = 1; });
  var out = {};
  Object.keys(tagToSub || {}).forEach(function(tag) {
    var t = String(tag).trim().toLowerCase(), sub = tagToSub[tag];
    if (!t || !sub || !isGenre[t]) return;
    var list = out[sub] || (out[sub] = []);
    if (list.indexOf(t) === -1) list.push(t);
  });
  Object.keys(out).forEach(function(s) { out[s].sort(); });
  return out;
}

// {top genre: [MB genre names]} for sheet tags filed under a genre but no
// subgenre (v2.82). Sent as taxonomy.mbTop beside taxonomy.mb.
function mbTopChoices_(topOnly, mbGenres) { return mbTagChoices_(topOnly, mbGenres); }

// {tag: subgenre} for the app's subgenre filter (v2.86), sent as taxonomy.tagSub.
// 19hz shows carry the listing's own tags ("tech house"), so the app needs to know
// that is House. Only tags on this build's shows, lowercased; left out: tags that
// are a subgenre's own name, and ones the sheet files under a genre alone. A tag
// not in the sheet goes by the longest one in it ("tribal house" -> House), the
// rule its genre already follows (tagToBucket_).
function feedTagSubgenres_(events, tagMapping, subgenresByTop) {
  var subs = {}, names = {}, tx = SUBGENRE_ACTIVE_ || TAG_TO_SUBGENRE;
  var topOnly = (tagMapping && tagMapping.topOnly) || {}, out = {};
  Object.keys(subgenresByTop || {}).forEach(function(top) {
    subgenresByTop[top].forEach(function(s) { subs[s] = 1; names[s.toLowerCase()] = 1; });
  });
  (events || []).forEach(function(ev) {
    (Array.isArray(ev.sg) ? ev.sg : [ev.sg]).forEach(function(raw) {
      var t = String(raw || '').toLowerCase().trim();
      if (!t || names[t] || topOnly[t] || out[t]) return;
      var sub = tagToBucket_(t, tx);
      if (sub && subs[sub]) out[t] = sub;
    });
  });
  return out;
}

// ── Tags the user just added from the app ───────────────────────────────────
// The Worker lists artists tagged through POST /mb (GET /mb/recent, same secret
// as the feed push). The lookup backfill re-reads those artists' tags first,
// straight from the MB database (the search index can lag), so a tag shows in
// the app after the next backfill + build instead of at the 90-day refresh.
var MB_RECENT_URL_ = 'https://bay-shows-auth.dranahan.workers.dev/mb/recent';
var MB_APP_TAGGED_MAX_ = 10;   // per backfill run (one MB call each)

function mbRecentlyTagged_() {
  var secret = String(PropertiesService.getScriptProperties().getProperty('FEED_PUSH_SECRET') || '').trim();
  if (!secret) return [];
  try {
    var r = UrlFetchApp.fetch(MB_RECENT_URL_, { muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + secret } });
    if (r.getResponseCode() !== 200) { Logger.log('mb/recent: HTTP ' + r.getResponseCode()); return []; }
    var list = (JSON.parse(r.getContentText()) || {}).artists;
    return Array.isArray(list) ? list.filter(function(x) {
      return x && /^[0-9a-f-]{36}$/.test(String(x.id || '')) && typeof x.t === 'string';
    }) : [];
  } catch (e) { Logger.log('mb/recent: ' + e); return []; }
}

// Cache keys whose MB artist was tagged in the app after its tags were last read.
function mbAppTaggedDue_(mbCache, keys, recent) {
  var at = {};
  (recent || []).forEach(function(x) { if (!at[x.id] || x.t > at[x.id]) at[x.id] = x.t; });
  return (keys || []).filter(function(k) {
    var e = mbCache[k];
    if (!e || e.manual) return false;
    var id = mbIdFromEntry_(e), t = id && at[id];
    return !!t && (!e.tagTs || e.tagTs < t);
  });
}

// Re-reads tags for those keys (newest list wins, even when empty: the user
// may have withdrawn the only tag). Returns the number updated.
function mbRefreshAppTagged_(mbCache, keys, today) {
  var done = 0;
  for (var i = 0; i < keys.length && i < MB_APP_TAGGED_MAX_ && !mbTooBusy_(); i++) {
    var e = mbCache[keys[i]], id = mbIdFromEntry_(e);
    var r = mbFetchJson_('https://musicbrainz.org/ws/2/artist/' + id + '?inc=tags&fmt=json');
    if (!r.ok) continue;
    e.tags = mbTagsFromArtist_(r.data);
    e.tagAt = today; e.ts = today; e.tagTs = new Date().toISOString();
    done++;
    Logger.log('tags: MB ' + id + ' re-read after tagging in the app (' + e.tags.slice(0, 3).map(function(t) { return t.name; }).join(', ') + ')');
  }
  return done;
}

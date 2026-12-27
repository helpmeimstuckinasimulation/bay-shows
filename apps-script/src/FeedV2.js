// ─── Feed v2 (v2.31; edge push v2.32) ──────────────────────────────────────────────────────────
// A compact copy of the feed for index.html v19.5+, written next to the legacy
// bay_shows_merged doc (which stays byte-for-byte as before for older clients
// and for readMergedEvents_). doGet serves it for ?v=2; ?part=links serves the
// artist links on their own so the PWA can fetch them after first render.
//
// Compaction is lossless for every field the PWA reads. index.html rebuilds each
// event as: defaults, then venues[ev.v], then the event's own keys; a key the
// event sends as null is deleted (it was absent in the legacy feed). So:
//   - FEED_V2_DROP fields are never read by index.html and are not sent.
//   - A field equal to its default ("" / false / []) is left out.
//   - Venue fields hold each venue's most common value; an event only carries a
//     venue field when its value differs (9 venues have mixed `c`, 33 mixed maps_url).
//   - lk is left out when it equals the first of links[FEED_V2_LK_ORDER], which is
//     how classifyEvent derives it (user edits can make it differ; then it's kept).
// Measured on the 2026-12-05 feed (2,216 events): 2.09 MB raw / 317 KB gzip for
// the legacy feed, ~0.75 MB / ~140 KB for v2 without artist links.

var FEED_V2_DOC_NAME      = 'bay_shows_feed_v2';
var ARTIST_LINKS_DOC_NAME = 'bay_shows_artist_links';

var FEED_V2_DROP = ['ln', 'pit', 'zip', 'region'];
var FEED_V2_DEFAULTS = {
  age: '', p: '', pr: '', t_show: '', te: '', n: [], sg: [],
  dj: false, rec: false, community: false, maps_url: ''
};
var FEED_V2_VENUE_FIELDS = ['addr', 'city', 'state', 'lat', 'lng', 'geo', 'website', 'maps_url', 'c', 'r', 'vg', 'vs'];
var FEED_V2_LK_ORDER = ['ticket', 'resale', 'venue', 'promoter'];

// Platforms ArtistPanel shows (index.html `mbLinks`). Add a key here when the
// panel gains one; the others (facebook, twitter, allmusic, ...) aren't sent.
// v2.98: the second and third lines (+13 KB gzip on 165, 2026-12-27 cache).
var ARTIST_LINK_KEYS = ['spotify', 'bandcamp', 'homepage', 'apple_music', 'youtube',
  'soundcloud', 'instagram', 'discogs', 'musicbrainz', 'lastfm',
  'youtube_music', 'tidal', 'amazon_music', 'deezer', 'qobuz', 'pandora',
  'iheart', 'audiomack', 'mixcloud', 'linkpage'];
// Common URL prefixes stripped from link values; the client puts them back.
var ARTIST_LINK_PREFIXES = {
  spotify:     'https://open.spotify.com/artist/',
  apple_music: 'https://music.apple.com/us/artist/',
  discogs:     'https://www.discogs.com/artist/',
  musicbrainz: 'https://musicbrainz.org/artist/',
  youtube:     'https://www.youtube.com/channel/',
  soundcloud:  'https://soundcloud.com/',
  instagram:   'https://www.instagram.com/',
  lastfm:      'https://www.last.fm/music/',
  youtube_music: 'https://music.youtube.com/channel/',
  tidal:       'https://tidal.com/artist/',
  amazon_music: 'https://music.amazon.com/artists/',
  deezer:      'https://www.deezer.com/artist/'
};

function feedV2Same_(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  return false;
}

function feedV2DerivedLk_(links) {
  if (!links) return '';
  for (var i = 0; i < FEED_V2_LK_ORDER.length; i++) {
    if (links[FEED_V2_LK_ORDER[i]]) return links[FEED_V2_LK_ORDER[i]];
  }
  return '';
}

// Most common value per venue field, over the events that have the field.
function buildFeedV2Venues_(events) {
  var counts = {};
  events.forEach(function(ev) {
    var vk = ev.v || '';
    var vc = counts[vk] || (counts[vk] = {});
    FEED_V2_VENUE_FIELDS.forEach(function(f) {
      if (ev[f] === undefined) return;
      var s = JSON.stringify(ev[f]);
      var fc = vc[f] || (vc[f] = {});
      fc[s] = (fc[s] || 0) + 1;
    });
  });
  var venues = {};
  Object.keys(counts).forEach(function(vk) {
    var out = {};
    Object.keys(counts[vk]).forEach(function(f) {
      var best = null, bestN = 0;
      Object.keys(counts[vk][f]).forEach(function(s) {
        if (counts[vk][f][s] > bestN) { best = s; bestN = counts[vk][f][s]; }
      });
      var val = JSON.parse(best);
      // Nothing to share if the common value is just the default.
      if (f in FEED_V2_DEFAULTS && feedV2Same_(val, FEED_V2_DEFAULTS[f])) return;
      out[f] = val;
    });
    if (Object.keys(out).length) venues[vk] = out;
  });
  return venues;
}

function compactEventV2_(ev, venue) {
  var out = {};
  Object.keys(ev).forEach(function(k) {
    if (FEED_V2_DROP.indexOf(k) !== -1) return;
    var val = ev[k];
    if (val === undefined) return;
    if (k === 'lk' && val === feedV2DerivedLk_(ev.links)) return;
    var expected = venue && k in venue ? venue[k]
                 : k in FEED_V2_DEFAULTS ? FEED_V2_DEFAULTS[k] : undefined;
    if (expected !== undefined && feedV2Same_(val, expected)) return;
    out[k] = val;
  });
  // Keys the client would fill in but this event never had: send null.
  var implied = Object.keys(FEED_V2_DEFAULTS).concat(venue ? Object.keys(venue) : []);
  implied.forEach(function(k) { if (!(k in ev)) out[k] = null; });
  if (!('lk' in ev)) out.lk = null;
  return out;
}

// legacy: the object that was JSON.stringify'd into bay_shows_merged.
function buildFeedV2_(legacy) {
  var events = legacy.events || [];
  var venues = buildFeedV2Venues_(events);
  var meta = {};
  Object.keys(legacy._meta || {}).forEach(function(k) { meta[k] = legacy._meta[k]; });
  meta.format = 2;
  return {
    _meta: meta,
    taxonomy: legacy.taxonomy,
    regions: legacy.regions,
    venueAliases: legacy.venueAliases,
    defaults: FEED_V2_DEFAULTS,
    lkOrder: FEED_V2_LK_ORDER,
    venues: venues,
    events: events.map(function(ev) { return compactEventV2_(ev, venues[ev.v || '']); })
  };
}

function buildArtistLinksV2_(artistLinks, builtAt) {
  var out = {};
  Object.keys(artistLinks || {}).forEach(function(artist) {
    var src = artistLinks[artist] || {};
    var o = {}, any = false;
    ARTIST_LINK_KEYS.forEach(function(k) {
      var url = src[k];
      if (!url) return;
      var pre = ARTIST_LINK_PREFIXES[k];
      o[k] = pre && url.indexOf(pre) === 0 && url.length > pre.length ? url.slice(pre.length) : url;
      any = true;
    });
    // v2.50: the artist's own genre (not a link; the artist page shows it).
    if (src.g) { o.g = String(src.g); any = true; }
    // v2.63: subgenres for the artist page (v2.80: the act's own, or set by hand).
    // [] is kept: it tells the app not to use the first show's.
    if (Array.isArray(src.gs)) { o.gs = src.gs.map(String); any = true; }
    // v2.57: an unconfirmed MusicBrainz match's id (not a link).
    if (src.mw) { o.mw = String(src.mw); any = true; }
    // v2.94: waiting for a (new) MusicBrainz lookup.
    if (src.np) { o.np = 1; any = true; }
    if (any) out[artist] = o;
  });
  return { _meta: { built_at: builtAt, format: 2 }, prefixes: ARTIST_LINK_PREFIXES, artistLinks: out };
}

// Called by buildBayShows after the legacy feed is written. A failure here only
// costs v2 clients a fallback to the legacy feed (doGet serves it when the v2
// docs are missing), so it is logged, not thrown.
// v2.32: also pushes both docs to the Cloudflare Worker edge copy. Returns that
// push's health count: 1 ok, 0 failed, null not configured (no FEED_PUSH_SECRET).
function writeFeedV2Docs_(legacy) {
  var v2, links;
  try {
    v2 = JSON.stringify(buildFeedV2_(legacy));
    writeJsonFile(FEED_V2_DOC_NAME, v2);
    links = JSON.stringify(buildArtistLinksV2_(legacy.artistLinks, (legacy._meta || {}).built_at));
    writeJsonFile(ARTIST_LINKS_DOC_NAME, links);
    Logger.log('Feed v2: ' + v2.length + ' chars, artist links ' + links.length + ' chars');
  } catch (e) {
    Logger.log('Feed v2 write failed (clients fall back to the legacy feed): ' + e);
    return 0;
  }
  return pushFeedToEdge_({ v2: v2, links: links }, (legacy._meta || {}).built_at);
}

// ─── Edge copy (v2.32) ────────────────────────────────────────────────────────
// doGet takes ~2.5 s however small the doc (Apps Script spin-up + Drive read),
// so the PWA reads the feed from the bay-shows-auth Worker, which serves the
// last pushed copy from KV. The PWA falls back to /exec if the Worker copy is
// missing, unreachable or stale, so a failed push degrades to the old speed.
// Auth: Script Property FEED_PUSH_SECRET must equal the Worker secret of the
// same name. The Worker refuses a push older than the copy it holds.
var EDGE_FEED_URL = 'https://bay-shows-auth.dranahan.workers.dev/feed';

// parts: {v2: text, links: text}. Never throws.
function pushFeedToEdge_(parts, builtAt) {
  try {
    var raw = PropertiesService.getScriptProperties().getProperty('FEED_PUSH_SECRET') || '';
    var secret = raw.trim();   // the Worker trims too; pasted values pick up whitespace
    if (raw && raw !== secret) Logger.log('Edge push: FEED_PUSH_SECRET had surrounding whitespace (trimmed)');
    if (!secret) { Logger.log('Edge push skipped: Script Property FEED_PUSH_SECRET not set'); return null; }
    if (!builtAt) { Logger.log('Edge push skipped: feed has no _meta.built_at'); return 0; }
    var names = Object.keys(parts).filter(function(k) { return parts[k]; });
    var resps = UrlFetchApp.fetchAll(names.map(function(part) {
      return {
        url: EDGE_FEED_URL + '?part=' + encodeURIComponent(part),
        method: 'put',
        contentType: 'application/json; charset=utf-8',
        payload: parts[part],
        headers: { Authorization: 'Bearer ' + secret, 'X-Built-At': builtAt },
        muteHttpExceptions: true
      };
    }));
    var ok = true;
    resps.forEach(function(r, i) {
      var code = r.getResponseCode();
      if (code !== 200) { ok = false; Logger.log('Edge push ' + names[i] + ': HTTP ' + code + ' ' + r.getContentText().slice(0, 200)); }
      if (code === 503) Logger.log('  -> the Worker has no FEED_PUSH_SECRET: add it in Cloudflare as type Secret (a Text variable is wiped by the next deploy)');
      if (code === 401) Logger.log('  -> the Worker secret and this Script Property differ (secret is ' + secret.length + ' chars here)');
    });
    Logger.log('Edge push ' + (ok ? 'OK' : 'FAILED') + ' (' + names.join(', ') + ', built_at ' + builtAt + ')');
    return ok ? 1 : 0;
  } catch (e) {
    Logger.log('Edge push failed: ' + e);
    return 0;
  }
}

// Manual (run from the editor): push the current Drive copies without a
// rebuild, e.g. right after setting FEED_PUSH_SECRET.
function pushFeedToEdge() {
  var v2 = readJsonFile(FEED_V2_DOC_NAME), links = readJsonFile(ARTIST_LINKS_DOC_NAME);
  if (!v2) { Logger.log('pushFeedToEdge: ' + FEED_V2_DOC_NAME + ' not found; run buildBayShows'); return; }
  var builtAt = (JSON.parse(v2)._meta || {}).built_at;
  pushFeedToEdge_({ v2: v2, links: links }, builtAt);
}

// Which Drive doc doGet serves for a request. Unknown params get the legacy feed.
function feedDocForRequest_(params) {
  params = params || {};
  if (params.part === 'links') return ARTIST_LINKS_DOC_NAME;
  if (String(params.v || '') === '2') return FEED_V2_DOC_NAME;
  return OUTPUT_DOC_NAME;
}

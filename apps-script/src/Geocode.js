// ─── Venue geocoding fallback (v2.38) ─────────────────────────────────────────
// Shows whose venue has no coordinates in the bay_shows_venues registry (mostly
// one-off 19hz / foopee rooms) get them from Apps Script's built-in Google
// geocoder, so they land on the PWA map. The registry still wins: this only
// fills events that came out of classifyEvent with no lat/lng, and those venues
// stay on bay_shows_venues_todo for normal triage.
//
// Guard rails:
//   - Results are cached per "venue|city" in bay_shows_geocode_cache.json (Drive),
//     so each venue costs one lookup. Misses are retried after 30 days.
//   - At most GEOCODE_MAX_PER_BUILD new lookups per build (consumer quota is
//     1,000/day; builds run a few times a day).
//   - Placeholder names (TBA, "warehouse", "secret location") are never looked up.
//   - Only a specific place counts (business, building, street address). A city,
//     neighborhood, ZIP or bare street is refused, so a vague name never becomes a
//     pin in the middle of town. Same lat/lng box as index.html mapCoord.
//   - Geocoded events carry geo: 1; the app labels those pins as approximate.
//   - Script Property GEOCODE_OFF = 1 turns it off. Never throws into the build.

var GEOCODE_CACHE_FILE      = 'bay_shows_geocode_cache.json';
var GEOCODE_MAX_PER_BUILD   = 40;
var GEOCODE_MISS_RETRY_DAYS = 30;
var GEOCODE_BOX = { s: 34, n: 41, w: -125, e: -117 };
// Lower-cased whole names that are placeholders, not places.
var GEOCODE_SKIP_NAMES = ['tba', 'tbd', 'tba sf', 'tbd sf', 'secret', 'secret location', 'undisclosed',
  'undisclosed location', 'private', 'private location', 'private residence', 'location tba',
  'location tbd', 'address tba', 'warehouse', 'a warehouse', 'basement', 'backyard', 'rooftop',
  'loft', 'studio', 'garage', 'house', 'a house', 'house party', 'house show', 'venue', 'online',
  'livestream', 'various', 'various venues', 'multiple venues', 'see description', 'tba venue'];
var GEOCODE_SKIP_RE = /\b(tba|tbd|rsvp|undisclosed|secret location|location (?:tba|tbd|sent)|address (?:tba|on|sent))\b/i;
// Result types that mean "an area", not a place you can stand at.
var GEOCODE_AREA_TYPES = ['locality', 'political', 'sublocality', 'sublocality_level_1', 'sublocality_level_2',
  'neighborhood', 'postal_code', 'postal_town', 'administrative_area_level_1', 'administrative_area_level_2',
  'administrative_area_level_3', 'country', 'colloquial_area', 'route', 'natural_feature'];

function geocodeNorm_(s) { return String(s || '').trim().toLowerCase().replace(/\s+/g, ' '); }

function geocodeKey_(venue, city) { return geocodeNorm_(venue) + '|' + geocodeNorm_(city); }

function geocodeSkip_(venue) {
  var n = geocodeNorm_(venue);
  if (!n || !/[a-z]/.test(n)) return true;
  if (GEOCODE_SKIP_NAMES.indexOf(n.replace(/^the /, '')) !== -1) return true;
  return GEOCODE_SKIP_RE.test(n);
}

// "Hub, 2650 Broadway" + "Redwood City" -> "Hub, 2650 Broadway, Redwood City, CA".
// A registry street address (row with no lat/lng) goes in too when the name lacks it.
function geocodeQuery_(venue, city, addr) {
  var v = String(venue || '').trim(), c = String(city || '').trim(), a = String(addr || '').trim();
  var q = v;
  if (a && geocodeNorm_(q).indexOf(geocodeNorm_(a)) === -1) q += ', ' + a;
  if (c && geocodeNorm_(q).indexOf(geocodeNorm_(c)) === -1) q += ', ' + c;
  return q + ', CA';
}

// First result that is a specific place inside the box, or null.
function geocodePick_(results) {
  for (var i = 0; i < (results || []).length; i++) {
    var r = results[i], loc = r && r.geometry && r.geometry.location;
    if (!loc) continue;
    var lat = Number(loc.lat), lng = Number(loc.lng);
    if (!isFinite(lat) || !isFinite(lng)) continue;
    if (lat < GEOCODE_BOX.s || lat > GEOCODE_BOX.n || lng < GEOCODE_BOX.w || lng > GEOCODE_BOX.e) continue;
    var types = r.types || [];
    var specific = types.some(function(t) { return GEOCODE_AREA_TYPES.indexOf(t) === -1; });
    if (!specific) continue;
    return {
      lat: Math.round(lat * 1e5) / 1e5, lng: Math.round(lng * 1e5) / 1e5,
      addr: String(r.formatted_address || '').replace(/, USA$/, '')
    };
  }
  return null;
}

// Pure core (tested): fills lat/lng/geo (and addr when missing) on events with no
// coordinates, using and updating `cache`. lookup(query) returns the geocoder's
// results array, or throws. Returns counts plus whether the cache changed.
function applyGeocodes_(events, cache, nowMs, lookup, maxLookups) {
  var stats = { filled: 0, looked: 0, found: 0, missed: 0, skipped: 0, dirty: false, stopped: '' };
  var retryMs = GEOCODE_MISS_RETRY_DAYS * 86400000;
  var byKey = {}, order = [];
  events.forEach(function(ev) {
    if (!ev || !ev.v || (ev.lat != null && ev.lng != null && ev.lat !== '' && ev.lng !== '')) return;
    if (geocodeSkip_(ev.v)) { stats.skipped++; return; }
    var k = geocodeKey_(ev.v, ev.c);
    if (!byKey[k]) { byKey[k] = []; order.push(k); }
    byKey[k].push(ev);
  });
  order.forEach(function(k) {
    var hit = cache[k];
    var stale = !hit || (hit.miss && nowMs - (hit.t || 0) > retryMs);
    if (stale && !stats.stopped && stats.looked < maxLookups) {
      var ev0 = byKey[k][0];
      stats.looked++;
      try {
        var got = geocodePick_(lookup(geocodeQuery_(ev0.v, ev0.c, ev0.addr)));
        hit = got ? { lat: got.lat, lng: got.lng, addr: got.addr, t: nowMs } : { miss: 1, t: nowMs };
        cache[k] = hit; stats.dirty = true;
        if (got) stats.found++; else stats.missed++;
      } catch (e) {
        // Quota or service trouble: keep what we have, try again next build.
        stats.stopped = String(e && e.message || e);
        hit = cache[k];
      }
    }
    if (!hit || hit.miss || hit.lat == null) return;
    byKey[k].forEach(function(ev) {
      ev.lat = hit.lat; ev.lng = hit.lng; ev.geo = 1;
      if (!ev.addr && hit.addr) ev.addr = hit.addr;
      stats.filled++;
    });
  });
  return stats;
}

function geocodeMissingVenues_(events) {
  try {
    if (PropertiesService.getScriptProperties().getProperty('GEOCODE_OFF') === '1') return null;
    var cache = {};
    try { var txt = readJsonFile(GEOCODE_CACHE_FILE); if (txt) cache = JSON.parse(txt) || {}; }
    catch (e) { Logger.log('geocode: cache unreadable, starting fresh: ' + e); cache = {}; }
    var geocoder = Maps.newGeocoder().setRegion('us')
      .setBounds(GEOCODE_BOX.s, GEOCODE_BOX.w, GEOCODE_BOX.n, GEOCODE_BOX.e);
    var stats = applyGeocodes_(events, cache, Date.now(), function(q) {
      var res = geocoder.geocode(q);
      if (res.status !== 'OK' && res.status !== 'ZERO_RESULTS') throw new Error('geocoder status ' + res.status);
      return res.results || [];
    }, GEOCODE_MAX_PER_BUILD);
    if (stats.dirty) writeJsonFile(GEOCODE_CACHE_FILE, JSON.stringify(cache));
    Logger.log('geocode: filled ' + stats.filled + ' shows; looked up ' + stats.looked + ' venues (' +
      stats.found + ' found, ' + stats.missed + ' no specific place); ' + stats.skipped + ' placeholder names skipped' +
      (stats.stopped ? '; stopped early: ' + stats.stopped : ''));
    return stats;
  } catch (e) {
    Logger.log('geocodeMissingVenues_ failed (feed ships without geocoded venues): ' + e);
    return null;
  }
}

// Run by hand from the editor to see what the geocoder would add, without a build.
function testGeocodeMissingVenues() {
  var txt = readJsonFile(OUTPUT_DOC_NAME);
  var events = txt ? (JSON.parse(txt).events || []) : [];
  events.forEach(function(ev) { if (ev.geo) { delete ev.lat; delete ev.lng; delete ev.geo; } });
  var stats = geocodeMissingVenues_(events);
  Logger.log(JSON.stringify(stats));
}

// ─── Push alerts for followed artists (v2.45) ─────────────────────────────────
// After each build, shows first seen in this build (event fs) for an artist
// followed in the app go out as web push notifications to every device where
// the owner turned alerts on (♥ Following > Push alerts). Followed VENUES are
// left to the daily digest: a followed venue adds many shows a week.
//
// Split: this script decides what to send (it has the events, the owner's
// follows file and the shared matcher in Digest.js); the bay-shows-auth Worker
// holds the subscriptions and does the VAPID signing and encryption that Apps
// Script has no crypto for. Auth: the same FEED_PUSH_SECRET as the edge feed.
// Recipient: the Google account this script runs as (its OpenID `sub`, read
// once from Google's tokeninfo and cached in Script Property PUSH_OWNER_SUB);
// the app files subscriptions under the same id when that account signs in.
//
// The daily digest email is unchanged and still lists these shows.
// Script Properties: PUSH_ALERTS_OFF = 1 turns it off. PUSH_QUIET_HOURS
// (default "22-8", Pacific; "off" for none): during quiet hours nothing is
// sent and the shows wait for the first build after. PUSH_ALERTS holds the
// cutoff {at}. Editor: testPushAlert() sends one alert now.
//
// v2.46: ticket changes too. A show that is starred in the app or has a followed
// artist on the bill (venue follows stay email-only, as above) alerts when, since
// the last send, it sold out, got tickets back after selling out, or its price
// went DOWN (Tickets.js; price rises stay in the digest). Same cutoff, quiet
// hours and retry as new shows; the change times (sot/ra/pt) are the build start,
// so a change goes out once. Up to 3 = one alert each, more = one summary.
// TICKET_PUSH_OFF = 1 turns off just this part. testTicketPushAlert().
//
// v2.47: the app's ♥ Following > Push alerts has a checkbox per kind (new shows
// from followed artists, sold out, tickets back, price drops), saved to
// bay_shows_push_prefs.json in the owner's Drive and read here before each
// send. A kind that is off is dropped, not held: the cutoff still advances, so
// turning it back on doesn't bring a backlog. The Script Properties above stay
// as master switches. Unreadable file = defaults (everything on).
//
// v2.48: each show that got its OWN alert (not one inside a summary alert) and
// reached at least one device (Worker says sent >= 1) is logged in Script
// Property PUSH_SENT_LOG as {id: {d, new: fs, so: sot, ra: ra, price: pt}}:
// which change was alerted, by that change's own timestamp. The daily digest
// (Digest.js) leaves those out, so a later change to the same show still makes
// the email. The build now runs this step before the digest.

var PUSH_SEND_URL = 'https://bay-shows-auth.dranahan.workers.dev/push/send';
var PUSH_STATE_PROP = 'PUSH_ALERTS';
var PUSH_APP_URL = 'https://helpmeimstuckinasimulation.github.io/bay-shows/';
var PUSH_MAX_SINGLE = 3;
var PUSH_PREFS_FILE_NAME = 'bay_shows_push_prefs.json';
var PUSH_SENT_LOG_PROP = 'PUSH_SENT_LOG';
var PUSH_SENT_LOG_MAX = 150;      // entries
var PUSH_SENT_LOG_BYTES = 8000;   // Script Property values cap at 9 KB

// PUSH_PREFS_BEGIN: which push alerts to send (v19.26). Copied verbatim into
// apps-script/src/Push.js (push-prefs.test.js checks they match). Stored per
// account in Drive as {kind: {on, t}}; a kind with no entry uses its default.
// Keys this version doesn't know are kept, so a newer app's setting survives
// an older app writing the file.
const PUSH_PREF_DEFAULTS = { new: true, so: true, ra: true, drop: true };
function pushPrefsResolve(prefs) {
  const out = {};
  for (const k of Object.keys(PUSH_PREF_DEFAULTS)) {
    const r = prefs && prefs[k];
    out[k] = r && typeof r === 'object' && typeof r.on === 'boolean' ? r.on : PUSH_PREF_DEFAULTS[k];
  }
  return out;
}
function mergePushPrefs(a, b) {
  const out = {}, x = a && typeof a === 'object' ? a : {}, y = b && typeof b === 'object' ? b : {};
  const ok = r => r && typeof r === 'object' && typeof r.on === 'boolean';
  const ts = r => (typeof r.t === 'number' && isFinite(r.t) ? r.t : 0);
  for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
    const p = ok(x[k]) ? x[k] : null, q = ok(y[k]) ? y[k] : null;
    const w = p && q ? (ts(q) > ts(p) ? q : p) : (p || q);
    if (w) out[k] = { on: w.on, t: ts(w) };
  }
  return out;
}
// PUSH_PREFS_END

// Pure: ticket picks narrowed to the change kinds that are on
// (so = sold out, ra = tickets back, drop = price down).
function pushTicketFilter_(picked, prefs) {
  var on = { so: prefs.so, ra: prefs.ra, price: prefs.drop };
  var out = [];
  picked.forEach(function(p) {
    var changes = p.changes.filter(function(c) { return on[c.k]; });
    if (changes.length) out.push(Object.assign({}, p, { changes: changes }));
  });
  return out;
}

// The owner's alert choices, resolved to {new, so, ra, drop}; defaults if unreadable.
function readPushPrefs_() {
  try { return pushPrefsResolve(readOwnerJson_(PUSH_PREFS_FILE_NAME)); }
  catch (e) { Logger.log('push: could not read ' + PUSH_PREFS_FILE_NAME + ' (' + e + '); using defaults'); return pushPrefsResolve(null); }
}   // more new shows than this in one build = one summary alert

// Pure: new upcoming shows (fs after sinceMs; null = any) with a followed artist on the bill.
// [{e, artists: [followed names on the bill]}], by date.
function pushPick_(events, follows, sinceMs, todayStr) {
  var idx = buildFollowIndex(follows || {}), cache = new Map(), out = [];
  if (!idx.artists.length) return out;
  (events || []).forEach(function(e) {
    if (!e || !e.d || e.d < todayStr || e.rec) return;
    if (sinceMs !== null) {
      var fs = Date.parse(e.fs || '');
      if (!isFinite(fs) || fs <= sinceMs) return;
    }
    var m = followMatch(e, idx, cache);
    var bill = Array.isArray(e.a) ? e.a : e.a ? [String(e.a)] : [];
    var names = bill.filter(function(a, i) { return a && m.fa[i]; });
    if (names.length) out.push({ e: e, artists: names });
  });
  out.sort(function(x, y) { return x.e.d < y.e.d ? -1 : x.e.d > y.e.d ? 1 : String(x.artists[0]).localeCompare(String(y.artists[0])); });
  return out;
}

// Pure: notification payloads for the picked shows.
function pushMessages_(picked) {
  if (!picked.length) return [];
  if (picked.length <= PUSH_MAX_SINGLE) {
    return picked.map(function(p) {
      var e = p.e, bill = (Array.isArray(e.a) ? e.a : [e.a]).filter(Boolean);
      var others = bill.filter(function(a) { return p.artists.indexOf(a) < 0; });
      var when = e.t_show || e.t;
      var body = [followDigestDayLabel_(e.d), e.v, when, e.p].filter(Boolean).join(' · ') +
        (others.length ? '\nwith ' + others.slice(0, 4).join(', ') + (others.length > 4 ? '…' : '') : '');
      return {
        title: '♥ ' + p.artists.join(', ') + ' · new show',
        body: body.slice(0, 400),
        url: PUSH_APP_URL + '?show=' + encodeURIComponent(e.id),
        tag: 'show-' + String(e.id).slice(0, 100),
      };
    });
  }
  var parts = picked.slice(0, 6).map(function(p) { return p.artists[0] + ' (' + followDigestDayLabel_(p.e.d).replace(/^\w+ /, '') + ')'; });
  return [{
    title: '♥ ' + picked.length + ' new shows from artists you follow',
    body: (parts.join(', ') + (picked.length > 6 ? ', …' : '')).slice(0, 400),
    url: PUSH_APP_URL,
    tag: 'follow-batch',
  }];
}

// Pure: upcoming shows starred or with a followed artist whose tickets changed
// after sinceMs in a way worth a push: sold out, available again, price down.
// [{e, star, artists, changes}], by date.
function pushTicketPick_(events, follows, starred, sinceMs, todayStr) {
  var out = [];
  ticketDigestPick_(events, follows, starred, sinceMs, todayStr).forEach(function(p) {
    var star = p.why[0] === '★ starred';
    var bill = Array.isArray(p.e.a) ? p.e.a : p.e.a ? [String(p.e.a)] : [];
    var artists = p.why.filter(function(w) { return bill.indexOf(w) >= 0; });
    if (!star && !artists.length) return;   // followed venue only: digest
    var changes = p.changes.filter(function(c) { return c.k !== 'price' || c.up === false; });
    if (changes.length) out.push({ e: p.e, star: star, artists: artists, changes: changes });
  });
  return out;
}

function pushTicketWhat_(c) {
  if (c.k === 'so') return 'Sold out';
  if (c.k === 'ra') return 'Tickets back';
  return 'Price drop';
}

// Pure: notification payloads for the picked ticket changes.
function pushTicketMessages_(picked) {
  if (!picked.length) return [];
  var who = function(p) {
    var bill = (Array.isArray(p.e.a) ? p.e.a : [p.e.a]).filter(Boolean);
    return p.artists.length ? p.artists.join(', ') : bill.slice(0, 2).join(', ') || p.e.v;
  };
  if (picked.length <= PUSH_MAX_SINGLE) {
    return picked.map(function(p) {
      var e = p.e;
      var price = p.changes.filter(function(c) { return c.k === 'price'; })[0];
      var when = e.t_show || e.t;
      var line = [followDigestDayLabel_(e.d), e.v, when].filter(Boolean).join(' · ');
      return {
        title: (p.star ? '★ ' : '♥ ') + p.changes.map(pushTicketWhat_).join(', ') + ' · ' + who(p),
        body: ((price ? ticketChangeText_(price).replace(/^Price down: /, '') + '\n' : '') + line).slice(0, 400),
        url: PUSH_APP_URL + '?show=' + encodeURIComponent(e.id),
        tag: 'tix-' + String(e.id).slice(0, 100),
      };
    });
  }
  var parts = picked.slice(0, 5).map(function(p) {
    return who(p) + ' (' + p.changes.map(pushTicketWhat_).join(', ').toLowerCase() + ')';
  });
  return [{
    title: '★ Ticket changes on ' + picked.length + ' of your shows',
    body: (parts.join(', ') + (picked.length > 5 ? ', …' : '')).slice(0, 400),
    url: PUSH_APP_URL,
    tag: 'tix-batch',
  }];
}

// Pure: for each message pushMessages_(picked).concat(pushTicketMessages_(tix))
// would send, what it alerts about: [{id, d, new|so|ra|price: change stamp}],
// empty for a summary alert (a list of names isn't the show's details).
function pushSentEntries_(picked, tix) {
  var a = picked.length <= PUSH_MAX_SINGLE
    ? picked.map(function(p) { return [{ id: p.e.id, d: p.e.d, new: p.e.fs }]; })
    : picked.length ? [[]] : [];
  var stamp = { so: 'sot', ra: 'ra', price: 'pt' };
  var b = tix.length <= PUSH_MAX_SINGLE
    ? tix.map(function(p) {
        var x = { id: p.e.id, d: p.e.d };
        p.changes.forEach(function(c) { x[c.k] = p.e[stamp[c.k]]; });
        return [x];
      })
    : tix.length ? [[]] : [];
  return a.concat(b);
}

// Pure: log with `entries` added (stamps merged per show), past shows dropped,
// capped at PUSH_SENT_LOG_MAX by show date (soonest kept).
function pushSentLogAdd_(log, entries, todayStr) {
  var out = {};
  Object.keys(log || {}).forEach(function(id) { if (log[id] && log[id].d >= todayStr) out[id] = log[id]; });
  (entries || []).forEach(function(x) {
    if (!x || !x.id || !(x.d >= todayStr)) return;
    var cur = Object.assign({}, out[x.id] || {});
    Object.keys(x).forEach(function(k) { if (k !== 'id' && x[k]) cur[k] = x[k]; });
    out[x.id] = cur;
  });
  var ids = Object.keys(out).sort(function(p, q) { return out[p].d < out[q].d ? -1 : out[p].d > out[q].d ? 1 : 0; });
  ids.slice(PUSH_SENT_LOG_MAX).forEach(function(id) { delete out[id]; });
  ids = ids.slice(0, PUSH_SENT_LOG_MAX);
  while (ids.length && JSON.stringify(out).length > PUSH_SENT_LOG_BYTES) delete out[ids.pop()];
  return out;
}

function readPushSentLog_() {
  try { var o = JSON.parse(PropertiesService.getScriptProperties().getProperty(PUSH_SENT_LOG_PROP) || '{}'); return o && typeof o === 'object' ? o : {}; }
  catch (e) { return {}; }
}

// Pure: is `hour` (0-23, Pacific) inside spec "22-8"? "off"/blank = never.
function pushQuiet_(spec, hour) {
  var m = String(spec == null ? '22-8' : spec).trim().match(/^(\d{1,2})\s*-\s*(\d{1,2})$/);
  if (!m) return false;
  var a = +m[1], b = +m[2];
  if (a === b || a > 23 || b > 24) return false;
  return a < b ? hour >= a && hour < b : hour >= a || hour < b;
}

// Pure: what to do this build. state {at} or null.
function pushPlan_(state, buildIso, quiet) {
  if (!state || !isFinite(Date.parse(state.at))) return { send: false, since: null, next: { at: buildIso } };
  if (quiet) return { send: false, since: Date.parse(state.at), next: state };
  return { send: true, since: Date.parse(state.at), next: { at: buildIso } };
}

// The Google account id (OpenID sub) this script runs as.
function pushOwnerSub_() {
  var props = PropertiesService.getScriptProperties();
  var cached = props.getProperty('PUSH_OWNER_SUB');
  if (cached) return cached;
  var r = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?access_token=' + encodeURIComponent(ScriptApp.getOAuthToken()), { muteHttpExceptions: true });
  var info = {};
  try { info = JSON.parse(r.getContentText()); } catch (e) {}
  if (!info.sub) throw new Error('tokeninfo gave no sub (HTTP ' + r.getResponseCode() + ')');
  props.setProperty('PUSH_OWNER_SUB', String(info.sub));
  return String(info.sub);
}

// Sends messages through the Worker. Returns true when every request got a 200.
function pushSend_(messages) {
  var r = pushSendAll_(messages);
  return !!r && r.every(function(x) { return x.ok; });
}

// Sends messages through the Worker: per message {ok: HTTP 200, sent: devices
// it reached}, or null when there is no secret.
function pushSendAll_(messages) {
  var secret = String(PropertiesService.getScriptProperties().getProperty('FEED_PUSH_SECRET') || '').trim();
  if (!secret) { Logger.log('push: FEED_PUSH_SECRET not set; skipped'); return null; }
  var sub = pushOwnerSub_();
  var resps = UrlFetchApp.fetchAll(messages.map(function(m) {
    return {
      url: PUSH_SEND_URL, method: 'post', contentType: 'application/json',
      payload: JSON.stringify({ sub: sub, message: m }),
      headers: { Authorization: 'Bearer ' + secret }, muteHttpExceptions: true,
    };
  }));
  return resps.map(function(r, i) {
    var code = r.getResponseCode(), text = r.getContentText(), sent = 0;
    Logger.log('push "' + messages[i].title + '": HTTP ' + code + ' ' + text.slice(0, 200));
    try { sent = +JSON.parse(text).sent || 0; } catch (e) {}
    return { ok: code === 200, sent: code === 200 ? sent : 0 };
  });
}

function pushHourPT_() { return +Utilities.formatDate(new Date(), 'America/Los_Angeles', 'H'); }

// Called at the end of buildBayShows. Never throws.
function sendPushAlertsAfterBuild_(events, buildStartMs) {
  try {
    var props = PropertiesService.getScriptProperties();
    if (props.getProperty('PUSH_ALERTS_OFF')) return;
    var prefs = readPushPrefs_();
    var follows = readFollowsFile_();
    var tixOn = !props.getProperty('TICKET_PUSH_OFF') && (prefs.so || prefs.ra || prefs.drop);
    var starred = tixOn ? readStarredIds_() : null;
    if (!follows && !starred) return;
    var state = null;
    try { state = JSON.parse(props.getProperty(PUSH_STATE_PROP) || 'null'); } catch (e) {}
    var quiet = pushQuiet_(props.getProperty('PUSH_QUIET_HOURS'), pushHourPT_());
    var plan = pushPlan_(state, new Date(buildStartMs).toISOString(), quiet);
    if (!plan.send) {
      if (plan.next !== state) props.setProperty(PUSH_STATE_PROP, JSON.stringify(plan.next));
      Logger.log('push: ' + (state ? 'quiet hours, holding' : 'first run; cutoff set to ' + plan.next.at));
      return;
    }
    var today = followDigestToday_();
    var picked = follows && prefs.new ? pushPick_(events, follows, plan.since, today) : [];
    var tix = tixOn ? pushTicketFilter_(pushTicketPick_(events, follows, starred, plan.since, today), prefs) : [];
    var msgs = pushMessages_(picked).concat(pushTicketMessages_(tix));
    var res = msgs.length ? pushSendAll_(msgs) : [];
    if (res && res.length) {
      var entries = [], about = pushSentEntries_(picked, tix);
      res.forEach(function(r, i) { if (r.sent > 0) entries = entries.concat(about[i] || []); });
      if (entries.length) props.setProperty(PUSH_SENT_LOG_PROP, JSON.stringify(pushSentLogAdd_(readPushSentLog_(), entries, today)));
    }
    if (msgs.length && !(res && res.every(function(r) { return r.ok; }))) {
      Logger.log('push: send failed; will retry these ' + picked.length + ' show(s) and ' + tix.length + ' ticket change(s) next build');
      return;
    }
    Logger.log('push: ' + picked.length + ' new followed-artist show(s), ' + tix.length + ' ticket change(s)');
    props.setProperty(PUSH_STATE_PROP, JSON.stringify(plan.next));
  } catch (e) {
    Logger.log('push failed: ' + e);
  }
}

// Editor: send one alert now to every device with alerts on (checks the whole
// chain: secret, account id, Worker, subscriptions). Uses the next upcoming
// followed-artist show if there is one.
function testPushAlert() {
  var follows = readFollowsFile_() || {};
  var picked = pushPick_(loadMergedEventsForDigest_(), follows, null, followDigestToday_()).slice(0, 1);
  var msg = picked.length ? pushMessages_(picked)[0] : { title: 'Bay Shows test alert', body: 'No upcoming followed-artist shows to show.', url: PUSH_APP_URL, tag: 'bay-test' };
  msg.title = '(test) ' + msg.title;
  Logger.log('testPushAlert: ' + (pushSend_([msg]) ? 'sent' : 'FAILED (see above)') + '. Account id ' + pushOwnerSub_() +
    '. "devices":0 means no device has turned alerts on while signed in to this Google account.');
}

// Editor: send one ticket-change alert now, for the next upcoming starred or
// followed-artist show with any recorded sold-out / back / price-drop change.
function testTicketPushAlert() {
  var picked = pushTicketPick_(loadMergedEventsForDigest_(), readFollowsFile_() || {}, readStarredIds_() || {}, null, followDigestToday_()).slice(0, 1);
  var msg = picked.length ? pushTicketMessages_(picked)[0] : { title: 'Bay Shows test alert', body: 'No starred or followed show has a recorded ticket change yet.', url: PUSH_APP_URL, tag: 'bay-test' };
  msg.title = '(test) ' + msg.title;
  Logger.log('testTicketPushAlert: ' + (pushSend_([msg]) ? 'sent' : 'FAILED (see above)'));
}

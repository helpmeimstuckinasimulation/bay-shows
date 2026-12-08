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

var PUSH_SEND_URL = 'https://bay-shows-auth.dranahan.workers.dev/push/send';
var PUSH_STATE_PROP = 'PUSH_ALERTS';
var PUSH_APP_URL = 'https://helpmeimstuckinasimulation.github.io/bay-shows/';
var PUSH_MAX_SINGLE = 3;   // more new shows than this in one build = one summary alert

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
  var secret = String(PropertiesService.getScriptProperties().getProperty('FEED_PUSH_SECRET') || '').trim();
  if (!secret) { Logger.log('push: FEED_PUSH_SECRET not set; skipped'); return false; }
  var sub = pushOwnerSub_();
  var resps = UrlFetchApp.fetchAll(messages.map(function(m) {
    return {
      url: PUSH_SEND_URL, method: 'post', contentType: 'application/json',
      payload: JSON.stringify({ sub: sub, message: m }),
      headers: { Authorization: 'Bearer ' + secret }, muteHttpExceptions: true,
    };
  }));
  var ok = true;
  resps.forEach(function(r, i) {
    var code = r.getResponseCode();
    Logger.log('push "' + messages[i].title + '": HTTP ' + code + ' ' + r.getContentText().slice(0, 200));
    if (code !== 200) ok = false;
  });
  return ok;
}

function pushHourPT_() { return +Utilities.formatDate(new Date(), 'America/Los_Angeles', 'H'); }

// Called at the end of buildBayShows. Never throws.
function sendPushAlertsAfterBuild_(events, buildStartMs) {
  try {
    var props = PropertiesService.getScriptProperties();
    if (props.getProperty('PUSH_ALERTS_OFF')) return;
    var follows = readFollowsFile_();
    if (!follows) return;
    var state = null;
    try { state = JSON.parse(props.getProperty(PUSH_STATE_PROP) || 'null'); } catch (e) {}
    var quiet = pushQuiet_(props.getProperty('PUSH_QUIET_HOURS'), pushHourPT_());
    var plan = pushPlan_(state, new Date(buildStartMs).toISOString(), quiet);
    if (!plan.send) {
      if (plan.next !== state) props.setProperty(PUSH_STATE_PROP, JSON.stringify(plan.next));
      Logger.log('push: ' + (state ? 'quiet hours, holding' : 'first run; cutoff set to ' + plan.next.at));
      return;
    }
    var picked = pushPick_(events, follows, plan.since, followDigestToday_());
    if (picked.length && !pushSend_(pushMessages_(picked))) {
      Logger.log('push: send failed; will retry these ' + picked.length + ' show(s) next build');
      return;
    }
    Logger.log('push: ' + picked.length + ' new followed-artist show(s)');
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

// ─── Follow digest (v2.35) ────────────────────────────────────────────────────
// A daily email of shows newly listed for the artists and venues followed in
// the app (PWA v19.11, ♥ Follow). Runs at the end of buildBayShows, at most
// once per Pacific calendar day, and only mails when there is something new.
//
// Whose follows: the app saves them to bay_shows_follows.json in the signed-in
// person's own Drive (drive.file). This script runs as its owner, so it reads
// the owner's file and mails the owner (or Script Property ALERT_EMAIL). Other
// people who use the site never reach it: their follows live in their Drive.
//
// "New" = the build first saw the show (event fs) after the last digest's
// cutoff (Script Property FOLLOW_DIGEST, {at, day}). The first run only sets
// the cutoff. Script Property FOLLOW_DIGEST_OFF = 1 turns it off.
//
// Editor helpers: testFollowDigest() mails every upcoming followed show now
// (ignores and keeps the cutoff); showFollowDigest() logs what the next digest
// would hold; resetFollowDigest() clears the cutoff.

const FOLLOW_FILE_NAME = 'bay_shows_follows.json';
const FOLLOW_DIGEST_PROP = 'FOLLOW_DIGEST';
const FOLLOW_DIGEST_APP_URL = 'https://helpmeimstuckinasimulation.github.io/bay-shows/';
const FOLLOW_DIGEST_MAX = 60;   // shows listed in one mail

// FOLLOW_MATCH_BEGIN: verbatim copy of index.html's FOLLOW block matchers
// (apps-script/test/digest.test.js fails if the two drift apart).
const FOLLOW_STATES = { f: 1, m: 1, '': 1 };
function followTokens(s) {
  const t = String(s || '').toLowerCase()
    .replace(/[øØ]/g, 'o').replace(/[æÆ]/g, 'ae').replace(/[åÅ]/g, 'a')
    .replace(/[ðÐ]/g, 'd').replace(/[þÞ]/g, 'th').replace(/ß/g, 'ss')
    .replace(/[łŁ]/g, 'l').replace(/[œŒ]/g, 'oe')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
  return t ? t.split(' ') : [];
}
function followNameKey(name) {
  const tk = followTokens(name);
  if (tk.length > 1 && tk[0] === 'the') tk.shift();
  return tk.length ? tk.join(' ') : String(name || '').trim().toLowerCase();
}
const validFollowRec = r => !!(r && typeof r === 'object' && FOLLOW_STATES[r.s] && typeof r.t === 'number' && isFinite(r.t) && r.t > 0);
const FOLLOW_RANK = { '': 0, m: 1, f: 2 };
function buildFollowIndex(state) {
  const artists = [], venues = [];
  for (const k of Object.keys(state || {})) {
    const r = state[k];
    if (!validFollowRec(r)) continue;
    const key = k.slice(2), e = { key, s: r.s, t: r.t, contain: key.indexOf(' ') > 0 || key.length >= 6 };
    (k[0] === 'a' ? artists : venues).push(e);
  }
  return { artists, venues, any: artists.length + venues.length > 0 };
}
function followRecFor(name, list, cache, venue) {
  if (!list.length || !name) return null;
  let pk = cache && cache.get(name);
  if (pk === undefined) { pk = ' ' + followNameKey(name) + ' '; if (cache) cache.set(name, pk); }
  let best = null;
  for (const f of list) {
    const hit = pk === ' ' + f.key + ' '
      || (venue ? pk.startsWith(' ' + f.key + ' ') : f.contain && pk.indexOf(' ' + f.key + ' ') >= 0);
    if (hit && (!best || FOLLOW_RANK[f.s] > FOLLOW_RANK[best.s] || (f.s === best.s && f.t > best.t))) best = f;
  }
  return best;
}
function followMatch(e, idx, cache) {
  const artists = Array.isArray(e.a) ? e.a : e.a ? [String(e.a)] : [];
  const out = { fa: [], ma: [], fv: false, mv: false, followed: false, muted: false, calT: 0, unT: 0, mk: [] };
  if (!idx || !idx.any) return out;
  for (const a of artists) {
    const r = followRecFor(a, idx.artists, cache, false);
    out.fa.push(!!r && r.s === 'f'); out.ma.push(!!r && r.s === 'm');
    if (r && r.s === 'm' && out.mk.indexOf('a:' + r.key) < 0) out.mk.push('a:' + r.key);
    if (r && r.s === 'f') out.calT = Math.max(out.calT, r.t);
    else if (r) out.unT = Math.max(out.unT, r.t);
  }
  const v = followRecFor(e.v, idx.venues, cache, true);
  out.fv = !!v && v.s === 'f'; out.mv = !!v && v.s === 'm';
  if (out.mv) out.mk.push('v:' + v.key);
  out.followed = out.fv || out.fa.some(Boolean);
  out.muted = !out.followed && (out.mv || (out.ma.length > 0 && out.ma.every(Boolean)));
  return out;
}
// FOLLOW_MATCH_END

// Pure: which of `events` the digest lists. Followed (artist or venue), not
// past, first seen after `sinceMs` (null = any), sorted by date then name.
function followDigestPick_(events, follows, sinceMs, todayStr) {
  const idx = buildFollowIndex(follows), cache = new Map(), out = [];
  if (!idx.any) return out;
  for (const e of events || []) {
    if (!e || !e.d || e.d < todayStr || e.rec) continue;
    if (sinceMs !== null) {
      const fs = Date.parse(e.fs || '');
      if (!isFinite(fs) || fs <= sinceMs) continue;
    }
    const m = followMatch(e, idx, cache);
    if (!m.followed) continue;
    const artists = Array.isArray(e.a) ? e.a.filter(Boolean) : e.a ? [String(e.a)] : [];
    out.push({ e: e, why: artists.filter(function(a, i) { return m.fa[i]; }).concat(m.fv ? [e.v] : []) });
  }
  out.sort(function(x, y) {
    if (x.e.d !== y.e.d) return x.e.d < y.e.d ? -1 : 1;
    return String(x.e.a || x.e.v).localeCompare(String(y.e.a || y.e.v));
  });
  return out;
}

function followDigestDayLabel_(d) {
  const p = String(d).split('-').map(Number);
  const dt = new Date(Date.UTC(p[0], p[1] - 1, p[2], 12));
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dt.getUTCDay()] + ' ' +
    ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][p[1] - 1] + ' ' + p[2];
}
const followDigestEsc_ = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Pure: {subject, body, htmlBody} for the picked shows.
function followDigestMail_(picked, opts) {
  opts = opts || {};
  const shown = picked.slice(0, FOLLOW_DIGEST_MAX);
  const n = picked.length;
  const subject = (opts.preview ? 'Bay Shows (preview): ' : 'Bay Shows: ') + n + (opts.preview ? ' upcoming show' : ' new show') + (n === 1 ? '' : 's') + ' from what you follow';
  const lines = [], html = [];
  let day = null;
  for (const p of shown) {
    const e = p.e;
    if (e.d !== day) {
      day = e.d;
      lines.push('', followDigestDayLabel_(day));
      html.push('<h3 style="margin:16px 0 4px;font:600 13px sans-serif;color:#555">' + followDigestEsc_(followDigestDayLabel_(day)) + '</h3>');
    }
    const artists = (Array.isArray(e.a) ? e.a : [e.a]).filter(Boolean).join(' · ') || e.v;
    const when = [e.t_show || e.t, e.p].filter(Boolean).join(' · ');
    const link = e.lk || (e.links && (e.links.ticket || e.links.venue)) || '';
    lines.push('  ♥ ' + artists + ' @ ' + (e.v || '?') + (when ? ' · ' + when : '') + (link ? '\n    ' + link : ''));
    html.push('<div style="margin:0 0 8px;font:14px sans-serif">♥ <b>' +
      (link ? '<a href="' + followDigestEsc_(link) + '">' + followDigestEsc_(artists) + '</a>' : followDigestEsc_(artists)) +
      '</b><br><span style="color:#555">' + followDigestEsc_(e.v || '') + (when ? ' · ' + followDigestEsc_(when) : '') +
      ' · following ' + followDigestEsc_(p.why.join(', ')) + '</span></div>');
  }
  if (n > shown.length) {
    lines.push('', '…and ' + (n - shown.length) + ' more in the app.');
    html.push('<p style="font:13px sans-serif">…and ' + (n - shown.length) + ' more in the app.</p>');
  }
  const foot = 'Open Bay Shows: ' + FOLLOW_DIGEST_APP_URL + '\nManage follows: ♥ Following in the app. Turn this off: Script Property FOLLOW_DIGEST_OFF = 1.';
  return {
    subject: subject,
    body: lines.join('\n').trim() + '\n\n' + foot,
    htmlBody: html.join('') + '<p style="font:12px sans-serif;color:#777;margin-top:20px"><a href="' + FOLLOW_DIGEST_APP_URL + '">Open Bay Shows</a> · manage follows under ♥ Following · turn off with Script Property FOLLOW_DIGEST_OFF = 1</p>',
  };
}

// Pure: what to do this run. state {at, day} or null. Returns
// {send: bool, since: ms|null, next: state}.
function followDigestPlan_(state, todayStr, buildIso) {
  const buildMs = Date.parse(buildIso);
  if (!state || !isFinite(Date.parse(state.at))) return { send: false, since: null, next: { at: buildIso, day: todayStr } };
  if (state.day === todayStr) return { send: false, since: Date.parse(state.at), next: state };
  return { send: true, since: Date.parse(state.at), next: { at: new Date(Math.max(buildMs, Date.parse(state.at))).toISOString(), day: todayStr } };
}

// The follows file in the owner's Drive (newest if there are several), or null.
function readFollowsFile_() {
  const it = DriveApp.getFilesByName(FOLLOW_FILE_NAME);
  let best = null;
  while (it.hasNext()) {
    const f = it.next();
    if (f.isTrashed()) continue;
    if (!best || f.getLastUpdated() > best.getLastUpdated()) best = f;
  }
  if (!best) return null;
  try {
    const o = JSON.parse(best.getBlob().getDataAsString() || '{}');
    return o && typeof o === 'object' && !Array.isArray(o) ? o : null;
  } catch (e) { return null; }
}

function followDigestToday_() { return Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyyy-MM-dd'); }

// Called at the end of buildBayShows with this build's events and start time.
// Never throws: a digest problem must not fail the build.
function sendFollowDigestAfterBuild_(events, buildStartMs) {
  try {
    const props = PropertiesService.getScriptProperties();
    if (props.getProperty('FOLLOW_DIGEST_OFF')) return;
    const follows = readFollowsFile_();
    if (!follows) { Logger.log('followDigest: no ' + FOLLOW_FILE_NAME + ' in Drive yet; skipped'); return; }
    let state = null;
    try { state = JSON.parse(props.getProperty(FOLLOW_DIGEST_PROP) || 'null'); } catch (e) {}
    const today = followDigestToday_();
    const plan = followDigestPlan_(state, today, new Date(buildStartMs).toISOString());
    if (!plan.send) {
      if (plan.next !== state) props.setProperty(FOLLOW_DIGEST_PROP, JSON.stringify(plan.next));
      Logger.log('followDigest: ' + (state ? 'already ran today' : 'first run; cutoff set to ' + plan.next.at));
      return;
    }
    const picked = followDigestPick_(events, follows, plan.since, today);
    if (picked.length) {
      const to = buildHealthRecipient_();
      if (!to) { Logger.log('followDigest: no recipient'); return; }
      const mail = followDigestMail_(picked);
      MailApp.sendEmail({ to: to, subject: mail.subject, body: mail.body, htmlBody: mail.htmlBody, name: 'Bay Shows' });
      Logger.log('followDigest: emailed ' + to + ': ' + mail.subject);
    } else {
      Logger.log('followDigest: nothing new since ' + new Date(plan.since).toISOString());
    }
    props.setProperty(FOLLOW_DIGEST_PROP, JSON.stringify(plan.next));
  } catch (e) {
    Logger.log('followDigest failed: ' + e);
  }
}

function loadMergedEventsForDigest_() {
  const text = readJsonFile(OUTPUT_DOC_NAME);
  const feed = text ? JSON.parse(text) : null;
  return feed && Array.isArray(feed.events) ? feed.events : [];
}

// Editor: mail every upcoming followed show now, from the last build's feed.
function testFollowDigest() {
  const follows = readFollowsFile_();
  if (!follows) { Logger.log('testFollowDigest: no ' + FOLLOW_FILE_NAME + ' in Drive. Follow something in the app while signed in first.'); return; }
  const picked = followDigestPick_(loadMergedEventsForDigest_(), follows, null, followDigestToday_());
  const to = buildHealthRecipient_();
  const mail = followDigestMail_(picked, { preview: true });
  MailApp.sendEmail({ to: to, subject: mail.subject, body: mail.body, htmlBody: mail.htmlBody, name: 'Bay Shows' });
  Logger.log('testFollowDigest: emailed ' + to + ': ' + mail.subject);
}

// Editor: log what the next daily digest would list.
function showFollowDigest() {
  let state = null;
  try { state = JSON.parse(PropertiesService.getScriptProperties().getProperty(FOLLOW_DIGEST_PROP) || 'null'); } catch (e) {}
  const follows = readFollowsFile_();
  const n = follows ? Object.keys(follows).filter(function(k) { return follows[k] && follows[k].s === 'f'; }).length : 0;
  const picked = follows && state ? followDigestPick_(loadMergedEventsForDigest_(), follows, Date.parse(state.at), followDigestToday_()) : [];
  Logger.log('followDigest state: ' + JSON.stringify(state) + '; ' + n + ' follows; next digest would list ' + picked.length + ' show(s)');
  picked.forEach(function(p) { Logger.log('  ' + p.e.d + ' ' + [].concat(p.e.a).join(' · ') + ' @ ' + p.e.v); });
}

function resetFollowDigest() {
  PropertiesService.getScriptProperties().deleteProperty(FOLLOW_DIGEST_PROP);
  Logger.log('followDigest: cutoff cleared; the next build sets a new one');
}

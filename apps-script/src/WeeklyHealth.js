// ─── Weekly source health email (v2.43) ──────────────────────────────────────
// Health.js catches sudden breaks (a source at 0, or under half its last-7-run
// median). This catches slow fades: every Monday morning, one short email with
// each source's typical daily count for the last 4 weeks, so a source sliding
// from 600 to 450 to 300 gets noticed before it reaches the alert threshold.
//
// Data: after every build, recordSourceTrends_ folds the run into one entry per
// Pacific day (the day's highest count per source, so one bad run doesn't drag
// the day down; zeros are Health.js's job). Kept for TRENDS_KEEP_DAYS in Script
// Property SOURCE_TRENDS:
//   { d: {'2026-12-07': {r: runs, c: {rl: 884, ...}, x: {nocoord: 109, dupes: 4}, ef: edgeFails}},
//     sent: '2026-12-07' }   // day the last weekly email went out
//
// Sending: weeklySourceHealth runs from its own Monday 8 AM Pacific trigger
// (not from the build), so a build that stopped running entirely still gets
// reported. The build installs that trigger if it's missing.
// Off switch: Script Property WEEKLY_HEALTH_OFF = 1 (no email, no trigger).
// Recipient: same as build health alerts (ALERT_EMAIL, else the script owner).

const TRENDS_PROP        = 'SOURCE_TRENDS';
const TRENDS_KEEP_DAYS   = 29;     // 4 full weeks + today
const TRENDS_TZ          = 'America/Los_Angeles';
const WEEKLY_HEALTH_FN   = 'weeklySourceHealth';
const WEEKLY_HEALTH_HOUR = 8;      // Monday, Pacific
const WEEKLY_DOWN_RATIO  = 0.75;   // flag a week under 75% of usual (Health.js alerts under 50% per run)
const WEEKLY_UP_RATIO    = 1.5;    // flag a jump too: usually doubled listings or a parser change
const WEEKLY_MIN_USUAL   = 5;      // ratios on tiny sources (Paramount ~6) are noise...
const WEEKLY_MIN_DELTA   = 3;      // ...so also require a change of at least this many shows
const WEEKLY_SLIDE_RATIO = 0.85;   // 4 weeks each lower than the last, and down 15%+ overall

const TREND_LABELS = {
  rl: 'The List (foopee)', hz: '19hz', yoshis: "Yoshi's", paramount: 'Paramount',
  tm: 'Ticketmaster', sg: 'SeatGeek', eb: 'Eventbrite', eventim: 'Eventim', dice: 'DICE',
  kuumbwa: 'Kuumbwa Jazz', rancho: 'Rancho Nicasio', dunord: 'Cafe du Nord', moes: "Moe's Alley",
  guild: 'Guild Theatre', sweetwater: 'Sweetwater', ashkenaz: 'Ashkenaz', ivyroom: 'Ivy Room',
  total: 'Feed total',
};
// Sources trended: Health.js's list minus edge (a 0/1 flag, reported separately).
function trendSources_() {
  return BUILD_HEALTH_SOURCES.filter(function(s) { return s !== 'edge'; });
}
// Not sources, but cheap to watch: shows with no map coordinates, and pairs the
// dedupe shadow rule flagged this build. Lower is better; shown, never flagged.
const TREND_EXTRAS = { nocoord: 'Shows with no map location', dupes: 'Possible duplicate pairs (shadow log)' };

// ── date helpers (yyyy-MM-dd strings, calendar math in UTC so DST can't shift a day)
function trendDayAdd_(day, n) {
  var p = day.split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10);
}
function trendDayName_(day) {
  var p = day.split('-').map(Number);
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay()];
}
function trendToday_() { return Utilities.formatDate(new Date(), TRENDS_TZ, 'yyyy-MM-dd'); }

// Pure: add one build to state. counts as passed to checkBuildHealth_ (null =
// source disabled, left out); extras {nocoord, dupes} (null = not measured).
function trendsFold_(state, day, counts, extras) {
  state = state && typeof state === 'object' ? state : {};
  var days = state.d && typeof state.d === 'object' ? state.d : {};
  var e = days[day] || { r: 0, c: {} };
  e.r = (e.r || 0) + 1;
  e.c = e.c || {};
  trendSources_().forEach(function(s) {
    var n = counts ? counts[s] : null;
    if (typeof n !== 'number') return;
    e.c[s] = Math.max(n, typeof e.c[s] === 'number' ? e.c[s] : 0);
  });
  Object.keys(TREND_EXTRAS).forEach(function(k) {
    var n = extras ? extras[k] : null;
    if (typeof n !== 'number') return;
    e.x = e.x || {};
    e.x[k] = n;                          // latest build of the day
  });
  if (counts && counts.edge === 0) e.ef = (e.ef || 0) + 1;
  days[day] = e;
  var oldest = trendDayAdd_(day, -(TRENDS_KEEP_DAYS - 1));
  Object.keys(days).forEach(function(k) { if (k < oldest) delete days[k]; });
  state.d = days;
  return state;
}

// Pure: seed an empty trend store from Health.js's last 7 runs, so the first
// weekly email isn't blank. history entries: {at: ISO, counts}.
function trendsSeed_(history) {
  var state = { d: {} };
  (history || []).forEach(function(h) {
    if (!h || !h.at || !h.counts || !isFinite(Date.parse(h.at))) return;
    var day = Utilities.formatDate(new Date(h.at), TRENDS_TZ, 'yyyy-MM-dd');
    trendsFold_(state, day, h.counts, null);
  });
  return state;
}

function trendMedian_(xs) { return xs.length ? median_(xs) : null; }

// Pure: the weekly report for the 4 weeks ending yesterday (Pacific).
// Week 0 = the last 7 days, weeks 1-3 before it; "usual" = median daily value
// over weeks 1-3 (needs 3+ days of data).
function weeklyHealthReport_(state, today) {
  var days = (state && state.d) || {};
  function weekDays(w) {
    var out = [];
    for (var i = 7 * w + 1; i <= 7 * w + 7; i++) out.push(trendDayAdd_(today, -i));
    return out;
  }
  function vals(list, get) {
    return list.map(function(d) { return days[d] ? get(days[d]) : undefined; })
      .filter(function(v) { return typeof v === 'number'; });
  }
  var weeks = [0, 1, 2, 3].map(weekDays);
  var prior = weeks[1].concat(weeks[2], weeks[3]);

  function row(key, get) {
    var wk = [3, 2, 1, 0].map(function(w) { return trendMedian_(vals(weeks[w], get)); });  // oldest first
    var priorVals = vals(prior, get);
    var usual = priorVals.length >= 3 ? median_(priorVals) : null;
    var now = wk[3];
    var pct = usual ? Math.round((now - usual) / usual * 100) : null;
    return { key: key, weeks: wk, usual: usual, now: now, pct: pct, flag: '' };
  }

  var sources = trendSources_().map(function(s) {
    var r = row(s, function(e) { return e.c ? e.c[s] : undefined; });
    r.label = TREND_LABELS[s] || s;
    var big = r.usual !== null && r.usual >= WEEKLY_MIN_USUAL;
    var delta = r.usual !== null && r.now !== null ? Math.abs(r.now - r.usual) : 0;
    if (r.now === null && r.usual !== null) r.flag = 'missing';
    else if (r.usual === null) r.flag = r.now === null ? '' : 'new';
    else if (r.now === 0 && r.usual > 0) r.flag = 'down';
    else if (big && delta >= WEEKLY_MIN_DELTA && r.now < r.usual * WEEKLY_DOWN_RATIO) r.flag = 'down';
    else if (big && delta >= WEEKLY_MIN_DELTA && r.now > r.usual * WEEKLY_UP_RATIO) r.flag = 'up';
    else if (r.weeks.every(function(v) { return v !== null; }) &&
             r.weeks[0] > r.weeks[1] && r.weeks[1] > r.weeks[2] && r.weeks[2] > r.weeks[3] &&
             r.weeks[3] < r.weeks[0] * WEEKLY_SLIDE_RATIO && r.weeks[0] - r.weeks[3] >= WEEKLY_MIN_DELTA) r.flag = 'sliding';
    return r;
  });
  var extras = Object.keys(TREND_EXTRAS).map(function(k) {
    var r = row(k, function(e) { return e.x ? e.x[k] : undefined; });
    r.label = TREND_EXTRAS[k];
    return r;
  });

  var w0 = weeks[0];
  var built = w0.filter(function(d) { return days[d] && days[d].r > 0; });
  var runs = built.reduce(function(n, d) { return n + days[d].r; }, 0);
  var edgeFails = w0.reduce(function(n, d) { return n + ((days[d] && days[d].ef) || 0); }, 0);
  var noBuild = w0.filter(function(d) { return built.indexOf(d) === -1; }).reverse();   // oldest first
  // Days since the first recorded day (gaps count: they're reported above).
  var first = Object.keys(days).filter(function(d) { return d < today; }).sort()[0];
  var history = 0;
  if (first) while (trendDayAdd_(first, history) < today) history++;

  return {
    today: today, from: w0[6], to: w0[0],
    sources: sources, extras: extras,
    runs: runs, buildDays: built.length, noBuildDays: noBuild, edgeFails: edgeFails,
    historyDays: history,
  };
}

const WEEKLY_FLAG_TEXT = { down: 'down', up: 'up', sliding: 'sliding 4 weeks', missing: 'no data this week', new: 'no baseline yet' };
const WEEKLY_FLAG_ORDER = { missing: 0, down: 1, sliding: 2, up: 3, new: 4, '': 5 };

function weeklyFmt_(n) { return n === null || n === undefined ? '–' : String(Math.round(n)); }
function weeklyPct_(p) { return p === null ? '' : (p > 0 ? '+' : p < 0 ? '−' : '±') + Math.abs(p) + '%'; }

// Flagged first (worst first), then by size; Feed total last among unflagged
// rows since it's the sum, not a source.
function weeklySortRows_(list) {
  var rows = list.slice().sort(function(a, b) {
    return (WEEKLY_FLAG_ORDER[a.flag] - WEEKLY_FLAG_ORDER[b.flag]) || ((b.usual || 0) - (a.usual || 0));
  });
  return rows.filter(function(r) { return r.flag || r.key !== 'total'; })
    .concat(rows.filter(function(r) { return !r.flag && r.key === 'total'; }));
}

// Pure: {subject, body, htmlBody}.
function weeklyHealthMail_(rep) {
  var flagged = weeklySortRows_(rep.sources).filter(function(r) { return r.flag && r.flag !== 'new'; });
  var problems = flagged.map(function(r) {
    return r.label + ' ' + (r.flag === 'down' || r.flag === 'up' ? r.flag + ' ' + Math.abs(r.pct) + '%' : WEEKLY_FLAG_TEXT[r.flag]);
  });
  if (rep.buildDays < 7) problems.unshift(rep.buildDays === 0 ? 'no builds all week' : 'no build on ' + rep.noBuildDays.map(trendDayName_).join(', '));
  if (rep.edgeFails) problems.push('edge push failed ' + rep.edgeFails + 'x');
  var subject = 'Bay Shows weekly: ' + (problems.length ? problems.slice(0, 3).join(', ') + (problems.length > 3 ? ', +' + (problems.length - 3) + ' more' : '') : 'all sources steady');

  var rows = weeklySortRows_(rep.sources);

  var range = rep.from + ' to ' + rep.to;
  var buildLine = rep.buildDays === 7
    ? 'Builds: ' + rep.runs + ' runs, every day.'
    : 'Builds: ' + rep.runs + ' runs on ' + rep.buildDays + ' of 7 days' + (rep.noBuildDays.length ? ' (none ' + rep.noBuildDays.map(trendDayName_).join(', ') + ')' : '') + '.';
  var note = rep.historyDays < 28
    ? 'Only ' + rep.historyDays + ' day' + (rep.historyDays === 1 ? '' : 's') + ' of history so far; "usual" fills in over 4 weeks.'
    : '';

  var text = [subject.replace(/^Bay Shows weekly: /, ''), '', 'Typical daily count per source, weekly, oldest first (' + range + ' is the last column).', ''];
  rows.forEach(function(r) {
    text.push((r.flag ? '! ' : '  ') + r.label + ': ' + r.weeks.map(weeklyFmt_).join(' → ') +
      ' (usual ' + weeklyFmt_(r.usual) + (r.pct !== null ? ', ' + weeklyPct_(r.pct) : '') + ')' +
      (r.flag ? '  ' + WEEKLY_FLAG_TEXT[r.flag] : ''));
  });
  text.push('');
  rep.extras.forEach(function(r) {
    if (r.now === null && r.usual === null) return;
    text.push('  ' + r.label + ': ' + r.weeks.map(weeklyFmt_).join(' → '));
  });
  text.push('', buildLine + (rep.edgeFails ? ' Edge push failed ' + rep.edgeFails + ' time(s).' : ''));
  if (rep.runtime) text.push(rep.runtime);   // v2.62, Schedule.js
  if (note) text.push(note);

  var esc = followDigestEsc_;
  var td = 'padding:3px 10px;border-bottom:1px solid #eee;text-align:right;font:13px sans-serif;white-space:nowrap';
  var html = ['<div style="font:14px sans-serif;color:#222">',
    '<p style="margin:0 0 8px"><b>' + esc(subject.replace(/^Bay Shows weekly: /, '')) + '</b></p>',
    '<p style="margin:0 0 10px;color:#666;font-size:12px">Typical daily count per source, by week (last column = ' + esc(range) + ').</p>',
    '<table style="border-collapse:collapse"><tr>',
    '<th style="' + td + ';text-align:left">Source</th><th style="' + td + '">3 wk ago</th><th style="' + td + '">2 wk</th><th style="' + td + '">1 wk</th><th style="' + td + '">Last wk</th><th style="' + td + '">Usual</th><th style="' + td + '">Change</th><th style="' + td + ';text-align:left"></th></tr>'];
  function htmlRow(r, muted) {
    var hot = r.flag === 'down' || r.flag === 'missing' || r.flag === 'sliding';
    var color = muted ? '#777' : hot ? '#b00020' : r.flag === 'up' ? '#8a5a00' : '#222';
    var cells = r.weeks.map(function(v) { return '<td style="' + td + '">' + weeklyFmt_(v) + '</td>'; }).join('');
    return '<tr style="color:' + color + '"><td style="' + td + ';text-align:left">' + esc(r.label) + '</td>' + cells +
      '<td style="' + td + '">' + weeklyFmt_(r.usual) + '</td><td style="' + td + '">' + weeklyPct_(r.pct) + '</td>' +
      '<td style="' + td + ';text-align:left">' + (r.flag ? esc(WEEKLY_FLAG_TEXT[r.flag]) : '') + '</td></tr>';
  }
  rows.forEach(function(r) { html.push(htmlRow(r, false)); });
  rep.extras.forEach(function(r) { if (r.now !== null || r.usual !== null) html.push(htmlRow(r, true)); });
  html.push('</table>');
  html.push('<p style="margin:10px 0 0">' + esc(buildLine) + (rep.edgeFails ? ' <b style="color:#b00020">Edge push failed ' + rep.edgeFails + ' time(s).</b>' : '') + '</p>');
  if (rep.runtime) html.push('<p style="margin:4px 0 0">' + esc(rep.runtime) + '</p>');
  if (note) html.push('<p style="margin:4px 0 0;color:#666;font-size:12px">' + esc(note) + '</p>');
  html.push('<p style="margin:16px 0 0;color:#777;font-size:12px">Flags: down = last 7 days under ' + Math.round(WEEKLY_DOWN_RATIO * 100) +
    '% of usual; up = over ' + Math.round(WEEKLY_UP_RATIO * 100) + '%; sliding = lower each of 4 weeks. ' +
    'Same-day breaks still come from the build health alerts. Turn off with Script Property WEEKLY_HEALTH_OFF = 1.</p></div>');

  return {
    subject: subject,
    body: text.join('\n') + '\n\nTurn off with Script Property WEEKLY_HEALTH_OFF = 1.',
    htmlBody: html.join(''),
  };
}

// ── I/O ──────────────────────────────────────────────────────────────────────

function weeklyHealthOff_() {
  return !!PropertiesService.getScriptProperties().getProperty('WEEKLY_HEALTH_OFF');
}

function loadTrends_() {
  var props = PropertiesService.getScriptProperties();
  try {
    var raw = props.getProperty(TRENDS_PROP);
    if (raw) return JSON.parse(raw);
  } catch (e) { Logger.log('sourceTrends: unreadable state, starting fresh: ' + e); }
  var seeded = trendsSeed_((loadBuildHealthState_().history) || []);
  Logger.log('sourceTrends: seeded ' + Object.keys(seeded.d).length + ' day(s) from build health history');
  return seeded;
}

function saveTrends_(state) {
  PropertiesService.getScriptProperties().setProperty(TRENDS_PROP, JSON.stringify(state));
}

// Called at the end of buildBayShows. Never throws.
function recordSourceTrends_(counts, extras) {
  try {
    var state = trendsFold_(loadTrends_(), trendToday_(), counts, extras);
    saveTrends_(state);
    if (!weeklyHealthOff_()) ensureWeeklyHealthTrigger_();
  } catch (e) {
    Logger.log('sourceTrends: record failed (build unaffected): ' + e);
  }
}

function ensureWeeklyHealthTrigger_() {
  var has = ScriptApp.getProjectTriggers().some(function(t) { return t.getHandlerFunction() === WEEKLY_HEALTH_FN; });
  if (has) return;
  ScriptApp.newTrigger(WEEKLY_HEALTH_FN).timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY)
    .atHour(WEEKLY_HEALTH_HOUR).inTimezone(TRENDS_TZ).create();
  Logger.log('weeklySourceHealth: installed Monday ' + WEEKLY_HEALTH_HOUR + ' AM Pacific trigger');
}

// Trigger entry point (Mondays). Sends at most once per day, so a duplicate
// trigger can't double-send.
function weeklySourceHealth() {
  if (weeklyHealthOff_()) { Logger.log('weeklySourceHealth: off (WEEKLY_HEALTH_OFF)'); return; }
  var state = loadTrends_();
  var today = trendToday_();
  if (state.sent === today) { Logger.log('weeklySourceHealth: already sent today'); return; }
  if (sendWeeklyHealth_(state, today)) {
    state.sent = today;
    saveTrends_(state);
  }
}

function sendWeeklyHealth_(state, today) {
  var rep = weeklyHealthReport_(state, today);
  try { rep.runtime = runtimeSummary_(loadRuntime_(), today); } catch (e) { rep.runtime = null; }
  var mail = weeklyHealthMail_(rep);
  var to = buildHealthRecipient_();
  if (!to) { Logger.log('weeklySourceHealth: no recipient (set Script Property ALERT_EMAIL); would have sent: ' + mail.subject); return false; }
  MailApp.sendEmail({ to: to, subject: mail.subject, body: mail.body, htmlBody: mail.htmlBody, name: 'Bay Shows' });
  Logger.log('weeklySourceHealth: emailed ' + to + ': ' + mail.subject);
  return true;
}

// ─── Manual helpers (run from the editor) ────────────────────────────────────

// Send this week's email now (doesn't count as the Monday send).
function testWeeklySourceHealth() { sendWeeklyHealth_(loadTrends_(), trendToday_()); }

// Log the stored per-day history.
function showSourceTrends() { Logger.log(JSON.stringify(loadTrends_(), null, 2)); }

// Install (or re-install) the Monday trigger by hand.
function setupWeeklyHealthTrigger() {
  ScriptApp.getProjectTriggers().forEach(function(t) { if (t.getHandlerFunction() === WEEKLY_HEALTH_FN) ScriptApp.deleteTrigger(t); });
  ensureWeeklyHealthTrigger_();
}

// Remove the Monday trigger (WEEKLY_HEALTH_OFF also stops the build re-adding it).
function removeWeeklyHealthTrigger() {
  ScriptApp.getProjectTriggers().forEach(function(t) { if (t.getHandlerFunction() === WEEKLY_HEALTH_FN) ScriptApp.deleteTrigger(t); });
  Logger.log('weeklySourceHealth: trigger removed');
}

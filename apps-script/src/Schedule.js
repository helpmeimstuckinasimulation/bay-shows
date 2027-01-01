// ─── Build schedule + trigger runtime budget (v2.62) ─────────────────────────
// buildBayShows used to run once a day from a trigger made by hand in the
// editor (about 4:39 AM Pacific). It now runs at several Pacific hours, and the
// triggers are kept in code: after each build, ensureBuildSchedule_ makes sure
// there is one daily trigger per hour in Script Property BUILD_HOURS and no
// other buildBayShows clock triggers (so the old hand-made one is replaced).
//
//   BUILD_HOURS  comma list of Pacific hours, default "4,8,11,14,17,20".
//                Each trigger fires near :40 of its hour (Apps Script runs it
//                within about 15 minutes of that). "off" = leave the
//                buildBayShows triggers alone (manage them by hand again).
//
// Why these hours (measured 2026-12-20 from Drive write times and first-seen
// stamps): a build takes 1.5-5 minutes, the 4-hourly backfillMusicBrainz up to
// ~6, and a consumer account gets 90 minutes of trigger runtime a day. Six
// builds use 10-30 min; with the backfill that's ~45-65 of the 90. Hourly
// (24 builds) would pass 90 on a slow day and starve the backfill.
// 4 AM keeps the digest email early; 8 AM is the first hour outside push
// quiet hours (22-8), so push alerts go out (at 4 AM they were always held);
// 11 AM catches 10 AM on-sales; 2, 5 and 8 PM catch sell-outs and same-day adds.
//
// Runtime budget: every triggered build and backfill records its run time in
// Script Property TRIGGER_RUNTIME, per Pacific day (8 days kept). Once today's
// total reaches RUNTIME_BUDGET_MIN (default 75), further triggered builds that
// day are skipped (logged), except the first build of the day. Runs from the
// editor don't count against the trigger quota and are never skipped.
// showTriggerRuntime() logs the history; the Monday health email has a line.

var BUILD_HOURS_PROP       = 'BUILD_HOURS';
var BUILD_HOURS_DEFAULT    = [4, 8, 11, 14, 17, 20];
var BUILD_SCHEDULE_PROP    = 'BUILD_SCHEDULE';     // hours last installed, "4,8,..."
var BUILD_SCHEDULE_MINUTE  = 40;
var BUILD_SCHEDULE_TZ      = 'America/Los_Angeles';
var BUILD_TRIGGER_FN       = 'buildBayShows';
var TRIGGER_LIMIT          = 20;                   // Apps Script: triggers per user per script
var RUNTIME_PROP           = 'TRIGGER_RUNTIME';
var RUNTIME_BUDGET_PROP    = 'RUNTIME_BUDGET_MIN';
var RUNTIME_BUDGET_DEFAULT = 75;                   // of the 90 min/day consumer quota
var RUNTIME_KEEP_DAYS      = 8;

// Pure. null = "off"; blank, missing or unusable = the default.
function parseBuildHours_(spec) {
  if (spec == null || String(spec).trim() === '') return BUILD_HOURS_DEFAULT.slice();
  var s = String(spec).trim().toLowerCase();
  if (s === 'off') return null;
  var seen = {}, out = [];
  s.split(/[\s,]+/).forEach(function(p) {
    if (!/^\d{1,2}$/.test(p)) return;
    var h = +p;
    if (h > 23 || seen[h]) return;
    seen[h] = 1;
    out.push(h);
  });
  out.sort(function(a, b) { return a - b; });
  return out.length ? out : BUILD_HOURS_DEFAULT.slice();
}

// For the app's "next update": Pacific hours, or [] when set by hand ("off").
function buildHoursForFeed_() {
  return parseBuildHours_(PropertiesService.getScriptProperties().getProperty(BUILD_HOURS_PROP)) || [];
}

// True when the run was started by a trigger (Apps Script passes an event
// object with triggerUid), not from the editor.
function isTriggeredRun_(e) {
  return !!(e && typeof e === 'object' && e.triggerUid);
}

function runtimeToday_() {
  return Utilities.formatDate(new Date(), BUILD_SCHEDULE_TZ, 'yyyy-MM-dd');
}

// Pure. state {d: {day: {b: builds, bm: build ms, f: backfills, fm: backfill ms, s: skipped}}}.
function runtimeFold_(state, day, kind, ms) {
  var d = Object.assign({}, (state && state.d) || {});
  var e = Object.assign({ b: 0, bm: 0, f: 0, fm: 0, s: 0 }, d[day] || {});
  if (kind === 'build') { e.b++; e.bm += Math.max(0, Math.round(ms)); }
  else if (kind === 'backfill') { e.f++; e.fm += Math.max(0, Math.round(ms)); }
  else if (kind === 'skip') { e.s++; }
  d[day] = e;
  var keep = Object.keys(d).sort().slice(-RUNTIME_KEEP_DAYS), out = {};
  keep.forEach(function(k) { out[k] = d[k]; });
  return { d: out };
}

// Pure. Skip this triggered build? Never the day's first build.
function runtimeShouldSkip_(state, day, budgetMin) {
  var e = state && state.d && state.d[day];
  if (!e || !e.b) return false;
  return (e.bm + e.fm) >= budgetMin * 60000;
}

function loadRuntime_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(RUNTIME_PROP) || 'null') || { d: {} }; }
  catch (e) { return { d: {} }; }
}

function runtimeBudgetMin_() {
  var v = parseFloat(PropertiesService.getScriptProperties().getProperty(RUNTIME_BUDGET_PROP));
  return isFinite(v) && v > 0 ? v : RUNTIME_BUDGET_DEFAULT;
}

// Never throws.
function recordTriggerRuntime_(kind, ms) {
  try {
    var state = runtimeFold_(loadRuntime_(), runtimeToday_(), kind, ms);
    PropertiesService.getScriptProperties().setProperty(RUNTIME_PROP, JSON.stringify(state));
  } catch (e) { Logger.log('triggerRuntime: record failed: ' + e); }
}

// Called first thing in buildBayShows(e). True = skip this build.
function buildOverBudget_(e) {
  try {
    if (!isTriggeredRun_(e)) return false;
    var day = runtimeToday_(), budget = runtimeBudgetMin_();
    if (!runtimeShouldSkip_(loadRuntime_(), day, budget)) return false;
    Logger.log('buildBayShows: skipped, trigger runtime today is past ' + budget + ' min (RUNTIME_BUDGET_MIN)');
    recordTriggerRuntime_('skip', 0);
    return true;
  } catch (err) {
    Logger.log('buildOverBudget_: check failed, building anyway: ' + err);
    return false;
  }
}

// Pure. Plain-language line for the weekly email, from the last 7 full days.
function runtimeSummary_(state, today) {
  var days = Object.keys((state && state.d) || {}).filter(function(k) { return k < today; }).sort().slice(-7);
  if (!days.length) return null;
  var tot = days.map(function(k) { var e = state.d[k]; return (e.bm || 0) + (e.fm || 0); });
  var builds = days.reduce(function(n, k) { return n + (state.d[k].b || 0); }, 0);
  var bms = days.reduce(function(n, k) { return n + (state.d[k].bm || 0); }, 0);
  var skipped = days.reduce(function(n, k) { return n + (state.d[k].s || 0); }, 0);
  var max = Math.max.apply(null, tot);
  return 'Trigger runtime: up to ' + Math.round(max / 60000) + ' of 90 min a day' +
    (builds ? '; builds average ' + (bms / builds / 60000).toFixed(1) + ' min' : '') +
    (skipped ? '; ' + skipped + ' build(s) skipped to stay under budget' : '') + '.';
}

// Pure. What ensureBuildSchedule_ should do.
function buildSchedulePlan_(hours, installed, haveTriggers, otherTriggers) {
  if (!hours) return { action: 'off' };
  var want = hours.join(',');
  if (installed === want && haveTriggers === hours.length) return { action: 'none', want: want };
  if (otherTriggers + hours.length > TRIGGER_LIMIT) return { action: 'too-many', want: want };
  return { action: 'install', want: want };
}

// Never throws. Called at the end of each build; also safe from the editor.
function ensureBuildSchedule_() {
  try {
    var props = PropertiesService.getScriptProperties();
    var hours = parseBuildHours_(props.getProperty(BUILD_HOURS_PROP));
    var all = ScriptApp.getProjectTriggers();
    var mine = all.filter(function(t) {
      return t.getHandlerFunction() === BUILD_TRIGGER_FN && t.getEventType() === ScriptApp.EventType.CLOCK;
    });
    var plan = buildSchedulePlan_(hours, props.getProperty(BUILD_SCHEDULE_PROP), mine.length, all.length - mine.length);
    if (plan.action === 'off' || plan.action === 'none') return plan.action;
    if (plan.action === 'too-many') {
      Logger.log('buildSchedule: not changed, ' + hours.length + ' build triggers would pass the ' + TRIGGER_LIMIT + '-trigger limit');
      return plan.action;
    }
    mine.forEach(function(t) { ScriptApp.deleteTrigger(t); });
    hours.forEach(function(h) {
      ScriptApp.newTrigger(BUILD_TRIGGER_FN).timeBased().atHour(h).nearMinute(BUILD_SCHEDULE_MINUTE)
        .everyDays(1).inTimezone(BUILD_SCHEDULE_TZ).create();
    });
    props.setProperty(BUILD_SCHEDULE_PROP, plan.want);
    Logger.log('buildSchedule: replaced ' + mine.length + ' trigger(s) with daily builds at ' +
               hours.map(function(h) { return h + ':' + BUILD_SCHEDULE_MINUTE; }).join(', ') + ' Pacific');
    return plan.action;
  } catch (e) {
    Logger.log('buildSchedule: could not update triggers (build unaffected): ' + e);
    return 'error';
  }
}

// Functions that used to have a trigger and are gone from the code. A trigger left
// behind would fail every day ("Script function not found") and email the owner.
var RETIRED_TRIGGER_FNS = ['enrichmentReminder', '_enrichmentReminderDailyCheck'];   // v2.103

// Never throws. Called at the end of each build. Returns how many it deleted.
function removeRetiredTriggers_() {
  var removed = 0;
  try {
    ScriptApp.getProjectTriggers().forEach(function(t) {
      if (RETIRED_TRIGGER_FNS.indexOf(t.getHandlerFunction()) === -1) return;
      ScriptApp.deleteTrigger(t);
      removed++;
    });
    if (removed) Logger.log('removeRetiredTriggers: deleted ' + removed + ' trigger(s)');
  } catch (e) {
    Logger.log('removeRetiredTriggers: could not delete old triggers (build unaffected): ' + e);
  }
  return removed;
}

// ─── Manual helpers (run from the editor) ────────────────────────────────────

// Applies BUILD_HOURS now instead of after the next build.
function setupBuildSchedule() {
  PropertiesService.getScriptProperties().deleteProperty(BUILD_SCHEDULE_PROP);
  Logger.log('setupBuildSchedule: ' + ensureBuildSchedule_());
}

function showTriggerRuntime() {
  var state = loadRuntime_();
  Object.keys(state.d || {}).sort().forEach(function(k) {
    var e = state.d[k];
    Logger.log(k + ': ' + e.b + ' build(s) ' + (e.bm / 60000).toFixed(1) + ' min, ' +
               e.f + ' backfill(s) ' + (e.fm / 60000).toFixed(1) + ' min, total ' +
               ((e.bm + e.fm) / 60000).toFixed(1) + ' of 90' + (e.s ? ', ' + e.s + ' skipped' : ''));
  });
}

// Node (tests) only; Apps Script ignores this.
if (typeof module !== 'undefined') {
  module.exports = { parseBuildHours_: parseBuildHours_, runtimeFold_: runtimeFold_ };
}

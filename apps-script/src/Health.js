// ─── Build health alerts (v2.29) ─────────────────────────────────────────────
// After every build, compare each source's parsed count against its recent
// history and email the script owner when a source returns 0 or drops sharply.
// Context: The List sat at 0 events for a while without anyone noticing.
//
// State lives in one Script Property (BUILD_HEALTH_PROP) as JSON:
//   { history: [{at, counts:{rl:884,...}}, ...], lastSig: 'rl:zero|tm:drop', lastSentAt: ms }
//
// evaluateBuildHealth_ is pure (no Apps Script services) so it can be unit
// tested in Node; checkBuildHealth_ does the I/O.

const BUILD_HEALTH_PROP        = 'BUILD_HEALTH';
const BUILD_HEALTH_HISTORY     = 7;      // runs kept for the baseline
const BUILD_HEALTH_DROP_RATIO  = 0.5;    // alert when count < 50% of baseline
const BUILD_HEALTH_DROP_MIN    = 20;     // ...but only if the baseline is at least this
                                         // (tiny sources like Paramount ~6 alert on 0 only)
const BUILD_HEALTH_RENOTIFY_MS = 20 * 60 * 60 * 1000;  // repeat an unchanged alert at most ~daily

// Sources that must be non-empty every build. 'total' is the final feed size.
// Seasonal sources (sjz) and recurring expansions are deliberately left out.
const BUILD_HEALTH_SOURCES = ['rl', 'hz', 'yoshis', 'paramount', 'tm', 'sg', 'eb', 'eventim', 'dice',
  'kuumbwa', 'rancho', 'dunord', 'moes', 'guild', 'sweetwater', 'ashkenaz', 'ivyroom',   // VenueSites.js
  'total', 'edge'];
// Checked only when the caller reports them (undefined = not reported, so older
// callers and tests don't see a spurious 'disabled'). edge (v2.32) is the Worker
// feed push: 1 ok, 0 failed, null = FEED_PUSH_SECRET not set. The venues are not
// reported when VENUE_SITES_OFF turns them off (v2.105).
const BUILD_HEALTH_OPTIONAL = ['edge', 'kuumbwa', 'rancho', 'dunord', 'moes', 'guild', 'sweetwater', 'ashkenaz', 'ivyroom'];

function median_(xs) {
  var s = xs.slice().sort(function(a, b) { return a - b; });
  if (!s.length) return null;
  var m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// counts: {rl: 884, tm: null (source disabled), ...}
// history: previous runs, oldest first, each {counts:{...}}
// Returns [{source, kind: 'zero'|'drop'|'disabled', count, baseline}]
function evaluateBuildHealth_(counts, history) {
  var problems = [];
  BUILD_HEALTH_SOURCES.forEach(function(src) {
    var n = counts[src];
    var past = (history || [])
      .map(function(h) { return h.counts ? h.counts[src] : null; })
      .filter(function(v) { return typeof v === 'number'; });
    var baseline = median_(past);
    if (n === undefined && BUILD_HEALTH_OPTIONAL.indexOf(src) !== -1) return;
    if (n === null || n === undefined) {
      problems.push({ source: src, kind: 'disabled', count: null, baseline: baseline });
    } else if (n === 0) {
      problems.push({ source: src, kind: 'zero', count: 0, baseline: baseline });
    } else if (baseline !== null && baseline >= BUILD_HEALTH_DROP_MIN && n < baseline * BUILD_HEALTH_DROP_RATIO) {
      problems.push({ source: src, kind: 'drop', count: n, baseline: baseline });
    }
  });
  return problems;
}

function buildHealthSignature_(problems) {
  return problems.map(function(p) { return p.source + ':' + p.kind; }).sort().join('|');
}

// Decide whether to email: new/changed problem set, an unchanged one past the
// renotify window, or a recovery (problems cleared since the last alert).
function buildHealthDecision_(problems, state, nowMs) {
  var sig = buildHealthSignature_(problems);
  var lastSig = state.lastSig || '';
  if (sig && (sig !== lastSig || !state.lastSentAt || nowMs - state.lastSentAt > BUILD_HEALTH_RENOTIFY_MS)) return 'alert';
  if (!sig && lastSig) return 'recovered';
  return 'none';
}

function describeProblem_(p) {
  var base = p.baseline === null ? 'no history yet' : 'usual ~' + Math.round(p.baseline);
  if (p.source === 'edge') {
    return p.kind === 'disabled'
      ? 'edge: feed not pushed to the Cloudflare Worker (Script Property FEED_PUSH_SECRET not set); the app is loading from Apps Script'
      : 'edge: feed push to the Cloudflare Worker failed; the app falls back to Apps Script (slower) until a push succeeds';
  }
  if (p.kind === 'disabled') return p.source + ': skipped (API key missing from Script Properties?)';
  if (p.kind === 'zero')     return p.source + ': 0 events (' + base + ')';
  return p.source + ': ' + p.count + ' events, down from ' + base;
}

function loadBuildHealthState_() {
  try {
    var raw = PropertiesService.getScriptProperties().getProperty(BUILD_HEALTH_PROP);
    return raw ? JSON.parse(raw) : {};
  } catch (e) { Logger.log('buildHealth: unreadable state, starting fresh: ' + e); return {}; }
}

function saveBuildHealthState_(state) {
  PropertiesService.getScriptProperties().setProperty(BUILD_HEALTH_PROP, JSON.stringify(state));
}

// Script Property ALERT_EMAIL overrides the recipient; otherwise the account
// the build runs as (the trigger owner).
function buildHealthRecipient_() {
  var override = PropertiesService.getScriptProperties().getProperty('ALERT_EMAIL');
  if (override) return override.trim();
  try { return Session.getEffectiveUser().getEmail(); } catch (e) { return ''; }
}

function sendBuildHealthMail_(subject, body) {
  var to = buildHealthRecipient_();
  if (!to) { Logger.log('buildHealth: no recipient (set Script Property ALERT_EMAIL); would have sent: ' + subject); return false; }
  MailApp.sendEmail(to, subject, body);
  Logger.log('buildHealth: emailed ' + to + ': ' + subject);
  return true;
}

// Called at the end of buildBayShows with this run's counts.
// Never throws: a broken alert must not fail the build.
function checkBuildHealth_(counts, extraLines, skipHistory) {
  try {
    var state = loadBuildHealthState_();
    var history = state.history || [];
    var problems = evaluateBuildHealth_(counts, history);
    var decision = buildHealthDecision_(problems, state, Date.now());
    var countLine = BUILD_HEALTH_SOURCES.map(function(s) {
      return s + ':' + (counts[s] === null || counts[s] === undefined ? '-' : counts[s]);
    }).join(' ');
    Logger.log('buildHealth: ' + (problems.length ? problems.map(describeProblem_).join('; ') : 'all sources OK') +
               ' [' + decision + ']');

    if (decision === 'alert') {
      var subject = 'Bay Shows build: ' + problems.map(function(p) { return p.source + (p.kind === 'drop' ? ' down' : p.kind === 'zero' ? ' 0' : ' off'); }).join(', ');
      var body = 'The latest buildBayShows run looks unhealthy.\n\n' +
        problems.map(function(p) { return '  - ' + describeProblem_(p); }).join('\n') +
        '\n\nThis run: ' + countLine + '\n' +
        (extraLines && extraLines.length ? '\n' + extraLines.join('\n') + '\n' : '') +
        '\nYou will get one email per change in the problem list, a repeat at most daily while it persists, ' +
        'and an all-clear when it recovers.\nScript: https://script.google.com/home/projects/' + ScriptApp.getScriptId() + '/edit';
      if (sendBuildHealthMail_(subject, body)) state.lastSentAt = Date.now();
      state.lastSig = buildHealthSignature_(problems);
    } else if (decision === 'recovered') {
      if (sendBuildHealthMail_('Bay Shows build: all sources OK again', 'Every source returned events this run.\n\n' + countLine)) {
        state.lastSentAt = Date.now();
      }
      state.lastSig = '';
    }

    if (!skipHistory) history.push({ at: new Date().toISOString(), counts: counts });
    state.history = history.slice(-BUILD_HEALTH_HISTORY);
    saveBuildHealthState_(state);
  } catch (e) {
    Logger.log('buildHealth: check failed (build unaffected): ' + e);
  }
}

// Build aborted before it could parse anything: always email (subject to the
// same dedupe, so a stuck trigger doesn't spam).
function reportBuildAbort_(reason) {
  var counts = {};
  BUILD_HEALTH_SOURCES.forEach(function(s) { if (BUILD_HEALTH_OPTIONAL.indexOf(s) === -1) counts[s] = 0; });
  checkBuildHealth_(counts, ['Build ABORTED: ' + reason, 'The feed was not rewritten; the PWA is serving the previous build.'], true);
}

// ─── Manual helpers (run from the editor) ────────────────────────────────────

// Sends a test email. Run once after deploying to grant the mail scope and
// confirm delivery.
function testBuildHealthAlert() {
  var state = loadBuildHealthState_();
  var last = (state.history || []).slice(-1)[0];
  sendBuildHealthMail_('Bay Shows build: test alert',
    'Build health alerts are wired up.\n\nLast recorded run: ' +
    (last ? last.at + '\n' + JSON.stringify(last.counts) : '(none yet; run buildBayShows)'));
}

// Logs the stored history and last alert state.
function showBuildHealth() {
  Logger.log(JSON.stringify(loadBuildHealthState_(), null, 2));
}

// Forget history (e.g. after intentionally removing a source).
function resetBuildHealth() {
  PropertiesService.getScriptProperties().deleteProperty(BUILD_HEALTH_PROP);
  Logger.log('buildHealth: state cleared');
}

// Node (tests) only; Apps Script ignores this.
if (typeof module !== 'undefined') {
  module.exports = { evaluateBuildHealth_: evaluateBuildHealth_, buildHealthDecision_: buildHealthDecision_,
                     buildHealthSignature_: buildHealthSignature_, BUILD_HEALTH_SOURCES: BUILD_HEALTH_SOURCES };
}

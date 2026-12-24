// Loads the Apps Script sources (src/*.js) into a Node vm context with stubbed
// Apps Script services and a frozen clock, so parsers run exactly as deployed.
// Only pure functions are meant to be called: any service that does I/O throws.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = path.join(__dirname, '..', 'src');

function frozenDate(nowIso) {
  const NOW = new Date(nowIso).getTime();
  const RealDate = Date;
  class FrozenDate extends RealDate {
    constructor(...args) { if (args.length === 0) super(NOW); else super(...args); }
    static now() { return NOW; }
  }
  return FrozenDate;
}

// Utilities.formatDate(date, timeZone, pattern) for the SimpleDateFormat letters
// the sources use. It honors timeZone like the real one (the old stub returned
// UTC ISO whatever zone was asked for, which hid zone bugs).
function formatDate(d, tz, pattern) {
  const parts = {};
  new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short',
  }).formatToParts(new Date(+d)).forEach((p) => { parts[p.type] = p.value; });
  const map = { yyyy: parts.year, MM: parts.month, dd: parts.day, HH: parts.hour, mm: parts.minute, ss: parts.second, EEE: parts.weekday };
  return String(pattern).replace(/yyyy|MM|dd|HH|mm|ss|EEE/g, (k) => map[k]);
}

function noIo(name) {
  return new Proxy({}, { get(_, prop) { throw new Error(name + '.' + String(prop) + ' is not available in tests'); } });
}

// opts.now: ISO timestamp the script should see as "now" (use the fixture capture time).
function loadScript(opts = {}) {
  const logs = [];
  const props = Object.assign({}, opts.scriptProperties || {});
  const ctx = {
    console,
    Logger: { log: (m) => { logs.push(String(m)); } },
    PropertiesService: { getScriptProperties: () => ({
      getProperties: () => Object.assign({}, props),
      getProperty: (k) => (k in props ? props[k] : null),
      setProperty: (k, v) => { props[k] = String(v); },
      deleteProperty: (k) => { delete props[k]; },
    }) },
    Utilities: { formatDate, getUuid: () => '00000000-0000-0000-0000-000000000000' },
    UrlFetchApp: noIo('UrlFetchApp'), DriveApp: noIo('DriveApp'), SpreadsheetApp: noIo('SpreadsheetApp'),
    DocumentApp: noIo('DocumentApp'), MailApp: noIo('MailApp'), ScriptApp: noIo('ScriptApp'),
    Session: noIo('Session'), ContentService: noIo('ContentService'), CacheService: noIo('CacheService'),
    LockService: noIo('LockService'),
  };
  if (opts.now) ctx.Date = frozenDate(opts.now);
  vm.createContext(ctx);
  // Apps Script concatenates all files into one global scope, in push order.
  const files = fs.readdirSync(SRC).filter((f) => f.endsWith('.js')).sort();
  const code = files.map((f) => fs.readFileSync(path.join(SRC, f), 'utf8')).join('\n;\n');
  // Top-level const/let stay script-scoped in vm; expose what tests call.
  vm.runInContext(code + '\n;globalThis.__exports = { DICE_VENUES, PARAMOUNT_BASE, EB_ORGANIZERS, SG2G, TM_VENUES };', ctx, { filename: 'apps-script' });
  ctx.logs = logs;
  return ctx;
}

// Values from the vm context have their own Array/Object prototypes, which
// deepStrictEqual treats as different. Compare plain() copies instead.
function plain(x) { return JSON.parse(JSON.stringify(x)); }

module.exports = { loadScript, plain, formatDate };

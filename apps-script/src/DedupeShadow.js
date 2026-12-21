// ─── Shadow log: "same venue, same time, no shared names" (v2.40) ───────────────
// A candidate duplicate rule that is NOT applied. After each build this logs
// which pairs of listings it would have merged, so the rule can be judged on
// real data before anyone turns it on. Nothing is merged, hidden or renamed.
//
// A pair is logged when, among the shows the build actually kept (today or
// later, not cancelled, not community adds):
//   - both listings have the same date and the same dedupe venue key
//     (dedupeVenueKey: no leading "the", theater == theatre, aliases), and the
//     venue is not a placeholder (TBA, secret location ...);
//   - they share NO act name (pairs that share one are the live rule's business);
//   - their start times are at most DEDUPE_SHADOW_MAX_GAP_MINS apart, or one of
//     them has no time (logged with the gap left blank, so they can be filtered);
//   - mergeEvents would compare them at all: two listings from The List, or two
//     19hz one-offs, are never matched against each other, so they're skipped.
//
// The log is the Google Sheet bay_shows_dedupe_shadow in the Bay Shows folder,
// one row per pair. A pair is keyed by date|venue key|both event ids (ids are
// frozen in meta since v2.36, so the key holds across builds): a pair seen again
// only gets Last seen and Builds (days seen, since v2.62) updated. Rows are only ever appended, never
// reordered, and the build writes columns A-O only, so the Verdict and Notes
// columns (P, Q) are safe to fill in by hand.
// Since v2.65 the 19hz vs venue-source, exact-same-time slice is live in mergeEvents
// (dedupeFindSameTime19hz_), so those pairs are merged and no longer logged.
// Off with Script Property DEDUPE_SHADOW_OFF = 1. Never throws into the build.

var DEDUPE_SHADOW_SHEET_NAME = 'bay_shows_dedupe_shadow';
var DEDUPE_SHADOW_MAX_GAP_MINS = 90;
var DEDUPE_SHADOW_HEADERS = ['Key', 'First seen', 'Last seen', 'Builds', 'Show date', 'Venue', 'Gap (min)',
  'Source A', 'Time A', 'Listing A', 'Link A', 'Source B', 'Time B', 'Listing B', 'Link B', 'Verdict', 'Notes'];
var DEDUPE_SHADOW_AUTO_COLS = 15;   // A-O: written by the build. P-Q: by hand.
var DEDUPE_SHADOW_VERDICTS = ['same show', 'different', 'unsure'];

// Which mergeEvents stage a raw listing came through.
function dedupeShadowStage_(raw) {
  if (raw._recurring) return 'hzrec';
  if (raw._parsed || raw.title !== undefined) return 'hz';
  if (raw._listOrigin) return 'rl';
  return 'venue';
}

function dedupeShadowLabel_(raw, out) {
  var st = dedupeShadowStage_(raw);
  if (st === 'rl') return 'The List';
  if (st === 'hzrec') return '19hz weekly';
  if (st === 'hz') return '19hz';
  return String((out && out.s) || raw._source || 'venue');
}

function dedupeShadowListing_(raw, out) {
  if (raw.title !== undefined) return String(raw.title);
  var a = (out && out.a && out.a.join) ? out.a.filter(Boolean) : (raw.bands || []);
  return a.join(', ');
}

// Candidate pairs from one build. raws[i] is the merged listing and outs[i] its
// classified show (same index, as in buildBayShows). Pure.
function dedupeShadowPairs_(raws, outs, today) {
  var groups = {};
  for (var i = 0; i < raws.length; i++) {
    var raw = raws[i], out = outs[i];
    if (!raw || !out || out._cancelled || out.community || raw._source === 'community' || raw._communityId) continue;
    if (!out.d || out.d < today || !out.id) continue;
    var vk = dedupeInfo(raw).vk;
    if (!vk || DEDUPE_NO_VENUE[vk]) continue;
    var k = out.d + '|' + vk;
    (groups[k] = groups[k] || []).push(i);
  }
  var pairs = [];
  Object.keys(groups).sort().forEach(function(gk) {
    var idx = groups[gk];
    for (var x = 0; x < idx.length; x++) for (var y = x + 1; y < idx.length; y++) {
      var ra = raws[idx[x]], rb = raws[idx[y]], oa = outs[idx[x]], ob = outs[idx[y]];
      if (oa.id === ob.id) continue;
      var sa = dedupeShadowStage_(ra), sb = dedupeShadowStage_(rb);
      if (sa === sb && (sa === 'rl' || sa === 'hz')) continue;
      if (dedupePartsMatch(dedupeInfo(ra).parts, dedupeInfo(rb).parts)) continue;
      var ta = dedupeStartMins(ra), tb = dedupeStartMins(rb), gap = '';
      if (ta !== null && tb !== null) {
        gap = Math.abs(ta - tb); gap = Math.min(gap, 1440 - gap);
        if (gap > DEDUPE_SHADOW_MAX_GAP_MINS) continue;
      }
      // Stable order inside the pair: by id.
      var A = { raw: ra, out: oa }, B = { raw: rb, out: ob };
      if (oa.id > ob.id) { var t = A; A = B; B = t; }
      pairs.push({
        key: gk + '|' + A.out.id + '|' + B.out.id,
        date: A.out.d, venue: A.out.v || B.out.v || '', gap: gap,
        a: { src: dedupeShadowLabel_(A.raw, A.out), t: A.out.t || '', name: dedupeShadowListing_(A.raw, A.out), lk: A.out.lk || '' },
        b: { src: dedupeShadowLabel_(B.raw, B.out), t: B.out.t || '', name: dedupeShadowListing_(B.raw, B.out), lk: B.out.lk || '' },
      });
    }
  });
  return pairs;
}

// Folds this build's pairs into the sheet's existing rows (A-O values, header
// excluded). Returns {rows: updated existing rows, changed: [row indexes],
// appends: new rows}. Pure.
function dedupeShadowFold_(existing, pairs, stamp) {
  var rows = (existing || []).map(function(r) { return r.slice(0, DEDUPE_SHADOW_AUTO_COLS); });
  var at = {};
  rows.forEach(function(r, i) { if (r[0]) at[String(r[0])] = i; });
  var changed = [], appends = [], seen = {};
  pairs.forEach(function(p) {
    if (seen[p.key]) return;
    seen[p.key] = 1;
    if (at.hasOwnProperty(p.key)) {
      var r = rows[at[p.key]];
      // v2.62: counts days seen, not builds (several builds a day now).
      // Sheets may hand back Last seen as a Date; compare the Pacific day.
      var lastDay = Object.prototype.toString.call(r[2]) === '[object Date]' ? Utilities.formatDate(r[2], 'America/Los_Angeles', 'yyyy-MM-dd') : String(r[2] || '').slice(0, 10);
      if (lastDay !== String(stamp).slice(0, 10)) r[3] = (parseInt(r[3], 10) || 0) + 1;
      r[2] = stamp;
      changed.push(at[p.key]);
    } else {
      appends.push([p.key, stamp, stamp, 1, p.date, p.venue, p.gap,
        p.a.src, p.a.t, p.a.name, p.a.lk, p.b.src, p.b.t, p.b.name, p.b.lk]);
    }
  });
  return { rows: rows, changed: changed, appends: appends };
}

function dedupeShadowSheet_() {
  var folder = DriveApp.getFolderById(FOLDER_ID);
  var iter = folder.getFilesByName(DEDUPE_SHADOW_SHEET_NAME);
  if (iter.hasNext()) return SpreadsheetApp.openById(iter.next().getId()).getSheets()[0];
  var ss = SpreadsheetApp.create(DEDUPE_SHADOW_SHEET_NAME);
  var file = DriveApp.getFileById(ss.getId());
  folder.addFile(file);
  try { DriveApp.getRootFolder().removeFile(file); } catch (e) {}
  var sheet = ss.getSheets()[0];
  sheet.setName('Candidates');
  sheet.getRange(1, 1, 1, DEDUPE_SHADOW_HEADERS.length).setValues([DEDUPE_SHADOW_HEADERS]);
  styleHeader(sheet, DEDUPE_SHADOW_HEADERS.length);
  sheet.setFrozenRows(1);
  sheet.getRange(2, DEDUPE_SHADOW_AUTO_COLS + 1, 2000, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(DEDUPE_SHADOW_VERDICTS, true).setAllowInvalid(true).build());
  [60, 120, 120, 60, 90, 180, 70, 90, 70, 280, 160, 90, 70, 280, 160, 100, 220].forEach(function(w, i) { sheet.setColumnWidth(i + 1, w); });
  sheet.hideColumns(1);   // the key is for the build, not for reading
  return sheet;
}

// Called by buildBayShows after the feed is written.
function logDedupeShadowAfterBuild_(raws, outs, today, buildStartMs) {
  try {
    if (PropertiesService.getScriptProperties().getProperty('DEDUPE_SHADOW_OFF')) return null;
    var pairs = dedupeShadowPairs_(raws, outs, today);
    var sheet = dedupeShadowSheet_();
    var last = sheet.getLastRow();
    var existing = last > 1 ? sheet.getRange(2, 1, last - 1, DEDUPE_SHADOW_AUTO_COLS).getValues() : [];
    var stamp = Utilities.formatDate(new Date(buildStartMs), 'America/Los_Angeles', 'yyyy-MM-dd HH:mm');
    var f = dedupeShadowFold_(existing, pairs, stamp);
    if (f.changed.length) {
      // Only Last seen + Builds (C-D) change on existing rows: one block write.
      sheet.getRange(2, 3, f.rows.length, 2).setValues(f.rows.map(function(r) { return [r[2], r[3]]; }));
    }
    if (f.appends.length) sheet.getRange(last + 1, 1, f.appends.length, DEDUPE_SHADOW_AUTO_COLS).setValues(f.appends);
    Logger.log('dedupeShadow: ' + pairs.length + ' same-venue/same-time pairs with no shared names (' +
               f.appends.length + ' new, ' + f.changed.length + ' seen before); nothing merged');
    return pairs.length;   // v2.43: trended in the weekly source health email
  } catch (e) {
    Logger.log('dedupeShadow failed (build unaffected): ' + e);
    return null;
  }
}

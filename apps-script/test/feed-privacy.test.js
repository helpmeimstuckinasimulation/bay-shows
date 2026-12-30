'use strict';
// The feed is public (Worker /feed, /exec), so nobody's email address may be in
// it. Rows from the user changes sheet carry the sender's address; this runs an
// add, an edit and a cancellation through the build and looks at what comes out.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadScript, plain } = require('./harness');

const TODAY = '2026-12-22', EMAIL = /[^\s"@]+@[^\s"@]+/;
const COLS = ['type', 'event_id', 'd', 'v', 'a', 't', 'tStart', 'tEnd', 'g', 'p', 'age', 'lk', 'n', 'submittedBy', 'submittedAt', 'approved', 'rebuilt'];
const ADD = 'uc-add-2026-12-22-0a1b2c3d';

function build() {
  const ctx = loadScript({ now: '2026-12-22T20:00:00Z' });
  const row = o => COLS.map(c => ({ approved: 'TRUE', submittedAt: '2026-12-22T01:00:00Z', ...o }[c] || ''));
  const rows = [COLS,
    row({ type: 'add', event_id: ADD, d: '2026-12-30', v: 'Kilowatt', a: 'X, Y', submittedBy: 'adder@example.com' }),
    row({ type: 'edit', event_id: ADD, p: '10', submittedBy: 'editor@example.com' }),
    row({ type: 'cancel', event_id: ADD, submittedBy: 'canceller@example.com' })];
  const sheet = { getDataRange: () => ({ getValues: () => rows }), getParent: () => ({ getSpreadsheetTimeZone: () => 'America/Los_Angeles' }) };
  ctx.DriveApp = { getFolderById: () => ({ getFilesByName: () => ({ hasNext: () => true, next: () => ({ getId: () => 'id' }) }) }) };
  ctx.SpreadsheetApp = { openById: () => ({ getSheets: () => [sheet] }) };
  const ch = ctx.loadUserChanges(TODAY);
  const merged = ctx.mergeEvents([], [], TODAY, { events: {} }, [], ch.adds, null);
  const events = merged.map(ev => ctx.classifyEvent(ev, { events: {} }, {}, {}, {}, null));
  ctx.applyUserChanges(events, ch.edits, ch.cancels);
  return { ctx, ch, events };
}

test('no email address reaches the feed from an added, edited or cancelled show', () => {
  const { ctx, ch, events } = build();
  assert.match(JSON.stringify(ch.edits), EMAIL, 'the sheet rows do carry one');
  assert.equal(events.length, 1);
  const ev = plain(events[0]);
  assert.deepEqual([ev.id, ev.community, ev._edited, ev._cancelled, ev.p], [ADD, true, true, true, '10']);
  const legacy = { _meta: { built_at: 'x' }, taxonomy: {}, regions: [], venueAliases: {}, events };
  assert.doesNotMatch(JSON.stringify(legacy), EMAIL);
  assert.doesNotMatch(JSON.stringify(ctx.buildFeedV2_(legacy)), EMAIL);
});

test('the app reads no sender from the feed', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
  assert.doesNotMatch(html, /submittedBy|_editedBy|_cancelledBy/);
});

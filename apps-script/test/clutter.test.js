'use strict';
// Decluttering (PWA v19.46 CLUTTER block + CardMore, Apps Script v2.61
// venueNameWithoutAddress_). Cases from the 2026-12-20 feed at 390 px.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadScript, plain } = require('./harness');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const block = name => {
  const m = html.match(new RegExp(`// ${name}_BEGIN[\\s\\S]*?// ${name}_END`));
  assert.ok(m, `index.html is missing the ${name}_BEGIN/END block`);
  return m[0];
};
const ctx = {};
vm.createContext(ctx);
ctx.SUBGENRES_BY_TOP = { Metal: ['Black/Death Metal', 'Doom/Sludge'], 'Punk/HC': ['Hardcore'], Electronic: ['House', 'Techno'] };
vm.runInContext(block('CLUTTER') + '\n;globalThis.__c = { sgRepeatsGenre, headerChips, genreChips };', ctx);
const C = ctx.__c;

test('a subgenre chip that only repeats the genre is dropped', () => {
  assert.equal(C.sgRepeatsGenre('Folk', ['Folk / Americana']), true);
  assert.equal(C.sgRepeatsGenre('Punk', ['Punk / HC']), true);
  assert.equal(C.sgRepeatsGenre('Hip-Hop', ['Hip-Hop / R&B']), true);
  assert.equal(C.sgRepeatsGenre('Indie, Alt', ['Indie / Alt']), true);
  assert.equal(C.sgRepeatsGenre('Hardcore', ['Punk / HC']), false, 'adds something');
  assert.equal(C.sgRepeatsGenre('Punk, Hardcore', ['Punk / HC']), false, 'one new part keeps it');
  assert.equal(C.sgRepeatsGenre('Disco/Funk', ['Electronic']), false);
  assert.equal(C.sgRepeatsGenre('Folk', []), false);
  assert.equal(C.sgRepeatsGenre('', ['Folk / Americana']), false);
});

test('header: Mine only with something in it, clear filters only when filtering', () => {
  const base = { signedIn: true, myChangeCount: 0, myChangesView: false, secondaryCount: 0, headerRegion: 'all' };
  assert.deepEqual(plain(C.headerChips(base)), { mine: false, clear: false });
  assert.equal(C.headerChips({ ...base, myChangeCount: 1 }).mine, true);
  assert.equal(C.headerChips({ ...base, myChangeCount: 1, signedIn: false }).mine, false);
  assert.equal(C.headerChips({ ...base, myChangesView: true }).mine, true, 'open view keeps its button');
  assert.equal(C.headerChips({ ...base, secondaryCount: 2 }).clear, true);
  assert.equal(C.headerChips({ ...base, headerRegion: 'SF' }).clear, true);
});

test('cards: tickets, ☆ and ⋯ only; the rest is in the ⋯ sheet', () => {
  const card = html.slice(html.indexOf('function EventCard('), html.indexOf('// ── Follow / not following'));
  assert.ok(card.includes('React.createElement(CardMore, { event, opener: moreRef'));
  for (const gone of ['React.createElement(CalButton', 'React.createElement(ShareButton', '"map ↗"', 'S.hideBtn', '"mark DJ"']) assert.ok(!card.includes(gone), gone);
  assert.ok(card.includes("hasTicket && React.createElement(\"button\", { style: S.ticketBtn(true)"), '🎫 only when set');
  assert.ok(card.includes('...holdProps'), 'long press on the card');
  const more = html.slice(html.indexOf('function CardMore('), html.indexOf('function useCardHold('));
  for (const row of ['📍  Map', '📅  Add to calendar', '📅  Google Calendar', '"Share"', 'I have tickets', '✕  Hide this show', '✎  Edit this show', 'Mark as a DJ / club night']) assert.ok(more.includes(row), row);
  assert.ok(!/React\.createElement\(CalButton|function CalButton|function ShareButton/.test(html), 'old buttons removed');
  assert.ok(!html.includes('}, "A–Z"),'), 'A–Z moved out of the header');
  assert.ok(html.includes('Browse all artists and venues'), 'still reachable from ♥ Following');
});

test('artist and venue pages offer "Edit this show" when signed in, as the list does', () => {
  for (const [from, to] of [['function ArtistPanel(', '// COBILL_BEGIN'], ['function VenuePanel(', '// ── More Filters Panel']]) {
    const page = html.slice(html.indexOf(from), html.indexOf(to));
    assert.match(page, /createElement\(CardMore, \{[^}]*\bonEdit\b/, from);
  }
  assert.equal(html.split('onEdit: driveUser ? setEditingEvent : null').length - 1, 2, 'both pages get it from the app');
});

test('build: "Name, street address" venues are listed by name', () => {
  const s = loadScript({ now: '2026-12-20T12:00:00Z' });
  const cases = {
    'Deluxe, 1511 Haight Street': 'Deluxe',
    "Feinstein's at the Nikko, 222 Mason Street": "Feinstein's at the Nikko",
    'Koret Auditorium, Main Library, 100 Larken St.': 'Koret Auditorium, Main Library',
    'Spire, 825 Athens': 'Spire',
    '125 Quint St': null,
    'Multiple Venues on 11th St': null,
    "Bimbo's 365 Club": null,
    'The Chapel': null,
    'Ab, 12 Main St': null,
  };
  for (const [v, want] of Object.entries(cases)) assert.equal(s.venueNameWithoutAddress_(v), want, v);

  const ev = [
    { v: 'Deluxe, 1511 Haight Street', addr: '1511 Haight St, San Francisco, CA 94117' },
    { v: 'Odd Fellows Hall, 342 Georgia Street', addr: '342 Georgia St, Vallejo, CA 94590' },
    { v: 'Odd Fellows Hall', addr: '1 Other St, Somewhere, CA' },
    { v: 'Castro', addr: 'x' },
  ];
  const reg = { 'castro theatre': { display: 'Castro Theatre' } };
  const al = plain(s.applyCanonicalVenueNames_(ev, reg));
  assert.equal(ev[0].v, 'Deluxe');
  assert.equal(ev[0].addr, '1511 Haight St, San Francisco, CA 94117', 'address stays on the show');
  assert.equal(ev[1].v, 'Odd Fellows Hall, 342 Georgia Street', 'a different place already has that name');
  assert.equal(ev[3].v, 'Castro Theatre', 'registry Display Name still wins');
  assert.equal(al['Deluxe, 1511 Haight Street'], 'Deluxe');
});

const B = (key, label, color) => ({ key, label, color });
const metal = B('Metal', 'Metal', '#a00'), punk = B('Punk/HC', 'Punk / HC', '#0a0'), elec = B('Electronic', 'Electronic', '#00a');
const labels = x => plain(x).map(c => c.label);

test('subgenres replace their genre chip', () => {
  assert.deepEqual(labels(C.genreChips([metal], ['Black/Death Metal'])), ['Black/Death Metal']);
  assert.equal(C.genreChips([metal], ['Black/Death Metal'])[0].color, '#a00', 'takes the genre colour');
  assert.deepEqual(labels(C.genreChips([metal], ['Black/Death Metal', 'Doom/Sludge'])), ['Black/Death Metal', 'Doom/Sludge']);
  assert.deepEqual(labels(C.genreChips([metal], null)), ['Metal'], 'no subgenre keeps the genre');
  assert.deepEqual(labels(C.genreChips([B('Folk/Americana', 'Folk / Americana', '#ccc')], ['Folk'])), ['Folk / Americana'], 'a repeat counts as none');
});

test('a second genre with no subgenre of its own keeps its chip', () => {
  assert.deepEqual(labels(C.genreChips([metal, punk], ['Black/Death Metal'])), ['Punk / HC', 'Black/Death Metal']);
  assert.deepEqual(labels(C.genreChips([metal, punk], ['Black/Death Metal', 'Hardcore'])), ['Black/Death Metal', 'Hardcore']);
});

test('raw tags go to the first genre; cap adds +N; duplicates once', () => {
  const r = C.genreChips([elec], ['club music', 'breaks', 'baile funk', 'house', 'House'], 3);
  assert.deepEqual(labels(r), ['club music', 'breaks', 'baile funk', '+1']);
  assert.deepEqual(labels(C.genreChips([elec], ['club music', 'breaks', 'baile funk', 'house'], 0)), ['club music', 'breaks', 'baile funk', 'house']);
  assert.deepEqual(labels(C.genreChips([], ['house'])), ['house']);
  assert.deepEqual(labels(C.genreChips([], null)), []);
});

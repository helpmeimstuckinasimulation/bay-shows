// ─── Sold-out and price changes (v2.39) ────────────────────────────────────────
// Which sources say a show is sold out (checked 2026-12-07):
//   - The List (foopee): "(sold out)" in the listing text. Biggest source by far.
//   - DICE, Eventbrite (is_sold_out), Eventim, Yoshi's (/sold-out/ links): a flag.
//   - 19hz: only when the title says so.
//   - Ticketmaster Discovery: no sold-out signal (dates.status is onsale/offsale/
//     cancelled/postponed/rescheduled; "offsale" also means "not on sale yet").
//   - SeatGeek: a resale market; it never sells out.
// Prices: The List, TM (priceRanges min, when present), DICE, Eventbrite, 19hz.
// SeatGeek's price is the resale floor, which moves daily, so it is not tracked.
//
// Before v2.39 classifyEvent wrote so:false for every show, and a copy dropped
// as a duplicate took its sold-out flag with it. Now mergeEvents passes a copy's
// flag on to the listing it keeps (_soCopy), and classifyEvent reads it.
//
// Changes are tracked per show in its meta entry (bay_shows_meta), key `tk`:
//   {so: 0|1, n: builds in a row without a flag, sot: ISO sold out at,
//    ra: ISO available again at, p: number, ps: price text, src: source,
//    pp: previous price text, pt: ISO price changed at}
// A show's first sighting only records its state: nothing it already was counts
// as a change. Sold out → available needs TICKET_CLEAR_AFTER builds in a row
// without the flag, so one source missing a build doesn't flap it. A price change
// is only compared within one source (TM's fee-inclusive "$36.05" vs The List's
// "$30" is not a change), and needs a difference of at least $1.
//
// Feed fields (only when set): so (bool, always sent), sot, ra, pp + pt.

var TICKET_SOLD_OUT_RE = /\bsold[\s-]*out\b/i;
var TICKET_PRICE_SKIP_SOURCES = { seatgeek: 1 };
var TICKET_CLEAR_AFTER = 2;

// Sold-out flag on a raw (pre-classify) listing.
function ticketRawSoldOut_(ev) {
  if (!ev) return false;
  if (ev.so === true || ev._soCopy) return true;
  if (ev._source === 'community' || ev._communityId) return false;
  var text = ev.title !== undefined ? ev.title : ev.meta;
  return TICKET_SOLD_OUT_RE.test(String(text || ''));
}

// Lowest number in a price text ("$20-$25" → 20, "$50/$60" → 50, "free" → 0), or null.
function ticketPriceNum_(p) {
  if (p === 0 || p === '0') return 0;
  var s = String(p == null ? '' : p);
  if (/\bfree\b/i.test(s)) return 0;
  var m = s.match(/(\d+(?:\.\d+)?)/);
  return m ? parseFloat(m[1]) : null;
}

// Updates meta entry `m` from classified show `out` and writes the feed fields
// onto `out`. Pure apart from those two objects.
function ticketTrack_(out, m, nowIso) {
  if (!out || !m || out.rec || out.community) return out;
  var so = !!out.so, pn = ticketPriceNum_(out.p), src = out.s || '';
  var priceOk = pn !== null && !TICKET_PRICE_SKIP_SOURCES[src];
  var tk = m.tk;
  if (!tk || typeof tk !== 'object') {
    tk = m.tk = { so: so ? 1 : 0 };
    if (priceOk) { tk.p = pn; tk.ps = String(out.p); tk.src = src; }
  } else {
    if (so) {
      tk.n = 0;
      if (!tk.so) { tk.so = 1; tk.sot = nowIso; delete tk.ra; }
    } else if (tk.so) {
      tk.n = (tk.n || 0) + 1;
      if (tk.n >= TICKET_CLEAR_AFTER) { tk.so = 0; tk.n = 0; tk.ra = nowIso; delete tk.sot; }
    }
    if (priceOk) {
      if (typeof tk.p !== 'number' || tk.src !== src) { tk.p = pn; tk.ps = String(out.p); tk.src = src; }
      else if (Math.abs(pn - tk.p) >= 1) { tk.pp = tk.ps; tk.pt = nowIso; tk.p = pn; tk.ps = String(out.p); }
      else tk.ps = String(out.p);
    }
  }
  out.so = !!tk.so;
  if (tk.sot) out.sot = tk.sot;
  if (tk.ra) out.ra = tk.ra;
  if (tk.pt && tk.pp) { out.pp = tk.pp; out.pt = tk.pt; }
  return out;
}

// What changed for show `e` after `sinceMs` (null = any recorded change), for the digest.
function ticketChangesSince_(e, sinceMs) {
  var out = [];
  var after = function(iso) { var t = Date.parse(iso || ''); return isFinite(t) && (sinceMs === null || t > sinceMs); };
  if (e.so && after(e.sot)) out.push({ k: 'so' });
  if (!e.so && after(e.ra)) out.push({ k: 'ra' });
  if (e.pp && after(e.pt)) {
    var a = ticketPriceNum_(e.pp), b = ticketPriceNum_(e.p);
    out.push({ k: 'price', from: e.pp, to: e.p, up: a !== null && b !== null ? b > a : null });
  }
  return out;
}

function ticketChangeText_(c) {
  var $ = function(p) { return /^\d/.test(String(p)) ? '$' + p : String(p); };
  if (c.k === 'so') return 'Sold out';
  if (c.k === 'ra') return 'Tickets available again';
  return 'Price ' + (c.up === true ? 'up' : c.up === false ? 'down' : 'changed') + ': ' + $(c.from) + ' → ' + $(c.to);
}

// ─── Yoshi's (v2.41) ────────────────────────────────────────────────────────────
// Source: the calendar page (YOSHIS_URL), one <li class="event-indv"> per show or
// per run, dated "Mon 12.7" or "Tue 12.8 <br/>to<br/> Wed 12.9".
//
// v2.41 fixes:
//   - Runs were listed one day early and lost their last night. The range was
//     filled with new Date('2026-12-08') (UTC midnight) read back with local
//     getters, which in Pacific time is Dec 7. Date math is now done on UTC
//     fields only, so it no longer depends on the script's time zone.
//   - A run's real nights and show times come from its detail page (one fetch
//     per run, in parallel): a residency like "Fri 1.15 to Sun 2.7" plays 12
//     weekend nights, not every day and not just its first and last. Two sets a
//     night become one listing at the first set's time, sold out only when every
//     set is. When a detail page can't be read, the run falls back to every day
//     of the range (at most YOSHIS_MAX_FILL_DAYS days, else the first night only).
//   - Sold out came from the run's calendar link, which says sold out when the
//     first set is (Con Funk Shun's late sets still had tickets). Now per night.
//   - "Artist: Show Name" titles kept the show name as the act ("The Legacy
//     Lives" for Sergio Mendes Band). Now the part before the colon is the act,
//     unless it is a "... presents:" prefix.
//   - Add-ons sold without a show ticket ("... (SHOW TICKET NOT INCLUDED)") are
//     skipped: they are not shows.

var YOSHIS_BASE = 'https://yoshis.com';
var YOSHIS_MAX_FILL_DAYS = 7;
var YOSHIS_MAX_DETAIL_FETCHES = 30;
var YOSHIS_MONTHS = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7,
  august: 8, september: 9, october: 10, november: 11, december: 12 };

// 'YYYY-MM-DD' plus n days, on UTC fields (time zone independent).
function yoshisAddDays_(iso, n) {
  var d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10) + n));
  return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
}

// Every day from a to b inclusive ('YYYY-MM-DD'), or null if b < a or the span
// is longer than maxDays.
function yoshisFillRange_(a, b, maxDays) {
  if (b < a) return null;
  var out = [a];
  while (out[out.length - 1] < b) {
    if (out.length >= maxDays) return null;
    out.push(yoshisAddDays_(out[out.length - 1], 1));
  }
  return out;
}

// "M.D" on the calendar has no year: a month more than one month back is next
// year's (so in December, January-October dates are next year).
function yoshisYear_(month, curYear, curMonth) {
  if (month < curMonth - 1) return curYear + 1;
  if (curMonth >= 11 && month <= 2) return curYear + 1;
  return curYear;
}

// "Artist: Show Name" → Artist; "Series Presents: Artist" → Artist.
function yoshisActText_(rawTitle) {
  var i = rawTitle.indexOf(':');
  if (i <= 0) return rawTitle;
  var before = rawTitle.substring(0, i).trim(), after = rawTitle.substring(i + 1).trim();
  if (!after) return before;
  if (!before || /\bpresents?$/i.test(before)) return after;
  return before;
}

function yoshisBands_(rawTitle) {
  var bands = yoshisActText_(rawTitle).split(/,\s*|\s+(?:w\/|feat\.?|ft\.?|with|and|\+)\s+/i)
    .map(function(b) { return b.trim(); }).filter(function(b) { return b.length > 0; });
  // "DJ Quik with band" (v2.74): the band isn't an act of its own.
  bands = bands.filter(function(b, i) { return !i || !isBareRole_(b); });
  if (!bands.length) bands = [rawTitle];
  return bands.map(function(b) {
    return b.replace(/\w\S*/g, function(w) { return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(); });
  });
}

// Calendar page → raw events. A run gets one event per day of its range (the
// fallback) and every one of them carries _yoshisRun (the detail page URL) so
// expandYoshisRuns_ can replace them with the real nights.
function parseYoshis(html) {
  var events = [];
  if (!html) return events;
  var today = new Date(), curYear = today.getFullYear(), curMonth = today.getMonth() + 1;
  var chunks = html.split(/<li[\s>]/i);
  for (var i = 1; i < chunks.length; i++) {
    var chunk = chunks[i].split('</li>')[0];
    var strongM = chunk.match(/<strong[^>]*>([\s\S]*?)<\/strong>/i);
    if (!strongM) continue;
    var dateText = strongM[1].replace(/<[^>]+>/g, ' ');
    var mdMatches = dateText.match(/\d{1,2}\.\d{1,2}/g);
    if (!mdMatches || !mdMatches.length) continue;
    var ends = [];
    for (var di = 0; di < mdMatches.length && ends.length < 2; di++) {
      var parts = mdMatches[di].split('.');
      var month = parseInt(parts[0], 10), day = parseInt(parts[1], 10);
      if (month < 1 || month > 12 || day < 1 || day > 31) continue;
      ends.push(yoshisYear_(month, curYear, curMonth) + '-' + pad2(month) + '-' + pad2(day));
    }
    if (!ends.length) continue;
    var isRun = ends.length === 2 && ends[1] !== ends[0];
    if (isRun && ends[1] < ends[0]) ends[1] = (+ends[1].slice(0, 4) + 1) + ends[1].slice(4);
    var dates = isRun ? (yoshisFillRange_(ends[0], ends[1], YOSHIS_MAX_FILL_DAYS) || [ends[0]]) : [ends[0]];

    var linkM = chunk.match(/href=["'](?:https:\/\/yoshis\.com)?(\/events\/(?:buy-tickets|sold-out)\/([^"']+)\/detail)["'][^>]*>\s*<img/i);
    if (!linkM) continue;
    var detailPath = linkM[1], isSoldOut = /\/sold-out\//.test(detailPath);
    var titleM = chunk.match(/<h3[^>]*>\s*<a[^>]*href=["'][^"']+["'][^>]*>([\s\S]*?)<\/a>\s*<\/h3>/i);
    if (!titleM) continue;
    var rawTitle = stripHtml(titleM[1]).trim();
    if (!rawTitle || rawTitle.length < 2) continue;
    if (/\bticket\s+not\s+included\b/i.test(rawTitle)) continue;
    var ticketM = chunk.match(/href=["'](https:\/\/(?:www\.etix\.com|tickets\.yoshis\.com)[^"']+)["']/i);
    var ticketUrl = ticketM ? ticketM[1] : (YOSHIS_BASE + detailPath);
    var beforeImg = chunk.substring(0, chunk.search(/href=["'](?:https:\/\/yoshis\.com)?\/events\/(?:buy-tickets|sold-out)/i));
    var timeM = beforeImg.match(/\b(\d{1,2}(?::\d{2})?\s*(?:AM|PM))\b/i);
    var timeStr = timeM ? timeM[1].toLowerCase().replace(/\s+/g, '') : '';
    var priceM = chunk.match(/(\$[\d,]+(?:\s*[-–]\s*\$[\d,]+)?|\bFREE\b|\bSold\s+Out\b)/i);
    var priceStr = isSoldOut ? 'Sold Out' : (priceM ? priceM[1] : '');
    var bands = yoshisBands_(rawTitle);
    var meta = [timeStr, priceStr].filter(Boolean).join(' · ');
    for (var dj = 0; dj < dates.length; dj++) {
      var ev = { date: dates[dj], venue: "Yoshi's",
        maps_url: 'https://maps.google.com/?q=510+Embarcadero+West+Oakland+CA', _city: 'Oakland',
        meta: meta, bands: bands, lk: ticketUrl, _source: 'yoshis' };
      if (isRun) ev._yoshisRun = YOSHIS_BASE + detailPath;
      events.push(ev);
    }
  }
  Logger.log('parseYoshis: ' + events.length + ' events');
  return events;
}

// Detail page → one entry per night: { date, time, so, price, lk }. A night with
// two sets keeps the first set's time and price; it is sold out only when every
// set is, and links to the first set that still has tickets. Pure.
function parseYoshisDetail(html) {
  if (!html) return [];
  var nights = {}, order = [];
  var rows = String(html).split(/<li\s+class=["']event-indv["']/i);
  for (var i = 1; i < rows.length; i++) {
    var row = rows[i].split(/<\/li>/i)[0];
    var dM = stripHtml((row.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i) || [])[1] || '')
      .match(/([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})/);
    if (!dM) continue;
    var mon = YOSHIS_MONTHS[dM[1].toLowerCase()];
    if (!mon) continue;
    var date = dM[3] + '-' + pad2(mon) + '-' + pad2(parseInt(dM[2], 10));
    var top = stripHtml((row.match(/class=["']topline["'][^>]*>([\s\S]*?)<\/p>/i) || [])[1] || '');
    var tM = top.match(/show:\s*(\d{1,2}(?::\d{2})?\s*[ap]m)/i) || top.match(/(\d{1,2}(?::\d{2})?\s*[ap]m)/i);
    var time = tM ? tM[1].toLowerCase().replace(/\s+/g, '') : '';
    var aM = row.match(/<a\s[^>]*>[\s\S]*?<\/a>/i), a = aM ? aM[0] : '';
    var hrefM = a.match(/href=["']([^"']+)["']/i);
    var so = /\bsold[\s-]*out\b/i.test(stripHtml(a)) || /aria-label=["']sold\s*out\b/i.test(a);
    var price = stripHtml((row.match(/class=["']price["'][^>]*>([\s\S]*?)<\/p>/i) || [])[1] || '');
    var set = { time: time, so: so, price: price, lk: hrefM ? hrefM[1] : '' };
    if (!nights[date]) { nights[date] = []; order.push(date); }
    nights[date].push(set);
  }
  return order.map(function(date) {
    var sets = nights[date], first = sets[0];
    var open = sets.filter(function(s) { return !s.so; });
    return { date: date, time: first.time, so: open.length === 0, price: first.price,
      lk: (open[0] || first).lk };
  });
}

// Replaces each run's fallback events with one event per real night from its
// detail page. detailHtmlByUrl: { url: html }. A run whose page is missing or
// yields no nights keeps its fallback events. Pure.
function expandYoshisRuns_(events, detailHtmlByUrl) {
  var out = [], done = {};
  for (var i = 0; i < events.length; i++) {
    var ev = events[i], url = ev._yoshisRun;
    if (!url) { out.push(ev); continue; }
    if (done[url] === 'fallback') { out.push(ev); continue; }
    if (done[url]) continue;
    var nights = parseYoshisDetail(detailHtmlByUrl && detailHtmlByUrl[url]);
    if (!nights.length) { done[url] = 'fallback'; out.push(ev); continue; }
    done[url] = 'expanded';
    nights.forEach(function(n) {
      var price = n.so ? 'Sold Out' : n.price;
      var copy = {};
      for (var k in ev) if (Object.prototype.hasOwnProperty.call(ev, k)) copy[k] = ev[k];
      copy.date = n.date;
      copy.meta = [n.time, price].filter(Boolean).join(' · ');
      copy.so = n.so;
      if (n.lk) copy.lk = n.lk;
      out.push(copy);
    });
  }
  return out;
}

// Fetches the detail page of every run on the calendar (in parallel) and
// expands the runs. Never throws: on any failure the runs keep their fallback.
function fetchYoshisRuns_(events) {
  var urls = [], seen = {};
  events.forEach(function(ev) {
    if (ev._yoshisRun && !seen[ev._yoshisRun]) { seen[ev._yoshisRun] = 1; urls.push(ev._yoshisRun); }
  });
  urls = urls.slice(0, YOSHIS_MAX_DETAIL_FETCHES);
  if (!urls.length) return events;
  var htmlByUrl = {}, ok = 0;
  try {
    var resps = UrlFetchApp.fetchAll(urls.map(function(u) {
      return { url: u, muteHttpExceptions: true, followRedirects: true, headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } };
    }));
    resps.forEach(function(r, i) {
      if (r.getResponseCode() === 200) { htmlByUrl[urls[i]] = r.getContentText(); ok++; }
      else Logger.log('fetchYoshisRuns HTTP ' + r.getResponseCode() + ' ' + urls[i]);
    });
  } catch (e) {
    Logger.log('fetchYoshisRuns error: ' + e);
  }
  var out = expandYoshisRuns_(events, htmlByUrl);
  Logger.log('fetchYoshisRuns: ' + ok + '/' + urls.length + ' run pages, ' + events.length + ' → ' + out.length + ' events');
  return out;
}

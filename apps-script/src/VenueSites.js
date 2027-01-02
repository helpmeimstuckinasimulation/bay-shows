// ─── Venues read from their own sites (v2.105 to v2.107) ──────────────────────
// Rooms The List and 19hz cover only in part, and that no ticket seller we already
// use lists. Each one has a page or a calendar API that answers an ordinary request:
//
//   kuumbwa            The Events Calendar (WordPress), month pages: the schema.org
//                      list each one carries. Not its JSON API: to Apps Script the
//                      site drops ?per_page and ?page and gives the first 10 events.
//   rancho             The Events Calendar's JSON at /wp-json/tribe/...
//   ashkenaz, ivyroom  VenuePilot, the ticket seller whose calendar fills the pages at
//                      ashkenaz.com/full-calendar and ivyroom.com/shows. The same
//                      request that calendar makes, with the account number the page
//                      gives (accountIds in its source). Undocumented, so it can
//                      change; VenuePilot's documented API needs a key.
//   dunord             cafedunord.com/shows, one card per show, both rooms
//   moes               moesalley.com, TicketWeb's WordPress plugin, 20 a page
//   guild              guildtheatre.com/calendar (Opendate on Webflow)
//   sweetwater         sweetwatermusichall.org/events (Rockhouse Partners plugin)
//
// The parsers are pure and give raw events like the other venue sources, so merging,
// dedupe and ids work as they do for those. Every venue has its own count in the
// health checks (Health.js, WeeklyHealth.js): a redesign that breaks one parser
// shows up as 0 for that venue, and the others carry on.
//
// The Freight (Berkeley) is not here: its site answers scripts with a bot check.
//
// Script Property VENUE_SITES_OFF: "1" turns all of them off, or a list of keys
// ("moes,guild") turns those off. An off venue is not reported to the health checks.

var VENUE_SITES_UA = 'Mozilla/5.0 (compatible; ShowListings/1.0)';
var VENUE_SITES_MAX_PAGES = 8;
var VENUE_SITES_PAGE_WAIT_MS = 10000;   // Moe's and Kuumbwa ask for 10 s between requests

var VENUE_SITES = [
  { key: 'kuumbwa', venue: 'Kuumbwa Jazz Center', city: 'Santa Cruz', host: 'kuumbwajazz.org',
    maps: 'https://maps.google.com/?q=320+Cedar+St+Santa+Cruz+CA+95060',
    url: function(today) { return 'https://www.kuumbwajazz.org/calendar/month/' + today.substring(0, 7) + '/'; },
    parse: parseTribeMonth_, next: tribeNextMonth_ },
  { key: 'rancho', venue: 'Rancho Nicasio', city: 'Nicasio', host: 'ranchonicasio.com',
    maps: 'https://maps.google.com/?q=1+Old+Rancheria+Rd+Nicasio+CA+94946',
    url: 'https://ranchonicasio.com/wp-json/tribe/events/v1/events?per_page=50',
    parse: parseTribeEvents_, next: tribeNextPage_ },
  { key: 'dunord', venue: 'Cafe Du Nord', city: 'San Francisco', host: 'cafedunord.com',
    maps: 'https://maps.google.com/?q=2174+Market+St+San+Francisco+CA+94114',
    url: 'https://cafedunord.com/shows',
    parse: parseDuNord_ },
  { key: 'moes', venue: "Moe's Alley", city: 'Santa Cruz', host: 'moesalley.com',
    maps: 'https://maps.google.com/?q=1535+Commercial+Way+Santa+Cruz+CA+95065',
    url: 'https://moesalley.com/',
    parse: parseMoes_, next: moesNextPage_ },
  { key: 'guild', venue: 'Guild Theater', city: 'Menlo Park', host: 'guildtheatre.com',
    maps: 'https://maps.google.com/?q=949+El+Camino+Real+Menlo+Park+CA+94025',
    url: 'https://www.guildtheatre.com/calendar',
    parse: parseGuild_ },
  { key: 'sweetwater', venue: 'Sweetwater Music Hall', city: 'Mill Valley', host: 'sweetwatermusichall.org',
    maps: 'https://maps.google.com/?q=19+Corte+Madera+Ave+Mill+Valley+CA+94941',
    url: 'https://sweetwatermusichall.org/events/',
    parse: parseSweetwater_ },
  { key: 'ashkenaz', venue: 'Ashkenaz', city: 'Berkeley', host: 'ashkenaz.com',
    maps: 'https://maps.google.com/?q=1317+San+Pablo+Ave+Berkeley+CA+94702',
    url: 'https://www.venuepilot.co/graphql', post: function(today) { return venuePilotQuery_(1228, today); },
    page: 'https://www.ashkenaz.com/full-calendar', parse: parseVenuePilot_ },
  { key: 'ivyroom', venue: 'Ivy Room', city: 'Albany', host: 'ivyroom.com',
    maps: 'https://maps.google.com/?q=858+San+Pablo+Ave+Albany+CA+94706',
    url: 'https://www.venuepilot.co/graphql', post: function(today) { return venuePilotQuery_(992, today); },
    page: 'https://www.ivyroom.com/shows', parse: parseVenuePilot_ },
];

// ── Titles → acts ────────────────────────────────────────────────────────────

// Listings on a venue's calendar that are not shows.
var VENUE_SITE_NOT_SHOW_RE_ = /\bmaster ?class\b|\bawards\b|\btasting\b|\bworkshops?\b|\blectures?\b|\blearning in\b|^private (?:party|event)\b|^taste\b.*\bmonday\b/i;

// Names arrive escaped once or twice ("&amp;#8211;").
function siteText_(s) { return stripHtml(decodeHtml(String(s || ''))).replace(/\s+/g, ' ').trim(); }

// One act's name without what the venue adds to it: "Petty Theft – San Francisco
// Tribute to Tom Petty", "STRANGE DAZE- Rancho Debut!", "Sue Foley: One Guitar
// Woman", "JACKIE GREENE WEEKEND". A hyphen only counts next to a space
// (Luke Winslow-King).
function siteActName_(s) {
  var a = String(s).trim(), full = a;
  a = a.replace(/^(?:an evening with|a night with)\s+/i, '');
  a = a.replace(/[-–—]\s*(?:the\s+)?music of\b.*$/i, '');
  a = a.replace(/(\S)(?:\s+[-–—]|[–—]|-\s).*$/, '$1');
  a = a.replace(/^([^:]{2,}):\s.*$/, '$1');
  a = a.replace(/\s+\d+(?:st|nd|rd|th)?[\s-]+(?:year\s+)?anniversary\b.*$/i, '');
  a = a.replace(/\s+conducted by\s.*$/i, '');
  a = a.replace(/^(\S+\s+\S.*?)\s+from\s+(?:the\s+)?[A-Z].*$/, '$1');   // "... from Little Feat", not "Escape From ..."
  a = a.replace(/\s+weekend$/i, '').replace(/\s+20\d\d$/, '');
  a = a.replace(/\s+(?:january|february|march|april|may|june|july|august|september|october|november|december)$/i,
    function(m) { return /\bsessions?$/i.test(a.slice(0, -m.length)) ? '' : m; });   // "Marin Bluegrass Sessions June"
  a = a.replace(/[\s,;:–—-]+$/, '').replace(/^the\s/, 'The ').trim();
  return a || full;
}

// "Kurt Rosenwinkel & Gerald Clayton" is two acts; "Tommy Castro & The Painkillers",
// "G. Love & Special Sauce", "April & Monroe Grisman" and "Jerry Hannan & His
// Talented Friends" are one. Split only between two full names.
function siteSplitPair_(s) {
  var m = s.match(/^(.+?)\s+(?:&|and)\s+(.+)$/i);
  if (!m) return [s];
  var name = function(x) { return /^[^\s.]{2,}\s+\S{2,}/.test(x.trim()); };
  if (!name(m[1]) || !name(m[2]) || /^(?:the|his|her|their|los|las|friends|special)\b/i.test(m[2])) return [s];
  return [m[1]].concat(siteSplitPair_(m[2]));
}

// A listing's title (and its separate support line, if it has one) → act names.
function siteActs_(title, support) {
  var t = siteText_(title)
    .replace(/^(.{2,60}?)\bpresents?\b(?:\s*[:;–—-])?\s*(?:a double bill with\s+)?(?=\S{2})/i, '')
    .replace(/^bang the bay!\s*(?:\+\s*)?(?=\S)/i, '')   // Ivy Room's series: the bill follows
    .replace(/^.*\bbenefit(?: concert| show)?\s*[–—:-]\s+(?=\S)/i, '')
    .replace(/\s+(?:with|feat\.?|featuring|ft\.?)\s+members of\b.*$/i, '')
    .replace(/\s*[-–—(]*\s*\bsold out\b!*\)?\s*$/i, '')
    .replace(/(\S)(?:,|\s*[–—-]\s+)\s*(?:featuring\s+)?(?:the\s+)?music of\b.*$/i, '$1')
    .replace(/,\s+([JS]r)\b/g, ' $1')
    .replace(/^(?:an evening|a night) with\s+/i, '')
    .replace(/^(\S+):\s+(\S+ .+?\s+(?:with|feat\.?)\s)/i, '$1, $2')   // "Wildflowers: Kurt Elling with Christian Sands"
    .replace(/\s*\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  var out = [];
  [t, siteText_(support).replace(/^with\s+/i, '')].forEach(function(line) {
    // On a bill already divided by "+", a plain "with" is part of a name ("Girls With Guns").
    var by = (line.match(/\s\+\s/g) || []).length > 1 ? /\s+(?:w\/|feat\.?|featuring|ft\.?|\+|•)\s+|[,;]\s+/i
                                                       : /\s+(?:w\/|with|feat\.?|featuring|ft\.?|\+|•)\s+|[,;]\s+/i;
    line.split(by).forEach(function(part) {
      part = part.replace(/^(?:and|&)\s+/i, '');
      siteSplitPair_(siteActName_(part)).forEach(function(p) {
        var a = siteActName_(p);
        if (a.length < 2 || /^(?:&\s*|and\s+)?(?:more|friends|special guests?|tba)!*$/i.test(a)) return;
        if (/^(?:the )?music of\b|\bdinner show$|^(?:a )?double bill$/i.test(a)) return;
        a = a.replace(/\s+(?:&|and) more!*$/i, '');
        if (out.indexOf(a) === -1) out.push(a);
      });
    });
  });
  return out.length ? out : [t || siteText_(title)];
}

// ── Dates and times ──────────────────────────────────────────────────────────
var SITE_MONTHS_ = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

// "Thu, Jan 07, 2027", "January 9, 2027", "Sat Jan, 2 2027" → 2027-01-07
function siteDate_(s) {
  var m = String(s || '').match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+(\d{1,2}),?\s+(20\d\d)\b/i);
  return m ? m[3] + '-' + pad2(SITE_MONTHS_[m[1].toLowerCase()]) + '-' + pad2(+m[2]) : '';
}

// "19:30" → "7:30pm". The clock digits only: they are the venue's local time.
function siteClock_(hhmm) {
  var m = String(hhmm || '').match(/^(\d{2}):(\d{2})/);
  if (!m) return '';
  var h = +m[1];
  return (h % 12 || 12) + (m[2] === '00' ? '' : ':' + m[2]) + (h >= 12 ? 'pm' : 'am');
}

// "Doors: 7 pm Show: 8 pm" → "7pm/8pm"; just one of them → that one.
function siteDoorsShow_(text) {
  var get = function(w) {
    var m = String(text || '').match(new RegExp(w + ':?\\s*(\\d{1,2}(?::\\d{2})?)\\s*([ap]m)', 'i'));
    return m ? m[1].replace(/:00$/, '') + m[2].toLowerCase() : '';
  };
  var doors = get('doors'), show = get('show');
  return doors && show && doors !== show ? doors + '/' + show : show || doors;
}

// The raw event every source here gives.
function siteEvent_(site, date, title, support, meta, lk, soldOut) {
  return { date: date, venue: site.venue, maps_url: site.maps, _city: site.city,
    meta: meta.filter(Boolean).join(' · '), bands: siteActs_(title, support),
    lk: lk || '', so: !!soldOut, _source: site.key };
}

function siteHref_(u) { var s = decodeHtml(String(u || '')).trim(); return /^https?:\/\//i.test(s) ? s : ''; }

// ── Parsers: (body, site) → raw events ───────────────────────────────────────

// The Events Calendar's JSON. Rancho Nicasio gives no times (all-day entries).
function parseTribeEvents_(body, site) {
  var data = JSON.parse(body);
  return (data.events || []).map(function(e) { return tribeEvent_(e, site); }).filter(Boolean);
}
function tribeEvent_(e, site) {
  var date = String(e.start_date || '').substring(0, 10), title = siteText_(e.title);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !title || VENUE_SITE_NOT_SHOW_RE_.test(title)) return null;
  if ((e.categories || []).some(function(c) { return /^education/i.test(c.name || ''); })) return null;
  var at = e.venue && !Array.isArray(e.venue) ? e.venue : {}, away = siteText_(at.venue);
  if (away && dedupeVenueKey(away) === dedupeVenueKey(site.venue)) away = '';
  if (away) title = title.replace(/\s+at\s+(?:the\s+)?(.+)$/i, function(m, v) { return dedupeVenueKey(v) === dedupeVenueKey(away) ? '' : m; });
  var ev = siteEvent_(site, date, title, '',
    [e.all_day ? '' : siteClock_(String(e.start_date).substring(11, 16)), siteText_(e.cost)],
    siteHref_(e.website) || siteHref_(e.url), /\bsold out\b/i.test(title));
  if (away) {   // Kuumbwa's shows at the Rio
    ev.venue = away; ev._city = siteText_(at.city) || site.city;
    ev.maps_url = 'https://maps.google.com/?q=' + encodeURIComponent([at.address, at.city, 'CA', at.zip].filter(Boolean).map(siteText_).join(' ') || away);
  }
  return ev;
}
function tribeNextPage_(body) { return siteHref_(JSON.parse(body).next_rest_url); }

// A month page of the same plugin. It also shows the last and first days of the
// months around it; siteOneListingPerNight_ drops the repeats.
function parseTribeMonth_(html, site) {
  var out = [], re = /<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g, m;
  while ((m = re.exec(html))) {
    var list = null;
    try { list = JSON.parse(m[1]); } catch (e) { continue; }   // another plugin's block
    if (!Array.isArray(list)) continue;
    list.forEach(function(e) {
      if (e['@type'] !== 'Event' || /EventCancelled|EventPostponed/.test(e.eventStatus || '')) return;
      var at = e.location || {}, ad = at.address || {};
      // The clock digits are the venue's local time ("2027-01-11T19:00:00-08:00").
      var ev = tribeEvent_({ title: e.name, start_date: String(e.startDate || '').replace('T', ' ').substring(0, 19), url: e.url,
        venue: { venue: at.name, address: ad.streetAddress, city: ad.addressLocality, zip: ad.postalCode } }, site);
      if (ev) out.push(ev);
    });
  }
  return out;
}
// No link on the last month that has events. The link's own query string is left off.
function tribeNextMonth_(html) {
  return ((String(html).match(/<a\b[^>]*\brel="next"[^>]*>/) || [''])[0].match(/href="(https:\/\/[^"?]+\/month\/\d{4}-\d{2}\/)/) || [])[1] || '';
}

// VenuePilot: the question its website calendar asks for one account.
function venuePilotQuery_(account, today) {
  return JSON.stringify({
    variables: { accountIds: [account], startDate: today, limit: 100, page: 1 },
    query: 'query ($accountIds: [Int!]!, $startDate: String!, $limit: Int, $page: Int) { paginatedEvents(arguments: ' +
      '{accountIds: $accountIds, startDate: $startDate, limit: $limit, page: $page}) { collection ' +
      '{ name date doorTime startTime minimumAge support status ticketsUrl } } }'
  });
}
// "support" is mostly a tagline ("Grateful Dead Night", "genre - punk, ska"). It is
// more of the bill when it has a "+" ("PLUS SMALL, UNEASY + DIRTY TWENTIES") or names
// one act ("with Katie Cash"), and at a festival, where it is the day's acts:
// "Horace Trahan | The Back Dimples | Brunch & Dance Lesson".
function venuePilotSupport_(title, support) {
  var s = siteText_(support);
  if (/\bfestival\b/i.test(title)) return s.split('|').filter(function(a) { return a.trim() && !/\b(?:lessons?|brunch|included)\b/i.test(a); }).join(', ');
  if (/^genre\b/i.test(s)) return '';
  return /\s\+\s/.test(s) ? s.replace(/^plus\s+/i, '') : /^with\s+[^,]+$/i.test(s) ? s : '';
}
function parseVenuePilot_(body, site) {
  var data = JSON.parse(body);
  if (!data.data || !data.data.paginatedEvents) throw new Error('no events in the answer: ' + String(body).substring(0, 200));
  return data.data.paginatedEvents.collection.map(function(e) {
    var title = siteText_(e.name);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date || '') || !title || VENUE_SITE_NOT_SHOW_RE_.test(title) || /cancel|postpone/i.test(e.status || '')) return null;
    var doors = siteClock_(e.doorTime), show = siteClock_(e.startTime);
    return siteEvent_(site, e.date, title, venuePilotSupport_(title, e.support),
      [doors && show && doors !== show ? doors + '/' + show : show || doors,
       e.minimumAge === 0 ? 'All ages' : e.minimumAge ? e.minimumAge + '+' : ''],
      siteHref_(e.ticketsUrl) || site.page, /\bsold out\b/i.test(e.status || ''));
  }).filter(Boolean);
}

// <li class="bill-card" data-date data-room> per show. Upstairs is its own venue.
function parseDuNord_(html, site) {
  return String(html).split(/<li class="bill-card\b/).slice(1).map(function(c) {
    c = c.split('</li>')[0];
    var date = (c.match(/\bdata-date="(\d{4}-\d{2}-\d{2})"/) || [])[1];
    var title = siteText_((c.match(/<h3\b[^>]*>([\s\S]*?)<\/h3>/) || [])[1]);
    if (!date || !title || VENUE_SITE_NOT_SHOW_RE_.test(title)) return null;
    var support = (c.match(/class="bill-card__support"[^>]*>([\s\S]*?)<\/p>/) || [])[1];
    var show = siteClock_((c.match(/class="bill-card__date" datetime="[^"T]+T(\d{2}:\d{2})/) || [])[1]);
    var doors = siteClock_((c.match(/Doors\s*<time datetime="[^"T]+T(\d{2}:\d{2})/) || [])[1]);
    var text = siteText_(c.replace(/>/g, '> '));
    var ticket = siteHref_((c.match(/href="(https:\/\/www\.ticketweb\.com\/[^"]+)"/) || [])[1]);
    var page = (c.match(/href="(\/shows\/\d{4}[^"]*)"/) || [])[1];
    var ev = siteEvent_(site, date, title, support,
      [doors && show && doors !== show ? doors + '/' + show : show || doors, (text.match(/\ball ages\b|\b(?:18|21)\+/i) || [])[0]],
      ticket || (page ? 'https://cafedunord.com' + page : ''), /\bsold out\b/i.test(text));
    if (/\bdata-room="sah"/.test(c)) ev.venue = 'Swedish American Hall';
    return ev;
  }).filter(Boolean);
}

// TicketWeb's plugin: one tw-section per show.
function parseMoes_(html, site) {
  return String(html).split(/<div class="tw-section"/).slice(1).map(function(c) {
    var title = siteText_((c.match(/class="tw-name"[^>]*>([\s\S]*?)<\/div>/) || [])[1]);
    var when = siteText_((c.match(/class="tw-date-time"[^>]*>([\s\S]*?)<\/div>/) || [])[1]), date = siteDate_(when);
    if (!date || !title || VENUE_SITE_NOT_SHOW_RE_.test(title)) return null;
    var price = siteText_((c.match(/class="tw-price"[^>]*>([\s\S]*?)<\/span>/) || [])[1]);
    var buy = siteText_((c.match(/class="[^"]*tw-buy-tix-btn[^"]*"[^>]*>([\s\S]*?)<\/a>/) || [])[1]);
    var lk = siteHref_((c.match(/href="(https:\/\/www\.ticketweb\.com\/[^"]+)"/) || [])[1]) ||
             siteHref_((c.match(/class="tw-name"[^>]*>\s*<a href="([^"]+)"/) || [])[1]);
    return siteEvent_(site, date, title, '', [siteDoorsShow_(when), price], lk, /\bsold out\b/i.test(buy + ' ' + title));
  }).filter(Boolean);
}
function moesNextPage_(html) {
  return siteHref_((String(html).match(/<a class="next page-numbers" href="([^"]+)"/) || [])[1]);
}

// Cards carry a day and month but no year; a hidden list on the page has every
// show's full date under the same slug.
function parseGuild_(html, site) {
  var dates = {}, re = /class="show-start-date">([^<]*)<\/div>[\s\S]*?class="show-slug">([^<]*)<\/div>/g, m;
  while ((m = re.exec(html))) dates[m[2].trim()] = siteDate_(m[1]);
  var seen = {};
  return String(html).split('fs-list-element="item"').slice(1).map(function(c) {
    var slugM = c.match(/href="\/shows\/([^"]+)"/), date = slugM && dates[slugM[1]];
    var heads = (c.match(/<h2\b[^>]*>[\s\S]*?<\/h2>/g) || []).map(siteText_);
    if (!date || !heads[0] || seen[slugM[1]] || VENUE_SITE_NOT_SHOW_RE_.test(heads[0])) return null;
    seen[slugM[1]] = true;
    var text = siteText_(c.replace(/>/g, '> '));
    return siteEvent_(site, date, heads[0], heads[1], [siteDoorsShow_(text)],
      'https://www.guildtheatre.com/shows/' + slugM[1], /\bsold out\b/i.test(text));
  }).filter(Boolean);
}

// The page lists everything twice: a phone list, then a desktop grid.
function parseSweetwater_(html, site) {
  var list = String(html).split('rhp-desktop-grid')[0];
  return list.split(/class\s*=\s*"[^"]*\brhpSingleEvent\b/).slice(1).map(function(c) {
    var title = siteText_((c.match(/id\s*=\s*"eventTitle"[\s\S]*?<h2\b[^>]*>([\s\S]*?)<\/h2>/) || [])[1]);
    var date = siteDate_((c.match(/\bsingleEventDate\b[^>]*>([^<]*)/) || [])[1]);
    if (!date || !title || VENUE_SITE_NOT_SHOW_RE_.test(title)) return null;
    var cta = c.match(/class="rhp-event-cta ([\w -]+)">\s*<a\b[^>]*href="([^"]*)"/) || [];
    var free = /\bfree\b/.test(cta[1] || '');
    // No room named and not free: somebody else's event (a club's lecture on Eventbrite).
    if (!free && !/class="venueLink"/.test(c)) return null;
    var page = (c.match(/href="(https:\/\/sweetwatermusichall\.org\/event\/[^"]+)"/) || [])[1];
    return siteEvent_(site, date, title, '',
      [siteDoorsShow_((c.match(/time-text--list"[^>]*>([^<]*)/) || [])[1]),
       free ? 'free' : '', siteText_((c.match(/\beventAgeRestriction\b[^>]*>([^<]*)/) || [])[1])],
      siteHref_(cta[2]) || siteHref_(page), /sold-?out/i.test(cta[1] || '') || /\bsold out\b/i.test(title));
  }).filter(Boolean);
}

// ── Fetching ─────────────────────────────────────────────────────────────────

function venueSitesOn_() {
  var off = '';
  try { off = String(PropertiesService.getScriptProperties().getProperty('VENUE_SITES_OFF') || '').trim(); } catch (e) {}
  if (off === '1') return [];
  var keys = off.toLowerCase().split(/[\s,]+/);
  return VENUE_SITES.filter(function(s) { return keys.indexOf(s.key) === -1; });
}

// [{url, post}] → [body or ''], in parallel. One bad address must not lose the others.
function fetchSitePages_(pages) {
  var reqs = pages.map(function(p) {
    var r = { url: p.url, muteHttpExceptions: true, followRedirects: true, headers: { 'User-Agent': VENUE_SITES_UA } };
    if (p.post) { r.method = 'post'; r.contentType = 'application/json'; r.payload = p.post; }
    return r;
  });
  var resps;
  try { resps = UrlFetchApp.fetchAll(reqs); }
  catch (e) {
    Logger.log('fetchVenueSites_: fetchAll failed (' + e + '); one at a time');
    resps = reqs.map(function(r) { try { return UrlFetchApp.fetch(r.url, r); } catch (e2) { Logger.log('fetchVenueSites_: ' + r.url + ': ' + e2); return null; } });
  }
  return resps.map(function(r, i) {
    if (!r) return '';
    if (r.getResponseCode() === 200) return r.getContentText();
    Logger.log('fetchVenueSites_ HTTP ' + r.getResponseCode() + ': ' + pages[i].url);
    return '';
  });
}

// Two sets by one act on one night are one listing at the first set's time, as at
// Yoshi's: sold out only when both are, and with the link of a set that still has
// tickets. (mergeEvents would keep the first set alone, sold out or not.)
function siteOneListingPerNight_(events) {
  var first = {};
  return events.filter(function(e) {
    var k = e.date + '|' + e.venue + '|' + slug(e.bands[0]), a = first[k];
    if (!a) { first[k] = e; return true; }
    if (a.so && !e.so) { a.so = false; a.lk = e.lk || a.lk; }
    return false;
  });
}

// { events, counts: { kuumbwa: 41, ... } }. Never throws. Later pages are fetched
// in rounds, one page per venue each, with the wait the venues ask for in between.
function fetchVenueSites_() {
  var today = formatLocalDate(new Date()), events = [], counts = {};
  var todo = venueSitesOn_().map(function(s) {
    counts[s.key] = 0;
    return { site: s, url: typeof s.url === 'function' ? s.url(today) : s.url, post: s.post ? s.post(today) : null };
  });
  for (var round = 0; todo.length && round < VENUE_SITES_MAX_PAGES; round++) {
    if (round) Utilities.sleep(VENUE_SITES_PAGE_WAIT_MS);
    var bodies = fetchSitePages_(todo), next = [];
    todo.forEach(function(t, i) {
      if (!bodies[i]) return;
      try {
        events = events.concat(t.site.parse(bodies[i], t.site));
        var more = t.site.next ? t.site.next(bodies[i]) : '';
        if (more && more !== t.url && more.indexOf(t.site.host) !== -1) next.push({ site: t.site, url: more });
      } catch (e) { Logger.log('fetchVenueSites_: ' + t.site.key + ' parser failed: ' + e); }
    });
    todo = next;
  }
  events = siteOneListingPerNight_(events);   // before counting: a page read twice must not look like more shows
  events.forEach(function(e) { counts[e._source]++; });
  Logger.log('fetchVenueSites_: ' + JSON.stringify(counts));
  return { events: events, counts: counts };
}

// A link to the venue's own page for the show, not a ticket seller's.
function isVenueSiteUrl_(url) {
  var host = (String(url || '').toLowerCase().match(/^https?:\/\/(?:www\.)?([^\/?#]+)/) || [])[1];
  return !!host && VENUE_SITES.some(function(s) { return s.host === host; });
}

// Run by hand from the editor: reads every site and logs what it found. Writes nothing.
function testVenueSites() {
  var r = fetchVenueSites_();
  r.events.forEach(function(e) { Logger.log(e._source + ' | ' + e.date + ' | ' + e.venue + ' | ' + e.bands.join(' + ') + ' | ' + e.meta + (e.so ? ' | SOLD OUT' : '') + ' | ' + e.lk); });
}

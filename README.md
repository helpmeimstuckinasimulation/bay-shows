# Bay Shows

Bay Area live-music listings as an installable PWA:
<https://helpmeimstuckinasimulation.github.io/bay-shows/>

**This repo is public.** No API keys, client secrets or tokens in source. A
[secret-scan check](.github/workflows/secret-scan.yml) (gitleaks) runs on every
push and PR, on top of GitHub push protection. Keys live in Apps Script Script
Properties and Cloudflare Worker secrets.

## Architecture

```
 sources ──► Apps Script "Bay Shows Builder" ──► bay_shows_merged (Drive JSON)
               │  reads/writes Google Sheets            │
               │  (taxonomy, venues, overrides, …)      ▼
               ├──────────── doGet /exec ◄──── index.html (GitHub Pages)
               │ PUT /feed (each build)    (fallback)  │  ▲ GET /feed (first)
               ▼                                        │  │ Drive sync (prefs/tags)
             Cloudflare Worker bay-shows-auth ◄─────────┘──┘ (OAuth + feed edge copy, KV)
```

| Piece | Where | Deploys by |
|---|---|---|
| Front end: `index.html`, `sw.js`, `manifest.json`, `auth.html`, icons | repo root | GitHub Pages from `main` (no build step) |
| Feed builder + community POST endpoint | [`apps-script/`](apps-script/README.md) (clasp) | GitHub Actions on merge to `main` (`clasp push` + `clasp redeploy`) |
| OAuth / Drive token refresh, feed edge copy | `bay-shows-auth-worker.js`, `wrangler.toml` | Cloudflare Workers Builds on merge to `main` |

### Front end

A single `index.html`: React 18.3.1 UMD from unpkg (exact version, SRI-pinned),
`React.createElement` throughout, so there is no JSX, Babel or bundler. `sw.js`
precaches the shell and the React files, serves the Apps Script feed
network-first with a cache fallback, and never caches Google auth or Worker calls.

The app fetches the feed from the Apps Script web app (`WEB_APP_URL` in
`index.html`). A plain `/exec` request returns the legacy feed
`{ _meta: { built_at, … }, events: [...], artistLinks: {...}, taxonomy: {...}, regions: [...] }`
(kept unchanged for older clients). Since v19.5 / Apps Script v2.31 the app asks for:

- `?v=2`: compact feed (`_meta.format: 2`, `defaults`, `venues`, compact `events`, no
  `artistLinks`), about 37% of the legacy size. `hydrateFeedEvents()` in `index.html`
  rebuilds the legacy event objects; `apps-script/test/feedv2.test.js` checks the
  round trip against the decoder in `index.html` (the `FEED_V2_BEGIN/END` block).
- `?part=links`: artist links for the artist panel (only the platforms it shows,
  URL prefixes stripped), fetched once the list has rendered.

Both fall back to the legacy feed if the v2 docs are missing, and the app accepts
either shape.

Since v19.6 / Apps Script v2.32 the app reads both from the Worker's **edge copy**
first (`https://bay-shows-auth.dranahan.workers.dev/feed` and `/feed?part=links`).
Each build PUTs them there (Bearer `FEED_PUSH_SECRET`), and the Worker serves them
from KV behind a 60 s per-data-center cache, about 0.1-0.3 s against `/exec`'s
~2.5 s. The app falls back to `/exec` when the edge copy 404s, errors, takes over
5 s, is more than 26 h old, or is older than the feed already cached. A failed
push shows up as source `edge` in the build health email. A cached feed renders at once. On open, on return and
while a build is due, the app sends `HEAD /feed` and downloads the list only if `X-Built-At` is newer (v19.77). The feed's
`_meta.build_hours` says when builds run; the bottom bar shows the next one.

Genre, subgenre and region display lists (`GENRES`, `SUBGENRES_BY_TOP`,
`REGIONS`, `HEADER_REGIONS`) come from the feed's `taxonomy` (built from the
taxonomy Sheet's Top-Level Genres and Subgenres tabs) and `regions` (regions with
events in the current build). `applyFeedLists()` rewrites them on load; the
hardcoded copies in `index.html` are the fallback. Feed genres are unioned with
the hardcoded ones, so adding a genre needs only the Sheet, but removing one also
needs an edit to `index.html`.

### User guide and change log

`docs/USER_GUIDE.md` and `docs/CHANGELOG.md` are the originals of two public Google Docs, which the app links to from the
version number in its bottom bar. Every app release updates both (`public-docs.test.js` fails otherwise). On merge,
`publish-docs.yml` calls `/exec?docs=sync` and `PublicDocs.js` copies them from `main` into the Docs, in place; each show
build does the same as a fallback. The version sheet reads the live version from `sw.js` on the site.

### Feed builder (Apps Script)

`buildBayShows()` fetches, normalizes, dedupes and enriches events, then writes
`bay_shows_merged` to Drive; `doGet` serves that file. Sources:

| Source | Notes |
|---|---|
| The List | foopee.com (primary). riotlist.com is a fallback only: it sits behind a Cloudflare challenge that Apps Script can't pass. |
| 19hz | Bay Area listing, one-off and recurring events |
| Ticketmaster, SeatGeek, Eventbrite | APIs, keyed per venue / organizer |
| Eventim, DICE | per-venue scrapes / public APIs |
| Yoshi's, Paramount Theatre | venue sites |
| Cafe du Nord / Swedish American Hall, Moe's Alley, Kuumbwa Jazz, Rancho Nicasio, Guild Theatre, Sweetwater, Ashkenaz, Ivy Room | venue sites (`VenueSites.js`) |
| Community | signed-in users' add/edit/cancel POSTs (`doPost`), allowlisted by email |

Genre inference uses source tags plus a MusicBrainz artist cache
(filled by `backfillMusicBrainz` on its own 4-hour trigger, not during the build).
The cache still holds older Last.fm tags; new Last.fm lookups stopped working on
2026-12-01, when its API began to need a paid Pro account.

Google Sheets in the project Drive folder:

| Sheet | Role |
|---|---|
| `bay_shows_taxonomy` | source tag → genre / subgenre mapping |
| `bay_shows_venues` | venue registry: region, coordinates, default genre |
| `bay_shows_overrides` | manual artist / venue corrections |
| `bay_shows_taxonomy_todo`, `bay_shows_venues_todo` | gaps for triage, rewritten at the end of every build (or by `refreshTodoSheets()` by hand) |
| `bay_shows_user_changes`, `bay_shows_allowlist` | community edits and who may submit them |

### Auth Worker

`bay-shows-auth` handles Google OAuth (`drive.file openid email`) so the app can
sync prefs and saved events to the user's Drive. The Worker hands the app an
opaque per-browser session id; `POST /refresh` and `/logout` require it as a
Bearer token, and KV stores only its hash. `GOOGLE_CLIENT_SECRET` is a Worker
secret; `wrangler.toml` holds only public config.

It also hosts the feed edge copy: `GET /feed[?part=links]` is public (the feed is
public data), CORS-limited to the app's origin; `PUT /feed` needs
`Authorization: Bearer <FEED_PUSH_SECRET>` and an `X-Built-At` header, and refuses
a push older than the stored copy. The Worker never parses the body (the free
plan's 10 ms CPU limit). KV keys: `feed:v2`, `feed:links`, `feed:built:<part>`.

Starred shows calendar (PWA v19.9): `POST /cal` (session Bearer, app origin)
takes `{action: enable|push|rotate|disable|status, stars, unstars}`. A star is
`{u: UID, d: YYYY-MM-DD, t: starred-at ms, v: folded VEVENT}` built by the app's
ICS code (checked against a property allowlist); an unstar is `{u, d, t}`. Every
signed-in device pushes, so the Worker merges per show, last writer wins by `t`
(ties go to the unstar): a device with stale stars can't undo another device's
unstar, and a device that never saw a star leaves it alone. `GET /cal/<token>.ics`
serves the calendar with no auth: the 43-char random token is the secret, and
`rotate` replaces it. Records older than 400 days are pruned. KV keys:
`cal:<google sub>` (token, items, updated) and `caltok:<sha256(token)>` (sub).
Uses the existing `BAY_SHOWS_KV` binding; no new secrets.

Star sync (PWA v19.9) uses the same rule in the app: stars (`bay_shows_tags.json`,
`{id: starred-at ms}`, unchanged so older app versions still read it) and unstars
(`bay_shows_unstarred.json`, `{id: {t, d}}`) are merged per show with Drive on
open, on return after a minute away, and shortly after each star or unstar.

Follow / Not following (PWA v19.11): `bay_shows_follows.json` holds
`{"a:<name key>"|"v:<name key>": {s: "f"|"m"|"", t, n}}` (follow, not following,
cleared). It syncs with the same per-name newest-wins rule and triggers as stars;
cleared records are kept 400 days so a stale device can't bring a follow back.
Name keys fold case, accents, punctuation, `&` and a leading "the". Artists
match on the same key or, for names of 2+ words or 6+ letters, as whole words
inside a billing; venues match on the same key or as a prefix. Shows by followed
artists are pushed to `/cal` as stars at the follow time; unfollowing pushes
unstars at the unfollow time. Followed venues stay off the calendar.

Follow suggestions (PWA v19.50): ♥ Following ▸ *Suggestions from what you play and
follow* lists artists you play that have upcoming shows, from ListenBrainz, Spotify or both.
`POST /listen` (session Bearer, app origin) relays one upstream page per call:
`{action: status | lb_set | spotify_start | spotify_top |
spotify_following | spotify_saved | spotify_disconnect}`. KV `listen:<google sub>`
holds the ListenBrainz username and the Spotify refresh token; the history itself is only
kept in the browser and re-read at most daily. A listed artist matches on Spotify id,
then MusicBrainz id, then name (never on name alone when both Spotify ids are known
and differ). ✕ writes a cleared follow record, so it syncs.

Listens that began with a tap on a listen link in the app don't count (PWA v19.53). Taps
are kept per artist in `bay_shows_listen_clicks.json` (merge = union). ListenBrainz: the
artist's listens from the tap until a 30-minute gap, 3 hours at most, are subtracted.
Spotify gives rankings, not counts: a top-artist place is ignored while its period (4
weeks, 6 months, a year) includes a tap that went to Spotify, unless the person already
played the artist, follows it, or saved its songs. Artists left out only for this are
listed under *show* at the end of the list.

Themes (PWA v19.55): ◐ in the bottom bar picks *Match system* (default), *Light* or *Dark*.
Per device, not synced. Colors are CSS variables at the top of `index.html`, with light values
under `:root[data-theme="light"]`; a fixed color used as text goes through `ink()`.

Similar artists (PWA v19.54): the *SIMILAR* list shows artists with upcoming shows that
ListenBrainz users play alongside artists the person plays or follows, with "because you
play X". Follows alone are enough, so it works with no ListenBrainz, Spotify or Google
account. Spotify's own related-artists API is closed to apps registered since
2024-11-27, so ListenBrainz is the only source of similarity. The build side
(`apps-script/src/Similar.js`) looks up each listed artist that has a trusted MusicBrainz
id and pushes `{names, sim: {artist: [[close], [wider]]}}` to `/feed?part=similar`; the
matching happens in the browser. One close match lists an artist, wider ones need two.
The lists cover the tab they were opened from (PWA v19.72): Shows, Club, or both from
Events and Other; a menu switches.

Setup, in the Worker's
*Settings ▸ Variables and Secrets*, as secrets: `SPOTIFY_CLIENT_ID`,
`SPOTIFY_CLIENT_SECRET` (the same values as the Apps Script properties), plus
`https://bay-shows-auth.dranahan.workers.dev/spotify/callback` as a redirect URI on
the Spotify app. Spotify stays hidden until its secrets are set. Spotify's
Personal tier only admits the app's owner and up to five people added in its User
Management. ListenBrainz works for anyone and needs no key: the browser reads it
directly, using its all-time artist totals or, until those exist for an account, the
latest 10,000 listens. (Last.fm was dropped: since 2026-12-01 its API needs a paid Pro
account on the app's key, for every read.)

✕-hidden shows (PWA v19.11) sync too: `bay_shows_hidden.json` is `{h: {id: hidden-at ms}, u: {id: {t, d}}}`
(hides and un-hides, merged like stars and unstars). Filters ▸ "Show hidden & muted"
brings back hidden and muted shows, greyed and labeled, with "unhide" / "follow again".

## Working on it

**Front end:** edit on a branch, open a PR, merge. Pages redeploys `main`.
When you change anything the service worker precaches (including the React
URLs), bump `CACHE_VERSION` in `sw.js` so installed clients pick it up; the app
shows an update prompt when the new worker is waiting.

**Apps Script:** edit on a branch, open a PR, merge. A merge that touches
`apps-script/src/` runs the tests, pushes the code and redeploys the live version
(workflow *Deploy Apps Script*). Details: [`apps-script/README.md`](apps-script/README.md).
If the workflow is down, the manual fallback from Google Cloud Shell is:

```bash
cd bay-shows/apps-script
git pull
clasp push                                   # updates the script HEAD only
clasp redeploy <existing-deploymentId> -d "vX.YY: what changed"
```

Always `redeploy` the existing deployment id. `clasp deploy` mints a new `/exec`
URL, which would orphan the one hardcoded in `index.html`.

**Worker:** merge to `main`; Cloudflare Workers Builds deploys it. Secrets via
`npx wrangler secret put NAME` or the dashboard, never in `wrangler.toml`.

**Smoke test** ([`smoke/smoke.mjs`](smoke/smoke.mjs), workflow *App smoke
test*): after every Pages deploy, daily (scheduled for 15:20 UTC, but
GitHub often starts it hours later), and on demand, it loads
the live app in a phone-sized headless Chromium and checks that shows render,
the feed came from the Worker's edge copy, the live `index.html`/`sw.js` carry
the deployed commit's versions, the service worker's cache holds that release,
and the Worker's `/feed`, `/ics` and `/cal` routes answer as expected. A failure
opens one *App smoke test failing* issue (a pass closes it); the screenshot and
console log are in the run's artifacts. PRs that change `index.html` without
`sw.js` now fail the *Apps Script tests* check. Local run against other hosts:
`cd smoke && npm ci && APP_URL=… WORKER_URL=… node smoke.mjs`.

## localStorage keys

| Key | Contents |
|---|---|
| `bay-events-cache-v2` | feed cache `{ feed, ts }` (compact v2 feed as served; `bay-events-cache-v1` is deleted on load) |
| `bay-artist-links-v1` | artist links cache `{ payload, ts }` |
| `bay-events-tags-v9` | saved events `{ [eventId]: epochMs }` |
| `bay-events-snap-v9` | snapshot for NEW badges |
| `bay-prefs-v18` | view and filter prefs (incl. `followingOnly`, `mutedMode` grey/hide) |
| `bay-follows-v1` | follows / not following `{ [a:name \| v:name]: {s, t, n} }` |
| `bay-listening-v1` | listening history for follow suggestions `{ email, lb, sp }` (this browser only) |
| `bay-listen-clicks-v1` | taps on listen links per artist, so those listens don't count as the person's own (Drive `bay_shows_listen_clicks.json`) |
| `bay-hidden-v1`, `bay-unhidden-v1` | hidden events and un-hides (Drive-synced) |
| `bay-marked-names-v1` | date, venue and artists of starred and hidden shows, for the STARS/HIDES suggestions after a show leaves the feed (Drive `bay_shows_marked_names.json`, merge = union) |
| `bay-tickets-v1`, `bay-unticketed-v1`, `bay-dj-override-v1`, `bay-dj-times-v1`, `bay-overrides-v1` | ticket marks, DJ/live marks, own edits and cancellations; shows you added stay local (Drive `bay_shows_marks.json`, merged per show, newest wins) |
| `bay-gdrive-token-v1`, `bay-gdrive-user-v1`, `bay-gdrive-fileid-v1` | Drive sync session and file ids |

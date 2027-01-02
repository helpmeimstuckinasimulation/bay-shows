# Bay Shows Builder (Apps Script)

Source for the Apps Script project that builds the event feed
(The List via foopee with riotlist fallback, 19hz, Ticketmaster, SeatGeek,
Eventbrite, Eventim, DICE, Yoshi's, Paramount, seven more venue sites; MusicBrainz
enrichment; taxonomy + venue registry Sheets) and serves the web app `index.html` calls.

- Script: https://script.google.com/home/projects/15angQa4VabIpdrEPN9jQVHGAgKZn-3g3gkHOphS3zASYBlkJHKpHK02_/edit
- `src/` is the clasp `rootDir`; `src/appsscript.json` is the manifest.

## This repo is public: no secrets in source

API keys are read from **Script Properties** (Project Settings > Script properties):

| Property | Used by |
|---|---|
| `EB_API_KEY` | Eventbrite |
| `TM_API_KEY` | Ticketmaster Discovery |
| `SG_API_KEY` | SeatGeek (`client_id`) |
| `LASTFM_API_KEY` | Last.fm artist tags (no longer answers: since 2026-12-01 Last.fm needs a paid Pro account) |
| `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` | Optional (v2.50): Spotify artist search for missing Spotify links (`ArtistLookup.js`) |
| `SIMILAR_OFF` | Optional (v2.67): `1` stops the ListenBrainz similar-artist lookups in the 4-hourly backfill (`Similar.js`) |
| `VENUE_SITES_OFF` | Optional (v2.105): `1` stops reading the seven venues' own sites; a list of keys (`moes,guild`) stops those (`VenueSites.js`) |
| `NAME_CASE_OFF` | Optional (v2.96): `1` shows act names exactly as the sources type them, caps included (`NameCase.js`) |

Spotify (v2.50): a Personal-tier Web API app (the owner needs Spotify Premium,
or every call returns 403). Client Credentials only, public data, `GET /search`
from the Personal OpenAPI spec. The dashboard asks for a redirect URI it never
uses here: `http://127.0.0.1:8080/callback`. A 429 with reason `QUOTA_EXCEEDED`
pauses Spotify for 24 h (`SPOTIFY_PAUSED_UNTIL`, delete it to resume sooner);
a 403 stops Spotify for that run and logs the likely cause. Only the artist URL
and the date checked are cached.

Optional: `ALERT_EMAIL` (recipient for build health alerts; defaults to the
account the build runs as).

`FEED_PUSH_SECRET` (v2.32): shared with the `bay-shows-auth` Worker secret of the
same name. Each build pushes the v2 feed and artist links to the Worker
(`pushFeedToEdge_` in `FeedV2.js`); unset = no push, and the app keeps loading
from `/exec`. Run `pushFeedToEdge()` from the editor to push the current copy
without a rebuild.

A missing property disables that source (the code already guards on an empty key).
Never add a key back as a literal; add a property and read it from `SCRIPT_SECRETS_`.

## One-time setup (local)

```bash
# 1. Enable "Google Apps Script API" at https://script.google.com/home/usersettings
npm i -g @google/clasp          # v3.x
clasp login                     # writes ~/.clasprc.json (gitignored; never commit it)
cd apps-script
clasp status                    # lists what would be pushed: src/Code.js, src/appsscript.json
```

`.clasp.json` is committed, so there is no need to `clasp clone`.

## Workflow

```bash
git switch -c my-change
clasp pull                      # sync any edits made in the online editor first
# edit src/*.js, commit, open PR
clasp push                      # updates the script HEAD (test deployment) only
clasp deployments               # find the production web app deployment id
clasp redeploy <deploymentId> -d "describe change"   # keeps the same /exec URL
```

On main, the push/redeploy steps are automatic (see below); run them by hand only
to test a branch against the HEAD deployment or if the Action is down.

The production `/exec` URL in `index.html` is pinned to a deployment version, so a
`clasp push` alone does not change what the PWA sees. Always `redeploy` the
**existing** deployment id; `clasp deploy` would mint a new URL.

Treat GitHub as the source of truth: if you edit in the online editor, `clasp pull`
and commit promptly, or the next `clasp push` will overwrite those edits.

## Auto-deploy on merge (`.github/workflows/deploy-apps-script.yml`)

Merging a PR that touches `apps-script/src/**` (or `.clasp.json` / `.claspignore`)
into main runs the parser tests, then `clasp push --force` and
`clasp redeploy <production id>`. Merging is the whole deploy; `~/deploy.sh` is
only a fallback. The run's summary shows the new version number, and a warning
appears once the project nears Apps Script's 200-version cap (delete old versions
in the editor: Project history > Bulk delete versions).

The job authenticates with the same clasp token Cloud Shell uses, stored only as
the `CLASPRC_JSON` secret of the `apps-script-prod` environment (main branch only).

### One-time setup (Cloud Shell)

```bash
gh auth login                       # GitHub.com > HTTPS > Login with a web browser
REPO=helpmeimstuckinasimulation/bay-shows

# Environment that only main can use
gh api -X PUT repos/$REPO/environments/apps-script-prod --input - <<'JSON'
{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}
JSON
gh api -X POST repos/$REPO/environments/apps-script-prod/deployment-branch-policies \
  -f name=main -f type=branch

# Store the clasp token as the environment secret (read from stdin, never echoed)
gh secret set CLASPRC_JSON --env apps-script-prod --repo $REPO < ~/.clasprc.json
gh secret list --env apps-script-prod --repo $REPO   # should list CLASPRC_JSON
```

No `gh`? Settings > Environments > New environment `apps-script-prod`; Deployment
branches: Selected branches, add `main`; Add environment secret `CLASPRC_JSON` with
the full contents of `~/.clasprc.json` (`cat ~/.clasprc.json` in Cloud Shell).

### Rotating or revoking the token

`clasp logout` does not revoke anything. To cut off access, remove "clasp" at
https://myaccount.google.com/permissions (this also logs out Cloud Shell), then
`clasp login --no-localhost` in Cloud Shell and re-run the `gh secret set` line.
Redo the `gh secret set` line any time you log clasp in again.

## Build schedule and trigger budget (`src/Schedule.js`, v2.62)

`buildBayShows` runs at **4:40, 8:40, 11:40 AM and 2:40, 5:40, 8:40 PM Pacific**
(each within ~15 min). The triggers live in code: after every build,
`ensureBuildSchedule_` keeps exactly one daily trigger per hour in Script
Property `BUILD_HOURS` (default `4,8,11,14,17,20`) and deletes any other
`buildBayShows` clock trigger, including the old hand-made daily one.

- Change the hours: set `BUILD_HOURS` (e.g. `4,9,13,18`). It takes effect after
  the next build, or right away with `setupBuildSchedule()` in the editor.
- `BUILD_HOURS = off`: the script leaves the build triggers alone.
- Budget: a consumer account gets 90 min/day of trigger runtime, 6 min per run,
  20,000 UrlFetch calls/day. Triggered builds and backfills log their run time
  per Pacific day in `TRIGGER_RUNTIME`. Once a day passes `RUNTIME_BUDGET_MIN`
  (default 75), later triggered builds that day are skipped; the day's first
  build always runs; editor runs never count or skip. `showTriggerRuntime()`
  logs the last 8 days; the Monday health email has the week's peak.
- What runs once a day regardless: the follow digest (first build of the
  Pacific day, so 4:40 AM) and the Monday health email. Push alerts go out from
  every build outside quiet hours (22-8), so 8:40 AM is the first of the day.
- Removing a function that has a trigger: add its name to `RETIRED_TRIGGER_FNS`.
  Each build deletes those triggers; one left behind fails and emails every day.
- The dedupe shadow sheet's Builds column counts days seen (one per day).

## Build health alerts (`src/Health.js`)

Each `buildBayShows` run compares per-source counts (rl, hz, yoshis, paramount,
tm, sg, eb, eventim, dice, each venue in `VenueSites.js`, and the final total) with the median of the last 7
runs, stored in the `BUILD_HEALTH` Script Property. It emails when a source
returns 0, falls below half of a baseline of 20 or more, is disabled for lack of
an API key, or when the build aborts. Same problem set: at most one email a day.
Problems clear: one all-clear email.

Editor helpers: `testBuildHealthAlert` (send a test email; run once after deploy
to authorize the mail and email scopes), `showBuildHealth`, `resetBuildHealth`.

## Weekly source health email (`src/WeeklyHealth.js`, v2.43)

Health alerts above catch sudden breaks. The weekly email catches slow fades:
every Monday at 8 AM Pacific, one email with each source's typical daily count
for each of the last 4 weeks, its usual level (median of weeks 2-4) and the
change. Flags: **down** (last week under 75% of usual), **up** (over 150%),
**sliding** (lower each of 4 weeks and 15%+ overall), **no data this week**, and
days with no build. Also trended, never flagged: shows with no map location and
dedupe shadow pairs. Small sources need a change of 3+ shows to be flagged.

- History: each build folds its counts into one entry per Pacific day (the day's
  highest count per source) in Script Property `SOURCE_TRENDS`, 29 days kept
  (~5 KB). First run seeds it from `BUILD_HEALTH`'s last 7 runs.
- Sending runs from its own Monday trigger (`weeklySourceHealth`), not from the
  build, so a build that stopped entirely is still reported. The build installs
  the trigger if it's missing.
- Recipient: same as health alerts (`ALERT_EMAIL`, else the owner).
- Off: Script Property `WEEKLY_HEALTH_OFF` = 1 (no email; the build stops
  re-adding the trigger; `removeWeeklyHealthTrigger` deletes it).
- Editor helpers: `testWeeklySourceHealth` (send now), `showSourceTrends`,
  `setupWeeklyHealthTrigger`, `removeWeeklyHealthTrigger`.

## Follow digest (`src/Digest.js`, v2.35)

After each `buildBayShows` run, at most once per Pacific calendar day, emails the
shows first seen since the last digest (event `fs`) whose artist or venue is
followed in the app. Follows come from `bay_shows_follows.json` in the script
owner's Drive (the app writes it there when the owner is signed in), so only the
owner gets a digest; other site users' follows are in their own Drive. Mail goes
to `ALERT_EMAIL` or the owner, nothing is sent on days with nothing new, and the
first run only sets the cutoff (Script Property `FOLLOW_DIGEST`). Matching is a
verbatim copy of the app's (`test/digest.test.js` fails if they drift). Turn off
with Script Property `FOLLOW_DIGEST_OFF = 1`. Editor helpers: `testFollowDigest`
(mail all upcoming followed shows now), `showFollowDigest`, `resetFollowDigest`.
No new scopes.

## Push alerts (`src/Push.js`, v2.45)

After each build, shows first seen in that build for an artist followed in the
app go out as web push notifications to every device where the owner turned
alerts on (app: ♥ Following > "Alert me about new shows"; iPhone: home-screen
app only). Up to 3 new shows = one alert each (tap opens the show); more = one
summary alert. Followed venues stay in the daily digest, which is unchanged.

- Sending goes through the bay-shows-auth Worker (`POST /push/send`, auth
  `FEED_PUSH_SECRET`, same as the edge feed). The Worker holds the
  subscriptions and its VAPID key (generated on first use, KV `push:vapid`;
  a `VAPID_PRIVATE_JWK` Worker secret overrides it).
- Recipient: the Google account this script runs as, by its OpenID id, read
  once from Google tokeninfo and cached in Script Property `PUSH_OWNER_SUB`.
- `PUSH_QUIET_HOURS` (default `22-8`, Pacific; `off` for none): nothing is sent
  then; those shows go out after the first build past the window.
- `PUSH_ALERTS` holds the cutoff `{at}`; the first run only sets it. A failed
  send leaves it, so the next build retries. `PUSH_ALERTS_OFF = 1` turns it off.
- Editor: `testPushAlert()` sends one alert now (the next followed-artist show,
  marked "(test)") and logs the Worker's reply (`devices`, `sent`).
- Ticket changes (v2.46): a show that is starred, or has a followed artist on
  the bill, alerts when it sells out, gets tickets back after selling out, or
  drops in price by $1+ (same source; see `Tickets.js`). Price rises and
  followed-venue shows stay in the digest. Same cutoff, quiet hours, retry and
  3-then-summary rule; tap opens the show. `TICKET_PUSH_OFF = 1` turns off just
  this part; `testTicketPushAlert()` sends one now.

## Duplicate-rule shadow log (`src/DedupeShadow.js`, v2.40)

Trial run of a duplicate rule that is **not applied**: "same venue, same time, no
shared names". After each build, pairs of kept shows (today or later) at the same
dedupe venue key, starting within 90 minutes of each other (or one without a
time), that share no act name, go to the Google Sheet `bay_shows_dedupe_shadow`
in the Bay Shows folder. Pairs that `mergeEvents` never compares (two listings
from The List, two 19hz one-offs) are skipped. One row per pair across builds:
First seen, Last seen, Builds. Rows are only appended, and the build writes
columns A-O only, so **Verdict** (same show / different / unsure) and **Notes**
are safe to fill in. Nothing is merged. Turn off with Script Property
`DEDUPE_SHADOW_OFF = 1`. Skipped when the build already ran past 4 minutes.
No new scopes.

**Since v2.65** one slice of the rule is live (`dedupeFindSameTime19hz_` in
`src/Dedupe.js`): a venue-source listing merges into a 19hz one-off at the same
venue with exactly the same start time (24 of 24 such shadow pairs were the same
show). Off with `DEDUPE_SAME_TIME_OFF = 1`. Those pairs no longer reach the log;
the rest (The List, same source, 19hz weekly, near times) still do.

## Yoshi's (`src/Yoshis.js`, v2.41)

The calendar page lists multi-night runs as one row ("Fri 12.11 to Sun 12.13").
The build fetches each run's detail page (one parallel `fetchAll`, at most 30) for
its real nights, show times and per-night sold-out; two sets a night become one
listing at the first set's time, sold out only when every set is. If a detail page
can't be read, the run falls back to every day of its range (a week at most, else
the first night only). Date math is on UTC fields, so it doesn't depend on the
script time zone (`test/yoshis.test.js` runs in Pacific time). No new scopes.

## Venues read from their own sites (`src/VenueSites.js`, v2.105 to v2.107)

Rooms The List and 19hz cover only in part: Kuumbwa Jazz (The Events Calendar's
month pages; its JSON API gives Apps Script only 10 events), Rancho Nicasio (that
API), Ashkenaz and Ivy Room (the request their VenuePilot calendar makes), Cafe du Nord with the
Swedish American Hall, Moe's Alley, Guild Theatre and Sweetwater (HTML). One `VENUE_SITES` row and one pure parser each.
First pages are fetched together; later pages (Kuumbwa, Moe's) wait 10 s in between,
as those sites' robots.txt asks. A venue that fails gives 0 shows and a health
alert under its own key; the rest carry on. Two sets a night become one listing.

Another venue with a VenuePilot calendar needs only its account number, the
`accountIds` in its page source. To add a venue: a row in `VENUE_SITES`, its key in `BUILD_HEALTH_SOURCES`,
`BUILD_HEALTH_OPTIONAL` (`Health.js`) and `TREND_LABELS` (`WeeklyHealth.js`), a
fixture and a test. `testVenueSites()` in the editor logs what every site gives and
writes nothing. The Freight is left out: its site answers scripts with a bot check.

## Parser tests (`test/`)

`node --test apps-script/test/*.test.js` (Node 20+, no install; Cloud Shell has it).
The GitHub Action **Apps Script tests** runs the same thing on every push/PR that
touches `apps-script/`, twice: `TZ=UTC` and `TZ=America/Los_Angeles` (the zone
Apps Script runs in). Date math that only works in one zone fails one pass; run
`TZ=America/Los_Angeles node --test ...` locally to match production.
`test/timezones.test.js` covers the zone/DST cases from the v2.42 audit, and the
harness's `Utilities.formatDate` honors the zone it's given.

- `harness.js` loads `src/*.js` into a Node `vm` with stubbed Apps Script services
  and the clock frozen at the fixture capture time, so tests run the deployed code
  as-is (no build step, no copy of the parsers).
- `fixtures/` holds saved pages for foopee (The List), 19hz, Paramount and two DICE
  venues, plus `*.expected.json` snapshots of what each parser returned.
- A parser code change that alters output fails the snapshot check. If the change is
  intended: `UPDATE_SNAPSHOTS=1 node --test apps-script/test/*.test.js` and commit.
- When a site changes its markup, run **Actions > Capture parser fixtures > Run
  workflow** on main. It saves fresh pages to a `fixtures-refresh-<run>` branch and
  fails if a parser returns nothing on them.

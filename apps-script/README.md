# Bay Shows Builder (Apps Script)

Source for the Apps Script project that builds the event feed
(The List via foopee with riotlist fallback, 19hz, Ticketmaster, SeatGeek,
Eventbrite, Eventim, DICE, Yoshi's, Paramount, DNA Lounge; MusicBrainz/Last.fm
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
| `LASTFM_API_KEY` | Last.fm artist tags |

Optional: `ALERT_EMAIL` (recipient for build health alerts; defaults to the
account the build runs as).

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

The production `/exec` URL in `index.html` is pinned to a deployment version, so a
`clasp push` alone does not change what the PWA sees. Always `redeploy` the
**existing** deployment id; `clasp deploy` would mint a new URL.

Treat GitHub as the source of truth: if you edit in the online editor, `clasp pull`
and commit promptly, or the next `clasp push` will overwrite those edits.

## Build health alerts (`src/Health.js`)

Each `buildBayShows` run compares per-source counts (rl, hz, yoshis, paramount,
tm, sg, eb, eventim, dice, and the final total) with the median of the last 7
runs, stored in the `BUILD_HEALTH` Script Property. It emails when a source
returns 0, falls below half of a baseline of 20 or more, is disabled for lack of
an API key, or when the build aborts. Same problem set: at most one email a day.
Problems clear: one all-clear email.

Editor helpers: `testBuildHealthAlert` (send a test email; run once after deploy
to authorize the mail and email scopes), `showBuildHealth`, `resetBuildHealth`.

## Parser tests (`test/`)

`node --test apps-script/test/*.test.js` (Node 20+, no install; Cloud Shell has it).
The GitHub Action **Apps Script tests** runs the same thing on every push/PR that
touches `apps-script/`.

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

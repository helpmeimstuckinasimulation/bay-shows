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

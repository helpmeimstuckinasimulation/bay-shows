# Working on Bay Shows

- Changes go through pull requests; never push to `main`.
- **Every change to the app updates the public docs in the same PR**: add a line to `docs/CHANGELOG.md` and update
  `docs/USER_GUIDE.md` where it describes what changed (then set its "Covers version"). A change to `apps-script/src` or the
  Worker that people would notice gets a **Listings** line in the change log. CI checks the version numbers.
- Those two files are public and written for people who use the app: plain words, no code names, no personal details. Leave
  owner-only tools out of the guide.
- After the merge they are copied into the Google Docs the app links to (`apps-script/src/PublicDocs.js`). Don't edit the
  Docs: the next copy overwrites them. One line per paragraph or bullet; only headings, bullets, bold and links are supported.
- An app release bumps the version in `index.html` (header and `APP_RELEASE`) and `sw.js` (`APP_VERSION`, `CACHE_VERSION`).
- Tests: `node --test apps-script/test/*.test.js`, in both `TZ=UTC` and `TZ=America/Los_Angeles`.

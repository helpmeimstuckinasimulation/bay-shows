#!/usr/bin/env bash
# Saves live sample pages into fixtures/ and records the capture time.
# Run by .github/workflows/capture-fixtures.yml (GitHub runners can reach these
# sites; Claude's sandbox can't). Then regenerate snapshots:
#   UPDATE_SNAPSHOTS=1 node --test apps-script/test/*.test.js
set -euo pipefail
mkdir -p "$(dirname "$0")/fixtures"
cd "$(dirname "$0")/fixtures"
UA='Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
# Same headers as fetchUrl() in Code.js; Paramount answers 406 without an HTML Accept.
ACCEPT='Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
fail=0
get() {  # get <file> <url>
  local code
  code=$(curl -sSL --compressed -A "$UA" -H "$ACCEPT" -H 'Accept-Language: en-US,en;q=0.5' --max-time 60 -o "$1.tmp" -w '%{http_code}' "$2" || echo 000)
  if [[ "$code" == 200 && -s "$1.tmp" ]]; then
    mv "$1.tmp" "$1"; echo "ok   $code $(wc -c <"$1")b $1"
  else
    rm -f "$1.tmp"; echo "FAIL $code $2" >&2; fail=1
  fi
}
get foopee-by-date-0.html   'http://www.foopee.com/punk/the-list/by-date.0.html'
get foopee-by-date-1.html   'http://www.foopee.com/punk/the-list/by-date.1.html'
get 19hz.html               'https://19hz.info/eventlisting_BayArea.php'
# paramount.html: the site returns 406 to GitHub runners; refresh it by hand from a browser (see the note at the top of the file).
get dice-halcyon-sf-mabv.html 'https://dice.fm/venue/halcyon-sf-mabv'
get dice-crybaby-mxo7v.html   'https://dice.fm/venue/crybaby-mxo7v'
node ../scrub.js ./*.html   # cwd is test/fixtures
# Pacific time, since that's what the Apps Script project runs in.
printf '{\n  "captured_at": "%s"\n}\n' "$(TZ=America/Los_Angeles date +%Y-%m-%dT%H:%M:%S%:z)" > manifest.json
exit $fail

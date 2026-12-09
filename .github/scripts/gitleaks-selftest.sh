#!/usr/bin/env bash
# Proves .gitleaks.toml only quiets the localStorage key-name constants: each
# planted fake secret must still be caught, and the known false positive must not.
# Fake secrets are generated at runtime (@R@ = random alnum, @B@ = random base32)
# so this file never trips the scan. gitleaks' own generic-api-key filters
# (stopwords, entropy) occasionally pass a random value even with the default
# config, so each "leak" case uses a value the default config catches, then
# asserts ours catches it too.
# Usage: gitleaks-selftest.sh <gitleaks binary> <repo root>
set -euo pipefail
GL=$1; ROOT=$(cd "$2" && pwd)
DEFAULT_CFG=$(mktemp); printf '[extend]\nuseDefault = true\n' > "$DEFAULT_CFG"
rnd() { head -c 96 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c "$1"; }
b32() { head -c 96 /dev/urandom | base32 | tr -dc 'A-Z2-7' | head -c "$1"; }
fill() { local s=$1; while [[ $s == *@R@* ]]; do s=${s/@R@/$(rnd 32)}; done
         while [[ $s == *@B@* ]]; do s=${s/@B@/$(b32 16)}; done; printf '%s' "$s"; }
scan() { # scan <config> <line> -> prints leak|clean
  local d rc=0; d=$(mktemp -d); printf '%s\n' "$2" > "$d/index.html"
  "$GL" dir "$d" --config "$1" --no-banner --exit-code 9 >/dev/null 2>&1 || rc=$?
  rm -rf "$d"
  case $rc in 0) echo clean;; 9) echo leak;; *) echo "gitleaks error $rc" >&2; exit 1;; esac
}
fail=0
check() { # check <expect> <label> <template>
  local line got probe
  if [ "$1" = leak ]; then
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      line=$(fill "$3")
      # Probe with allowlisted key-name constants stripped, so the default
      # config has to flag the planted value itself, not the known false
      # positive sharing its line ("key after an allowed one").
      probe=$(printf '%s' "$line" | sed -E "s/const [A-Z][A-Z0-9_]*_KEY *= *'bay-[a-z0-9]+(-[a-z0-9]+)*-v[0-9]+';//g")
      [ "$(scan "$DEFAULT_CFG" "$probe")" = leak ] && break
    done
  else
    line=$3
    # Must be a real false positive under the default rules, or the case proves nothing.
    [ "$(scan "$DEFAULT_CFG" "$line")" = leak ] || { echo "FAIL  $2: default config doesn't flag it"; fail=1; return; }
  fi
  got=$(scan "$ROOT/.gitleaks.toml" "$line")
  if [ "$got" = "$1" ]; then echo "ok    $2 -> $got"; else echo "FAIL  $2 -> $got (expected $1): $line"; fail=1; fi
}
check clean "storage key name"              "const PREFS_KEY    = 'bay-prefs-v18';"
check clean "another storage key name"      "const TICKETS_KEY  = 'bay-tickets-v1';"
check leak  "real-looking value, same name" "const PREFS_KEY = '@R@';"
check leak  "bay- prefix but random tail"   "const PREFS_KEY = 'bay-@R@';"
check leak  "new API key constant"          "const SEATGEEK_KEY = '@R@';"
check leak  "lowercase name, bay- value"    "const apiKey = 'bay-@R@-v1';"
check leak  "key after an allowed one"      "const PREFS_KEY = 'bay-prefs-v18'; const EB_API_KEY = '@R@';"
check leak  "AWS access key"                "const k = 'AKIA@B@';"
check leak  "GitHub token"                  "const t = 'ghp_@R@1234';"
rm -f "$DEFAULT_CFG"
exit $fail

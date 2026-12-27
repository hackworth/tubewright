#!/usr/bin/env bash
# Checks that a running copy serves the whole app: scripts/check-site.sh <url> [index.html]
# With the built index.html, first waits for that version to be the one being served.
set -euo pipefail
url=${1%/}

if [ -n "${2:-}" ]; then
  want=$(grep -oE 'assets/index-[^"]+\.js' "$2" | head -n1)
  for i in $(seq 30); do
    if curl -fsS "$url/" | grep -qF "$want" && curl -fsS -o /dev/null "$url/$want"; then break; fi
    [ "$i" -lt 30 ] || { echo "Gave up waiting for $want"; exit 1; }
    sleep 3
  done
fi

page=$(curl -fsS --retry 20 --retry-delay 1 --retry-all-errors "$url/")
grep -q '<title>Tubewright</title>' <<<"$page"

# Every script and stylesheet the page asks for.
files=$(grep -oE '(src|href)="\./[^"]+"' <<<"$page" | cut -d'"' -f2)
grep -q '\.js$' <<<"$files"
grep -q '\.css$' <<<"$files"
for f in $files demo-cage.step demo-header.step; do
  curl -fsS -o /dev/null -w "%{http_code} %{content_type} $f\n" "$url/${f#./}"
done

# The page must stop the app talking to other servers, and must not be kept past a new release.
head=$(curl -fsSI "$url/")
grep -i "^content-security-policy: default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" <<<"$head"
grep -iE '^cache-control: .*(no-cache|max-age=0)' <<<"$head"
# A missing file must not be remembered as missing.
if curl -sI "$url/assets/missing.js" | grep -i '^cache-control:.*immutable'; then echo "404s are cached"; exit 1; fi
echo "Site OK"

#!/usr/bin/env bash
# Checks that a running copy serves the whole app: scripts/check-site.sh <url>
set -euo pipefail
url=${1%/}

page=$(curl -fsS --retry 20 --retry-delay 1 --retry-all-errors "$url/")
grep -q '<title>Tubewright</title>' <<<"$page"

# Every script and stylesheet the page asks for.
files=$(grep -oE '(src|href)="\./[^"]+"' <<<"$page" | cut -d'"' -f2)
grep -q '\.js$' <<<"$files"
grep -q '\.css$' <<<"$files"
for f in $files demo-cage.step demo-joint.step; do
  curl -fsS -o /dev/null -w "%{http_code} %{content_type} $f\n" "$url/${f#./}"
done

# The page must stop the app talking to other servers, and must not be kept past a new release.
head=$(curl -fsSI "$url/")
grep -i "^content-security-policy: default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" <<<"$head"
grep -iE '^cache-control: .*(no-cache|max-age=0)' <<<"$head"
script=$(grep -m1 '\.js$' <<<"$files")
curl -fsSI "$url/${script#./}" | grep -i '^cache-control: public, max-age=31536000, immutable'
echo "Site OK"

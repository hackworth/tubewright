#!/usr/bin/env bash
# Starts an image and checks that it serves the app: scripts/check-image.sh <image>
set -euo pipefail

id=$(docker run -d -p 127.0.0.1::8080 "$1")
trap 'docker logs "$id"; docker rm -f "$id" >/dev/null' EXIT
url="http://$(docker port "$id" 8080/tcp | head -n1)"

page=$(curl -fsS --retry 20 --retry-delay 1 --retry-all-errors "$url/")
grep -q '<title>Tubewright</title>' <<<"$page"

# Every script and stylesheet the page asks for.
files=$(grep -oE '(src|href)="\./[^"]+"' <<<"$page" | cut -d'"' -f2)
grep -q '\.js$' <<<"$files"
grep -q '\.css$' <<<"$files"
for f in $files demo-cage.step demo-joint.step; do
  curl -fsS -o /dev/null -w "%{http_code} %{content_type} $f\n" "$url/${f#./}"
done

# The header that stops the app talking to other servers.
curl -fsSI "$url/" | grep -i "^content-security-policy: default-src 'self'"
echo "Image OK"

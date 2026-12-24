#!/usr/bin/env bash
# Starts an image and checks that it serves the app: scripts/check-image.sh <image>
set -euo pipefail

id=$(docker run -d -p 127.0.0.1::8080 "$1")
trap 'docker logs "$id"; docker rm -f "$id" >/dev/null' EXIT
"$(dirname "$0")/check-site.sh" "http://$(docker port "$id" 8080/tcp | head -n1)"

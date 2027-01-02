#!/bin/bash
# Unpacks a package and starts it. usage: test/package.sh <package.tar.gz> [emulator for another processor]
set -euo pipefail
PACKAGE=$(realpath "$1"); RUN=${2:-}; VERSION=$(sed -n 's/^version = "\([^"]*\)".*/\1/p' "$(dirname "$0")/../gateway/Cargo.toml" | head -1)
T=$(mktemp -d); trap 'kill $PID 2>/dev/null || true; rm -rf "$T"' EXIT; PID=
tar -xzf "$PACKAGE" -C "$T"; cd "$T"
[ -f rdp-web.service ] && [ -f LICENSE ] && grep -q freerdp THIRD-PARTY.txt
[ "$($RUN ./rdp-web-gateway --version)" = "rdp-web $VERSION" ]
printf 'listen="127.0.0.1:18080"\nudp="127.0.0.1:18443"\nnetworks=[]\n' > test.toml
$RUN ./rdp-web-gateway test.toml & PID=$!
curl -fsS --retry 20 --retry-connrefused --retry-delay 1 -o page.html http://localhost:18080/
grep -q '<title>rdp-web</title>' page.html
curl -fsS http://localhost:18080/api/machines | grep -qxF '{"machines":[],"searching":true,"places":null}'
curl -fsS -o core.wasm http://localhost:18080/core/rdpcore.wasm
[ "$(head -c 4 core.wasm | od -An -tx1 | tr -d ' ')" = 0061736d ]
echo "ok   $(basename "$PACKAGE") $VERSION"

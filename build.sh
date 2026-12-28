#!/bin/bash
# Builds the gateway, page included, for x86-64 and ARM64 Linux into release/.
# First time only: core/build-deps.sh, core/build-freerdp.sh and core/build-client.sh (see docs/development.md).
set -euo pipefail
cd "$(dirname "$0")"
[ -f public/core/rdpcore.wasm ] || { echo "public/core is missing, see docs/development.md" >&2; exit 1; }
npm ci --silent; npm run build
mkdir -p release
# compilers for the cryptography's assembly; it uses no C library
export CC_x86_64_unknown_linux_musl=gcc CC_aarch64_unknown_linux_musl=aarch64-linux-gnu-gcc
rm -f release/*
cp LICENSE release/; node licenses.mjs
for name in x86_64:amd64 aarch64:arm64; do
  arch=${name%:*}
  (cd gateway && cargo build --release --locked --target $arch-unknown-linux-musl)
  tar -czf release/rdp-web-gateway-linux-${name#*:}.tar.gz -C "$PWD/release" LICENSE THIRD-PARTY.txt -C "$PWD/gateway" rdp-web.toml rdp-web.service \
    -C "$PWD/gateway/target/$arch-unknown-linux-musl/release" rdp-web-gateway
done
rm release/LICENSE release/THIRD-PARTY.txt
(cd release && sha256sum -- *.tar.gz > SHA256SUMS)
ls -l release

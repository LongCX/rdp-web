#!/bin/bash
# Static WebAssembly builds of FreeRDP's dependencies (zlib, OpenSSL, Opus) into $WASM/prefix.
# Needs emcc on PATH.
set -euo pipefail
WASM=${WASM:-/opt/wasm}; P=$WASM/prefix; mkdir -p "$P" "$WASM/src"; cd "$WASM/src"
export CFLAGS="-pthread -O3 -msimd128"
[ -d zlib ] || git clone -q --depth 1 -b v1.3.1 https://github.com/madler/zlib.git
[ -d openssl ] || git clone -q --depth 1 -b openssl-3.5.4 https://github.com/openssl/openssl.git
if [ ! -d opus ]; then
  curl -fsSL -o opus.tgz https://downloads.xiph.org/releases/opus/opus-1.5.2.tar.gz
  echo "65c1d2f78b9f2fb20082c38cbe47c951ad5839345876e46941612ee87f9a7ce1  opus.tgz" | sha256sum -c --quiet
  tar -xzf opus.tgz; mv opus-1.5.2 opus; rm opus.tgz
fi
[ -f "$P/lib/libopus.a" ] || { emcmake cmake -G Ninja -S opus -B opus/b -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$P" -DBUILD_SHARED_LIBS=OFF -DOPUS_BUILD_PROGRAMS=OFF -DOPUS_BUILD_TESTING=OFF && ninja -C opus/b install; }
[ -f "$P/lib/libz.a" ] || { emcmake cmake -G Ninja -S zlib -B zlib/b -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$P" -DBUILD_SHARED_LIBS=OFF -DZLIB_BUILD_EXAMPLES=OFF && ninja -C zlib/b install; rm -f "$P"/lib/libz.so*; }
[ -f "$P/lib/libssl.a" ] || (cd openssl && emconfigure ./Configure linux-generic32 no-asm no-shared no-dso no-engine no-afalgeng no-ui-console no-tests no-docs --prefix="$P" --libdir=lib \
  && sed -i 's|^CROSS_COMPILE=.*|CROSS_COMPILE=|' Makefile && emmake make -j"$(nproc)" build_libs && emmake make install_dev)

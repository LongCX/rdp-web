#!/bin/bash
# Compiles the C files here against the FreeRDP libraries into public/core/rdpcore.{js,wasm}.
set -euo pipefail
cd "$(dirname "$0")"; WASM=${WASM:-/opt/wasm}; P=$WASM/prefix; mkdir -p ../public/core
# library.js has its own sound output and microphone input
JS=$(find "$P" -name '*emscripten.js' ! -name 'rdpsnd*' ! -name 'audin*' -o -name 'h264_webcodecs.js' | sed 's/^/--js-library=/')
L=$P/lib
emcc -O3 -msimd128 -pthread -DWITHOUT_FREERDP_3x_DEPRECATED client.c clipboard.c net.c events.c -Wl,--wrap=pipe2,--wrap=poll,--wrap=read,--wrap=write,--wrap=close,--wrap=fcntl -o ../public/core/rdpcore.js \
  -I"$P/include/freerdp3" -I"$P/include/winpr3" --js-library=library.js $JS \
  -Wl,--start-group "$L/libfreerdp-client3.a" "$L/libfreerdp3.a" "$L/libwinpr3.a" -Wl,--end-group "$L/libssl.a" "$L/libcrypto.a" "$L/libz.a" "$L/libopus.a" \
  -sMODULARIZE -sEXPORT_ES6 -sENVIRONMENT=worker -sALLOW_MEMORY_GROWTH -sINITIAL_MEMORY=128MB -sMAXIMUM_MEMORY=1GB -sSTACK_SIZE=1MB -sDEFAULT_PTHREAD_STACK_SIZE=1MB \
  -sPTHREAD_POOL_SIZE=8 -sFORCE_FILESYSTEM -sINCOMING_MODULE_JS_API=print,printErr,locateFile,wasmMemory \
  -sEXPORTED_RUNTIME_METHODS=ccall,HEAPU8 -sEXPORTED_FUNCTIONS=_malloc,_free -Wno-pthreads-mem-growth "$@"
cp "$P/lib/freerdp3/audin_emscripten_worklet.js" ../public/core/
ls -la ../public/core

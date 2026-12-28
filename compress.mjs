// After `vite build`: a Brotli copy beside every text and WebAssembly file, which the gateway sends as it is.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { brotliCompressSync, constants } from 'node:zlib';

for (const name of readdirSync('dist', { recursive: true })) {
  if (!/\.(html|js|css|wasm)$/.test(name)) continue;
  const data = readFileSync(`dist/${name}`);
  writeFileSync(
    `dist/${name}.br`,
    brotliCompressSync(data, {
      params: {
        [constants.BROTLI_PARAM_QUALITY]: 11,
        [constants.BROTLI_PARAM_LGWIN]: 24,
        [constants.BROTLI_PARAM_SIZE_HINT]: data.length,
      },
    }),
  );
}

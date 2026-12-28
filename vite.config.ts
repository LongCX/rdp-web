import { defineConfig } from 'vite';

// SharedArrayBuffer (WebAssembly threads) needs a cross-origin isolated page
const headers = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };
const gateway = 'http://127.0.0.1:8080'; // `npm run dev` uses a gateway running here

export default defineConfig({
  server: { headers, proxy: { '/api': gateway, '/rdp': { target: gateway, ws: true } } },
  build: { target: 'es2022' },
  worker: { format: 'es' },
});

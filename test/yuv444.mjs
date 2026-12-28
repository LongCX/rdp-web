// packs a picture into AVC444's two layouts and compares what Yuv444 makes of it with the specified result
import { createRequire } from 'node:module';
import { rolldown } from 'rolldown';
const { chromium } = createRequire(import.meta.url)('playwright');
const js = (
  await (
    await rolldown({ input: new URL('../src/worker/yuv444.ts', import.meta.url).pathname })
  ).generate({ format: 'iife', name: 'R' })
).output[0].code;
const b = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const p = await b.newPage();
p.on('pageerror', (e) => console.log('PE', e.message));
await p.addScriptTag({ content: js });
const result = await p.evaluate(() => {
  const W = 96,
    H = 80,
    bad = [];
  let seed = 7;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const plane = () => {
    const d = new Uint8Array(W * H);
    for (let y = 0; y < H; y += 1)
      for (let x = 0; x < W; x++) d[y * W + x] = x % 7 && rnd(3) ? d[y * W + x - 1] : rnd(256);
    return d;
  };
  const clip = (v) => Math.max(0, Math.min(255, v));
  for (const version of [1, 2])
    for (const interleaved of [false, true])
      for (const lumaOnly of [false, true]) {
        const Y = plane(),
          U = plane(),
          V = plane();
        const at = (d, x, y) => d[y * W + x];
        const avg = (d, x, y) => (at(d, x, y) + at(d, x + 1, y) + at(d, x, y + 1) + at(d, x + 1, y + 1)) >> 2;
        const make = () => [new Uint8Array(W * H), new Uint8Array((W * H) / 4), new Uint8Array((W * H) / 4)];
        const main = make(),
          aux = make(),
          h = W / 2;
        main[0].set(Y);
        for (let y = 0; y < H; y += 2)
          for (let x = 0; x < W; x += 2) {
            const i = (y / 2) * h + x / 2;
            main[1][i] = avg(U, x, y);
            main[2][i] = avg(V, x, y);
            if (version === 1) {
              aux[1][i] = at(U, x + 1, y);
              aux[2][i] = at(V, x + 1, y);
            }
          }
        if (version === 1) {
          for (let k = 0; k < H / 2; k++) {
            const row = 16 * (k >> 3) + (k % 8);
            for (let x = 0; x < W; x++) {
              aux[0][row * W + x] = at(U, x, 2 * k + 1);
              aux[0][(row + 8) * W + x] = at(V, x, 2 * k + 1);
            }
          }
        } else {
          for (let y = 0; y < H; y++)
            for (let x = 0; x < h; x++) {
              aux[0][y * W + x] = at(U, 2 * x + 1, y);
              aux[0][y * W + x + h] = at(V, 2 * x + 1, y);
            }
          for (let y = 0; y < H / 2; y++)
            for (let x = 0; x < W / 4; x++) {
              aux[1][y * h + x] = at(U, 4 * x, 2 * y + 1);
              aux[1][y * h + x + W / 4] = at(V, 4 * x, 2 * y + 1);
              aux[2][y * h + x] = at(U, 4 * x + 2, 2 * y + 1);
              aux[2][y * h + x + W / 4] = at(V, 4 * x + 2, 2 * y + 1);
            }
        }
        const pack = ([y, u, v]) => {
          const data = new Uint8Array((W * H * 3) / 2);
          data.set(y);
          let layout;
          if (interleaved) {
            for (let i = 0; i < u.length; i++) {
              data[W * H + 2 * i] = u[i];
              data[W * H + 2 * i + 1] = v[i];
            }
            layout = [
              { offset: 0, stride: W },
              { offset: W * H, stride: W },
            ];
          } else {
            data.set(u, W * H);
            data.set(v, (W * H * 5) / 4);
            layout = [
              { offset: 0, stride: W },
              { offset: W * H, stride: h },
              { offset: (W * H * 5) / 4, stride: h },
            ];
          }
          return { width: W, height: H, interleaved, data, layout };
        };
        const r = new R.Yuv444(W, H),
          all = [[0, 0, W, H]],
          part = [[16, 16, 32, 48]];
        r.add('luma', pack(main), all);
        if (!lumaOnly) r.add('chroma' + version, pack(aux), part);
        r.paint(all);
        const c = new OffscreenCanvas(W, H).getContext('2d');
        c.drawImage(r.canvas, 0, 0);
        const got = c.getImageData(0, 0, W, H).data;
        r.close();
        let wrong = 0,
          first;
        for (let y = 0; y < H; y++)
          for (let x = 0; x < W; x++) {
            const full = !lumaOnly && x >= 16 && x < 48 && y >= 16 && y < 64;
            const colour = (d) => {
              const m = avg(d, x & ~1, y & ~1);
              if (!full) return m;
              if (x & 1 || y & 1) return at(d, x, y);
              const s = clip(4 * m - at(d, x + 1, y) - at(d, x, y + 1) - at(d, x + 1, y + 1));
              return Math.abs(s - m) < 30 ? m : s;
            };
            const l = at(Y, x, y) * 256,
              u = colour(U) - 128,
              v = colour(V) - 128,
              want = [(l + 403 * v) >> 8, (l - 48 * u - 120 * v) >> 8, (l + 475 * u) >> 8].map(clip),
              i = (y * W + x) * 4;
            if (want.some((q, k) => q !== got[i + k])) {
              wrong++;
              first ??= [x, y, want, [...got.slice(i, i + 3)]];
            }
          }
        if (wrong) bad.push({ version, interleaved, lumaOnly, wrong, first });
      }
  return bad;
});
await b.close();
console.log(result.length ? result : 'yuv444 ok');
process.exit(result.length ? 1 : 0);

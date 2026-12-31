// drives the real Renderer with synthetic operations and compares pixels with a plain reference model
import { createRequire } from 'node:module';
import { rolldown } from 'rolldown';
const { chromium } = createRequire(import.meta.url)('playwright');
const js = (
  await (
    await rolldown({ input: new URL('../src/worker/render.ts', import.meta.url).pathname })
  ).generate({ format: 'iife', name: 'R' })
).output[0].code;
const b = await chromium.launch();
const p = await b.newPage();
p.on('pageerror', (e) => console.log('PE', e.message));
// only a secure page has WebCodecs
await p.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '<title>render</title>' }));
await p.goto('http://localhost/');
await p.addScriptTag({ content: js });
const result = await p.evaluate(async () => {
  const W = 320,
    H = 200;
  const cv = new OffscreenCanvas(W, H);
  let acks = [];
  const r = new R.Renderer(
    [cv],
    [{ x: 0, y: 0, width: W, height: H }],
    (id) => acks.push(id),
    () => {},
    (m) => console.log(m),
  );
  const u = (...v) => new Uint8Array(new Uint16Array(v).buffer);
  let bad = [];
  let fid = 0;
  const surf = {},
    cache = {};
  let out = new Uint32Array(W * H).fill(0xff000000),
    maps = {};
  const S = (id, w, h) => (surf[id] = { w, h, d: new Uint32Array(w * h).fill(0xff000000) });
  const blit = (dst, dx, dy, src, sx, sy, w, h) => {
    const t = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) t.push(src.d[(sy + y) * src.w + sx + x]);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const X = dx + x,
          Y = dy + y;
        if (X >= 0 && Y >= 0 && X < dst.w && Y < dst.h) dst.d[Y * dst.w + X] = t[y * w + x];
      }
  };
  let seed = 5;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const compose = () => {
    for (const id in maps) {
      const m = maps[id],
        s = surf[id];
      if (s) blit({ w: W, h: H, d: out }, m[0], m[1], s, 0, 0, s.w, s.h);
    }
  };
  const check = (n) => {
    const d = new Uint32Array(cv.getContext('2d').getImageData(0, 0, W, H).data.buffer);
    let c = 0;
    for (let i = 0; i < d.length; i++) c += d[i] !== out[i];
    if (c) bad.push(n + ':' + c);
  };
  const frame = (f) => {
    r.op(5, ++fid, 0, 0, 0, 0, null);
    f();
    r.op(6, fid, 0, 0, 0, 0, null);
  };
  r.op(1, W, H, 0, 0, 0, null);
  const run = (id, w, h, mx, my, n) => {
    r.op(2, id, w, h, 0, 0, null);
    S(id, w, h);
    r.op(4, id, mx, my, 0, 0, null);
    maps = { [id]: [mx, my] };
    compose();
    for (let k = 0; k < n; k++) {
      frame(() => {
        for (let j = 0; j < 4; j++) {
          const a = 1 + rnd(90),
            c = 1 + rnd(70),
            x = rnd(w - a),
            y = rnd(h - c),
            s = surf[id];
          switch (rnd(5)) {
            case 0: {
              const px = new Uint32Array(a * c).map(() => 0xff000000 | rnd(0xffffff));
              r.op(8, id, x, y, a, c, new Uint8Array(px.buffer.slice(0)));
              blit(s, x, y, { w: a, d: px }, 0, 0, a, c);
              break;
            }
            case 1: {
              const q = rnd(0xffffff);
              r.op(9, id, q, 0, 0, 0, u(x, y, x + a, y + c));
              const v = 0xff000000 | ((q & 255) << 16) | (q & 0xff00) | (q >> 16);
              blit(s, x, y, { w: a, d: new Uint32Array(a * c).fill(v) }, 0, 0, a, c);
              break;
            }
            case 2: {
              const X = rnd(w - a),
                Y = rnd(h - c);
              r.op(10, id, id, 0, 0, 0, u(x, y, x + a, y + c, X, Y));
              blit(s, X, Y, s, x, y, a, c);
              break;
            }
            case 3: {
              const t = rnd(40);
              r.op(11, id, t, 0, 0, 0, u(x, y, x + a, y + c));
              const e = { w: a, h: c, d: new Uint32Array(a * c) };
              blit(e, 0, 0, s, x, y, a, c);
              cache[t] = e;
              break;
            }
            case 4: {
              const t = rnd(40),
                e = cache[t];
              if (e) {
                r.op(12, id, t, 0, 0, 0, u(x, y));
                blit(s, x, y, e, 0, 0, e.w, e.h);
              }
            }
          }
        }
      });
      compose();
      check(id + '/' + k);
    }
  };
  run(1, W, H, 0, 0, 150); // covers the desktop: drawn straight to the screen
  frame(() => {});
  r.op(3, 1, 0, 0, 0, 0, null);
  delete surf[1];
  run(2, W, H, 0, 0, 60); // replaced surface
  r.op(3, 2, 0, 0, 0, 0, null);
  delete surf[2];
  run(3, 200, 150, 30, 20, 100); // smaller, offset surface
  // two canvases next to each other, 200 + 120 wide: one surface across both, then one for each
  const two = [new OffscreenCanvas(1, 1), new OffscreenCanvas(1, 1)],
    regions = [
      { x: 120, y: 0, width: 200, height: H },
      { x: 0, y: 20, width: 120, height: 100 },
    ];
  let told = 0;
  const q = new R.Renderer(
    two,
    regions,
    () => {},
    () => {},
    () => told++,
    () => {},
    () => {},
  );
  q.op(1, W, H, 0, 0, 0, null);
  const colour = (c, x, y) => [...two[c].getContext('2d').getImageData(x, y, 1, 1).data].slice(0, 3).join();
  const expect = (n, got, want) => {
    if (got !== want) bad.push(n + ' ' + got);
  };
  const red = u(0, 0, W, H),
    px = (id, x, y, rgb) => q.op(8, id, x, y, 1, 1, new Uint8Array([...rgb, 255]));
  q.op(2, 1, W, H, 0, 0, null);
  q.op(4, 1, 0, 0, 0, 0, null);
  q.op(9, 1, 0xff0000, 0, 0, 0, red);
  px(1, 120, 0, [1, 2, 3]);
  px(1, 119, 119, [4, 5, 6]);
  expect('across a', colour(0, 0, 0), '1,2,3');
  expect('across b', colour(1, 119, 99), '4,5,6');
  expect('across c', colour(0, 199, 199), '255,0,0');
  q.op(3, 1, 0, 0, 0, 0, null);
  q.op(2, 2, 200, H, 0, 0, null);
  q.op(4, 2, 120, 0, 0, 0, null);
  q.op(2, 3, 120, 100, 0, 0, null);
  q.op(4, 3, 0, 20, 0, 0, null);
  px(2, 5, 6, [7, 8, 9]);
  px(3, 7, 8, [10, 11, 12]);
  px(-1, 0, 20, [13, 14, 15]);
  px(-1, 319, 0, [16, 17, 18]);
  expect('own a', colour(0, 5, 6), '7,8,9');
  expect('own b', colour(1, 7, 8), '10,11,12');
  expect('desktop a', colour(1, 0, 0), '13,14,15');
  expect('desktop b', colour(0, 199, 0), '16,17,18');
  q.op(1, 640, 480, 0, 0, 0, null);
  expect('one monitor only', two.map((c) => c.width + 'x' + c.height).join(), '640x480,1x1');
  expect('regions told', '' + told, '2');
  // H.264, whose pictures are whole blocks of 16 pixels: 208 rows for a desktop of 200. As in Safari, which draws all
  // of a video picture whatever part it is asked for.
  const drawImage = OffscreenCanvasRenderingContext2D.prototype.drawImage;
  OffscreenCanvasRenderingContext2D.prototype.drawImage = function (source, ...at) {
    if (source instanceof VideoFrame && at.length === 8) at = at.slice(4);
    drawImage.call(this, source, ...at);
  };
  const film = new OffscreenCanvas(W, 208),
    paint = film.getContext('2d');
  const h264 = (above, below) =>
    new Promise((done, failed) => {
      paint.fillStyle = above;
      paint.fillRect(0, 0, W, 100);
      paint.fillStyle = below;
      paint.fillRect(0, 100, W, 108);
      const encoder = new VideoEncoder({
        output: (chunk) => {
          const data = new Uint8Array(chunk.byteLength);
          chunk.copyTo(data);
          done(data);
        },
        error: failed,
      });
      encoder.configure({ codec: 'avc1.42001f', width: W, height: 208, bitrate: 4e6, avc: { format: 'annexb' } });
      const picture = new VideoFrame(film, { timestamp: 0 });
      encoder.encode(picture, { keyFrame: true });
      picture.close();
      encoder.flush().then(() => encoder.close());
    });
  const screen = new OffscreenCanvas(1, 1);
  let painted = () => {},
    pictures = 0,
    lost = 0;
  const v = new R.Renderer(
    [screen],
    [{ x: 0, y: 0, width: W, height: H }],
    () => {},
    () => painted(),
    () => {},
    () => lost++,
    (m) => bad.push(m),
  );
  const video = async (above, below, ...rects) => {
    const data = await h264(above, below),
      bytes = new Uint8Array(rects.length * 8 + data.length);
    bytes.set(u(...rects.flat()));
    bytes.set(data, rects.length * 8);
    const shown = new Promise((done) => (painted = done));
    v.op(5, ++pictures, 0, 0, 0, 0, null);
    v.op(7, 1, rects.length, 0, 0, 0, bytes);
    v.op(6, pictures, 0, 0, 0, 0, null);
    await shown;
  };
  // which of the three colours is strongest: H.264 does not keep them exactly
  const seen = (x, y) => {
    const [r, g, b] = screen.getContext('2d').getImageData(x, y, 1, 1).data;
    return r > g && r > b ? 'red' : g > b ? 'green' : 'blue';
  };
  const colours = (n, want, ...places) => expect(n, places.map(([x, y]) => seen(x, y)).join(), want);
  v.op(1, W, H, 0, 0, 0, null);
  v.op(2, 1, W, H, 0, 0, null);
  v.op(4, 1, 0, 0, 0, 0, null);
  await video('#f00', '#00f', [0, 0, W, H]);
  colours('video, all of it', 'red,red,blue,blue', [5, 5], [160, 97], [160, 102], [5, 199]);
  await video('#0f0', '#f00', [64, 32, 128, 96]);
  colours('video, one part', 'green,green,red,blue', [66, 34], [126, 94], [130, 60], [5, 199]);
  await video('#00f', '#0f0', [0, 40, 64, 104], [256, 60, W, H]);
  colours('video, two parts', 'blue,green,blue,green', [2, 97], [2, 102], [258, 97], [318, 102]);
  colours('video, beside them', 'red,red,green,blue', [2, 38], [300, 58], [66, 34], [128, 190]);
  OffscreenCanvasRenderingContext2D.prototype.drawImage = drawImage;
  // A decoder that fails says so once, with the picture that is lost, and goes on with the next key frame.
  expect('nothing lost', '' + lost, '0');
  const decode = VideoDecoder.prototype.decode;
  VideoDecoder.prototype.decode = function (chunk) {
    VideoDecoder.prototype.decode = decode;
    decode.call(this, new EncodedVideoChunk({ type: 'key', timestamp: chunk.timestamp, data: new Uint8Array(99) }));
  };
  const complaints = bad.length;
  await video('#0f0', '#0f0', [0, 0, W, H]);
  if (bad.splice(complaints).length !== 1) bad.push('a failure should be in the log');
  expect('one lost', '' + lost, '1');
  colours('the old picture stays', 'blue', [2, 97]);
  const later = new Promise((done) => (painted = done));
  v.op(5, ++pictures, 0, 0, 0, 0, null);
  v.op(7, 1, 1, 0, 0, 0, new Uint8Array([...u(0, 0, W, H), 0, 0, 0, 1, 0x41, 0x9a, 0x02])); // no key frame
  v.op(6, pictures, 0, 0, 0, 0, null);
  await later;
  expect('and the next', '' + lost, '2');
  await video('#0f0', '#0f0', [0, 0, W, H]);
  colours('a key frame helps', 'green', [2, 97]);
  expect('no more', '' + lost, '2');
  return {
    frames: fid,
    acks: acks.length,
    ordered: acks.every((a, i) => a === i + 1),
    bad: bad.slice(0, 8),
    nbad: bad.length,
  };
});
await b.close();
console.log(result);
process.exit(result.nbad || !result.ordered || result.acks !== result.frames ? 1 : 0);

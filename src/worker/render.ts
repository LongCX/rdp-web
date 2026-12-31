// Owns every RDP surface and the visible canvas. Operations arrive in protocol order; those of one
// RDP frame are applied together, once all of the frame's video has been decoded, so a
// half-composed frame is never shown.

import { fixSps } from './sps';
import { bounds, type Region } from '../session/layout';
import { planes, Yuv444, type Planes, type Rect } from './yuv444';

const enum Op {
  // keep in sync with core/client.c
  Reset = 1,
  Create,
  Delete,
  Map,
  Start,
  End,
  Video,
  Pixels,
  Fill,
  Copy,
  ToCache,
  FromCache,
  Evict,
  Video444 = 21,
}

type Ctx = OffscreenCanvasRenderingContext2D;
interface Surface {
  ctx: Ctx;
  w: number;
  h: number;
  map?: { x: number; y: number; w: number; h: number };
  yuv?: Yuv444;
}
/** One canvas on screen, and the part of the desktop that it shows. */
interface Output {
  ctx: Ctx;
  region: Region;
}
interface Frame {
  id: number | null;
  ops: (() => void)[];
  pending: number;
  ended: boolean;
  acked: boolean;
  at: number;
}
interface CacheEntry {
  src: OffscreenCanvas;
  x: number;
  y: number;
  w: number;
  h: number;
  cell: number;
}

export interface FrameInfo {
  arrived: number;
  painted: number;
}

const context = (canvas: OffscreenCanvas): Ctx => {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('no 2D canvas');
  ctx.imageSmoothingEnabled = false;
  return ctx;
};

/** Finds the first NAL unit of the given type; -1 when there is none. */
function findNal(d: Uint8Array, type: number): number {
  for (let i = 0; i + 3 < d.length; i++) {
    if (d[i + 2] > 1) {
      i += 2;
      continue;
    }
    if (d[i] === 0 && d[i + 1] === 0 && d[i + 2] === 1 && (d[i + 3] & 31) === type) return i + 3;
  }
  return -1;
}

/** Servers list changes as many small tiles: joins neighbours in a row, then equal rows. */
function mergeRects(r: Uint16Array): Rect[] {
  const tiles: Rect[] = [];
  for (let i = 0; i + 3 < r.length; i += 4) {
    if (r[i + 2] > r[i] && r[i + 3] > r[i + 1]) tiles.push([r[i], r[i + 1], r[i + 2] - r[i], r[i + 3] - r[i + 1]]);
  }
  const join = (list: Rect[], a: 0 | 1) => {
    // a: the axis to join along
    const b = a ? 0 : 1,
      out: Rect[] = [];
    list.sort((p, q) => p[b] - q[b] || p[b + 2] - q[b + 2] || p[a] - q[a]);
    for (const t of list) {
      const last = out[out.length - 1];
      if (last && last[b] === t[b] && last[b + 2] === t[b + 2] && last[a] + last[a + 2] === t[a])
        last[a + 2] += t[a + 2];
      else out.push(t);
    }
    return out;
  };
  return join(join(tiles, 0), 1);
}

const hex = (n: number) => n.toString(16).padStart(2, '0');

/** One H.264 stream. Every submitted picture is answered exactly once, with null if it was lost. */
class Video {
  private decoder?: VideoDecoder;
  private waiting: ((f: VideoFrame | null) => void)[] = [];
  private codec = '';
  private time = 0;

  /**
   * lost: a picture could not be decoded, and none can be before the next key frame.
   * software: the pictures' planes are read back, which is slow from a hardware decoder.
   */
  constructor(
    private lost: () => void,
    private log: (m: string) => void,
    private software = false,
  ) {}

  submit(data: Uint8Array, done: (f: VideoFrame | null) => void) {
    const key = findNal(data, 5) >= 0;
    if (key) {
      const sps = findNal(data, 7);
      const codec = sps < 0 ? this.codec : `avc1.${hex(data[sps + 1])}${hex(data[sps + 2])}${hex(data[sps + 3])}`;
      if (sps >= 0) data = fixSps(data, sps);
      if (codec && (codec !== this.codec || this.decoder?.state !== 'configured')) this.open(codec);
    }
    if (this.decoder?.state !== 'configured') {
      this.lost();
      return done(null);
    }
    this.waiting.push(done);
    this.decoder.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: this.time++, data }));
  }

  private open(codec: string) {
    this.close();
    this.codec = codec;
    const decoder: VideoDecoder = new VideoDecoder({
      output: (f) => {
        const done = this.waiting.shift();
        if (done) done(f);
        else f.close();
      },
      error: (e) => {
        this.log(`H.264: ${e.message}`);
        if (this.decoder !== decoder) return;
        if (this.waiting.length) this.lost();
        this.fail();
      },
    });
    decoder.configure({
      codec,
      hardwareAcceleration: this.software ? 'prefer-software' : 'no-preference',
      optimizeForLatency: true, // colours and picture order come from fixSps
    });
    this.decoder = decoder;
  }

  private fail() {
    for (const done of this.waiting.splice(0)) done(null);
  }

  close() {
    if (this.decoder && this.decoder.state !== 'closed') this.decoder.close();
    this.decoder = undefined;
    this.fail();
  }
}

/** Bitmap cache. Windows fills it with thousands of small tiles, so those share large canvases. */
class Cache {
  private static readonly cell = 64;
  private static readonly side = 32; // cells per page side
  private entries = new Map<number, CacheEntry>();
  private pages: Ctx[] = [];
  private free: number[] = [];

  put(slot: number, src: OffscreenCanvas, x: number, y: number, w: number, h: number) {
    this.evict(slot);
    if (w <= 0 || h <= 0) return;
    let ctx: Ctx,
      dx = 0,
      dy = 0,
      cell = -1;
    if (w <= Cache.cell && h <= Cache.cell) {
      if (!this.free.length) {
        const n = Cache.side * Cache.side;
        for (let i = n - 1; i >= 0; i--) this.free.push(this.pages.length * n + i);
        this.pages.push(context(new OffscreenCanvas(Cache.side * Cache.cell, Cache.side * Cache.cell)));
      }
      cell = this.free.pop()!;
      const i = cell % (Cache.side * Cache.side);
      ctx = this.pages[Math.floor(cell / (Cache.side * Cache.side))];
      dx = (i % Cache.side) * Cache.cell;
      dy = Math.floor(i / Cache.side) * Cache.cell;
    } else {
      ctx = context(new OffscreenCanvas(w, h));
    }
    ctx.drawImage(src, x, y, w, h, dx, dy, w, h);
    this.entries.set(slot, { src: ctx.canvas, x: dx, y: dy, w, h, cell });
  }

  get(slot: number) {
    return this.entries.get(slot);
  }

  evict(slot: number) {
    const e = this.entries.get(slot);
    if (e && e.cell >= 0) this.free.push(e.cell);
    this.entries.delete(slot);
  }
}

export class Renderer {
  private outputs: Output[];
  private wanted: (Region | null)[];
  private surfaces = new Map<number, Surface>();
  private cache = new Cache();
  private frames: Frame[] = [];
  private current: Frame | null = null;

  constructor(
    canvases: OffscreenCanvas[],
    regions: Region[],
    private onAck: (id: number) => void,
    private onPainted: (info: FrameInfo) => void,
    private onRegions: (regions: Region[]) => void,
    private onLost: () => void,
    private log: (m: string) => void,
  ) {
    this.outputs = canvases.map((c, i) => ({ ctx: context(c), region: regions[i] }));
    this.wanted = regions;
  }

  /** The monitors asked for, one for each canvas; used once the server's desktop has their size. */
  expect(regions: (Region | null)[]) {
    this.wanted = regions;
  }

  /** One more canvas, empty until the server's desktop has grown. */
  extend(canvas: OffscreenCanvas) {
    this.outputs.push({ ctx: context(canvas), region: { x: 0, y: 0, width: 0, height: 0 } });
    this.wanted = [...this.wanted, null];
  }

  /** Returns false when the operation is not a drawing one. */
  op(
    op: number,
    a: number,
    b: number,
    c: number,
    d: number,
    e: number,
    bytes: Uint8Array<ArrayBuffer> | null,
  ): boolean {
    const u16 = () => new Uint16Array(bytes!.buffer, 0, bytes!.length >> 1);
    switch (op) {
      case Op.Start:
        this.current = { id: a, ops: [], pending: 0, ended: false, acked: false, at: performance.now() };
        this.frames.push(this.current);
        return true;
      case Op.End:
        if (this.current) this.current.ended = true;
        this.current = null;
        this.acknowledge();
        this.flush();
        return true;
      case Op.Video:
        this.video(a, b, bytes!);
        return true;
      case Op.Video444:
        this.video444(a, b, c, d, e, bytes!);
        return true;
      case Op.Reset:
        this.add(() => this.resize(a, b));
        return true;
      case Op.Create:
        this.endStream(a);
        this.add(() => {
          this.remove(a);
          this.surfaces.set(a, { ctx: context(new OffscreenCanvas(b, c)), w: b, h: c });
        });
        return true;
      case Op.Delete:
        this.endStream(a);
        this.add(() => this.remove(a));
        return true;
      case Op.Map:
        this.add(() => this.map(a, b, c, d, e));
        return true;
      case Op.Pixels:
        this.add(() => {
          const image = new ImageData(new Uint8ClampedArray(bytes!.buffer), d, e);
          if (a < 0) for (const o of this.outputs) o.ctx.putImageData(image, b - o.region.x, c - o.region.y);
          else this.draw(a, b, c, d, e, (ctx) => ctx.putImageData(image, b, c));
        });
        return true;
      case Op.Fill:
        this.add(() => {
          const r = u16();
          for (let i = 0; i + 3 < r.length; i += 4) {
            const [x, y, w, h] = [r[i], r[i + 1], r[i + 2] - r[i], r[i + 3] - r[i + 1]];
            this.draw(a, x, y, w, h, (ctx) => {
              ctx.fillStyle = '#' + b.toString(16).padStart(6, '0');
              ctx.fillRect(x, y, w, h);
            });
          }
        });
        return true;
      case Op.Copy:
        this.add(() => {
          const src = this.surfaces.get(a),
            r = u16(),
            w = r[2] - r[0],
            h = r[3] - r[1];
          if (!src || w <= 0 || h <= 0) return;
          for (let i = 4; i + 1 < r.length; i += 2) {
            this.draw(b, r[i], r[i + 1], w, h, (ctx) =>
              ctx.drawImage(src.ctx.canvas, r[0], r[1], w, h, r[i], r[i + 1], w, h),
            );
          }
        });
        return true;
      case Op.ToCache:
        this.add(() => {
          const src = this.surfaces.get(a),
            r = u16();
          if (src) this.cache.put(b, src.ctx.canvas, r[0], r[1], r[2] - r[0], r[3] - r[1]);
        });
        return true;
      case Op.FromCache:
        this.add(() => {
          const t = this.cache.get(b),
            p = u16();
          if (!t) return;
          for (let i = 0; i + 1 < p.length; i += 2) {
            this.draw(a, p[i], p[i + 1], t.w, t.h, (ctx) =>
              ctx.drawImage(t.src, t.x, t.y, t.w, t.h, p[i], p[i + 1], t.w, t.h),
            );
          }
        });
        return true;
      case Op.Evict:
        this.add(() => this.cache.evict(a));
        return true;
      default:
        return false;
    }
  }

  close() {
    for (const v of this.streams.values()) v.close();
    for (const s of this.surfaces.values()) s.yuv?.close();
    this.streams.clear();
    this.surfaces.clear();
    this.frames = [];
  }

  private add(fn: () => void) {
    if (this.current) {
      this.current.ops.push(fn);
      return;
    }
    // outside a frame: a frame of its own that needs no acknowledgement
    this.frames.push({ id: null, ops: [fn], pending: 0, ended: true, acked: true, at: performance.now() });
    this.flush();
  }

  private streams = new Map<number, Video>();

  /** Later pictures for this surface id start a new stream; earlier ones may still be decoding. */
  private endStream(id: number) {
    const stream = this.streams.get(id);
    this.streams.delete(id);
    if (stream) this.add(() => stream.close());
  }

  /** The frame that a picture belongs to, and the stream that decodes it. */
  private decoding(id: number, software: boolean): [Frame, Video] {
    const frame = this.current ?? { id: null, ops: [], pending: 0, ended: true, acked: true, at: performance.now() };
    if (!this.current) this.frames.push(frame);
    // decoding starts before earlier frames are painted, so the stream is kept outside the surface
    let stream = this.streams.get(id);
    if (!stream) this.streams.set(id, (stream = new Video(this.onLost, this.log, software)));
    return [frame, stream];
  }

  private video(id: number, rects: number, bytes: Uint8Array<ArrayBuffer>) {
    const [frame, stream] = this.decoding(id, false);
    const r = new Uint16Array(bytes.buffer, 0, rects * 4);
    let picture: VideoFrame | null = null;
    frame.pending++;
    frame.ops.push(() => {
      if (!picture) return;
      this.drawPicture(id, picture, mergeRects(r));
      picture.close();
    });
    stream.submit(bytes.subarray(rects * 8), (f) => {
      picture = f;
      frame.pending--;
      this.flush();
    });
  }

  /** contents: 0 brightness and colours, 1 only brightness, 2 only colours; +16 for version 2. */
  private video444(
    id: number,
    contents: number,
    rects: number,
    rects2: number,
    size: number,
    bytes: Uint8Array<ArrayBuffer>,
  ) {
    const [frame, stream] = this.decoding(id, true);
    const colours = contents & 16 ? ('chroma2' as const) : ('chroma1' as const),
      start = (rects + rects2) * 8;
    const parts: { kind: 'luma' | 'chroma1' | 'chroma2'; data: Uint8Array; rects: Rect[]; planes: Planes | null }[] = [
      {
        kind: (contents & 3) === 2 ? colours : 'luma',
        data: bytes.subarray(start, start + size),
        rects: mergeRects(new Uint16Array(bytes.buffer, 0, rects * 4)),
        planes: null,
      },
    ];
    if (!(contents & 3))
      parts.push({
        kind: colours,
        data: bytes.subarray(start + size),
        rects: mergeRects(new Uint16Array(bytes.buffer, rects * 8, rects2 * 4)),
        planes: null,
      });
    frame.pending += parts.length;
    frame.ops.push(() => {
      const s = this.surfaces.get(id);
      if (!s) return;
      const painted: Rect[] = [];
      for (const p of parts) {
        if (!p.planes) continue;
        s.yuv ??= new Yuv444(s.w, s.h);
        s.yuv.add(p.kind, p.planes, p.rects);
        painted.push(...p.rects);
      }
      if (!painted.length) return;
      s.yuv!.paint(painted);
      this.drawPicture(id, s.yuv!.canvas, painted);
    });
    for (const p of parts)
      stream.submit(p.data, async (f) => {
        p.planes = f && (await planes(f));
        frame.pending--;
        this.flush();
      });
  }

  /**
   * The browser converts the whole picture's colours on every drawImage, so it is drawn once. Safari squeezes all of a
   * video picture into the place meant for a part, so it is drawn whole and only let through where it changed.
   */
  private drawPicture(id: number, picture: VideoFrame | OffscreenCanvas, rects: Rect[]) {
    let [left, top, right, bottom] = [Infinity, Infinity, 0, 0];
    for (const [x, y, w, h] of rects) {
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x + w);
      bottom = Math.max(bottom, y + h);
    }
    this.draw(id, left, top, right - left, bottom - top, (ctx) => {
      ctx.save();
      ctx.beginPath();
      for (const rect of rects) ctx.rect(...rect);
      ctx.clip();
      ctx.drawImage(picture, 0, 0);
      ctx.restore();
    });
  }

  private flush() {
    while (this.frames.length) {
      const f = this.frames[0];
      if (!f.ended || f.pending) return;
      this.frames.shift();
      this.acknowledge();
      for (const op of f.ops) op();
      if (f.id !== null) this.onPainted({ arrived: f.at, painted: performance.now() });
    }
  }

  /**
   * Servers slow down when acknowledgements are late, so a frame is acknowledged on arrival as long
   * as at most one other is still being decoded; beyond that the delay is what holds the server back.
   */
  private acknowledge() {
    for (const f of this.frames.slice(0, 2)) {
      if (!f.ended) return;
      if (!f.acked) {
        f.acked = true;
        this.onAck(f.id!);
      }
    }
  }

  /** Draws on a surface and, unless the surface is the visible canvas itself, on screen. */
  private draw(id: number, x: number, y: number, w: number, h: number, paint: (ctx: Ctx) => void) {
    const s = this.surfaces.get(id);
    if (!s || w <= 0 || h <= 0) return;
    paint(s.ctx);
    if (s.map && !this.direct(s)) this.show(s, x, y, w, h);
  }

  private direct(s: Surface) {
    return this.outputs.some((o) => o.ctx === s.ctx);
  }

  private show(s: Surface, x: number, y: number, w: number, h: number) {
    const m = s.map!,
      kx = m.w / s.w,
      ky = m.h / s.h;
    const dx = m.x + x * kx,
      dy = m.y + y * ky,
      dw = w * kx,
      dh = h * ky;
    for (const { ctx, region: r } of this.outputs) {
      if (dx >= r.x + r.width || dy >= r.y + r.height || dx + dw <= r.x || dy + dh <= r.y) continue;
      ctx.drawImage(s.ctx.canvas, x, y, w, h, dx - r.x, dy - r.y, dw, dh);
    }
  }

  private map(id: number, x: number, y: number, w: number, h: number) {
    const s = this.surfaces.get(id);
    if (!s) return;
    if (this.direct(s)) this.detach(s);
    const m = (s.map = { x, y, w: w || s.w, h: h || s.h });
    this.show(s, 0, 0, s.w, s.h);
    // the usual case, a surface that covers one canvas: draw straight to the screen
    if (m.w !== s.w || m.h !== s.h) return;
    const o = this.outputs.find(({ region: r }) => r.x === x && r.y === y && r.width === s.w && r.height === s.h);
    if (!o) return;
    for (const other of this.surfaces.values()) if (other.ctx === o.ctx) this.detach(other);
    s.ctx = o.ctx;
  }

  /** Gives a surface that was drawing straight to the screen its own canvas again. */
  private detach(s: Surface) {
    const own = context(new OffscreenCanvas(s.w, s.h));
    own.drawImage(s.ctx.canvas, 0, 0);
    s.ctx = own;
  }

  private remove(id: number) {
    this.surfaces.get(id)?.yuv?.close();
    this.surfaces.delete(id);
  }

  private resize(w: number, h: number) {
    const nothing: Region = { x: 0, y: 0, width: 0, height: 0 };
    let regions = this.wanted.map((r) => r ?? nothing);
    // a server with only one monitor, or with its own idea of the size: all of it on the first canvas
    if (String(bounds(regions)) !== String([w, h]))
      regions = regions.map((_, i) => (i ? nothing : { x: 0, y: 0, width: w, height: h }));
    const same = (a: Region, b: Region) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
    if (
      this.outputs.every(
        (o, i) =>
          same(o.region, regions[i]) &&
          o.ctx.canvas.width === (regions[i].width || 1) &&
          o.ctx.canvas.height === (regions[i].height || 1),
      )
    )
      return;
    for (const s of this.surfaces.values()) if (this.direct(s)) this.detach(s);
    this.outputs.forEach((o, i) => {
      o.region = regions[i];
      o.ctx.canvas.width = regions[i].width || 1;
      o.ctx.canvas.height = regions[i].height || 1;
      o.ctx.imageSmoothingEnabled = false;
    });
    this.onRegions(regions);
  }
}

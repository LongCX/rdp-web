// Hosts the WebAssembly core (network and protocol on its own thread) and the renderer.
import { Clipboard } from './clipboard';
import { Pace } from './pace';
import { Recovery } from './recovery';
import { Renderer } from './render';
import type { Monitor } from '../session/layout';
import { Socket } from './socket';
import { Yuv444 } from './yuv444';
import { Input, type Capture, type Connect, type FromWorker, type ToWorker } from './protocol';

interface Core {
  ccall(name: string, ret: 'number' | null, types: string[], args: unknown[]): number;
  _rd_input(type: number, a: number, b: number, c: number): void;
  _rd_cert_answer(ok: number): void;
  _malloc(size: number): number;
  HEAPU8: Uint8Array;
}
const enum Op {
  Cursor = 14,
  CursorSet,
  Certificate,
  State,
  ClipOffer,
  ClipWanted,
  ClipData,
  FileWanted = 22,
  FileData,
} // keep in sync with core/client.c

const post = (m: FromWorker) => self.postMessage(m);
const log = (text: string) => post({ type: 'log', text });
let core: Core | undefined;
let renderer: Renderer | undefined;
const pace = new Pace();
const recovery = new Recovery((visible) => core?._rd_input(Input.Visible, visible ? 1 : 0, 0, 0));

/** As core/client.c's Monitor; freed there. */
function monitorsForCore(monitors: Monitor[]) {
  const numbers = Int32Array.from(monitors.flatMap((m) => [m.x, m.y, m.width, m.height, m.scale, ...m.millimetres]));
  const p = core!._malloc(numbers.byteLength);
  core!.HEAPU8.set(new Uint8Array(numbers.buffer), p);
  return p;
}

// ---- statistics: frames painted, arrival-to-paint time, input-to-next-frame time
let painted: number[] = [];
let paintMs: number[] = [];
let responses: number[] = [];
let inputAt = 0;
let received = 0;
let soundAt = 0; // when sound last arrived; 0 while the page's output sleeps
const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1];
setInterval(() => {
  const now = performance.now();
  if (soundAt && now - soundAt > 5000) {
    soundAt = 0;
    post({ type: 'sound', on: false });
  }
  painted = painted.filter((t) => now - t < 1000);
  post({
    type: 'stats',
    stats: {
      fps: painted.length,
      mbps: (received * 8 * 2) / 1e6, // every half second
      paintMs: paintMs.length ? median(paintMs) : 0,
      responseMs: responses.length ? median(responses) : null,
    },
  });
  paintMs = [];
  received = 0;
  if (responses.length > 15) responses = responses.slice(-15);
}, 500);

// ---- cursors
const cursors = new Map<number, string>();
let cursorWanted = 0;
async function addCursor(id: number, w: number, h: number, x: number, y: number, px: Uint8Array<ArrayBuffer>) {
  const canvas = new OffscreenCanvas(w, h);
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(px.buffer), w, h), 0, 0);
  const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  cursors.set(id, `url(data:image/png;base64,${btoa(text)}) ${x} ${y}, default`);
  if (cursorWanted === id) showCursor(id);
}
function showCursor(id: number) {
  cursorWanted = id;
  const css = id < 0 ? 'none' : id === 0 ? 'default' : cursors.get(id);
  if (css) post({ type: 'cursor', css });
}

/** Copies into the core's memory; freed there. */
function give(data: Uint8Array) {
  const p = core!._malloc(data.length || 1);
  if (p) core!.HEAPU8.set(data, p);
  return p;
}
const clipboard = new Clipboard(
  {
    offer: (mask) => core?._rd_input(Input.ClipOffer, mask, 0, 0),
    request: (format) => core?._rd_input(Input.ClipRequest, format, 0, 0),
    answer(data) {
      if (!core) return;
      const p = data ? give(data) : 0;
      core._rd_input(Input.ClipAnswer, p, p ? data!.length : 0, 0);
    },
    file: {
      request(stream, index, wantsSize, position, size) {
        // as core/clipboard.h's FilePiece
        if (!core) return;
        const piece = Int32Array.of(
          stream,
          index,
          wantsSize ? 1 : 0,
          position | 0,
          Math.floor(position / 2 ** 32),
          size,
        );
        core._rd_input(Input.FileRequest, give(new Uint8Array(piece.buffer)), 0, 0);
      },
      answer(stream, data) {
        core?._rd_input(Input.FileAnswer, data ? give(data) : 0, data?.length ?? 0, stream);
      },
    },
  },
  {
    clip: (clip) => post({ type: 'clipboard', clip }),
    files: (list) => post({ type: 'files', list }),
    progress: (progress) => post({ type: 'progress', progress }),
  },
);

/** Files for the browser's download list first go to its private storage, whatever their size. */
async function save(folder?: FileSystemDirectoryHandle) {
  if (folder) return void (await clipboard.save(folder));
  const root = await navigator.storage.getDirectory(),
    now = Date.now();
  for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) {
    if (now - Number(name) > 3600_000) await root.removeEntry(name, { recursive: true }); // long downloaded
  }
  post({ type: 'saved', files: await clipboard.save(await root.getDirectoryHandle(String(now), { create: true })) });
}

// ---- a dead network can stay unnoticed for long: when nothing arrives, ask the gateway
let heard = 0,
  silentChecks = 0,
  established = false;
setInterval(async () => {
  if (!established || performance.now() - heard < 5000) {
    silentChecks = 0;
    return;
  }
  try {
    await fetch('/api/ping', { cache: 'no-store', signal: AbortSignal.timeout(4000) });
    silentChecks = 0;
  } catch {
    if (++silentChecks >= 2 && established) {
      established = false;
      post({ type: 'closed', code: 0, reason: '', lost: true });
    }
  }
}, 3000);

// ---- microphone: the page captures, the core's memory receives
const captures = new Map<number, { failed(): void; released?(): void }>();

const silent = (pcm: ArrayBuffer) => new Int16Array(pcm).every((v) => v >= -2 && v <= 2);

// Loaded while the user still types the password; every session has a worker of its own.
const url = new URL('/core/rdpcore.js', self.location.origin).href;
let m: Connect;
let onOp: (
  op: number,
  a: number,
  b: number,
  c: number,
  d: number,
  e: number,
  bytes: Uint8Array<ArrayBuffer> | null,
) => void;
let unreachable = '';
/** The core may use up to 1 GB, but phones refuse to set that much aside. */
function memory() {
  for (let maximum = 16384; ; maximum /= 2) {
    // pages of 64 KB
    try {
      return new WebAssembly.Memory({ initial: 2048, maximum, shared: true });
    } catch (e) {
      if (maximum <= 4096) throw e;
    }
  }
}
const loaded: Promise<Core> = import(/* @vite-ignore */ url).then(({ default: create }) =>
  create({
    wasmMemory: memory(),
    openSocket: () =>
      new Socket(m.gateway, m.udp, {
        using: (udp) => post({ type: 'network', udp }),
        unreachable: (why) => {
          unreachable = why;
        },
        received: (bytes) => {
          heard = performance.now();
          received += bytes;
          pace.received(bytes, performance.now());
        },
      }),
    onAudio(pcm: ArrayBuffer, channels: number, rate: number, volume: number, queued: (ms: number) => void) {
      if (!m.sound) return;
      // some servers never stop sending, only fall silent
      if (silent(pcm)) {
        if (!soundAt) return queued(0);
      } else {
        if (!soundAt) post({ type: 'sound', on: true });
        soundAt = performance.now();
      }
      m.sound.onmessage = (e) => queued(e.data);
      m.sound.postMessage({ pcm, channels, rate, volume }, [pcm]);
    },
    onMicrophone(capture: Capture, failed: () => void) {
      captures.set(capture.id, { failed });
      post({ type: 'microphone', capture });
    },
    onMicrophoneStop(id: number, released: () => void) {
      captures.get(id)!.released = released;
      post({ type: 'microphoneStop', id });
    },
    print: log,
    printErr: log,
    onOp: (...args: Parameters<typeof onOp>) => onOp(...args),
  }),
);
loaded.catch(() => {}); // connect() reports it

async function connect(request: Connect) {
  m = request;
  const draw = (renderer = new Renderer(
    m.canvases,
    m.monitors,
    (id) => core?._rd_input(Input.Ack, id, m.pace && pace.free(performance.now()) ? 1 : 0, 0),
    (info) => {
      painted.push(info.painted);
      paintMs.push(info.painted - info.arrived);
      if (inputAt && performance.timeOrigin + info.arrived > inputAt) {
        responses.push(performance.timeOrigin + info.painted - inputAt);
        inputAt = 0;
      }
    },
    (regions) => post({ type: 'regions', regions }),
    () => recovery.lost(),
    log,
  ));
  const text = new TextDecoder();
  onOp = (op, a, b, c, d, e, bytes) => {
    if (draw.op(op, a, b, c, d, e, bytes)) return;
    switch (op) {
      case Op.Cursor:
        if (bytes) void addCursor(a, b, c, d, e, bytes);
        else cursors.delete(a);
        break;
      case Op.CursorSet:
        showCursor(a);
        break;
      case Op.Certificate:
        post({ type: 'certificate', fingerprint: text.decode(bytes!) });
        break;
      case Op.ClipOffer:
        clipboard.offered(a, b, c, d, e);
        break;
      case Op.ClipWanted:
        void clipboard.wanted(a);
        break;
      case Op.ClipData:
        clipboard.data(bytes);
        break;
      case Op.FileWanted: {
        const [stream, index, wantsSize, low, high, size] = new Int32Array(bytes!.buffer);
        clipboard.fileWanted(stream, index, !!wantsSize, (high >>> 0) * 2 ** 32 + (low >>> 0), size >>> 0);
        break;
      }
      case Op.FileData:
        clipboard.fileData(a, b ? (bytes ?? new Uint8Array()) : null);
        break;
      case Op.State:
        established = !!a;
        if (a) post({ type: 'connected' });
        else {
          draw.close();
          post({
            type: 'closed',
            code: b,
            reason: unreachable ? `gateway ${unreachable}` : bytes ? text.decode(bytes) : '',
            lost: !!c,
          });
        }
        break;
    }
  };
  core = await loaded;
  const rc = core.ccall(
    'rd_start',
    'number',
    ['string', 'number', 'string', 'string', 'string', 'number', 'number', 'number', 'number'],
    [
      m.host,
      m.port,
      m.user,
      m.domain,
      m.password,
      monitorsForCore(m.monitors),
      m.monitors.length,
      !m.h264 ? 0 : (m.avc444 ?? Yuv444.supported()) ? 2 : 1,
      m.microphone ? 1 : 0,
    ],
  );
  if (rc) post({ type: 'closed', code: rc, reason: 'could not start', lost: false });
}

self.onmessage = ({ data: m }: MessageEvent<ToWorker>) => {
  switch (m.type) {
    case 'connect':
      connect(m).catch((e) => post({ type: 'closed', code: -1, reason: String(e), lost: false }));
      break;
    case 'input':
      if (m.at && !inputAt) inputAt = m.at;
      core?._rd_input(m.kind, m.a, m.b, m.c);
      break;
    case 'canvas':
      renderer?.extend(m.canvas);
      break;
    case 'layout': {
      renderer?.expect(m.monitors);
      const shown = m.monitors.filter((x) => x !== null);
      if (core) core._rd_input(Input.Resize, monitorsForCore(shown), shown.length, 0);
      break;
    }
    case 'visible':
      recovery.seen(m.visible);
      break;
    case 'certificate':
      core?._rd_cert_answer(m.ok ? 1 : 0);
      break;
    case 'clipboard':
      clipboard.local(m.clip);
      break;
    case 'microphone': {
      const c = captures.get(m.id);
      if (m.state === 'failed') c?.failed();
      else {
        captures.delete(m.id);
        c?.released?.();
      }
      break;
    }
    case 'save':
      save(m.folder).catch(() => {});
      break; // reported as progress
    case 'stopSaving':
      clipboard.stopSaving();
      break;
    case 'stop':
      core?._rd_input(Input.Stop, 0, 0, 0);
      break;
  }
};

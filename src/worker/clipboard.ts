// Converts between the browser's clipboard contents and the Windows clipboard formats, and runs
// the exchange with the remote side. Lives in the worker; src/page-clipboard.ts is the page's half.

import { decodeList, Download, Upload, type Entry, type FileChannel, type Progress, type Remote } from './files.ts';

export interface Clip {
  text?: string;
  html?: string;
  png?: Blob;
  files?: Entry[];
}

const Kind = { Text: 0, Html: 1, Png: 2, Dib: 3, Files: 4 }; // enum ClipKind in core/clipboard.h

export interface Channel {
  offer(mask: number): void;
  request(format: number): void;
  answer(data: Uint8Array | null): void;
  file: FileChannel;
}

export interface Listener {
  clip(clip: Clip): void;
  /** Files were copied on the other PC; empty: something else was. */
  files(list: Remote[]): void;
  progress(p: Progress): void;
}

export class Clipboard {
  private mine: Clip = {};
  private waiting?: (data: Uint8Array<ArrayBuffer> | null) => void;
  private newest = 0;
  private work: Promise<void> = Promise.resolve();

  private channel: Channel;
  private listener: Listener;
  private upload?: Upload;
  private download?: Download;
  private remote: (Remote | null)[] = [];

  constructor(channel: Channel, listener: Listener) {
    this.channel = channel;
    this.listener = listener;
  }

  /** The browser's clipboard has new contents. */
  local(clip: Clip) {
    this.mine = clip;
    this.newest++; // drops a remote copy still being fetched
    if (clip.files) this.upload = new Upload(clip.files, this.channel.file, (p) => this.listener.progress(p)); // else a paste may still be reading the last ones
    this.forget();
    this.channel.offer(
      (clip.text ? 1 << Kind.Text : 0) |
        (clip.html ? 1 << Kind.Html : 0) |
        (clip.png ? (1 << Kind.Png) | (1 << Kind.Dib) : 0) |
        (clip.files ? 1 << Kind.Files : 0),
    );
  }

  /** The remote side pastes. */
  async wanted(kind: number) {
    const { text, html, png, files } = this.mine;
    let data: Uint8Array | null = null;
    try {
      if (kind === Kind.Text && text) data = encodeText(text);
      if (kind === Kind.Files && files) data = this.upload!.list();
      if (kind === Kind.Html && html) data = encodeHtml(html);
      if (kind === Kind.Png && png) data = new Uint8Array(await png.arrayBuffer());
      if (kind === Kind.Dib && png) data = await encodeDib(png);
    } catch {
      /* answered as failed */
    }
    this.channel.answer(data);
  }

  fileWanted(stream: number, index: number, wantsSize: boolean, position: number, size: number) {
    if (this.upload) void this.upload.wanted(stream, index, wantsSize, position, size);
    else this.channel.file.answer(stream, null);
  }

  fileData(stream: number, bytes: Uint8Array<ArrayBuffer> | null) {
    this.download?.data(stream, bytes);
  }

  /** Saves the files last copied on the other PC; resolves to those directly in the folder. */
  save(folder: FileSystemDirectoryHandle) {
    this.download?.stop();
    this.download = new Download(this.channel.file, (p) => this.listener.progress(p));
    return this.download.run(this.remote, folder);
  }

  stopSaving() {
    this.download?.stop();
  }

  private forget() {
    if (this.remote.length) this.listener.files([]);
    this.remote = [];
  }

  /** The remote clipboard has new contents, available as these format ids (0: not available). */
  offered(text: number, html: number, png: number, dib: number, files = 0) {
    const turn = ++this.newest;
    this.forget();
    // answers carry no id, so only one request is made at a time
    this.work = this.work
      .then(async () => {
        if (turn !== this.newest) return;
        const clip: Clip = {};
        if (files) {
          const d = await this.fetch(files);
          if (!d || turn !== this.newest) return;
          this.remote = decodeList(d);
          this.listener.files(this.remote.filter((f) => f !== null));
          return;
        }
        if (text) {
          const t = await this.fetch(text),
            h = html && turn === this.newest ? await this.fetch(html) : null;
          if (t) clip.text = decodeText(t);
          if (h) clip.html = decodeHtml(h);
        } else if (png || dib) {
          const d = await this.fetch(png || dib);
          if (d) clip.png = png ? new Blob([d], { type: 'image/png' }) : await decodeDib(d);
        }
        if (turn === this.newest && (clip.text || clip.png)) this.listener.clip(clip);
      })
      .catch(() => {});
  }

  data(bytes: Uint8Array<ArrayBuffer> | null) {
    this.waiting?.(bytes);
    this.waiting = undefined;
  }

  private fetch(format: number) {
    return new Promise<Uint8Array<ArrayBuffer> | null>((resolve) => {
      const timer = setTimeout(() => this.data(null), 15000);
      this.waiting = (d) => {
        clearTimeout(timer);
        resolve(d);
      };
      this.channel.request(format);
    });
  }
}

export function encodeText(text: string): Uint8Array {
  const s = text.replace(/\r?\n/g, '\r\n') + '\0',
    out = new Uint16Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return new Uint8Array(out.buffer);
}

export function decodeText(data: Uint8Array): string {
  return new TextDecoder('utf-16le')
    .decode(data)
    .replace(/\0[^]*$/, '')
    .replace(/\r\n/g, '\n');
}

// CF_HTML: a text header with byte offsets, then UTF-8 HTML with the copied part marked
export function encodeHtml(html: string): Uint8Array {
  const before = '<html><body>\r\n<!--StartFragment-->',
    after = '<!--EndFragment-->\r\n</body></html>';
  const part = html.replace(/<!--(Start|End)Fragment-->/g, '').replace(/^[^]*<body[^>]*>|<\/body>[^]*$/gi, '');
  const bytes = (s: string) => new TextEncoder().encode(s).length;
  const header = (a: number, b: number, c: number, d: number) =>
    'Version:0.9\r\n' +
    Object.entries({ StartHTML: a, EndHTML: b, StartFragment: c, EndFragment: d })
      .map(([k, v]) => `${k}:${String(v).padStart(10, '0')}\r\n`)
      .join('');
  const start = header(0, 0, 0, 0).length,
    from = start + before.length,
    to = from + bytes(part);
  return new TextEncoder().encode(header(start, to + after.length, from, to) + before + part + after + '\0');
}

export function decodeHtml(data: Uint8Array): string {
  const all = new TextDecoder().decode(data);
  const offset = (name: string) => Number(all.match(new RegExp(`^${name}:(\\d+)`, 'm'))?.[1] ?? -1);
  const from = offset('StartFragment'),
    to = offset('EndFragment');
  if (from >= 0 && to >= from) return new TextDecoder().decode(data.subarray(from, to));
  return all.replace(/\0[^]*$/, '');
}

/** 24 bit bottom-up bitmap on white, which every Windows program reads. */
async function encodeDib(png: Blob): Promise<Uint8Array> {
  const image = await createImageBitmap(png),
    { width, height } = image;
  const ctx = new OffscreenCanvas(width, height).getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image, 0, 0);
  const px = ctx.getImageData(0, 0, width, height).data,
    stride = (width * 3 + 3) & ~3;
  const out = new Uint8Array(40 + stride * height),
    h = new DataView(out.buffer);
  h.setUint32(0, 40, true);
  h.setInt32(4, width, true);
  h.setInt32(8, height, true);
  h.setUint16(12, 1, true);
  h.setUint16(14, 24, true);
  h.setUint32(20, stride * height, true);
  for (let y = 0; y < height; y++) {
    let o = 40 + (height - 1 - y) * stride;
    for (let i = y * width * 4, end = i + width * 4; i < end; i += 4) {
      out[o++] = px[i + 2];
      out[o++] = px[i + 1];
      out[o++] = px[i];
    }
  }
  return out;
}

/** Puts a file header in front, so the browser can read the bitmap, and makes it a PNG. */
async function decodeDib(dib: Uint8Array<ArrayBuffer>): Promise<Blob> {
  const h = new DataView(dib.buffer, dib.byteOffset, dib.byteLength);
  const size = h.getUint32(0, true),
    bits = h.getUint16(14, true),
    compression = h.getUint32(16, true);
  const colors = h.getUint32(32, true) || (bits <= 8 ? 1 << bits : 0);
  const masks = size === 40 && compression === 3 ? 12 : 0;
  const file = new DataView(new ArrayBuffer(14));
  file.setUint16(0, 0x424d);
  file.setUint32(2, 14 + dib.length, true);
  file.setUint32(10, 14 + size + masks + colors * 4, true);
  const image = await createImageBitmap(new Blob([file, dib], { type: 'image/bmp' }));
  const canvas = new OffscreenCanvas(image.width, image.height);
  canvas.getContext('2d', { alpha: false })!.drawImage(image, 0, 0);
  return canvas.convertToBlob({ type: 'image/png' });
}

// Copies files over the clipboard channel. The clipboard only holds a list of names and sizes;
// whoever pastes then asks for the contents piece by piece. Lives in the worker.

/** A file or folder below the point where it is pasted. Folders have no `file`. */
export interface Entry {
  path: string;
  file?: File;
}
export interface Remote {
  path: string;
  size: number;
  folder: boolean;
}
export interface Progress {
  direction: 'up' | 'down';
  done: number;
  total: number;
  state: 'running' | 'finished' | 'failed';
  reason?: Reason | string;
}
/** Translated by the page; anything else is the browser's own message. */
export type Reason = 'fileStopped' | 'fileUnreadable' | 'fileChanged' | 'fileRefused';

const RECORD = 592; // FILEDESCRIPTORW
const PIECE = 65536;

/** FileGroupDescriptorW */
export function encodeList(entries: Entry[]): Uint8Array {
  const out = new DataView(new ArrayBuffer(4 + entries.length * RECORD));
  out.setUint32(0, entries.length, true);
  entries.forEach(({ path, file }, i) => {
    const at = 4 + i * RECORD,
      size = file?.size ?? 0;
    const time = (BigInt(file?.lastModified ?? Date.now()) + 11644473600000n) * 10000n; // since 1601, 100 ns
    out.setUint32(at, 0x4 | 0x20 | (file ? 0x40 : 0) | 0x4000, true); // attributes, time, size, show progress
    out.setUint32(at + 36, file ? 0x80 : 0x10, true); // normal, folder
    out.setBigUint64(at + 56, time, true);
    out.setUint32(at + 64, Math.floor(size / 2 ** 32), true);
    out.setUint32(at + 68, size >>> 0, true);
    const name = path.replaceAll('/', '\\').slice(0, 259);
    for (let k = 0; k < name.length; k++) out.setUint16(at + 72 + 2 * k, name.charCodeAt(k), true);
  });
  return new Uint8Array(out.buffer);
}

/** Names come from the other PC: made harmless, or left out if nothing remains. */
export function decodeList(data: Uint8Array): (Remote | null)[] {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength),
    list: (Remote | null)[] = [];
  const count = Math.min(v.getUint32(0, true), Math.floor((data.length - 4) / RECORD));
  for (let i = 0; i < count; i++) {
    const at = 4 + i * RECORD,
      flags = v.getUint32(at, true);
    let name = '';
    for (let k = 0, c; k < 260 && (c = v.getUint16(at + 72 + 2 * k, true)); k++) name += String.fromCharCode(c);
    const parts = name
      .split(/[\\/]/)
      .map((p) => p.replace(/[<>:"|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, ''))
      .filter(Boolean);
    list.push(
      parts.length
        ? {
            path: parts.join('/'),
            size: flags & 0x40 ? v.getUint32(at + 64, true) * 2 ** 32 + v.getUint32(at + 68, true) : -1,
            folder: !!(flags & 0x4) && !!(v.getUint32(at + 36, true) & 0x10),
          }
        : null,
    );
  }
  return list;
}

export interface FileChannel {
  request(stream: number, index: number, wantsSize: boolean, position: number, size: number): void;
  answer(stream: number, data: Uint8Array | null): void;
}

/** The other PC reads our files. */
export class Upload {
  private sent = new Map<number, number>(); // by file: up to where it has been read
  private readonly total: number;

  private entries: Entry[];
  private channel: FileChannel;
  private report: (p: Progress) => void;

  constructor(entries: Entry[], channel: FileChannel, report: (p: Progress) => void) {
    this.entries = entries;
    this.channel = channel;
    this.report = report;
    this.total = entries.reduce((n, e) => n + (e.file?.size ?? 0), 0);
  }

  list() {
    return encodeList(this.entries);
  }

  async wanted(stream: number, index: number, wantsSize: boolean, position: number, size: number) {
    const file = this.entries[index]?.file;
    if (!file) return this.channel.answer(stream, null);
    if (wantsSize) {
      const out = new DataView(new ArrayBuffer(8));
      out.setBigUint64(0, BigInt(file.size), true);
      return this.channel.answer(stream, new Uint8Array(out.buffer));
    }
    try {
      const end = Math.min(position + Math.min(size, 16 * 2 ** 20), file.size);
      this.channel.answer(stream, new Uint8Array(await file.slice(position, end).arrayBuffer()));
      this.sent.set(index, Math.max(this.sent.get(index) ?? 0, end));
      const done = [...this.sent.values()].reduce((a, b) => a + b, 0);
      this.report({ direction: 'up', done, total: this.total, state: done >= this.total ? 'finished' : 'running' });
    } catch {
      // changed or removed since it was chosen
      this.channel.answer(stream, null);
      this.report({ direction: 'up', done: 0, total: this.total, state: 'failed', reason: 'fileUnreadable' });
    }
  }
}

/** Reads files that were copied on the other PC into a folder. */
export class Download {
  private waiting = new Map<number, (data: Uint8Array<ArrayBuffer> | null) => void>();
  private next = 1;
  private stopped = false;

  private channel: FileChannel;
  private report: (p: Progress) => void;

  constructor(channel: FileChannel, report: (p: Progress) => void) {
    this.channel = channel;
    this.report = report;
  }

  data(stream: number, bytes: Uint8Array<ArrayBuffer> | null) {
    this.waiting.get(stream)?.(bytes);
    this.waiting.delete(stream);
  }

  stop() {
    this.stopped = true;
    for (const w of this.waiting.values()) w(null);
    this.waiting.clear();
  }

  /** Returns the files at the top of the folder. */
  async run(list: (Remote | null)[], folder: FileSystemDirectoryHandle): Promise<File[]> {
    const top: File[] = [];
    let done = 0,
      shown = 0;
    let total = list.reduce((n, f) => n + (f && !f.folder ? Math.max(0, f.size) : 0), 0);
    try {
      for (const [index, entry] of list.entries()) {
        if (!entry) continue;
        const parts = entry.path.split('/'),
          name = parts.pop()!;
        let into = folder;
        for (const p of parts) into = await into.getDirectoryHandle(p, { create: true });
        if (entry.folder) {
          await into.getDirectoryHandle(name, { create: true });
          continue;
        }
        let size = entry.size;
        if (size < 0) {
          const s = await this.ask(index, true, 0, 8);
          size = Number(new DataView(s.buffer, s.byteOffset, 8).getBigUint64(0, true));
          total += size;
        }
        const handle = await free(into, name),
          out = await handle.createWritable();
        try {
          await this.read(index, size, async (bytes) => {
            await out.write(bytes);
            done += bytes.length;
            if (performance.now() - shown > 200) {
              shown = performance.now();
              this.report({ direction: 'down', done, total, state: 'running' });
            }
          });
          await out.close();
        } catch (e) {
          await out.abort().catch(() => {});
          await into.removeEntry(handle.name).catch(() => {});
          throw e;
        }
        if (!parts.length) top.push(await handle.getFile());
      }
      this.report({ direction: 'down', done, total, state: 'finished' });
      return top;
    } catch (e) {
      this.report({
        direction: 'down',
        done,
        total,
        state: 'failed',
        reason: this.stopped ? 'fileStopped' : (e as Error).message,
      });
      throw e;
    }
  }

  /**
   * Pieces in order, several on their way at once. Pictures and keys share the connection, so there
   * are only as many as it takes without the answers getting slower.
   */
  private async read(index: number, size: number, write: (bytes: Uint8Array<ArrayBuffer>) => Promise<void>) {
    const queue: Promise<Uint8Array<ArrayBuffer>>[] = [];
    let at = 0,
      window = 2,
      best = Infinity;
    while (at < size || queue.length) {
      while (at < size && queue.length < window) {
        const n = Math.min(PIECE, size - at),
          start = performance.now();
        const piece = this.ask(index, false, at, n).then((d) => {
          const ms = performance.now() - start;
          best = Math.min(best, ms);
          window = ms < best * 2 + 60 ? Math.min(32, window + 0.5) : Math.max(1, window * 0.8);
          if (d.length !== n) throw new Error('fileChanged' satisfies Reason);
          return d;
        });
        piece.catch(() => {}); // seen when its turn comes
        queue.push(piece);
        at += n;
      }
      await write(await queue.shift()!);
    }
  }

  private ask(index: number, wantsSize: boolean, position: number, size: number) {
    return new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
      if (this.stopped) return reject(new Error('stopped'));
      const stream = this.next++;
      const timer = setTimeout(() => this.data(stream, null), 30000);
      this.waiting.set(stream, (d) => {
        clearTimeout(timer);
        if (d) resolve(d);
        else reject(new Error('fileRefused' satisfies Reason));
      });
      this.channel.request(stream, index, wantsSize, position, size);
    });
  }
}

/** Never overwrites: "a.txt", "a (2).txt"… */
async function free(folder: FileSystemDirectoryHandle, name: string) {
  const dot = name.lastIndexOf('.') > 0 ? name.lastIndexOf('.') : name.length;
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? name : `${name.slice(0, dot)} (${n})${name.slice(dot)}`;
    try {
      await folder.getFileHandle(candidate);
    } catch (e) {
      if ((e as DOMException).name === 'NotFoundError') return folder.getFileHandle(candidate, { create: true });
      if ((e as DOMException).name !== 'TypeMismatchError') throw e;
    }
  }
}

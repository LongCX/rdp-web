// The page's half of the clipboard: the browser only allows access here, and only while focused.
import type { Clip } from '../worker/clipboard';
import type { Entry } from '../worker/files';

/** Safari knows no such permission: it asks at every single reading, so only a paste button may read. */
const allowed = () =>
  navigator.permissions.query({ name: 'clipboard-read' as PermissionName }).then(
    (p) => p.state,
    () => 'each time' as const,
  );

/** Asks for permission to read the clipboard, the first time. */
export async function askClipboard() {
  if ((await allowed()) === 'prompt') await navigator.clipboard.read().catch(() => {});
}

async function read(w: Window): Promise<Clip> {
  const clip: Clip = {};
  for (const item of await w.navigator.clipboard.read()) {
    if (item.types.includes('text/plain')) clip.text ??= await (await item.getType('text/plain')).text();
    if (item.types.includes('text/html')) clip.html ??= await (await item.getType('text/html')).text();
    if (item.types.includes('image/png')) clip.png ??= await item.getType('image/png');
  }
  if (clip.text) clip.png = undefined; // e.g. copied cells also come as a picture
  return clip;
}

const identity = async (c: Clip) =>
  JSON.stringify([
    c.text,
    c.png && [...new Uint8Array(await crypto.subtle.digest('SHA-256', await c.png.arrayBuffer()))],
  ]);

export class PageClipboard {
  canRead = false;
  private mayBeFiles = false; // reading shows nothing at all; only pasting would show files

  /** Whether a paste shortcut must reach the browser first. */
  get needsPaste() {
    return !this.canRead || this.mayBeFiles;
  }
  private known = '';
  private unwritten?: Clip;

  constructor(
    private windows: () => Window[],
    private send: (clip: Clip) => void,
    private sendFiles: (files: Entry[]) => void,
    signal: AbortSignal,
  ) {
    const look = () => void this.look();
    for (const w of windows()) w.addEventListener('focus', look, { signal });
    navigator.clipboard.addEventListener?.('clipboardchange', look, { signal });
    look();
  }

  private focused() {
    return this.windows().find((w) => w.document.hasFocus());
  }

  /** Sends the browser's clipboard on, unless it holds what was exchanged last. */
  private async look() {
    this.canRead = (await allowed()) === 'granted';
    const w = this.focused();
    if (!w) return;
    if (this.unwritten) return this.write(this.unwritten);
    if (!this.canRead) return;
    try {
      const clip = await read(w),
        id = await identity(clip);
      this.mayBeFiles = !clip.text && !clip.html && !clip.png;
      if (this.mayBeFiles) return;
      if (id === this.known) return;
      this.known = id;
      this.send(clip);
    } catch {
      /* lost focus meanwhile; the next focus tries again */
    }
  }

  /** The remote side copied something. */
  async write(clip: Clip) {
    this.unwritten = clip;
    const w = this.focused();
    if (!w) return; // look() writes it once focused
    const data: Record<string, Blob> = {};
    if (clip.text) data['text/plain'] = new Blob([clip.text], { type: 'text/plain' });
    if (clip.html) data['text/html'] = new Blob([clip.html], { type: 'text/html' });
    if (clip.png) data['image/png'] = clip.png;
    try {
      await w.navigator.clipboard.write([new ClipboardItem(data)]);
      if (this.unwritten === clip) this.unwritten = undefined;
      // as the browser gives it back, which is not always what was written
      if (this.canRead) this.known = await identity(await read(w));
    } catch (e) {
      console.warn('clipboard', e);
    }
  }

  /** After a touch: some browsers only let a page write then. */
  retry() {
    if (this.unwritten) void this.write(this.unwritten);
  }

  /** For a paste button; must run in its click. */
  async paste() {
    try {
      this.send(await read(window));
    } catch {
      /* not allowed, or empty */
    }
  }

  /** Without permission to read, a paste shortcut in the page still hands the contents over. */
  pasted(data: DataTransfer) {
    const text = data.getData('text/plain');
    const image = [...data.files].find((f) => f.type === 'image/png');
    if (data.files.length && !text && !(data.files.length === 1 && image?.name === 'image.png')) {
      // copied files, not a picture
      return this.sendFiles([...data.files].map((file) => ({ path: file.name, file })));
    }
    this.send({ text: text || undefined, html: data.getData('text/html') || undefined, png: text ? undefined : image });
  }
}

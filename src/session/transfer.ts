// The page's half of copying files: takes dropped ones, and offers those copied over there.
import { number, t } from '../i18n';
import { notice } from './bar';
import { $ } from '../page/dom';
import type { Entry, Progress, Remote } from '../worker/files';

const size = (n: number) =>
  n < 1e6
    ? `${Math.max(1, Math.round(n / 1e3))} KB`
    : n < 1e9
      ? `${number(n / 1e6, 1)} MB`
      : `${number(n / 1e9, 2)} GB`;
const reason = (r: string) => (t as unknown as Record<string, string>)[r] ?? r;

/** Files and folders with all they contain. The list must be taken before the event ends. */
async function entries(data: DataTransfer): Promise<Entry[]> {
  const roots = [...data.items].filter((i) => i.kind === 'file').map((i) => i.webkitGetAsEntry() ?? i.getAsFile());
  const out: Entry[] = [];
  const walk = async (e: FileSystemEntry | File | null): Promise<void> => {
    if (!e) return;
    if (e instanceof File) {
      out.push({ path: e.name, file: e });
      return;
    }
    const path = e.fullPath.replace(/^\//, '');
    if (e.isFile) {
      out.push({ path, file: await new Promise<File>((ok, no) => (e as FileSystemFileEntry).file(ok, no)) });
      return;
    }
    out.push({ path });
    const reader = (e as FileSystemDirectoryEntry).createReader();
    for (;;) {
      // gives at most 100 at a time
      const some = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no));
      if (!some.length) return;
      for (const s of some) await walk(s);
    }
  };
  for (const r of roots) await walk(r);
  return out;
}

export class Transfer {
  private saving = false;

  constructor(
    private machine: string,
    private offer: (files: Entry[]) => void,
    private save: (folder?: FileSystemDirectoryHandle) => void,
    private stop: () => void,
  ) {}

  send(files: Entry[]) {
    if (!files.length) return;
    this.offer(files);
    const n = files.filter((f) => f.file).length;
    notice(t.filesReady(n ? t.files(n) : t.folder, this.machine), 0);
  }

  watch(w: Window, signal: AbortSignal) {
    const over = $('drop');
    const files = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    w.addEventListener(
      'dragover',
      (e) => {
        e.preventDefault(); // or the browser would open the file instead of the session
        if (!files(e)) return;
        e.dataTransfer!.dropEffect = 'copy';
        over.textContent = t.dropToSend(this.machine);
        over.classList.add('shown');
      },
      { signal },
    );
    w.addEventListener(
      'dragleave',
      (e) => {
        if (!e.relatedTarget) over.classList.remove('shown');
      },
      { signal },
    );
    w.addEventListener(
      'drop',
      (e) => {
        e.preventDefault();
        over.classList.remove('shown');
        if (files(e))
          entries(e.dataTransfer!).then(
            (f) => this.send(f),
            () => notice(t.dropFailed),
          );
      },
      { signal },
    );
    signal.addEventListener('abort', () => over.classList.remove('shown'));
  }

  /** Copied over there. */
  available(list: Remote[]) {
    if (this.saving) return;
    if (!list.length) return notice('');
    const files = list.filter((f) => !f.folder),
      known = files.every((f) => f.size >= 0);
    const what = files.length === 1 && list.length === 1 ? files[0].path : t.files(files.length);
    const total = known ? ` (${size(files.reduce((n, f) => n + f.size, 0))})` : '';
    // a single file goes to the downloads folder; more need a folder to keep their names and structure
    const one = list.length === 1 && files.length === 1;
    notice(t.copiedThere(this.machine, what + total), 20, [
      t.saveHere,
      async () => {
        let folder: FileSystemDirectoryHandle | undefined;
        if (!one && 'showDirectoryPicker' in window) {
          try {
            folder = await (
              window as unknown as { showDirectoryPicker(o: object): Promise<FileSystemDirectoryHandle> }
            ).showDirectoryPicker({ id: 'rdp-web', mode: 'readwrite', startIn: 'downloads' });
          } catch {
            return;
          } // cancelled
        }
        this.saving = true;
        this.save(folder);
        this.progress({ direction: 'down', done: 0, total: 0, state: 'running' });
      },
    ]);
  }

  progress(p: Progress) {
    const up = p.direction === 'up',
      close = up
        ? undefined
        : () => {
            this.saving = false;
            this.stop();
          };
    if (p.state === 'running') {
      const progress = size(p.done) + (p.total ? ` / ${size(p.total)}, ${Math.floor((p.done / p.total) * 100)}%` : '');
      return notice(up ? t.sending(progress) : t.saving(progress), 0, undefined, close);
    }
    if (!up) this.saving = false;
    if (p.state === 'finished') return notice(up ? t.sent(size(p.total)) : t.saved(size(p.total)), 5);
    notice(up ? t.sendingFailed(reason(p.reason!)) : t.savingFailed(reason(p.reason!)), 12);
  }

  /** Hands files to the browser as downloads. */
  saved(files: File[]) {
    for (const f of files) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(f);
      a.download = f.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 600000);
    }
  }
}

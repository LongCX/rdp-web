// The browser windows that show the remote desktop: the page itself and, when asked, one more on
// each other local screen.
import { language, t } from '../i18n';
import { arrange, type Monitor, type Region } from './layout';
import { phone, phoneDesktop, View } from '../phone/view';

interface Details {
  screens: Detailed[];
  currentScreen: Detailed;
}
interface Detailed extends Screen {
  left: number;
  top: number;
  devicePixelRatio: number;
}

export class RemoteWindow {
  canvas!: HTMLCanvasElement;
  readonly view = new View(); // on a phone
  region: Region = { x: 0, y: 0, width: 0, height: 0 }; // what it shows of the remote desktop

  constructor(
    readonly window: Window,
    public screen?: Detailed,
  ) {
    this.renew();
  }

  /** A canvas can only be handed to one worker, so every connection needs a new one. */
  renew() {
    this.canvas = this.window.document.createElement('canvas');
    this.canvas.className = 'screen';
    this.canvas.tabIndex = 0;
  }

  /** In screen pixels, within the protocol's limits. */
  pixels(): [number, number] {
    if (phone) return phoneDesktop();
    const size = (v: number) => Math.max(200, Math.min(8192, Math.floor(v * this.window.devicePixelRatio))) & ~1;
    return [size(this.window.innerWidth), size(this.window.innerHeight)];
  }

  // One remote pixel is one screen pixel, unless the remote desktop is larger than the window:
  // a server that shares a physical screen keeps that screen's size.
  fit() {
    if (phone) return this.view.fit(this.canvas, this.region);
    const w = this.window,
      { width, height } = this.region;
    const scale = Math.min(1 / w.devicePixelRatio, w.innerWidth / width, w.innerHeight / height);
    this.canvas.style.width = `${width * scale}px`;
    this.canvas.style.height = `${height * scale}px`;
  }
}

// lets Alt+Tab, Ctrl+W, the Windows key… reach the remote PC
const lockKeys = async (w: Window) => {
  const keyboard = (w.navigator as { keyboard?: { lock(): Promise<void> } }).keyboard;
  return (
    !!keyboard &&
    keyboard.lock().then(
      () => true,
      () => false,
    )
  );
};

export class Screens {
  windows: RemoteWindow[];
  keys = true; // whether shortcuts reach the remote PC in full screen
  onclose = () => {}; // the user closed one of the extra windows
  private extra: Window[] = []; // open, perhaps not in use yet
  private leaving = new AbortController();

  private constructor(main: RemoteWindow) {
    this.windows = [main];
    window.addEventListener('pagehide', () => this.close(), { signal: this.leaving.signal });
  }

  static available() {
    return 'getScreenDetails' in window && !!(screen as { isExtended?: boolean }).isExtended;
  }

  /** The other screens, if the browser may tell about them; at least one is there. */
  static async others(): Promise<(Detailed | null)[]> {
    const p = await navigator.permissions.query({ name: 'window-management' as PermissionName }).catch(() => null);
    if (p?.state !== 'granted') return [null];
    const d = await (window as unknown as { getScreenDetails(): Promise<Details> }).getScreenDetails();
    return d.screens.filter((s) => s !== d.currentScreen);
  }

  static async count() {
    return this.available() ? 1 + (await this.others()).length : 1;
  }

  /** Must run while a click still counts; throws if the browser says that it no longer does. */
  static async open(fullscreen: boolean, all: boolean): Promise<Screens> {
    const details = all && (await (window as unknown as { getScreenDetails(): Promise<Details> }).getScreenDetails());
    const here = details ? details.currentScreen : undefined;
    fullscreen &&= document.fullscreenEnabled; // an iPhone has none
    const keys = !fullscreen || (await lockKeys(window)); // may ask for permission, better before full screen
    if (fullscreen) await document.documentElement.requestFullscreen(here && ({ screen: here } as FullscreenOptions));
    const screens = new Screens(new RemoteWindow(window, here));
    screens.keys = keys;
    try {
      if (details) await screens.use(details, fullscreen);
    } catch (e) {
      screens.close();
      throw e;
    }
    // until the windows keep their new sizes
    const sizes = () => String(screens.windows.map((w) => w.pixels()));
    for (let last = '', same = 0, i = 0; same < 3 && i < 15; i++) {
      await new Promise((r) => setTimeout(r, 20));
      same = sizes() === last ? same + 1 : 0;
      last = sizes();
    }
    return screens;
  }

  /** Opens a window on each other screen, while the session runs; returns them. As open(), needs a click. */
  async expand() {
    const details = await (window as unknown as { getScreenDetails(): Promise<Details> }).getScreenDetails();
    this.windows[0].screen = details.currentScreen;
    return this.use(details, !!document.fullscreenElement);
  }

  /** Closes the other windows. */
  shrink() {
    for (const w of this.extra) w.close();
  }

  private async use(details: Details, fullscreen: boolean) {
    const added: RemoteWindow[] = [];
    for (const s of details.screens) {
      if (s === details.currentScreen) continue;
      const w = window.open('', '_blank', `popup,left=${s.left},top=${s.top},width=${s.width},height=${s.height}`);
      if (!w) {
        this.shrink();
        throw new Error(t.popupBlocked);
      }
      this.extra.push(w);
      added.push(new RemoteWindow(w, s));
    }
    const ready = await Promise.all(added.map((w) => this.prepare(w, fullscreen)));
    const used = added.filter((_, i) => ready[i]());
    this.windows.push(...used);
    return used;
  }

  /** A window only goes full screen after a click of its own. Resolves then, or once it is closed; tells whether it is open. */
  private prepare(w: RemoteWindow, fullscreen: boolean) {
    const doc = w.window.document;
    doc.title = 'rdp-web';
    doc.documentElement.lang = language;
    for (const style of document.querySelectorAll('style, link[rel=stylesheet]'))
      doc.head.append(doc.importNode(style, true));
    doc.body.className = 'session';
    let open = true;
    const is = () => open;
    return new Promise<() => boolean>((resolve) => {
      w.window.addEventListener('pagehide', () => {
        open = false;
        this.extra = this.extra.filter((o) => o !== w.window);
        const used = this.windows.includes(w);
        this.windows = this.windows.filter((o) => o !== w);
        if (used && !this.leaving.signal.aborted) this.onclose();
        resolve(is);
      });
      if (!fullscreen) return resolve(is);
      const button = doc.createElement('button');
      button.className = 'go';
      button.textContent = t.clickToUseScreen;
      button.onclick = async () => {
        await doc.documentElement.requestFullscreen().catch(() => {});
        await lockKeys(w.window);
        button.remove();
        resolve(is);
      };
      doc.body.append(button);
    });
  }

  async toggleFullscreen() {
    if (document.fullscreenElement) return document.exitFullscreen();
    await document.documentElement.requestFullscreen();
    this.keys = await lockKeys(window);
  }

  layout(): Monitor[] {
    return arrange(
      this.windows.map((w) => {
        const s = w.screen ?? { left: 0, top: 0, width: 1, height: 1 };
        return {
          left: s.left,
          top: s.top,
          width: s.width,
          height: s.height,
          pixels: w.pixels(),
          scale: phone ? 100 : Math.max(100, Math.min(500, Math.round(w.window.devicePixelRatio * 100))),
        };
      }),
    );
  }

  close() {
    this.leaving.abort();
    this.shrink();
    this.windows[0].canvas.remove();
  }
}

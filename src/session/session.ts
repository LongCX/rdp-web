// One stay on a remote PC, over as many connections as the network makes necessary.
import { t } from '../i18n';
import { $ } from '../page/dom';
import type { Login, Request } from '../page/login';
import type { Phone } from '../phone/phone';
import type { Sound } from './audio';
import { notice, type Bar, type BarState } from './bar';
import { Connection } from './connection';
import type { RemoteWindow, Screens } from './screens';

const RETRY = [0, 1, 2, 4, 8]; // seconds; then every 10
const GIVE_UP = 5 * 60_000;
const CHANGE = 10_000; // ms in which a server may end the connection because the screens changed

const newWorker = () => new Worker(new URL('../worker/worker.ts', import.meta.url), { type: 'module' });
/** Loads the core ahead of the next session; null if that failed. */
let ready: Worker | null;
function prepare() {
  const w = (ready = newWorker());
  w.onerror = () => {
    if (ready === w) ready = null;
  };
}
prepare();

export class Session {
  /** In the order of the worker's canvases. */
  windows: RemoteWindow[] = [];
  /** At least once. */
  connected = false;
  /** Of the microphone and the sound. */
  muted = false;
  silent = false;
  /** Screens were added; a new connection must check that it got them. */
  grown = false;
  bar?: Bar;
  phone?: Phone;

  private connection?: Connection;
  private available = 1; // local screens
  private changedAt = -Infinity; // when the number of screens last changed
  private shown = new Map<RemoteWindow, HTMLCanvasElement>(); // the last picture stays until there is a new one
  private whole = new AbortController(); // ends with the stay
  private lostAt = 0;
  private attempt = 0;
  private retry = 0;

  constructor(
    readonly request: Request,
    readonly login: Login,
    readonly screens: Screens,
    readonly sound: Sound,
    public microphoneAllowed: boolean,
  ) {
    login.oncancel = () => this.finish();
    // closing the tab by accident (Ctrl+W outside full screen) should not end the work over there
    addEventListener(
      'beforeunload',
      (e) => {
        if (this.connected) e.preventDefault();
      },
      { signal: this.whole.signal },
    );
    this.connect();
  }

  get over() {
    return this.whole.signal.aborted;
  }

  get changing() {
    return performance.now() - this.changedAt < CHANGE;
  }

  state(): BarState {
    return {
      sound: !this.silent,
      microphone: this.microphoneAllowed && !this.muted,
      recording: !!this.connection?.recording,
      screens: this.screens.windows.length,
      available: this.available,
      sharp: this.screens.windows[0].sharp,
    };
  }

  draw() {
    this.bar?.draw();
    this.phone?.draw();
  }

  /** Back to the page that chooses a machine. `text`: why, unless the user wanted it. */
  finish(text = '') {
    this.connection?.drop();
    clearTimeout(this.retry);
    this.whole.abort();
    this.sound.close();
    this.screens.close();
    for (const c of this.shown.values()) c.remove();
    notice('');
    $('again').classList.remove('shown');
    document.body.classList.remove('session');
    if (document.fullscreenElement) void document.exitFullscreen();
    prepare();
    this.login.forgetPassword();
    this.login.show('ask', text);
  }

  /** After a connection was lost: tries again, for a while. */
  reconnect() {
    this.lostAt ||= performance.now();
    if (performance.now() - this.lostAt > GIVE_UP) return this.finish(t.connectionLost);
    this.wait(this.changing ? t.restarting : t.reconnecting);
    this.retry = setTimeout(() => this.connect(), (RETRY[this.attempt++] ?? 10) * 1000);
  }

  /** For what can only be chosen when connecting. */
  restart() {
    this.connection?.drop();
    clearTimeout(this.retry);
    this.wait(t.restarting);
    this.connect();
  }

  /** The server has let us in. */
  begun() {
    this.connected = true;
    this.attempt = this.lostAt = 0;
    document.body.classList.add('session');
    $('again').classList.remove('shown');
  }

  /** Puts a window's new picture in place of its last one. */
  show(w: RemoteWindow) {
    this.shown.get(w)?.remove();
    this.shown.set(w, w.canvas);
    w.window.document.body.append(w.canvas);
  }

  /** Some servers end the connection when the number of screens changes. */
  screensChange() {
    this.changedAt = performance.now();
  }

  countScreens(n: number) {
    this.available = n;
    this.draw();
  }

  private wait(text: string) {
    for (const c of this.shown.values()) c.classList.add('lost');
    const box = $('again');
    box.querySelector('span')!.textContent = text;
    box.querySelector('button')!.onclick = () => this.finish();
    box.classList.add('shown');
  }

  private connect() {
    this.windows = [...this.screens.windows];
    if (this.connected) for (const w of this.windows) w.renew();
    this.windows[0].canvas.id = 'screen';
    const worker = (!this.connected && ready) || newWorker();
    ready = null;
    this.connection = new Connection(this, worker);
  }
}

// One connection of a session: its worker, and everything that lasts only as long.
import { number, t } from '../i18n';
import { $, setText } from '../page/dom';
import { ids } from '../page/machines';
import { Phone } from '../phone/phone';
import { phone } from '../phone/view';
import type { FromWorker, Input, ToWorker } from '../worker/protocol';
import { Bar, notice } from './bar';
import { explain, temporary } from './errors';
import { input, secureAttention } from './input';
import { askMicrophone, Microphone } from './microphone';
import { PageClipboard } from './page-clipboard';
import { Screens, type RemoteWindow } from './screens';
import type { Session } from './session';
import { Transfer } from './transfer';

/** Lets the gateway close a connection that this browser lost. */
function browserName() {
  const random = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(36)).join('');
  const name = localStorage.getItem('browser') ?? random();
  localStorage.setItem('browser', name);
  return name;
}

export class Connection {
  recording = false;

  private listeners = new AbortController();
  private signal = this.listeners.signal;
  private up = false;
  private network = '';
  private resizing = 0;
  private growing = 0;
  private clipboard?: PageClipboard;
  private transfer: Transfer;
  private microphone: Microphone;
  private actions = this.createActions();

  constructor(
    private session: Session,
    private worker: Worker,
  ) {
    const { windows, screens, sound, request } = session;
    const monitors = screens.layout();
    windows.forEach((w, i) => {
      w.region = monitors[i]; // until the server chooses another; it is only reported when it differs
      w.canvas.width = monitors[i].width;
      w.canvas.height = monitors[i].height;
      w.fit();
    });
    const canvases = windows.map((w) => w.canvas.transferControlToOffscreen());

    this.microphone = new Microphone(
      (n, state) => this.send({ type: 'microphone', id: n, state }),
      (on) => {
        this.recording = on; // full screen hides the browser's own sign
        session.draw();
      },
    );
    this.microphone.mute(session.muted);
    this.transfer = new Transfer(
      request.machine.name,
      (files) => this.send({ type: 'clipboard', clip: { files } }),
      (folder) => this.send({ type: 'save', folder }),
      () => this.send({ type: 'stopSaving' }),
    );

    worker.onerror = (e) => this.closed(-1, e.message ?? '', false);
    worker.onmessage = ({ data }: MessageEvent<FromWorker>) => void this.receive(data);

    const { machine, user, domain, password } = request;
    const options = new URLSearchParams(location.search); // for comparisons, see docs/benchmarks.md
    const noSound = (e: unknown) => {
      console.warn('sound', e);
      return null;
    };
    void sound
      .open()
      .catch(noSound)
      .then((port) => {
        if (this.signal.aborted) return;
        this.send(
          {
            type: 'connect',
            canvases,
            monitors,
            gateway: `${encodeURIComponent(machine.host)}/${machine.port}?browser=${browserName()}`,
            host: machine.host,
            port: machine.port,
            user,
            domain,
            password,
            udp: !options.has('noudp'),
            pace: options.has('pace'),
            h264: !options.has('noh264'),
            avc444: options.has('avc444') ? options.get('avc444') === 'gpu' : undefined,
            sound: port,
            microphone: session.microphoneAllowed,
          },
          port ? [...canvases, port] : canvases,
        );
      });
  }

  /** Ends it without telling anyone. */
  drop() {
    if (this.signal.aborted) return;
    this.listeners.abort();
    clearTimeout(this.resizing);
    clearTimeout(this.growing);
    this.worker.onmessage = null;
    this.worker.terminate();
    this.microphone.close();
  }

  private send(m: ToWorker, transfer: Transferable[] = []) {
    this.worker.postMessage(m, transfer);
  }

  private event = (kind: Input, a: number, b: number, c: number, at?: number) =>
    this.send({ type: 'input', kind, a, b, c, at });

  private closed(code: number, reason: string, lost: boolean) {
    this.drop();
    const { session } = this;
    // not after a refusal: the password may have changed, or someone else has taken over
    const again = this.up ? lost || session.changing : session.connected && temporary(code);
    if (again) session.reconnect();
    else session.finish(explain(code, reason) || (this.up ? t.sessionEnded : ''));
  }

  private async receive(m: FromWorker) {
    const { session } = this;
    switch (m.type) {
      case 'log':
        return console.debug(m.text);
      case 'network':
        this.network = m.udp ? 'UDP' : 'TCP';
        return session.login.step(1);
      case 'certificate':
        return this.checkCertificate(m.fingerprint);
      case 'connected':
        return this.begin();
      case 'closed':
        return this.closed(m.code, m.reason, m.lost);
      case 'cursor':
        for (const w of session.windows) w.canvas.style.cursor = m.css;
        return session.phone?.cursor(m.css);
      case 'regions':
        return session.windows.forEach((w, i) => {
          w.region = m.regions[i];
          w.fit();
        });
      case 'clipboard':
        return void this.clipboard?.write(m.clip);
      case 'files':
        return this.transfer.available(m.list);
      case 'progress':
        return this.transfer.progress(m.progress);
      case 'saved':
        return this.transfer.saved(m.files);
      case 'microphone':
        return this.microphone.start(m.capture);
      case 'microphoneStop':
        return void this.microphone.stop(m.id);
      case 'sound':
        return session.sound.play(m.on);
      case 'stats': {
        const { responseMs, fps, mbps, paintMs } = m.stats;
        const short = `${responseMs?.toFixed(0) ?? '–'} ms, ${fps} fps`;
        if (phone) setText($('who').lastElementChild!, short);
        setText($('stats'), `${short}, ${number(mbps, 1)} Mbps, ${this.network}`);
        $('stats').title = `${paintMs.toFixed(1)} ms to paint`;
      }
    }
  }

  private async checkCertificate(fingerprint: string) {
    const { login, connected, request } = this.session;
    const keys = ids(request.machine).map((i) => `cert:${i}`);
    const known = keys.map((key) => localStorage.getItem(key));
    if (!known.includes(fingerprint)) {
      if (connected) return this.session.finish(t.certificateChanged);
      await login.trust(fingerprint, known.some(Boolean));
      localStorage.setItem(keys[0], fingerprint);
    }
    login.step(2);
    this.send({ type: 'certificate', ok: true });
  }

  /** The server has let us in. */
  private begin() {
    const { session, signal, actions } = this;
    const { screens, request } = session;
    const first = !session.connected;
    this.up = true;
    session.begun();
    this.clipboard = new PageClipboard(
      () => screens.windows.map((w) => w.window),
      (clip) => this.send({ type: 'clipboard', clip }),
      (files) => this.transfer.send(files),
      signal,
    );

    const { name } = request.machine;
    const state = () => session.state();
    session.bar = new Bar(name, state, actions, signal);
    const count = () => void Screens.count().then((n) => session.countScreens(n));
    count();
    (screen as unknown as EventTarget).addEventListener?.('change', count, { signal });

    for (const w of session.windows) if (screens.windows.includes(w)) this.attach(w);
    if (phone) session.phone = new Phone(session.windows[0], name, state, actions, this.event, this.clipboard, signal);
    if (session.grown) {
      this.growing = setTimeout(() => {
        if (!this.unusedScreens()) return;
        actions.one();
        notice(t.oneScreenOnly);
      }, 3000);
    }
    session.grown = false;
    screens.onclose = () => {
      this.settle();
      session.draw();
    };

    this.layout(); // the windows may have changed while connecting
    this.showing();
    session.windows[0].canvas.focus();
    if (!first) return;
    session.bar.show();
    if (request.microphone && !session.microphoneAllowed) notice(t.microphoneRefusedAtStart, 12);
    else if (!screens.keys && !phone) notice(t.keysRefused, 15);
  }

  private attach(w: RemoteWindow) {
    const { session, signal } = this;
    session.show(w);
    w.window.document.addEventListener('visibilitychange', () => this.showing(), { signal });
    const shortcuts = { bar: () => session.bar?.show(), fullscreen: this.actions.fullscreen };
    input(w, session.windows, this.event, this.clipboard!, shortcuts, signal);
    this.transfer.watch(w.window, signal);
    const resized = () => {
      w.fit(); // at once; the remote desktop follows when the size has settled
      this.settle();
    };
    w.window.addEventListener('resize', resized, { signal });
    if (!phone) return;
    const room = new ResizeObserver(resized); // turned, or the browser's own bars come and go
    room.observe($('room'));
    signal.addEventListener('abort', () => room.disconnect());
  }

  /** Asks for a desktop that fits the windows. */
  private layout() {
    const { windows, screens } = this.session;
    const all = screens.layout();
    this.send({ type: 'layout', monitors: windows.map((w) => all[screens.windows.indexOf(w)] ?? null) });
  }

  private settle() {
    clearTimeout(this.resizing);
    this.resizing = setTimeout(() => this.layout(), 250);
  }

  private showing() {
    const visible = this.session.screens.windows.some((w) => w.window.document.visibilityState === 'visible');
    this.send({ type: 'visible', visible });
  }

  private unusedScreens() {
    return this.session.screens.windows.some((w) => !w.region.width);
  }

  /** What the bar and the phone's controls offer. */
  private createActions() {
    return {
      files: () => {
        const pick = $<HTMLInputElement>('files');
        pick.value = '';
        pick.onchange = () => this.transfer.send([...pick.files!].map((file) => ({ path: file.name, file })));
        pick.click();
      },
      secure: () => secureAttention(this.event),
      sound: () => {
        const { session } = this;
        session.silent = !session.silent;
        session.sound.mute(session.silent);
        session.draw();
      },
      microphone: () => {
        const { session } = this;
        if (!session.microphoneAllowed) return this.askForMicrophone();
        session.muted = !session.muted;
        this.microphone.mute(session.muted);
        session.draw();
      },
      accept: () => void this.allowMicrophone(),
      sharper: () => {
        localStorage.setItem('sharp', this.session.windows[0].sharp ? 'no' : 'yes');
        this.layout();
        this.session.draw();
      },
      one: () => {
        this.session.screensChange();
        this.session.screens.shrink();
        this.session.windows[0].canvas.focus();
      },
      all: () => void this.useAllScreens(),
      fullscreen: () => void this.session.screens.toggleFullscreen().catch(() => {}),
      leave: () => this.session.finish(),
    };
  }

  private askForMicrophone() {
    if (!phone) return this.session.bar?.panel('ask');
    const accept = () => {
      notice('');
      void this.allowMicrophone();
    };
    notice(`${t.askMicrophone} ${t.askMicrophoneWhy}`, 0, [t.connectAgain, accept]);
  }

  private async allowMicrophone() {
    if (!(await askMicrophone())) return notice(t.microphoneRefused, 12);
    if (this.signal.aborted) return;
    this.session.microphoneAllowed = true;
    this.session.muted = false;
    this.session.restart();
  }

  private async useAllScreens() {
    const { session } = this;
    if (session.screens.windows.length > 1) return;
    let added: RemoteWindow[];
    try {
      added = await session.screens.expand();
    } catch (e) {
      return notice(e instanceof DOMException ? t.screensRefused : (e as Error).message, 12);
    }
    if (!added.length || session.over) return;
    session.screensChange();
    session.grown = true;
    if (this.signal.aborted) return session.restart(); // reconnected meanwhile, without them
    for (const w of added) {
      const canvas = w.canvas.transferControlToOffscreen();
      this.send({ type: 'canvas', canvas }, [canvas]);
      session.windows.push(w);
      this.attach(w);
    }
    this.layout();
    // a server that can't add screens to a session may still do so when connecting
    this.growing = setTimeout(() => {
      if (this.unusedScreens()) session.restart();
      else session.grown = false;
    }, 5000);
    session.draw();
  }
}

// The page outside a session: choose a machine, log in, watch it connect.
import { t } from '../i18n';
import { $, setText } from './dom';
import { Screens } from '../session/screens';
import { phone } from '../phone/view';

export interface Machine {
  name: string;
  host: string;
  port: number;
}
export const id = (m: Machine) => `${m.host}:${m.port}`;
export interface Request {
  machine: Machine;
  user: string;
  domain: string;
  password: string;
  fullscreen: boolean;
  allScreens: boolean;
  microphone: boolean;
}

const form = $<HTMLFormElement>('login');
const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
const go = $<HTMLButtonElement>('go');
// the last machine used, and the account used on each; never a password
const last: {
  machine?: string;
  users?: Record<string, string>;
  fullscreen?: boolean;
  microphone?: boolean;
  screens?: boolean;
} = JSON.parse(localStorage.getItem('last') ?? '{}');

export class Login {
  onsubmit: (r: Request) => void = () => {};
  oncancel = () => {};
  private machines: Machine[] = [];
  private delays: (number | null)[] = [];
  private chosen = 0;
  private phase: 'ask' | 'busy' | 'trust' = 'ask';

  constructor() {
    document.body.classList.toggle('phone', phone);
    $('fullscreen').hidden = !document.fullscreenEnabled; // an iPhone has none
    $('gateway').textContent = t.throughGateway(location.host);
    field('fullscreen').checked = last.fullscreen ?? true;
    field('microphone').checked = last.microphone ?? false;
    field('screens').checked = last.screens ?? false;
    const draw = () => void this.drawScreens();
    for (const name of ['fullscreen', 'screens']) field(name).addEventListener('change', draw);
    addEventListener('resize', draw);
    (screen as unknown as EventTarget).addEventListener?.('change', draw);
    draw();
    form.onsubmit = (e) => {
      e.preventDefault();
      if (this.phase === 'ask' && !go.disabled) this.submit();
    };
    for (const b of form.querySelectorAll<HTMLElement>('[data-cancel]')) b.onclick = () => this.oncancel();
    this.load().then(
      () => this.watch(),
      (e) => this.show('ask', t.noMachines(e.message)),
    );
  }

  /** `text`: what went wrong, or nothing. */
  show(phase: 'ask' | 'busy', text = '') {
    this.phase = phase;
    for (const p of ['ask', 'busy', 'trust']) $(p).hidden = p !== phase;
    for (const e of [
      ...$('machines').querySelectorAll('button'),
      ...['fullscreen', 'screens', 'microphone'].map(field),
    ])
      e.disabled = phase !== 'ask';
    $('status').textContent = text;
    if (phase === 'busy') this.step(0);
    else if (this.machines.length && !phone) (field('user').value ? field('password') : field('user')).focus();
  }

  step(now: number) {
    [...$('steps').children].forEach((li, i) => {
      li.className = i < now ? 'done' : i === now ? 'now' : '';
    });
  }

  forgetPassword() {
    field('password').value = '';
  }

  /** Resolves to true when the user trusts the certificate; oncancel is called otherwise. */
  trust(fingerprint: string, changed: boolean): Promise<true> {
    this.phase = 'trust';
    $('busy').hidden = true;
    $('trust').hidden = false;
    $('question').textContent = changed ? t.trustChangedQuestion : t.trustQuestion;
    $('why').textContent = changed ? t.trustChangedWhy : t.trustWhy;
    $('fingerprint').textContent = fingerprint;
    $(changed ? 'fingerprint' : 'yes').focus();
    return new Promise((resolve) => {
      $('yes').onclick = () => {
        this.show('busy');
        this.step(1);
        resolve(true);
      };
    });
  }

  private async load() {
    const answer = await fetch('/api/machines');
    if (!answer.ok) throw new Error(await answer.text());
    this.machines = await answer.json();
    $('machines').replaceChildren(
      ...this.machines.map((m, i) => {
        const b = document.createElement('button'),
          name = document.createElement('b');
        b.type = 'button';
        b.className = 'unknown';
        name.textContent = m.name;
        b.append(document.createElement('i'), name, document.createElement('small'));
        b.onclick = () => {
          this.choose(i);
          this.show('ask');
        };
        return b;
      }),
    );
    this.choose(
      Math.max(
        0,
        this.machines.findIndex((m) => id(m) === last.machine),
      ),
    );
    go.disabled = false;
    this.show('ask');
  }

  private choose(i: number) {
    this.chosen = i;
    const m = this.machines[i];
    $('name').textContent = m.name;
    $('host').textContent = m.port === 3389 ? m.host : id(m);
    field('user').value = last.users?.[id(m)] ?? '';
    this.forgetPassword();
    this.drawMachines();
  }

  private drawMachines() {
    [...$('machines').children].forEach((b, i) => {
      const ms = this.delays[i];
      b.setAttribute('aria-pressed', String(i === this.chosen));
      b.className = ms === undefined ? 'unknown' : ms === null ? '' : 'on';
      setText(b.lastElementChild!, ms === undefined ? t.checking : ms === null ? t.offline : t.online(ms));
    });
    const off = this.delays[this.chosen] === null;
    setText(go, off ? t.connectAnyway : t.connect);
    const hint = t.offlineHint,
      status = $('status');
    if (off && !status.textContent) status.textContent = hint;
    if (!off && status.textContent === hint) status.textContent = '';
  }

  /** Asks the gateway which machines answer, while someone is looking. */
  private async watch() {
    for (;;) {
      if (
        this.phase === 'ask' &&
        document.visibilityState === 'visible' &&
        !document.body.classList.contains('session')
      ) {
        try {
          const status: (number | null)[] = await (await fetch('/api/status')).json();
          const start = performance.now(); // the way from here to the gateway counts too
          await fetch('/api/ping');
          const here = performance.now() - start;
          this.delays = status.map((ms) => (ms === null ? null : Math.max(1, Math.round(ms + here))));
          if (this.phase === 'ask') this.drawMachines();
        } catch {
          /* the gateway is away; keep what is known */
        }
      }
      await new Promise((r) => setTimeout(r, 10000));
    }
  }

  private submit() {
    if (!crossOriginIsolated || !('VideoDecoder' in window)) {
      return this.show('ask', t.unsupported);
    }
    const machine = this.machines[this.chosen],
      account = field('user').value.trim();
    last.machine = id(machine);
    last.users = { ...last.users, [last.machine]: account };
    last.fullscreen = field('fullscreen').checked;
    last.microphone = field('microphone').checked;
    last.screens = field('screens').checked;
    localStorage.setItem('last', JSON.stringify(last));
    const [domain, user] = account.includes('\\') ? account.split('\\', 2) : ['', account];
    this.onsubmit({
      machine,
      user,
      domain,
      password: field('password').value,
      fullscreen: last.fullscreen,
      allScreens: last.screens && Screens.available(),
      microphone: last.microphone,
    });
  }

  /** What the session will use: this screen or window, and the others next to it. */
  private async drawScreens() {
    $('size').hidden = phone;
    const available = Screens.available(),
      all = available && field('screens').checked;
    $('all').hidden = !available;
    const pixels = (w: number, h: number) =>
      `${Math.round(w * devicePixelRatio)} × ${Math.round(h * devicePixelRatio)}`;
    $('size').textContent = field('fullscreen').checked
      ? t.thisScreen(pixels(screen.width, screen.height))
      : t.thisWindow(pixels(innerWidth, innerHeight));
    const others = all ? await Screens.others() : [];
    for (const e of $('screens').querySelectorAll('.other')) e.remove();
    $('screens').append(
      ...others.map((s, i) => {
        const e = document.createElement('div');
        e.className = 'other';
        if (s) e.style.aspectRatio = `${s.width} / ${s.height}`;
        e.textContent = t.otherScreen(
          i + 2,
          s ? `${Math.round(s.width * s.devicePixelRatio)} × ${Math.round(s.height * s.devicePixelRatio)}` : '',
        );
        return e;
      }),
    );
  }
}

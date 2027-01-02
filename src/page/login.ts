// The page outside a session: choose a machine, log in, watch it connect.
import { t } from '../i18n';
import { $, setText } from './dom';
import { address, id, ids, labels, pick, seen, withChosen, type Found, type Machine, type Places } from './machines';
import { Screens } from '../session/screens';
import { phone } from '../phone/view';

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
  private machines: Found[] = [];
  private chosen?: Found;
  private buttons = new Map<string, HTMLButtonElement>();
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
    void this.watch();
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
    else this.focus();
  }

  /** On a phone this would bring up its keyboard. */
  private focus() {
    if (this.chosen && !phone) (field('user').value ? field('password') : field('user')).focus();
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

  /** Takes what the gateway has found so far. */
  private list(found: Found[], searching: boolean) {
    this.machines = withChosen(found, this.chosen, searching);
    if (this.chosen) this.chosen = this.machines.find((m) => ids(m).includes(id(this.chosen!)));
    const buttons = this.machines.map((m) => this.buttons.get(id(m)) ?? this.button(m));
    this.buttons = new Map(this.machines.map((m, i) => [id(m), buttons[i]]));
    // putting them there anew would take the focus from the one that has it
    if (buttons.length !== $('machines').children.length || buttons.some((b, i) => b !== $('machines').children[i]))
      $('machines').replaceChildren(...buttons);
    setText($('search'), searching ? t.searching : found.length ? '' : t.noneFound);
    const first = this.chosen ? undefined : pick(this.machines, last.machine, searching);
    if (!first) return this.draw();
    // whoever has begun to type is left alone
    const typed = field('user').value;
    this.choose(first, !typed);
    if (!form.contains(document.activeElement)) this.focus();
  }

  /** For whoever misses a computer. Not while it is still being searched. */
  private tell(places: Places | null, searching: boolean) {
    $('places').hidden = !places || searching;
    if (!places || searching) return;
    const { networks, ports, tailnet } = places;
    setText($('networks'), networks.length ? t.lookedIn(networks.join(', '), ports.join(', ')) : t.lookedNowhere);
    setText($('tailnet'), !tailnet ? t.noTailnet : tailnet.length ? t.onTailnet : t.aloneOnTailnet);
    const lines = seen(tailnet ?? [], this.machines).map(({ name, state }) => `${name}: ${t[state]}`),
      list = $('peers');
    if (lines.join('\n') === [...list.children].map((li) => li.textContent).join('\n')) return;
    list.replaceChildren(
      ...lines.map((line) => {
        const li = document.createElement('li');
        li.textContent = line;
        return li;
      }),
    );
  }

  private button(m: Machine) {
    const b = document.createElement('button');
    b.type = 'button';
    b.append(...['i', 'b', 'small'].map((tag) => document.createElement(tag)));
    b.onclick = () => {
      this.choose(
        this.machines.find((other) => id(other) === id(m))!,
        true,
      );
      this.show('ask');
    };
    return b;
  }

  private choose(m: Found, fill: boolean) {
    this.chosen = m;
    if (fill) {
      field('user').value =
        ids(m)
          .map((i) => last.users?.[i])
          .find(Boolean) ?? '';
      this.forgetPassword();
    }
    this.draw();
  }

  private draw() {
    const names = labels(this.machines);
    this.machines.forEach((m, i) => {
      const b = this.buttons.get(id(m))!;
      b.setAttribute('aria-pressed', String(m === this.chosen));
      b.className = m.ms === undefined ? 'unknown' : m.ms === null ? '' : 'on';
      setText(b.children[1], names[i]);
      setText(b.children[2], m.ms === undefined ? t.checking : m.ms === null ? t.offline : t.online(m.ms));
    });
    go.disabled = !this.chosen;
    if (!this.chosen) return;
    setText($('name'), this.chosen.name);
    setText($('host'), address(this.chosen));
    const off = this.chosen.ms === null;
    setText(go, off ? t.connectAnyway : t.connect);
    const hint = t.offlineHint,
      status = $('status');
    if (off && !status.textContent) status.textContent = hint;
    if (!off && status.textContent === hint) status.textContent = '';
  }

  /** Asks the gateway what it has found, while someone is looking. That is also what makes it search. */
  private async watch() {
    let here = 0,
      measured = -Infinity;
    for (;;) {
      let soon = false;
      if (
        this.phase === 'ask' &&
        document.visibilityState === 'visible' &&
        !document.body.classList.contains('session')
      ) {
        try {
          const answer = await fetch('/api/machines');
          if (!answer.ok) throw new Error(await answer.text());
          const found: { machines: Found[]; searching: boolean; places: Places | null } = await answer.json();
          const { machines, searching, places } = found;
          if (performance.now() - measured > 9000) {
            measured = performance.now(); // the way from here to the gateway counts too
            await fetch('/api/ping');
            here = performance.now() - measured;
          }
          for (const m of machines) if (typeof m.ms === 'number') m.ms = Math.max(1, Math.round(m.ms + here));
          soon = searching || machines.some((m) => m.ms === undefined);
          if (this.phase === 'ask') {
            this.list(machines, searching);
            this.tell(places, searching);
          }
        } catch (e) {
          // the gateway is away; keep what is known
          if (!this.machines.length) setText($('search'), t.noMachines((e as Error).message));
        }
      }
      await new Promise((r) => setTimeout(r, soon ? 700 : 10000));
    }
  }

  private submit() {
    if (!crossOriginIsolated || !('VideoDecoder' in window)) {
      return this.show('ask', t.unsupported);
    }
    const { name, host, port, also } = this.chosen!,
      account = field('user').value.trim();
    last.machine = id(this.chosen!);
    last.users = { ...last.users, [last.machine]: account };
    last.fullscreen = field('fullscreen').checked;
    last.microphone = field('microphone').checked;
    last.screens = field('screens').checked;
    localStorage.setItem('last', JSON.stringify(last));
    const [domain, user] = account.includes('\\') ? account.split('\\', 2) : ['', account];
    this.onsubmit({
      machine: { name, host, port, also },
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

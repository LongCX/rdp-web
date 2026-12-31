// What the page shows on top of the remote desktop: the bar at the top edge, and short notices.
import { t } from '../i18n';
import { $ } from '../page/dom';

export interface BarState {
  sound: boolean;
  microphone: boolean; // allowed and not muted
  recording: boolean; // a program over there listens
  screens: number; // in use
  available: number; // here
  sharp?: boolean; // on a phone whose screen can show more
}
type Panel = 'screens' | 'more' | 'ask';
type Action = 'sound' | 'microphone' | 'one' | 'all' | 'fullscreen' | 'files' | 'secure' | 'leave' | 'accept';

export class Bar {
  private bar = $('bar');
  private live = $('recording'); // stays while the bar is hidden
  private hiding = 0;
  private dwelling = 0;
  private open: Panel | undefined;
  private pinned = localStorage.getItem('pinned') === 'yes';

  constructor(
    name: string,
    private state: () => BarState,
    actions: Record<Action, () => void>,
    signal: AbortSignal,
  ) {
    this.bar.querySelector('b')!.textContent = name;
    const own: Record<string, () => void> = {
      screens: () => this.panel(this.open === 'screens' ? undefined : 'screens'),
      more: () => this.panel(this.open === 'more' ? undefined : 'more'),
      close: () => this.panel(),
      pin: () => {
        this.pinned = !this.pinned;
        localStorage.setItem('pinned', this.pinned ? 'yes' : 'no');
        this.panel();
      },
    };
    for (const b of [this.live, ...this.bar.querySelectorAll<HTMLElement>('button')]) {
      const what = b.dataset.do!;
      b.onclick =
        own[what] ??
        (() => {
          if (b.closest('.panel')) this.panel();
          actions[what as Action]();
        });
      b.onmousedown = (e) => e.preventDefault(); // the keyboard stays with the remote desktop
    }
    document.addEventListener(
      'fullscreenchange',
      () => {
        this.draw();
        if (!document.fullscreenElement) this.show();
      },
      { signal },
    );
    // the middle of the top edge, for a moment: programs over there have buttons and tabs up there too
    document.addEventListener(
      'pointermove',
      (e) => {
        const edge =
          e.clientY <= 1 &&
          Math.abs(e.clientX - innerWidth / 2) < innerWidth / 6 &&
          !e.buttons &&
          !this.live.contains(e.target as Node);
        if (edge && !this.dwelling) this.dwelling = setTimeout(() => this.show(), 350);
        if (!edge) {
          clearTimeout(this.dwelling);
          this.dwelling = 0;
        }
      },
      { signal },
    );
    document.addEventListener(
      'pointerdown',
      (e) => {
        if (this.open && !this.bar.contains(e.target as Node)) this.panel();
      },
      { signal },
    );
    this.bar.onpointerenter = () => clearTimeout(this.hiding);
    this.bar.onpointerleave = () => this.hide(this.open ? 2000 : 600);
    signal.addEventListener('abort', () => {
      clearTimeout(this.hiding);
      clearTimeout(this.dwelling);
      this.panel();
      this.bar.classList.remove('shown');
      this.live.classList.remove('shown');
    });
    this.draw();
    if (this.pinned) this.show();
  }

  show() {
    this.bar.classList.add('shown');
    this.hide(4000);
  }

  /** Opens one of the panels under the bar, or closes them. */
  panel(name?: Panel) {
    this.open = name;
    this.draw();
    if (name) this.show();
  }

  draw() {
    const s = this.state(),
      live = s.recording && s.microphone;
    const set = (what: string, label: string, pressed?: boolean) => {
      const b = this.bar.querySelector<HTMLElement>(`[data-do=${what}]`)!;
      b.setAttribute('aria-label', label);
      if (pressed !== undefined) b.setAttribute('aria-pressed', String(pressed));
      return b;
    };
    set('sound', s.sound ? t.soundOff : t.soundOn, s.sound);
    set(
      'microphone',
      live ? t.microphoneLive : s.microphone ? t.microphoneOn : t.microphoneOff,
      s.microphone,
    ).classList.toggle('live', live);
    const screens = set('screens', t.screens(s.screens));
    screens.hidden = s.available < 2;
    screens.classList.toggle('several', s.screens > 1);
    set('fullscreen', document.fullscreenElement ? t.leaveFullscreen : t.fullscreen);
    set('one', t.onlyThisScreen, s.screens === 1);
    set('all', s.available > 2 ? t.everyScreen : t.bothScreens, s.screens > 1);
    set('pin', this.pinned ? t.unpinBar : t.pinBar);
    for (const b of this.bar.querySelectorAll<HTMLElement>('.panel [aria-label] span:last-child'))
      b.textContent = b.parentElement!.getAttribute('aria-label');
    for (const p of this.bar.querySelectorAll<HTMLElement>('.panel')) p.hidden = p.dataset.panel !== this.open;
    for (const p of ['screens', 'more'])
      this.bar.querySelector(`[data-do=${p}]`)!.setAttribute('aria-expanded', String(this.open === p));
    this.bar.classList.toggle('open', !!this.open);
    this.live.classList.toggle('shown', s.recording);
    this.live.classList.toggle('live', live);
    this.live.setAttribute('aria-label', live ? t.recordingLive : t.recordingMuted);
  }

  private hide(ms: number) {
    clearTimeout(this.hiding);
    this.hiding = setTimeout(() => {
      if (this.bar.matches(':hover') || (this.pinned && !this.open) || this.open === 'ask') return;
      if (this.open) this.panel();
      if (!this.pinned) this.bar.classList.remove('shown');
    }, ms);
  }
}

let noticeTimer = 0;
/** One at a time. Stays until closed if `seconds` is 0. */
export function notice(text: string, seconds = 6, action?: [label: string, run: () => void], closed?: () => void) {
  const n = $('notice'),
    [go, close] = n.querySelectorAll('button');
  clearTimeout(noticeTimer);
  n.querySelector('span')!.textContent = text;
  n.classList.toggle('shown', !!text);
  go.hidden = !action;
  if (action) {
    go.textContent = action[0];
    go.onclick = action[1];
  }
  close.onclick = () => {
    notice('');
    closed?.();
  };
  for (const b of [go, close]) b.onmousedown = (e) => e.preventDefault();
  if (text && seconds) noticeTimer = setTimeout(() => n.classList.remove('shown'), seconds * 1000);
}

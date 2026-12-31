// The controls of a phone: keys above its keyboard, shortcuts in its place, and the tools.
import { t } from '../i18n';
import type { BarState } from '../session/bar';
import { $, setText } from '../page/dom';
import { scancode } from '../session/keys.ts';
import type { PageClipboard } from '../session/page-clipboard';
import { Input } from '../worker/protocol';
import { touch } from './touch';
import { edit, keyFor } from './typing';
import type { RemoteWindow } from '../session/screens';

type Event = (kind: Input, a: number, b: number, c: number, at?: number) => void;
type Modifier = 'ControlLeft' | 'AltLeft' | 'MetaLeft';
const MODIFIERS: Record<string, Modifier> = { Ctrl: 'ControlLeft', Alt: 'AltLeft', Win: 'MetaLeft' };
const ARROWS: [string, string, string][] = [
  ['ArrowLeft', t.left, 'M14.5 5.5L8 12L14.5 18.5'],
  ['ArrowUp', t.up, 'M5.5 14.5L12 8L18.5 14.5'],
  ['ArrowDown', t.down, 'M5.5 9.5L12 16L18.5 9.5'],
  ['ArrowRight', t.right, 'M9.5 5.5L16 12L9.5 18.5'],
];
const SHORTCUTS: [string, string, string[]][] = [
  [t.copy, 'Ctrl+C', ['ControlLeft', 'KeyC']],
  [t.paste, 'Ctrl+V', ['ControlLeft', 'KeyV']],
  [t.undo, 'Ctrl+Z', ['ControlLeft', 'KeyZ']],
  [t.save, 'Ctrl+S', ['ControlLeft', 'KeyS']],
  [t.switchWindow, 'Alt+Tab', ['AltLeft', 'Tab']],
  [t.closeWindow, 'Alt+F4', ['AltLeft', 'F4']],
  [t.showDesktop, 'Win+D', ['MetaLeft', 'KeyD']],
  [t.security, 'Ctrl+Alt+Del', ['ControlLeft', 'AltLeft', 'Delete']],
];
const REST: [string, string][][] = [
  [
    ['Home', 'Home'],
    ['End', 'End'],
    ['PgUp', 'PageUp'],
    ['PgDn', 'PageDown'],
    ['Ins', 'Insert'],
    ['Del', 'Delete'],
  ],
  [1, 2, 3, 4, 5, 6].map((n) => [`F${n}`, `F${n}`]),
  [7, 8, 9, 10, 11, 12].map((n) => [`F${n}`, `F${n}`]),
];
const HINTS = {
  pad: [
    [t.dragOne, t.movesPointer],
    [t.tap, t.clicksAtPointer],
    [t.tapTwo, t.rightClicks],
    [t.tapThenDrag, t.drags],
    [t.dragTwo, t.scrolls],
    [t.pinch, t.zooms],
  ],
  direct: [
    [t.tap, t.clicksThere],
    [t.hold, t.rightClicks],
    [t.holdAndDrag, t.drags],
    [t.dragOne, t.movesView],
    [t.dragTwo, t.scrolls],
    [t.pinch, t.zooms],
  ],
};
const FILLER = 'x '.repeat(20); // something for Backspace to erase; never sent

const button = (label: string, attributes: Record<string, string> = {}) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  for (const [k, v] of Object.entries(attributes)) b.setAttribute(k, v);
  return b;
};

export class Phone {
  private armed = new Set<Modifier>();
  private showing: 'nothing' | 'keys' | 'more' = 'nothing';
  private direct = localStorage.getItem('touch') === 'direct';
  private text = $<HTMLTextAreaElement>('text');
  private before = FILLER;
  private shrunk = false; // the phone's keyboard has been up
  private keyboard = 0; // its height
  private draws: (() => void)[] = [];

  constructor(
    private w: RemoteWindow,
    name: string,
    private state: () => BarState,
    private actions: Record<'sound' | 'microphone' | 'sharper' | 'files' | 'leave', () => void>,
    private event: Event,
    private clipboard: PageClipboard,
    private signal: AbortSignal,
  ) {
    const { view } = w;
    this.keys();
    this.shortcuts();
    this.sheet(name);
    view.moved = () => {
      const p = $('pointer'),
        [x, y] = view.pointed();
      p.hidden = this.direct;
      p.style.setProperty('--usual', String(1 / view.density));
      p.style.transform = `translate(${x}px, ${y}px) scale(${Math.max(0.8, view.scale * view.density)})`;
    };
    touch(
      w.canvas,
      view,
      event,
      () => this.direct,
      () => this.clipboard.retry(),
      signal,
    );
    const listen = <K extends keyof HTMLElementEventMap>(
      e: HTMLElement,
      type: K,
      f: (e: HTMLElementEventMap[K]) => void,
    ) => e.addEventListener(type, f as EventListener, { signal });

    listen($('type'), 'click', () => this.show(this.showing === 'nothing' ? 'keys' : 'nothing'));
    listen($('tools'), 'click', () => {
      this.show('nothing');
      this.open(true);
    });
    listen($('shade'), 'click', () => this.open(false));

    listen(this.text, 'input', () => this.typed());
    listen(this.text, 'keydown', (e) => this.hardware(e));
    listen(this.text, 'blur', () => {
      if (this.showing === 'keys') this.show('nothing');
    }); // "Done" above the iPhone's keyboard
    const place = () => this.place();
    visualViewport!.addEventListener('resize', place, { signal });
    visualViewport!.addEventListener('scroll', place, { signal });
    signal.addEventListener('abort', () => {
      this.show('nothing');
      this.open(false);
    });
    this.place();
    this.draw();
    event(Input.Mouse, 0x0800, Math.floor(view.pointer[0]), Math.floor(view.pointer[1])); // where the page draws it
  }

  /** The remote pointer's shape, as CSS. */
  cursor(css: string) {
    const p = $('pointer'),
      [, url, x, y] = /^url\((.*?)\) (\d+) (\d+)/.exec(css) ?? [];
    p.classList.toggle('none', css === 'none');
    if (url) {
      const i = p.querySelector('img') ?? p.appendChild(document.createElement('img'));
      i.src = url;
      i.style.translate = `-${x}px -${y}px`;
      i.style.transformOrigin = `${x}px ${y}px`;
    } else p.querySelector('img')?.remove();
  }

  draw() {
    for (const d of this.draws) d();
  }

  private down(code: string, press: boolean) {
    this.event(
      Input.Key,
      scancode(code)!,
      press ? 1 : 0,
      0,
      press ? performance.timeOrigin + performance.now() : undefined,
    );
  }

  /** Presses the keys in order and releases them. Modifiers waiting for a key join in. */
  private chord(...codes: string[]) {
    const all = [...this.armed, ...codes];
    for (const c of all) this.down(c, true);
    for (const c of all.reverse()) this.down(c, false);
    if (this.armed.size) {
      this.armed.clear();
      this.draw();
    }
  }

  private typed() {
    const now = this.text.value,
      { erase, add } = edit(this.before, now);
    this.before = now;
    for (let i = 0; i < erase; i++) this.chord('Backspace');
    for (const c of add) {
      const k = keyFor(c);
      if (!k) {
        for (const unit of c.split('')) this.event(Input.Unicode, unit.charCodeAt(0), 0, 0);
        continue;
      }
      const shift = scancode('ShiftLeft')!;
      for (const m of this.armed) this.down(m, true);
      if (k.shift) this.event(Input.Key, shift, 1, 0);
      this.event(Input.Key, k.code, 1, 0, performance.timeOrigin + performance.now());
      this.event(Input.Key, k.code, 0, 0);
      if (k.shift) this.event(Input.Key, shift, 0, 0);
      for (const m of this.armed) this.down(m, false);
      if (this.armed.size) {
        this.armed.clear();
        this.draw();
      }
    }
    // Telex needs the word so far; between words it can start anew
    if (now.length < 12 || (/\s$/.test(now) && now.length > 60)) this.reset();
  }

  private reset() {
    this.text.value = this.before = FILLER;
    this.text.setSelectionRange(FILLER.length, FILLER.length);
  }

  /** A keyboard connected to the phone: what isn't text. */
  private hardware(e: KeyboardEvent) {
    const code = scancode(e.code);
    if (
      code === undefined ||
      !(e.ctrlKey || e.altKey || e.metaKey || /^(Escape|Tab|Arrow|Home|End|Page|Delete|F\d)/.test(e.code))
    )
      return;
    if (e.ctrlKey && e.code === 'KeyV') return; // the paste event follows
    if (/^(Control|Alt|Meta|Shift)/.test(e.code)) return;
    e.preventDefault();
    const held = [
      e.ctrlKey && 'ControlLeft',
      e.altKey && 'AltLeft',
      e.metaKey && 'MetaLeft',
      e.shiftKey && 'ShiftLeft',
    ].filter((m) => !!m) as string[];
    this.chord(...held, e.code);
  }

  /** Must run in a click for `keys`: only then does a phone open its keyboard. */
  private show(what: typeof this.showing) {
    this.showing = what;
    this.shrunk = false;
    if (what === 'keys') {
      this.reset();
      this.text.focus({ preventScroll: true });
    } else if (document.activeElement === this.text) this.text.blur();
    if (what === 'nothing' && this.armed.size) this.armed.clear();
    this.draw();
    this.place();
    if (what === 'nothing') this.w.canvas.focus({ preventScroll: true });
  }

  /** Follows the phone's keyboard, which covers the page without changing its size. */
  private place() {
    const v = visualViewport!,
      hidden = innerHeight - v.height,
      keys = $('keys');
    if (hidden > 120) {
      this.shrunk = true;
      this.keyboard = hidden;
    } else if (this.showing === 'keys' && this.shrunk) return this.show('nothing'); // closed with "back"
    $('grid').style.height = `${Math.max(282, Math.min(this.keyboard, 340))}px`;
    this.w.view.below = this.showing === 'nothing' ? 0 : keys.offsetHeight;
    keys.style.transform = `translateY(${v.offsetTop + v.height}px) translateY(-100%)`;
    $('pill').style.transform = `translateY(${v.offsetTop + v.height - this.w.view.below}px) translateY(-100%)`;
    this.w.fit();
  }

  private open(on: boolean) {
    $('shade').hidden = $('sheet').hidden = !on;
  }

  private keys() {
    const row = $('row');
    row.replaceChildren();
    /** Acts at once and leaves the focus, and so the phone's keyboard, alone. */
    const at = (b: HTMLElement, act: () => void, repeats = false) => {
      let timer = 0;
      const stop = () => clearInterval(timer);
      b.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('pointerdown', () => {
        act();
        if (repeats)
          timer = setTimeout(() => {
            timer = setInterval(act, 60);
          }, 400);
      });
      for (const end of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(end, stop);
      this.signal.addEventListener('abort', stop);
      row.append(b);
    };
    for (const [label, code] of Object.entries(MODIFIERS)) {
      const b = button(label);
      at(b, () => {
        if (this.armed.delete(code)) {
          const others = [...this.armed];
          this.armed.clear();
          this.chord(...others, code);
        } // twice: the key by itself, e.g. Win for the menu
        else this.armed.add(code);
        this.draw();
      });
      this.draws.push(() => b.setAttribute('aria-pressed', String(this.armed.has(code))));
    }
    at(button('Esc'), () => this.chord('Escape'));
    at(button('Tab'), () => this.chord('Tab'));
    for (const [code, label, path] of ARROWS) {
      const b = button('', { 'aria-label': label });
      b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
      at(b, () => this.chord(code), true);
    }
    const more = button('⋯', { 'aria-label': t.moreShortcuts });
    more.onclick = () => this.show(this.showing === 'more' ? 'keys' : 'more');
    more.onmousedown = (e) => e.preventDefault();
    row.append(more);
    this.draws.push(() => {
      setText(more, this.showing === 'more' ? 'ABC' : '⋯');
      more.setAttribute('aria-pressed', String(this.showing === 'more'));
      $('keys').hidden = this.showing === 'nothing';
      $('grid').hidden = this.showing !== 'more';
      $('type').setAttribute('aria-pressed', String(this.showing !== 'nothing'));
      $('type').setAttribute('aria-label', this.showing === 'nothing' ? t.openKeyboard : t.hideKeyboard);
    });
  }

  private shortcuts() {
    const top = document.createElement('div');
    top.append(
      ...SHORTCUTS.map(([label, keys, codes]) => {
        const b = button(label),
          small = document.createElement('small');
        small.textContent = keys;
        b.append(small);
        b.onclick = async () => {
          if (codes[1] === 'KeyV') await this.clipboard.paste(); // asks on an iPhone
          this.chord(...codes);
        };
        return b;
      }),
    );
    $('grid').replaceChildren(
      top,
      ...REST.map((row) => {
        const line = document.createElement('div');
        line.append(
          ...row.map(([label, code]) => {
            const b = button(label);
            b.onclick = () => this.chord(code);
            return b;
          }),
        );
        return line;
      }),
    );
  }

  private sheet(name: string) {
    const sheet = $('sheet'),
      hints = $('hints');
    sheet.querySelector('b')!.textContent = name;
    for (const b of sheet.querySelectorAll<HTMLElement>('[data-touch]')) {
      b.onclick = () => {
        this.direct = b.dataset.touch === 'direct';
        localStorage.setItem('touch', b.dataset.touch!);
        this.draw();
        this.w.view.moved();
      };
      this.draws.push(() => b.setAttribute('aria-pressed', String((b.dataset.touch === 'direct') === this.direct)));
    }
    this.draws.push(() =>
      hints.replaceChildren(
        ...HINTS[this.direct ? 'direct' : 'pad'].map((pair) => {
          const line = document.createElement('div');
          line.append(...pair.map((t) => Object.assign(document.createElement('span'), { textContent: t })));
          return line;
        }),
      ),
    );
    for (const b of sheet.querySelectorAll<HTMLElement>('[data-do]')) {
      const what = b.dataset.do as keyof typeof this.actions;
      b.onclick = () => {
        if (what !== 'sound') this.open(false);
        this.actions[what]();
      };
    }
    this.draws.push(() => {
      const s = this.state(),
        set = (what: string, on: boolean, label: string) => {
          const b = sheet.querySelector(`[data-do=${what}]`)!;
          b.setAttribute('aria-pressed', String(on));
          setText(b.lastElementChild!, label);
        };
      set('sound', s.sound, s.sound ? t.soundOff : t.soundOn);
      set('microphone', s.microphone, s.microphone ? t.microphoneTurnOff : t.microphoneTurnOn);
      set('sharper', !!s.sharp, s.sharp ? t.smoother : t.sharper);
      sheet.querySelector<HTMLElement>('[data-do=sharper]')!.hidden = s.sharp === undefined;
    });
  }
}

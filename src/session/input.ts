// Keyboard and mouse of one window.
import { bounds } from './layout';
import { scancode } from './keys';
import { Input } from '../worker/protocol';
import type { PageClipboard } from './page-clipboard';
import type { RemoteWindow } from './screens';

export interface Shortcuts {
  bar(): void;
  fullscreen(): void;
}
const mac = /Mac/.test(navigator.platform);

export function input(
  w: RemoteWindow,
  windows: RemoteWindow[],
  event: (kind: Input, a: number, b: number, c: number, at?: number) => void,
  clipboard: PageClipboard,
  shortcuts: Shortcuts,
  signal: AbortSignal,
) {
  const canvas = w.canvas;
  /** On the remote desktop. A drag may leave the window, onto the other ones. */
  const pos = (e: MouseEvent): [number, number] => {
    const r = canvas.getBoundingClientRect(),
      [width, height] = bounds(windows.map((o) => o.region));
    const clamp = (v: number, max: number) => Math.max(0, Math.min(max - 1, Math.floor(v)));
    return [
      clamp(w.region.x + ((e.clientX - r.x) * w.region.width) / r.width, width),
      clamp(w.region.y + ((e.clientY - r.y) * w.region.height) / r.height, height),
    ];
  };
  const at = (e: Event) => performance.timeOrigin + e.timeStamp;
  const down = new Map<string, number>(); // by the key pressed here: the scancode sent
  const release = () => {
    for (const k of down.values()) event(Input.Key, k, 0, 0);
    down.clear();
  };

  // Caps Lock and the like may have changed while another window had the keyboard. Only events of
  // the keyboard and mouse tell their state, so it goes out with the first of those.
  let away = true;
  const locks = (e: KeyboardEvent | MouseEvent) => {
    if (!away) return;
    away = false;
    const on = (key: string) => e.getModifierState(key) !== ('code' in e && e.type === 'keydown' && e.code === key); // before this press
    event(Input.Sync, (on('ScrollLock') ? 1 : 0) | (mac || on('NumLock') ? 2 : 0) | (on('CapsLock') ? 4 : 0), 0, 0);
  };

  const key = (e: KeyboardEvent) => {
    const press = e.type === 'keydown',
      name = e.code || e.key;
    if (press && e.ctrlKey && e.altKey) {
      // as in Microsoft's client
      if (e.code === 'Home') {
        e.preventDefault();
        return shortcuts.bar();
      }
      if (e.code === 'Pause') {
        e.preventDefault();
        return shortcuts.fullscreen();
      }
    }
    // the browser's paste event, which follows, delivers the contents and then sends the key
    if (press && clipboard.needsPaste && e.ctrlKey && !e.altKey && e.code === 'KeyV') return;
    // Input methods such as Unikey send Backspace and finished letters without a key code
    let code = scancode(e.code) ?? (e.code ? undefined : scancode(e.key));
    if (press && e.ctrlKey && e.altKey && e.code === 'End') code = scancode('Delete');
    if (!press) code = down.get(name) ?? code;
    if (code === undefined) {
      if (/^(Browser|Launch)/.test(e.key)) e.preventDefault(); // "back" would leave the page
      return; // a letter arrives as keypress, below; volume keys work here
    }
    e.preventDefault();
    locks(e);
    if (press) down.set(name, code);
    else down.delete(name);
    event(Input.Key, code, press ? 1 : 0, e.repeat ? 1 : 0, press ? at(e) : undefined);
    if (mac && !press && e.key === 'Meta') release(); // macOS doesn't report keys released during Cmd
  };
  canvas.addEventListener('keydown', key, { signal });
  canvas.addEventListener('keyup', key, { signal });
  canvas.addEventListener(
    'keypress',
    (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey || !e.charCode) return;
      locks(e);
      for (const unit of String.fromCodePoint(e.charCode).split(''))
        event(Input.Unicode, unit.charCodeAt(0), 0, 0, at(e));
    },
    { signal },
  );
  w.window.document.addEventListener(
    'paste',
    (e) => {
      e.preventDefault();
      if (e.clipboardData) clipboard.pasted(e.clipboardData);
      const v = scancode('KeyV')!;
      down.set('KeyV', v);
      event(Input.Key, v, 1, 0, at(e));
    },
    { signal },
  );
  canvas.addEventListener(
    'blur',
    () => {
      release();
      away = true;
    },
    { signal },
  );
  w.window.addEventListener('beforeunload', release, { signal }); // its question swallows the keys' release
  canvas.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
  let moved = '',
    movedAt = 0;
  const move = (e: PointerEvent) => {
    const to = pos(e);
    if (String(to) === moved) return;
    moved = String(to);
    movedAt = e.timeStamp;
    event(Input.Mouse, 0x0800, ...to);
  };
  const mouse = (f: (e: PointerEvent) => void) => (e: Event) => {
    if ((e as PointerEvent).pointerType !== 'touch') f(e as PointerEvent);
  }; // see touch.ts
  canvas.addEventListener('pointermove', mouse(move), { signal }); // once per picture shown here
  // While dragging, the picture follows from over there: don't wait for this screen. At most every
  // 8 ms, as mice may report 1000 times a second; the last position always comes with pointermove.
  canvas.addEventListener(
    'pointerrawupdate',
    mouse((e) => {
      if (e.buttons && e.timeStamp - movedAt >= 7.5) move(e);
    }),
    { signal },
  );
  const press = (e: MouseEvent, down: boolean) => {
    e.preventDefault();
    moved = '';
    if (down) locks(e);
    const flag = [0x1000, 0x4000, 0x2000][e.button]; // left, middle, right
    if (flag) event(Input.Mouse, flag | (down ? 0x8000 : 0), ...pos(e), down ? at(e) : undefined);
    else event(Input.ExtendedMouse, (e.button === 3 ? 1 : 2) | (down ? 0x8000 : 0), ...pos(e));
  };
  canvas.addEventListener(
    'pointerdown',
    mouse((e) => canvas.setPointerCapture(e.pointerId)),
    { signal },
  ); // drags outside
  // mouse events, because pointer events don't report a second button pressed during a drag
  canvas.addEventListener(
    'mousedown',
    (e) => {
      canvas.focus();
      press(e, true);
    },
    { signal },
  );
  canvas.addEventListener('mouseup', (e) => press(e, false), { signal });
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      for (const [delta, flag] of [
        [-e.deltaY, 0x0200],
        [e.deltaX, 0x0400],
      ]) {
        const n = Math.max(-255, Math.min(255, Math.round(e.deltaMode ? delta * 40 : delta * 1.2)));
        if (n) event(Input.Mouse, flag | (n < 0 ? 0x0100 | (256 + n) : n), ...pos(e));
      }
    },
    { signal, passive: false },
  );
}

export function secureAttention(event: (kind: Input, a: number, b: number, c: number) => void) {
  const keys = ['ControlLeft', 'AltLeft', 'Delete'].map((k) => scancode(k)!);
  for (const k of keys) event(Input.Key, k, 1, 0);
  for (const k of keys.reverse()) event(Input.Key, k, 0, 0);
}

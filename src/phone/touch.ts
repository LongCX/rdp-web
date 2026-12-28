// Fingers on the remote desktop: as on a touchpad, or straight at the point touched.
import { Input } from '../worker/protocol';
import type { View } from './view';

type Event = (kind: Input, a: number, b: number, c: number, at?: number) => void;
interface Finger {
  x: number;
  y: number;
  startX: number;
  startY: number;
}

const LEFT = 0x1000,
  RIGHT = 0x2000,
  DOWN = 0x8000,
  MOVE = 0x0800;
const SLOP = 8; // CSS pixels that a resting finger may wander
const TAP = 250,
  AGAIN = 220,
  HOLD = 450; // ms
const NOTCH = 20; // CSS pixels of scrolling for half a wheel notch

export function touch(
  canvas: HTMLCanvasElement,
  view: View,
  event: Event,
  direct: () => boolean,
  tapped: () => void,
  signal: AbortSignal,
) {
  const fingers = new Map<number, Finger>();
  let began = 0,
    most = 0,
    moved = false; // since the first finger came down
  let pressed = false; // the left button
  let releasing = 0,
    holding = 0,
    held = false;
  let two: 'scroll' | 'zoom' | undefined,
    scrolled = 0,
    sideways = 0;

  const mouse = (flags: number, at?: number) =>
    event(Input.Mouse, flags, Math.floor(view.pointer[0]), Math.floor(view.pointer[1]), at);
  const press = (at?: number) => {
    if (!pressed) {
      pressed = true;
      mouse(LEFT | DOWN, at);
    }
  };
  const release = () => {
    clearTimeout(releasing);
    releasing = 0;
    if (pressed) {
      pressed = false;
      mouse(LEFT);
    }
  };
  const pointAt = (f: { x: number; y: number }) => {
    view.pointer = view.at(f.x, f.y);
    view.moved();
    mouse(MOVE);
  };
  const wheel = (flag: number, n: number) => mouse(flag | (n < 0 ? 0x0100 | (256 + n) : n));
  const middle = () => {
    const [a, b] = [...fingers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, apart: Math.hypot(a.x - b.x, a.y - b.y) };
  };
  const apartAtStart = () => {
    const [a, b] = [...fingers.values()];
    return Math.hypot(a.startX - b.startX, a.startY - b.startY);
  };

  // or the browser sends mouse events afterwards, and closes the keyboard
  canvas.addEventListener('touchstart', (e) => e.preventDefault(), { signal, passive: false });
  canvas.addEventListener('gesturestart', (e) => e.preventDefault(), { signal }); // Safari's page zoom

  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType !== 'touch') return;
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY });
      if (fingers.size > 1) {
        most = Math.max(most, fingers.size);
        clearTimeout(holding);
        if (!moved) release();
        return;
      }
      began = performance.now();
      most = 1;
      moved = held = false;
      two = undefined;
      scrolled = sideways = 0;
      if (!direct()) return; // a tap that still holds the button (`releasing`) turns into a drag, or a second click
      const f = { x: e.clientX, y: e.clientY };
      holding = setTimeout(() => {
        held = true;
        navigator.vibrate?.(15);
        pointAt(f);
      }, HOLD);
    },
    { signal },
  );

  canvas.addEventListener(
    'pointermove',
    (e) => {
      const f = fingers.get(e.pointerId);
      if (!f) return;
      const dx = e.clientX - f.x,
        dy = e.clientY - f.y;
      if (!moved && Math.hypot(e.clientX - f.startX, e.clientY - f.startY) < SLOP) return;
      if (!moved) {
        moved = true;
        clearTimeout(holding);
        clearTimeout(releasing); // keeps the button down: this is a drag
        if (held && fingers.size === 1) press();
      }
      if (fingers.size === 1 && most === 1) {
        f.x = e.clientX;
        f.y = e.clientY;
        if (held) return pointAt(f);
        if (direct()) return view.pan(dx, dy);
        const speed = 1 + Math.min(1.5, Math.hypot(dx, dy) / 12); // small movements stay exact
        view.movePointer(dx * speed, dy * speed);
        return mouse(MOVE);
      }
      if (fingers.size !== 2) return;
      const before = middle();
      f.x = e.clientX;
      f.y = e.clientY;
      const now = middle();
      if (!two) {
        const [a, b] = [...fingers.values()],
          start = { x: (a.startX + b.startX) / 2, y: (a.startY + b.startY) / 2 };
        if (Math.abs(now.apart - apartAtStart()) > 24) two = 'zoom';
        else if (Math.hypot(now.x - start.x, now.y - start.y) > 14) two = 'scroll';
        else return;
        if (two === 'scroll' && direct()) pointAt(start);
      }
      if (two === 'zoom') {
        view.zoom(now.apart / before.apart, now.x, now.y);
        return view.pan(now.x - before.x, now.y - before.y);
      }
      scrolled += now.y - before.y;
      sideways += now.x - before.x;
      for (; Math.abs(scrolled) >= NOTCH; scrolled -= Math.sign(scrolled) * NOTCH)
        wheel(0x0200, Math.sign(scrolled) * 60);
      for (; Math.abs(sideways) >= NOTCH; sideways -= Math.sign(sideways) * NOTCH)
        wheel(0x0400, -Math.sign(sideways) * 60);
    },
    { signal },
  );

  const up = (e: PointerEvent) => {
    if (!fingers.delete(e.pointerId) || fingers.size) return;
    clearTimeout(holding);
    const tap = e.type === 'pointerup' && !moved && !held && performance.now() - began < TAP,
      at = performance.timeOrigin + e.timeStamp;
    if (tap && most === 2) {
      if (direct()) pointAt({ x: e.clientX, y: e.clientY });
      mouse(RIGHT | DOWN, at);
      mouse(RIGHT);
    } else if (tap && most === 1) {
      release(); // of the tap before: together a double click
      if (direct()) pointAt({ x: e.clientX, y: e.clientY });
      press(at);
      if (direct()) release();
      else releasing = setTimeout(release, AGAIN);
    } else if (held && !moved) {
      mouse(RIGHT | DOWN, at);
      mouse(RIGHT);
    } else release();
    tapped();
  };
  canvas.addEventListener('pointerup', up, { signal });
  canvas.addEventListener('pointercancel', up, { signal });
  signal.addEventListener('abort', () => {
    clearTimeout(holding);
    clearTimeout(releasing);
  });
}

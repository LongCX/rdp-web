// On a phone the remote desktop is larger than the screen: which part is shown, how large, and the
// pointer, which the page draws itself there.
import type { Region } from '../session/layout';

export const phone =
  matchMedia('(hover: none) and (pointer: coarse)').matches || new URLSearchParams(location.search).has('phone'); // ?phone: to try it elsewhere

/** The desktop asked for: wide enough for its programs, the same upright, sideways and while typing. */
export function phoneDesktop(): [number, number] {
  const long = Math.max(screen.width, screen.height),
    short = Math.min(screen.width, screen.height);
  return [Math.max(1280, long) & ~1, Math.max(720, short) & ~1];
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

export class View {
  scale = 0; // CSS pixels per remote pixel; 0: not chosen yet
  x = 0; // of the desktop's top left corner on the screen
  y = 0;
  pointer: [number, number] = [0, 0]; // remote pixels
  below = 0; // height taken by the keys at the bottom
  moved = () => {};
  private region: Region = { x: 0, y: 0, width: 1, height: 1 };
  private canvas?: HTMLCanvasElement;
  private upright?: boolean;

  /** The free part of the screen; the phone's own keyboard makes it smaller. */
  area() {
    const v = visualViewport!;
    return { width: v.width, height: Math.max(80, v.height - this.below), top: v.offsetTop };
  }

  private smallest() {
    const a = this.area();
    return Math.min(a.width / this.region.width, a.height / this.region.height);
  }

  fit(canvas: HTMLCanvasElement, region: Region) {
    if (!region.width) return;
    if (region.width !== this.region.width || region.height !== this.region.height) {
      this.scale = 0;
      this.pointer = [region.width / 2, region.height / 2];
    }
    this.canvas = canvas;
    this.region = region;
    canvas.style.width = `${region.width}px`;
    canvas.style.height = `${region.height}px`;
    const upright = innerWidth < innerHeight;
    if (!this.scale || (!this.below && upright !== this.upright)) {
      this.upright = upright;
      this.scale = Math.max(this.smallest(), upright ? 0.8 : 0); // readable, or all of it
      this.x = this.y = 0;
    }
    this.follow();
  }

  /** The remote pixel at a point of the screen. */
  at(x: number, y: number): [number, number] {
    return [
      clamp((x - this.x) / this.scale, 0, this.region.width - 1),
      clamp((y - this.area().top - this.y) / this.scale, 0, this.region.height - 1),
    ];
  }

  movePointer(dx: number, dy: number) {
    const [x, y] = this.pointer;
    this.pointer = [
      clamp(x + dx / this.scale, 0, this.region.width - 1),
      clamp(y + dy / this.scale, 0, this.region.height - 1),
    ];
    this.follow();
  }

  pan(dx: number, dy: number) {
    this.x += dx;
    this.y += dy;
    this.place();
  }

  /** Keeps the remote pixel at that point of the screen where it is. */
  zoom(factor: number, x: number, y: number) {
    const least = this.smallest(),
      before = this.scale,
      top = this.area().top;
    this.scale = clamp(before * factor, least, Math.max(3, least));
    const k = this.scale / before;
    this.x = x - (x - this.x) * k;
    this.y = y - top - (y - top - this.y) * k;
    this.place();
  }

  /** Brings the pointer into sight. */
  follow() {
    const a = this.area(),
      edge = Math.min(48, a.height / 4),
      px = this.pointer[0] * this.scale,
      py = this.pointer[1] * this.scale;
    this.x = clamp(this.x, edge - px, a.width - edge - px);
    this.y = clamp(this.y, edge - py, a.height - edge - py);
    this.place();
  }

  private place() {
    if (!this.canvas) return;
    const a = this.area(),
      w = this.region.width * this.scale,
      h = this.region.height * this.scale;
    this.x = w <= a.width ? (a.width - w) / 2 : clamp(this.x, a.width - w, 0);
    this.y = h <= a.height ? (a.height - h) / 2 : clamp(this.y, a.height - h, 0);
    this.canvas.style.transform = `translate(${this.x}px, ${this.y + a.top}px) scale(${this.scale})`;
    this.moved();
  }
}

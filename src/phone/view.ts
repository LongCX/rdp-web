// On a phone the remote desktop is larger than the screen: which part is shown, how large, and the
// pointer, which the page draws itself there.
import type { Region } from '../session/layout';
import { SPARE } from './desktop.ts';

export const phone =
  matchMedia('(hover: none) and (pointer: coarse)').matches || new URLSearchParams(location.search).has('phone'); // ?phone: to try it elsewhere

/** The part of the screen for the desktop: beside the notch, the line at the bottom and the buttons. See phone.css. */
export const room = () => document.getElementById('room')!.getBoundingClientRect();

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

export class View {
  scale = 0; // CSS pixels per remote pixel; 0: not chosen yet
  density = 1; // how much larger than usual the remote PC draws
  x = 0; // of the desktop's top left corner in the area
  y = 0;
  pointer: [number, number] = [0, 0]; // remote pixels
  below = 0; // height taken by the keys at the bottom
  moved = () => {};
  private region: Region = { x: 0, y: 0, width: 1, height: 1 };
  private canvas?: HTMLCanvasElement;
  private upright?: boolean;
  private zoomed = false; // by the user

  /** The free part of the screen; the phone's own keyboard makes it smaller. */
  area() {
    const { left, top, width, height } = room();
    if (!this.below) return { left, top, width, height };
    const v = visualViewport!,
      y = Math.max(top, v.offsetTop);
    return { left, top: y, width, height: Math.max(80, v.offsetTop + v.height - this.below - y) };
  }

  /** All of it; pixel for pixel if that is nearly the same, or its text would be blurred. */
  private smallest() {
    const a = this.area(),
      all = Math.min(a.width / this.region.width, a.height / this.region.height),
      exact = 1 / devicePixelRatio;
    return all > exact * (1 - SPARE) && all < exact * 1.07 ? exact : all;
  }

  /** All of it, unless a server keeps its wide desktop: too small to read on a phone held upright. */
  private best() {
    const wide = this.region.width > this.region.height;
    return Math.max(this.smallest(), this.upright && wide ? 0.8 : 0);
  }

  fit(canvas: HTMLCanvasElement, region: Region, density = 1) {
    if (!region.width) return;
    this.density = density;
    if (region.width !== this.region.width || region.height !== this.region.height) {
      this.scale = 0;
      this.pointer = [region.width / 2, region.height / 2];
    }
    this.canvas = canvas;
    this.region = region;
    canvas.style.width = `${region.width}px`;
    canvas.style.height = `${region.height}px`;
    const upright = innerWidth < innerHeight;
    if (!this.scale || (!this.below && (upright !== this.upright || !this.zoomed))) {
      this.upright = upright;
      this.zoomed = false;
      const best = this.best();
      if (best !== this.scale) this.x = this.y = 0;
      this.scale = best;
    }
    this.follow();
  }

  /** The remote pixel at a point of the screen. */
  at(x: number, y: number): [number, number] {
    const a = this.area();
    return [
      clamp((x - a.left - this.x) / this.scale, 0, this.region.width - 1),
      clamp((y - a.top - this.y) / this.scale, 0, this.region.height - 1),
    ];
  }

  /** Where on the screen the pointer is. */
  pointed(): [number, number] {
    const a = this.area();
    return [a.left + this.x + this.pointer[0] * this.scale, a.top + this.y + this.pointer[1] * this.scale];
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
      { left, top } = this.area();
    this.scale = clamp(before * factor, least, Math.max(3 / this.density, least));
    this.zoomed = Math.abs(this.scale / this.best() - 1) > 0.01;
    const k = this.scale / before;
    this.x = x - left - (x - left - this.x) * k;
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
    const whole = (v: number) => Math.round(v * devicePixelRatio) / devicePixelRatio; // between two pixels, text is blurred
    this.canvas.style.transform = `translate(${whole(a.left + this.x)}px, ${whole(a.top + this.y)}px) scale(${this.scale})`;
    this.moved();
  }
}

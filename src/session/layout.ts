// Where each monitor lies on the remote desktop, in remote pixels.

export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Monitor extends Region {
  scale: number; // percent
  millimetres: [number, number]; // some servers tell a phone from a computer by them
}

/** A local screen: its place among the others, and the size of the window shown on it. */
export interface Place {
  left: number;
  top: number;
  width: number;
  height: number;
  pixels: [number, number];
  scale: number;
  millimetres: [number, number];
}

const overlap = (a: number, aSize: number, b: number, bSize: number) => Math.min(a + aSize, b + bSize) - Math.max(a, b);

/**
 * Screens may differ in scale, so their positions can't simply be multiplied. Each one is put
 * against a neighbour already placed, on the same side as locally: remote monitors must touch and
 * must not overlap. The first stays first (the main one); the top left corner is 0,0.
 */
export function arrange(screens: Place[]): Monitor[] {
  const placed = new Map<number, Region>();
  const fits = (r: Region) =>
    [...placed.values()].every(
      (o) => overlap(r.x, r.width, o.x, o.width) <= 0 || overlap(r.y, r.height, o.y, o.height) <= 0,
    );
  screens.forEach((_, i) => {
    // once per screen: every pass places one
    const free = screens.map((_, k) => k).filter((k) => !placed.has(k));
    if (!i) {
      placed.set(0, { x: 0, y: 0, width: screens[0].pixels[0], height: screens[0].pixels[1] });
      return;
    }
    for (const k of free)
      for (const [n, at] of placed) {
        const r = beside(screens[k], screens[n], at);
        if (r && fits(r)) {
          placed.set(k, r);
          return;
        }
      }
    // touches nothing: to the right of everything
    const k = free[0],
      right = Math.max(...[...placed.values()].map((o) => o.x + o.width));
    const last = [...placed.values()].find((o) => o.x + o.width === right)!;
    placed.set(k, { x: right, y: last.y, width: screens[k].pixels[0], height: screens[k].pixels[1] });
  });
  const all = screens.map((_, i) => placed.get(i)!);
  const left = Math.min(...all.map((r) => r.x)),
    top = Math.min(...all.map((r) => r.y));
  return all.map((r, i) => {
    const { scale, millimetres } = screens[i];
    return { ...r, x: r.x - left, y: r.y - top, scale, millimetres };
  });
}

/** Null unless the screens share a piece of an edge. */
function beside(s: Place, n: Place, at: Region): Region | null {
  const [width, height] = s.pixels;
  // the offset along the edge, kept small enough that they still touch
  const along = (offset: number, scale: number, size: number, other: number) =>
    Math.max(1 - size, Math.min(other - 1, Math.round(offset * scale)));
  if (overlap(s.top, s.height, n.top, n.height) > 0) {
    const y = at.y + along(s.top - n.top, at.height / n.height, height, at.height);
    if (Math.abs(s.left - (n.left + n.width)) <= 1) return { x: at.x + at.width, y, width, height };
    if (Math.abs(s.left + s.width - n.left) <= 1) return { x: at.x - width, y, width, height };
  }
  if (overlap(s.left, s.width, n.left, n.width) > 0) {
    const x = at.x + along(s.left - n.left, at.width / n.width, width, at.width);
    if (Math.abs(s.top - (n.top + n.height)) <= 1) return { x, y: at.y + at.height, width, height };
    if (Math.abs(s.top + s.height - n.top) <= 1) return { x, y: at.y - height, width, height };
  }
  return null;
}

export const bounds = (r: Region[]): [number, number] => [
  Math.max(...r.map((m) => m.x + m.width)),
  Math.max(...r.map((m) => m.y + m.height)),
];

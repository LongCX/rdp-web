// How large a remote desktop suits a phone: as large as the free part of its screen.

/** CSS pixels. */
export interface Room {
  width: number;
  height: number;
}

/** What the shorter side of a desktop needs, or its programs do not fit. */
const SHORT = 720;
/**
 * Graphics cards lay out a picture in rows of whole units of 256 bytes, 64 pixels. What a narrower desktop leaves
 * free at the end of each row, lamco 1.4.6 takes for a part of the picture when it compresses to H.264: slanted lines.
 */
const ROW = 64;
/** A desktop may be wider than the screen by this part: a few pixels, out of sight until the pointer gets there. */
export const SPARE = 0.01;

/** At a scale of 100 %. */
function usual({ width, height }: Room): [number, number] {
  const short = Math.min(width, height),
    ideal = (width * Math.max(SHORT, short)) / short;
  const across = Math.max(Math.round(ideal / ROW), Math.ceil(SHORT / ROW)) * ROW;
  return [across, Math.round((across * height) / width / 2) * 2];
}

/** One pixel for each of the screen, as far as whole units allow. */
const fine = ({ width, height }: Room, density: number): [number, number] => [
  Math.floor((width * density * (1 + SPARE)) / ROW) * ROW,
  Math.floor((height * density) / 2) * 2,
];

/** Whether the screen can show clearly more than the desktop has at a scale of 100 %. */
export const sharpens = (room: Room, density: number) => fine(room, density)[0] > usual(room)[0] * 1.2;

/**
 * Sharp: every pixel of the screen, and everything drawn larger to match. That is 2 to 3 times as much
 * to compress and to send, and too small to read if a server ignores the scale.
 */
export function phoneDesktop(room: Room, density: number, sharp: boolean): { pixels: [number, number]; scale: number } {
  const few = usual(room),
    all = fine(room, density);
  if (sharpens(room, density))
    return sharp ? { pixels: all, scale: Math.round((all[0] / few[0]) * 100) } : { pixels: few, scale: 100 };
  // The screen has about as many: enlarged or reduced a little to fill it, text would be blurred.
  return { pixels: Math.min(...all) >= SHORT * 0.95 ? all : few, scale: 100 };
}

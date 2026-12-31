import { test } from 'node:test';
import assert from 'node:assert/strict';
import { phoneDesktop, sharpens } from '../src/phone/desktop.ts';

// what an iPhone 15 leaves for the desktop, in CSS pixels
const upright = { width: 393, height: 611 },
  sideways = { width: 734, height: 322 };

test('a phone gets a desktop of its own shape, large enough for programs', () => {
  assert.deepEqual(phoneDesktop(upright, 3, false), { pixels: [768, 1194], scale: 100 });
  assert.deepEqual(phoneDesktop(sideways, 3, false), { pixels: [1664, 730], scale: 100 });
});
test('a sharp one has every pixel of the screen, with everything drawn larger to match', () => {
  assert.deepEqual(phoneDesktop(upright, 3, true), { pixels: [1152, 1832], scale: 150 });
  assert.deepEqual(phoneDesktop(sideways, 3, true), { pixels: [2176, 966], scale: 131 });
});
// an iPhone 11 in Safari, the same turned, and an iPhone SE: enlarged or reduced a little, text is blurred
test('a screen with few pixels gets one for each, and has nothing to sharpen', () => {
  for (const [room, pixels] of [
    [{ width: 414, height: 694 }, [832, 1388]],
    [{ width: 804, height: 343 }, [1600, 686]],
    [{ width: 375, height: 505 }, [704, 1010]],
  ] as const) {
    assert.equal(sharpens(room, 2), false);
    for (const sharp of [false, true]) assert.deepEqual(phoneDesktop(room, 2, sharp), { pixels, scale: 100 });
  }
  assert.equal(sharpens(upright, 3), true);
});
test('programs get enough room on a screen with very few pixels', () => {
  assert.deepEqual(phoneDesktop({ width: 390, height: 600 }, 1, false), { pixels: [768, 1182], scale: 100 });
  assert.deepEqual(phoneDesktop({ width: 640, height: 300 }, 2, false), { pixels: [1536, 720], scale: 100 });
});
test('a tablet has room for more than the least', () => {
  const tablet = { width: 820, height: 1106 };
  assert.deepEqual(phoneDesktop(tablet, 2, false), { pixels: [832, 1122], scale: 100 });
  assert.deepEqual(phoneDesktop(tablet, 2, true), { pixels: [1600, 2212], scale: 192 });
});
// 720 pixels came out of lamco 1.4.6 as slanted lines: the graphics card had put 768 in a row
test('on every phone a row fills whole units of a graphics card, and the desktop fills the screen', () => {
  for (const density of [2, 2.625, 3])
    for (let short = 320; short <= 480; short += 7)
      for (let long = short * 1.2; long <= short * 2.4; long += 31)
        for (const room of [
          { width: short, height: long },
          { width: long, height: short },
        ])
          for (const sharp of [false, true]) {
            const { pixels, scale } = phoneDesktop(room, density, sharp),
              [w, h] = pixels,
              [across, down] = [room.width * density, room.height * density],
              say = `${JSON.stringify(room)} ${density} ${sharp}: ${w}x${h} ${scale}`;
            assert.equal(w % 64, 0, say);
            assert.equal(h % 2, 0, say);
            assert.ok(Math.min(w, h) >= 680, say);
            const exact = w > across - 64 && w <= across * 1.01 && h > down - 2 && h <= down,
              shaped = Math.abs((w / h / room.width) * room.height - 1) < 0.003;
            assert.ok(exact || (shaped && !(sharp && sharpens(room, density))), say);
          }
});

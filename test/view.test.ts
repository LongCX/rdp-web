// How the remote desktop lies on a phone's screen: an iPhone 15 in Safari, held upright.
import { test } from 'node:test';
import assert from 'node:assert/strict';

let room = { left: 0, top: 0, width: 393, height: 611 };
const viewport = { offsetTop: 0, height: 659, width: 393 };
Object.assign(globalThis, {
  matchMedia: () => ({ matches: true }),
  location: { search: '' },
  document: { getElementById: () => ({ getBoundingClientRect: () => room }) },
  visualViewport: viewport,
  devicePixelRatio: 3,
  innerWidth: 393,
  innerHeight: 659,
});
const { View } = await import('../src/phone/view.ts');
const canvas = () => ({ style: {} as Record<string, string> }) as unknown as HTMLCanvasElement;
const desktop = (width: number, height: number) => ({ x: 0, y: 0, width, height });
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.002, `${a} ${b}`);

test('a desktop made for the phone is seen whole', () => {
  const v = new View();
  v.fit(canvas(), desktop(720, 1120));
  near(v.scale, 611 / 1120);
});
test('a sharp one has one pixel for each of the screen', () => {
  const v = new View(),
    c = canvas();
  v.fit(c, desktop(1176, 1832));
  assert.equal(v.scale, 1 / 3);
  const [, x, y] = /translate\((.*)px, (.*)px\)/.exec(c.style.transform)!;
  near((Number(x) * 3) % 1, 0);
  near((Number(y) * 3) % 1, 0);
});
// what each phone gets: see desktop.ts
test('a few pixels more or less than the screen has, and still one for each', () => {
  const before = { room, devicePixelRatio };
  for (const [density, width, height, w, h, left, top] of [
    [2, 414, 694, 832, 1388, 0, 0], // iPhone 11: four pixels too many, out of sight at the right
    [2, 414, 694, 832, 1384, 0, 1], // bi-os makes heights multiples of 8
    [2, 375, 505, 704, 1010, 11.5, 0],
    [3, 393, 611, 1152, 1832, 13 / 3, 0],
  ]) {
    Object.assign(globalThis, { devicePixelRatio: density });
    room = { left: 0, top: 0, width, height };
    const v = new View(),
      c = canvas();
    v.fit(c, desktop(w, h));
    assert.equal(v.scale, 1 / density);
    const [, x, y] = /translate\((.*)px, (.*)px\)/.exec(c.style.transform)!;
    assert.ok(Math.abs(Number(x) - left) <= 0.34 && Math.abs(Number(y) - top) <= 0.34, c.style.transform);
    const shown = () => Number(/translate\((.*)px,/.exec(c.style.transform)![1]);
    v.movePointer(5000, 5000); // and in sight when the pointer gets there
    assert.deepEqual(v.pointer, [w - 1, h - 1]);
    assert.ok(shown() + w / density <= width + 0.34, c.style.transform);
    v.movePointer(-5000, -5000);
    assert.deepEqual(v.pointer, [0, 0]);
    near(shown(), Number(x));
  }
  ({ room } = before);
  Object.assign(globalThis, { devicePixelRatio: before.devicePixelRatio });
});
test('a server that keeps its own size is shown readable', () => {
  const v = new View();
  v.fit(canvas(), desktop(1920, 1080));
  assert.equal(v.scale, 0.8);
});
test('the keyboard hides a part and changes no size', () => {
  const v = new View();
  v.fit(canvas(), desktop(720, 1120));
  const before = v.scale;
  viewport.height = 300;
  v.below = 48;
  v.fit(canvas(), desktop(720, 1120));
  assert.equal(v.scale, before);
  assert.equal(v.area().height, 252);
  viewport.height = 659;
  v.below = 0;
  v.fit(canvas(), desktop(720, 1120));
  assert.equal(v.scale, before);
});
test('more room is used at once, but not against a zoom of the user', () => {
  const v = new View();
  v.fit(canvas(), desktop(720, 1120));
  room = { ...room, height: 697 };
  v.fit(canvas(), desktop(720, 1120));
  near(v.scale, 393 / 720);
  v.zoom(2, 100, 100);
  const zoomed = v.scale;
  room = { ...room, height: 611 };
  v.fit(canvas(), desktop(720, 1120));
  assert.equal(v.scale, zoomed);
});
test('a touch meets the pixel under it, beside the notch too', () => {
  room = { left: 59, top: 10, width: 393, height: 611 };
  const v = new View();
  v.fit(canvas(), desktop(1920, 1080));
  v.pointer = [0, 0];
  v.follow();
  assert.deepEqual(v.at(59, 10), [0, 0]);
  const before = v.at(159, 110);
  v.zoom(1.5, 159, 110);
  near(v.at(159, 110)[0], before[0]);
  near(v.at(159, 110)[1], before[1]);
  room = { left: 0, top: 0, width: 393, height: 611 };
});

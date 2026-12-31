import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrange, bounds, type Place } from '../src/session/layout.ts';

const place = (left: number, top: number, width: number, height: number, scale = 1): Place => ({
  left,
  top,
  width,
  height,
  pixels: [width * scale, height * scale],
  scale: scale * 100,
  millimetres: [width, height],
});
const at = (p: Place[]) => arrange(p).map((m) => [m.x, m.y, m.width, m.height]);

test('one screen', () => assert.deepEqual(at([place(50, 20, 800, 600)]), [[0, 0, 800, 600]]));
test('a screen to the left of the main one', () =>
  assert.deepEqual(at([place(0, 0, 1920, 1080), place(-1280, 100, 1280, 720)]), [
    [1280, 0, 1920, 1080],
    [0, 100, 1280, 720],
  ]));
test('different scales still touch', () =>
  assert.deepEqual(at([place(0, 0, 1280, 720, 1.5), place(1280, 0, 1920, 1080), place(0, -600, 800, 600)]), [
    [0, 600, 1920, 1080],
    [1920, 600, 1920, 1080],
    [0, 0, 800, 600],
  ]));
test('chains are followed in any order', () =>
  assert.deepEqual(at([place(0, 0, 100, 100), place(200, 0, 100, 100), place(100, 0, 100, 100)]), [
    [0, 0, 100, 100],
    [200, 0, 100, 100],
    [100, 0, 100, 100],
  ]));
test('never overlaps', () => {
  const m = arrange([
    place(0, 0, 1000, 500, 2),
    place(1000, 0, 1000, 500),
    place(0, 500, 1000, 500),
    place(1000, 500, 1000, 500, 2),
  ]);
  for (const a of m)
    for (const b of m)
      if (a !== b)
        assert.ok(
          a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y,
          JSON.stringify([a, b]),
        );
});
test('screens that touch nothing', () =>
  assert.deepEqual(at([place(0, 0, 100, 100), place(500, 0, 50, 50)]), [
    [0, 0, 100, 100],
    [100, 0, 50, 50],
  ]));
test('each keeps its scale and its real size', () =>
  assert.deepEqual(
    arrange([place(0, 0, 1280, 720, 1.5), place(1280, 0, 1920, 1080)]).map((m) => [m.scale, m.millimetres]),
    [
      [150, [1280, 720]],
      [100, [1920, 1080]],
    ],
  ));
test('bounds', () =>
  assert.deepEqual(
    bounds([
      { x: 0, y: 0, width: 5, height: 5 },
      { x: 5, y: 2, width: 5, height: 9 },
    ]),
    [10, 11],
  ));

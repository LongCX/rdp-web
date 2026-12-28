import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Pace } from '../src/worker/pace.ts';

/** Feeds `bytes` every 20 ms from `start` for `ms`; returns the time after. */
const feed = (p: Pace, start: number, ms: number, bytes: number) => {
  for (let t = start; t < start + ms; t += 20) p.received(bytes, t);
  return start + ms;
};

test('text runs free, video does not', () => {
  const p = new Pace();
  let t = feed(p, 0, 2000, 5_000); // 2 Mbit/s
  assert.equal(p.free(t), true);
  t = feed(p, t, 500, 50_000); // 20 Mbit/s
  assert.equal(p.free(t), false);
  assert.equal(p.free(t + 300), true, 'soon after it has ended');
});

test('a single large picture is enough', () => {
  const p = new Pace();
  p.received(300_000, 1000);
  assert.equal(p.free(1001), false);
});

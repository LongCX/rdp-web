import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Recovery } from '../src/worker/recovery.ts';

test('a decoder that failed gets a key frame: the server is told that nobody looks, and then that somebody does', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const told: boolean[] = [];
  const recovery = new Recovery((visible) => told.push(visible));
  recovery.lost();
  recovery.lost(); // pictures that were on their way
  assert.deepEqual(told, [false]);
  t.mock.timers.tick(1000);
  assert.deepEqual(told, [false], 'lamco-rdp-server takes less than a second for a mistake');
  t.mock.timers.tick(500);
  assert.deepEqual(told, [false, true]);

  // the key frame takes its time; if none helps, it is asked for again, but not all the time
  recovery.lost();
  assert.deepEqual(told, [false, true]);
  t.mock.timers.tick(10_000);
  recovery.lost();
  assert.deepEqual(told, [false, true, false]);
});

test('a page that is hidden meanwhile stays so', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const told: boolean[] = [];
  const recovery = new Recovery((visible) => told.push(visible));
  recovery.seen(true);
  recovery.lost();
  recovery.seen(false);
  recovery.seen(true);
  assert.deepEqual(told, [true, false], 'the pause goes on');
  recovery.seen(false);
  t.mock.timers.tick(20_000);
  assert.equal(told.at(-1), false);

  // the whole picture comes anyway once it is seen again
  const before = told.length;
  recovery.lost();
  assert.equal(told.length, before);
  recovery.seen(true);
  assert.equal(told.at(-1), true);
});

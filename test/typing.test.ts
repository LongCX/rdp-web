import test from 'node:test';
import assert from 'node:assert/strict';
import { edit, keyFor } from '../src/phone/typing.ts';

test('typing, erasing and Telex as edits', () => {
  assert.deepEqual(edit('x ', 'x a'), { erase: 0, add: 'a' });
  assert.deepEqual(edit('x tie', 'x ti'), { erase: 1, add: '' });
  assert.deepEqual(edit('x tie', 'x tiê'), { erase: 1, add: 'ê' });
  assert.deepEqual(edit('x tiêng', 'x tiếng'), { erase: 3, add: 'ếng' });
  assert.deepEqual(edit('a😀', 'a'), { erase: 1, add: '' });
});
test('characters of a US keyboard are keys, others are not', () => {
  assert.deepEqual(keyFor('a'), { code: 0x1e, shift: false });
  assert.deepEqual(keyFor('A'), { code: 0x1e, shift: true });
  assert.deepEqual(keyFor('?'), { code: 0x35, shift: true });
  assert.deepEqual(keyFor('\n'), { code: 0x1c, shift: false });
  for (let c = 32; c < 127; c++) assert.ok(keyFor(String.fromCharCode(c))?.code, String.fromCharCode(c));
  assert.equal(keyFor('ế'), undefined);
});

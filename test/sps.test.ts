// The rewritten SPS must keep the picture format and state BT.709, full range, no reordering.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixSps } from '../src/worker/sps.ts';

const annexB = (nal: string) => Uint8Array.from(Buffer.from('00000001' + nal + '0000000168ce3c80', 'hex'));

class Bits {
  s: string;
  p = 0;
  constructor(d: Uint8Array) {
    const raw: number[] = [];
    for (let i = 0, z = 0; i < d.length; i++) {
      if (z >= 2 && d[i] === 3) {
        z = 0;
        continue;
      }
      z = d[i] ? 0 : z + 1;
      raw.push(d[i]);
    }
    this.s = raw.map((b) => b.toString(2).padStart(8, '0')).join('');
  }
}

for (const [name, nal] of Object.entries({
  baseline: '6742c020d90056061e6f011000000300100000030328f1832480',
  high: '67640028acd940780227e5c05a81010320000003002000000641e30632c0',
})) {
  test(name, () => {
    const input = annexB(nal),
      out = fixSps(input, 4);
    const end = out.length - 8; // the PPS that follows is untouched
    assert.deepEqual([...out.subarray(end)], [...input.subarray(input.length - 8)]);
    assert.deepEqual([...out.subarray(0, 10)], [...input.subarray(0, 10)]);
    // overscan absent, video signal present (format 5, full range), colours 1/13/1
    assert.ok(
      new Bits(out.subarray(4, end)).s.includes(
        '1' + '00' + '1' + '101' + '1' + '1' + '00000001' + '00001101' + '00000001' + '00000',
      ),
    );
    // applying it again changes nothing
    assert.deepEqual([...fixSps(out, 4)], [...out]);
  });
}

test('garbage is passed through', () => {
  const d = annexB('6742');
  assert.equal(fixSps(d, 4), d);
});

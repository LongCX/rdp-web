// Rewrites the video usability information (VUI) of an H.264 sequence parameter set.
//
// MS-RDPEGFX fixes the colours to BT.709 full range whatever the stream says, but the browser goes
// by the stream. And a stream that doesn't promise "no reordered pictures" makes some decoders
// hold pictures back. So the VUI is replaced by one that states both.

class Reader {
  pos = 0;
  private d: Uint8Array;
  constructor(d: Uint8Array) {
    this.d = d;
  }
  bit() {
    const b = (this.d[this.pos >> 3] >> (7 - (this.pos & 7))) & 1;
    if (this.pos++ >= this.d.length * 8) throw new Error('SPS ends early');
    return b;
  }
  bits(n: number) {
    let v = 0;
    while (n--) v = v * 2 + this.bit();
    return v;
  }
  ue() {
    let n = 0;
    while (!this.bit()) if (++n > 31) throw new Error('bad SPS');
    return 2 ** n - 1 + this.bits(n);
  }
  se() {
    const v = this.ue();
    return v & 1 ? (v + 1) / 2 : -v / 2;
  }
}

class Writer {
  private out: number[] = [];
  private n = 0;
  bit(b: number) {
    if (!(this.n & 7)) this.out.push(0);
    if (b) this.out[this.n >> 3] |= 128 >> (this.n & 7);
    this.n++;
  }
  bits(v: number, n: number) {
    while (n--) this.bit((v >> n) & 1);
  }
  ue(v: number) {
    const n = 31 - Math.clz32(v + 1);
    this.bits(0, n);
    this.bits(v + 1, n + 1);
  }
  bytes() {
    return this.out;
  }
}

const highProfiles = [100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135];

/** `sps` is the offset of the SPS NAL unit's first byte. Returns the data unchanged if unparsable. */
export function fixSps(data: Uint8Array, sps: number): Uint8Array {
  let end = sps;
  while (end < data.length && !(data[end] === 0 && data[end + 1] === 0 && data[end + 2] <= 1)) end++;
  const raw: number[] = []; // without emulation prevention bytes
  for (let i = sps + 1, zeros = 0; i < end; i++) {
    if (zeros >= 2 && data[i] === 3) {
      zeros = 0;
      continue;
    }
    zeros = data[i] ? 0 : zeros + 1;
    raw.push(data[i]);
  }
  try {
    const r = new Reader(Uint8Array.from(raw));
    const profile = r.bits(8);
    r.bits(16);
    r.ue();
    if (highProfiles.includes(profile)) {
      const chroma = r.ue();
      if (chroma === 3) r.bit();
      r.ue();
      r.ue();
      r.bit();
      if (r.bit()) {
        for (let i = 0; i < (chroma === 3 ? 12 : 8); i++) {
          if (!r.bit()) continue;
          for (let j = 0, last = 8, next = 8; j < (i < 6 ? 16 : 64); j++) {
            if (next) next = (last + r.se() + 256) % 256;
            if (next) last = next;
          }
        }
      }
    }
    r.ue();
    const order = r.ue();
    if (order === 0) r.ue();
    else if (order === 1) {
      r.bit();
      r.se();
      r.se();
      for (let n = r.ue(); n > 0; n--) r.se();
    }
    const refs = r.ue();
    r.bit();
    r.ue();
    r.ue();
    if (!r.bit()) r.bit();
    r.bit();
    if (r.bit()) {
      r.ue();
      r.ue();
      r.ue();
      r.ue();
    }
    const keep = r.pos; // everything before vui_parameters_present_flag

    const copy = new Reader(Uint8Array.from(raw));
    const w = new Writer();
    while (copy.pos < keep) w.bit(copy.bit());
    w.bit(1); // VUI present
    w.bits(0, 2); // aspect ratio, overscan: absent
    w.bit(1);
    w.bits(5, 3);
    w.bit(1); // video signal: unspecified format, full range
    w.bit(1);
    w.bits(1, 8);
    w.bits(13, 8);
    w.bits(1, 8); // BT.709 primaries, sRGB transfer (as shown on screen), BT.709 matrix
    w.bits(0, 5); // chroma location, timing, NAL HRD, VCL HRD, picture structure: absent
    w.bit(1);
    w.bit(1); // bitstream restriction; motion vectors over picture boundaries
    w.ue(0);
    w.ue(0);
    w.ue(16);
    w.ue(16);
    w.ue(0);
    w.ue(Math.max(refs, 1)); // no reordering; decoded picture buffer
    w.bit(1); // stop bit

    const nal: number[] = [data[sps]];
    let zeros = 0;
    for (const b of w.bytes()) {
      if (zeros >= 2 && b <= 3) {
        nal.push(3);
        zeros = 0;
      }
      nal.push(b);
      zeros = b ? 0 : zeros + 1;
    }
    const out = new Uint8Array(sps + nal.length + data.length - end);
    out.set(data.subarray(0, sps));
    out.set(nal, sps);
    out.set(data.subarray(end), sps + nal.length);
    return out;
  } catch {
    return data;
  }
}

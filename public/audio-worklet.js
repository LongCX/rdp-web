// Plays the 16 bit PCM the worker sends. Keeps a small reserve against network jitter: it grows
// when sound runs out, shrinks while a part of it is never needed, and playback speed changes by up to 0.5 % to hold it.
class Player extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = sampleRate * 4; // frames, at the output rate
    this.left = new Float32Array(this.size);
    this.right = new Float32Array(this.size);
    this.read = 0; // frame positions, ever increasing; read is fractional
    this.write = 0;
    this.playing = false;
    this.reserve = 0.06; // seconds
    this.calm = 0; // blocks since sound last ran out or the reserve shrank
    this.least = Infinity; // the smallest amount queued meanwhile, seconds
    this.minute = 60 * sampleRate / 128; // in blocks
    this.patience = this.minute / 3; // doubles, up to 10 minutes, when shrinking turns out to be why sound ran out
    this.shrunk = false; // whether the last change of the reserve was to shrink it
    this.smooth = 0; // average amount queued, seconds
    this.last = [0, 0]; // for resampling across packets
    this.phase = 0;
    this.blocks = 0;
    this.port.onmessage = ({ data }) => {
      this.source = data;
      data.onmessage = ({ data: m }) => this.add(new Int16Array(m.pcm), m.channels, m.rate, m.volume);
    };
  }

  add(pcm, channels, rate, volume) {
    const step = rate / sampleRate, frames = Math.floor(pcm.length / channels), k = volume / 32768;
    const at = (i, c) => (i < 0 ? this.last[c] : pcm[i * channels + (channels > 1 ? c : 0)] * k);
    let p = this.phase; // position between frame -1 (the previous packet's last) and this packet
    for (; p < frames; p += step) {
      const i = Math.floor(p) - 1, f = p - Math.floor(p), w = this.write++ % this.size;
      this.left[w] = at(i, 0) * (1 - f) + at(i + 1, 0) * f;
      this.right[w] = at(i, 1) * (1 - f) + at(i + 1, 1) * f;
    }
    this.phase = p - frames;
    if (frames) this.last = [at(frames - 1, 0), at(frames - 1, 1)];
    // far behind (a stalled network catching up): skip ahead rather than stay late
    const most = (this.reserve + 0.25) * sampleRate;
    if (this.write - this.read > most) this.read = this.write - this.reserve * sampleRate;
  }

  process(_, [[left, right]]) {
    const queued = (this.write - this.read) / sampleRate;
    if (!this.playing && queued >= this.reserve) { this.playing = true; this.smooth = queued; this.least = Infinity; }
    if (this.playing) {
      this.smooth += (queued - this.smooth) * 0.01;
      const speed = 1 + Math.max(-0.005, Math.min(0.005, (this.smooth - this.reserve) * 0.1));
      this.least = Math.min(this.least, queued - left.length / sampleRate);
      let i = 0;
      for (; i < left.length && this.read + 1 < this.write; i++, this.read += speed) {
        const n = Math.floor(this.read), f = this.read - n, a = n % this.size, b = (n + 1) % this.size;
        left[i] = this.left[a] * (1 - f) + this.left[b] * f;
        right[i] = this.right[a] * (1 - f) + this.right[b] * f;
      }
      if (i < left.length) this.ranOut = this.blocks, this.playing = false;
    }
    // sound that starts again right after running out was late, not over: keep more in reserve
    if (this.playing && this.ranOut !== undefined) {
      if (this.blocks - this.ranOut < sampleRate / 128 * 0.3) {
        this.reserve = Math.min(0.2, this.reserve + 0.02);
        if (this.shrunk && this.calm < this.minute / 2) this.patience = Math.min(10 * this.minute, this.patience * 2);
        this.shrunk = false;
        this.calm = 0;
      }
      this.ranOut = undefined;
    }
    if (++this.calm > this.patience) {
      const spare = this.least === Infinity ? 0 : Math.min(0.01, this.least - 0.012);
      if (spare > 0 && this.reserve > 0.03) {
        this.reserve = Math.max(0.03, this.reserve - spare);
        this.shrunk = true;
      }
      this.least = Infinity;
      this.calm = 0;
    }
    if (this.blocks++ % 16 === 0) this.source?.postMessage(Math.round(queued * 1000));
    return true;
  }
}
registerProcessor('player', Player);

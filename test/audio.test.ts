// Feeds a tone to the audio worklet the way the network does and checks what comes out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

function player(sampleRate: number) {
  let Player: any;
  const base = class {
    port = { onmessage: null as any };
  };
  new Function(
    'AudioWorkletProcessor',
    'registerProcessor',
    'sampleRate',
    readFileSync(new URL('../public/audio-worklet.js', import.meta.url), 'utf8'),
  )(
    base,
    (_: string, c: any) => {
      Player = c;
    },
    sampleRate,
  );
  return new Player();
}

/** Plays 5 s of 440 Hz, each packet of `ms` delayed by late(n) ms; returns the output from its start. */
function play(rate: number, sampleRate: number, late: (n: number) => number, ms = 20) {
  const p = player(sampleRate),
    out: number[] = [],
    n = Math.round((rate * ms) / 1000);
  for (let block = 0, k = 0; block * 128 < 5 * sampleRate; block++) {
    while (k * ms + late(k) <= ((block * 128) / sampleRate) * 1000) {
      const pcm = new Int16Array(n * 2);
      for (let i = 0; i < n; i++)
        pcm[2 * i] = pcm[2 * i + 1] = Math.round(12000 * Math.sin((2 * Math.PI * 440 * (k * n + i)) / rate));
      p.add(pcm, 2, rate, 1);
      k++;
    }
    const l = new Float32Array(128),
      r = new Float32Array(128);
    p.process([], [[l, r]]);
    out.push(...l);
  }
  return out.slice(out.findIndex((v) => Math.abs(v) > 0.001));
}
const clicks = (x: number[], rate: number) => {
  const k = 2 * Math.cos((2 * Math.PI * 440) / rate);
  let n = 0;
  for (let i = 1; i < x.length - 1; i++) if (Math.abs(x[i + 1] - k * x[i] + x[i - 1]) > 0.005) n++;
  return n;
};

for (const [rate, out] of [
  [44100, 44100],
  [44100, 48000],
  [48000, 44100],
  [22050, 48000],
]) {
  test(`${rate} Hz on a ${out} Hz device is clean`, () => {
    const x = play(rate, out, () => 0);
    assert.equal(clicks(x, out), 0);
    assert.ok(Math.abs(x.reduce((a, b) => Math.max(a, b)) - 12000 / 32768) < 0.01);
  });
}
test('46 ms packets, sent every 40 to 60 ms like xrdp does, are clean', () =>
  assert.equal(
    clicks(
      play(44100, 44100, (n) => [0, -6, -12, 2][n % 4] + 12, 46.44),
      44100,
    ),
    0,
  ));
test('40 ms of jitter is not heard once the reserve has adapted', () =>
  assert.equal(clicks(play(44100, 48000, (n) => (n % 7 === 3 ? 40 : 0)).slice(48000), 48000), 0));
test('a 100 ms stall is heard once, then playback carries on', () => {
  const x = play(44100, 48000, (n) => (n >= 100 && n < 105 ? 100 - (n - 100) * 20 : 0));
  assert.ok(clicks(x, 48000) < 8);
  assert.equal(clicks(x.slice(-48000), 48000), 0);
});
test('the reserve grown in a bad moment shrinks again', () => {
  const p = player(48000),
    silence = new Int16Array(960 * 2),
    l = new Float32Array(128),
    r = new Float32Array(128);
  const run = (from: number, to: number, late: (n: number) => number) => {
    for (let block = from * 375, k = from * 50; block < to * 375; block++) {
      while (k * 20 + late(k) <= (block * 128) / 48) {
        p.add(silence, 2, 48000, 1);
        k++;
      }
      p.process([], [[l, r]]);
    }
    return (p.write - p.read) / 48; // ms queued
  };
  const bad = run(0, 20, (n) => (n % 100 === 50 ? 90 : 0));
  const later = run(20, 7200, () => 0);
  assert.ok(bad > 85 && later < 75, `${bad} ${later}`);
});
test('a short stall every few minutes does not pile up delay', () => {
  const p = player(48000),
    silence = new Int16Array(960 * 2),
    l = new Float32Array(128),
    r = new Float32Array(128);
  for (let block = 0, k = 0; block < 7200 * 375; block++) {
    while (k * 20 + (k >= 12000 && k % 12000 < 5 ? 100 - (k % 12000) * 20 : 0) <= (block * 128) / 48) {
      p.add(silence, 2, 48000, 1);
      k++;
    }
    p.process([], [[l, r]]);
  }
  assert.ok(p.reserve < 0.1, `${p.reserve}`);
});
test('the reserve goes as low as the network allows, without a gap', () => {
  for (const [jitter, low, high] of [
    [0, 0, 40],
    [30, 30, 62],
  ]) {
    // ms: of every 5th packet; of the queue
    const p = player(48000),
      silence = new Int16Array(960 * 2),
      l = new Float32Array(128),
      r = new Float32Array(128);
    let gaps = 0,
      sum = 0,
      n = 0;
    for (let block = 0, k = 0; block < 600 * 375; block++) {
      while (k * 20 + (k % 5 === 2 ? jitter : 0) <= (block * 128) / 48) {
        p.add(silence, 2, 48000, 1);
        k++;
      }
      const before = p.playing;
      p.process([], [[l, r]]);
      if (before && !p.playing) gaps++;
      if (block > 300 * 375) {
        sum += (p.write - p.read) / 48;
        n++;
      }
    }
    assert.equal(gaps, 0);
    assert.ok(sum / n > low && sum / n < high, `${jitter}: ${sum / n}`);
  }
});

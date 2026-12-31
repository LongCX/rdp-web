// The microphone, opened only while a program on the remote PC records.
import type { Capture } from '../worker/protocol';
import { recording } from './audio.ts';

const voice = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

/** Asks for permission at connect time, so that no question comes up in the middle of a call. */
export async function askMicrophone(): Promise<boolean> {
  const done = recording();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: voice });
    for (const t of stream.getTracks()) t.stop();
    return true;
  } catch {
    return false;
  } finally {
    done();
  }
}

export class Microphone {
  private muted = false;
  private open = new Map<number, Promise<() => Promise<void>>>();
  private tracks = new Set<MediaStreamTrack>();
  private report: (id: number, state: 'failed' | 'released') => void;
  private changed: (on: boolean) => void;

  // no parameter properties: the tests run this file with Node's type stripping
  constructor(report: Microphone['report'], changed: Microphone['changed']) {
    this.report = report;
    this.changed = changed;
  }

  start(c: Capture) {
    const opening = this.capture(c);
    this.open.set(c.id, opening);
    this.changed(true);
    opening.catch((e) => {
      console.warn('microphone', e);
      this.report(c.id, 'failed');
    });
  }

  /** The core frees the shared memory once told that nothing writes to it any more. */
  async stop(id: number) {
    const opening = this.open.get(id);
    this.open.delete(id);
    this.changed(this.open.size > 0);
    try {
      await (
        await opening
      )?.();
    } catch {
      /* never opened */
    }
    this.report(id, 'released');
  }

  /** The program over there goes on recording, and hears silence. */
  mute(on: boolean) {
    this.muted = on;
    for (const t of this.tracks) t.enabled = !on;
  }

  close() {
    for (const id of [...this.open.keys()]) void this.stop(id);
  }

  private async capture(c: Capture) {
    const done = recording();
    const stream = await navigator.mediaDevices
      .getUserMedia({ audio: { ...voice, channelCount: c.channels } })
      .catch((e: unknown) => {
        done();
        throw e;
      });
    for (const t of stream.getTracks()) {
      t.enabled = !this.muted;
      this.tracks.add(t);
    }
    const context = new AudioContext({ sampleRate: c.rate }); // the browser converts the rate
    const close = async () => {
      for (const t of stream.getTracks()) {
        t.stop();
        this.tracks.delete(t);
      }
      await context.close();
      done();
    };
    try {
      await context.audioWorklet.addModule('/core/audin_emscripten_worklet.js');
      const node = new AudioWorkletNode(context, 'freerdp-audin-capture', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        processorOptions: c,
      });
      context.createMediaStreamSource(stream).connect(node);
      node.connect(context.destination); // silent; keeps the node running
      void context.resume();
    } catch (e) {
      await close();
      throw e;
    }
    return close;
  }
}

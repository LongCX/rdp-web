// Sound output of the page. Must be created in a click handler, or the browser keeps it silent.

/** Only Safari has it. Without 'playback', an iPhone's silent switch mutes the page. */
type AudioSession = { type: 'auto' | 'playback' | 'play-and-record' };
const audioSession = () => (navigator as { audioSession?: AudioSession }).audioSession;

let playing = false;
let recordings = 0;

function declare() {
  const session = audioSession();
  // a session that only plays cannot record
  if (session) session.type = recordings ? 'play-and-record' : playing ? 'playback' : 'auto';
}

/** Call before asking for the microphone, and the returned function once it is closed. */
export function recording(): () => void {
  recordings++;
  declare();
  return () => {
    recordings--;
    declare();
  };
}

/** iPadOS calls itself a Mac, with a touch screen. */
const ios = () =>
  /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// what counts as a touch or a key for letting sound start
const gestures = ['touchend', 'pointerup', 'click', 'keydown'];

export class Sound {
  private context: AudioContext;
  private volume: GainNode;
  private player: Promise<AudioWorkletNode>;
  /** iOS lets nothing but a touch wake the output, so there it never sleeps. */
  private awake = ios();
  private wanted = true;
  private listeners = new AbortController();

  constructor() {
    playing = true;
    declare();
    this.context = new AudioContext({ latencyHint: 'interactive' });
    void this.context.resume().catch(() => {});
    this.volume = new GainNode(this.context);
    this.player = this.context.audioWorklet.addModule('/audio-worklet.js').then(() => {
      const node = new AudioWorkletNode(this.context, 'player', { numberOfInputs: 0, outputChannelCount: [2] });
      node.connect(this.volume).connect(this.context.destination);
      return node;
    });
    // iOS also stops it on its own: a locked screen, a call, another app
    const wake = () => this.wake();
    for (const type of gestures)
      window.addEventListener(type, wake, { capture: true, passive: true, signal: this.listeners.signal });
  }

  /** Resolves to the port on which a worker sends sound straight to the audio thread; one at a time. */
  async open(): Promise<MessagePort> {
    const { port1, port2 } = new MessageChannel();
    (await this.player).port.postMessage(port1, [port1]);
    this.play(false);
    return port2;
  }

  /** Playing silence would keep the processor and the sound card awake. */
  play(on: boolean) {
    this.wanted = on || this.awake;
    if (this.wanted) this.wake();
    else void this.context.suspend().catch(() => {});
  }

  /** Only here: the remote PC goes on playing. */
  mute(on: boolean) {
    this.volume.gain.value = on ? 0 : 1;
  }

  close() {
    this.listeners.abort();
    playing = false;
    declare();
    void this.context.close();
  }

  private wake() {
    if (this.wanted && this.context.state !== 'running') void this.context.resume().catch(() => {});
  }
}

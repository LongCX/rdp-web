// Sound output of the page. Must be created in a click handler, or the browser keeps it silent.
export class Sound {
  private context = new AudioContext({ latencyHint: 'interactive' });

  private volume = new GainNode(this.context);

  private player = this.context.audioWorklet.addModule('/audio-worklet.js').then(() => {
    const node = new AudioWorkletNode(this.context, 'player', { numberOfInputs: 0, outputChannelCount: [2] });
    node.connect(this.volume).connect(this.context.destination);
    return node;
  });

  /** Resolves to the port on which a worker sends sound straight to the audio thread; one at a time. */
  async open(): Promise<MessagePort> {
    const { port1, port2 } = new MessageChannel();
    (await this.player).port.postMessage(port1, [port1]);
    this.play(false);
    return port2;
  }

  /** Playing silence would keep the processor and the sound card awake. */
  play(on: boolean) {
    void (on ? this.context.resume() : this.context.suspend()).catch(() => {});
  }

  /** Only here: the remote PC goes on playing. */
  mute(on: boolean) {
    this.volume.gain.value = on ? 0 : 1;
  }

  close() {
    void this.context.close();
  }
}

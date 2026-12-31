// The page's sound output against iOS's rules: nothing starts without a touch, and the silent
// switch mutes a page that has not said that it plays media.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sound } from '../src/session/audio.ts';
import { askMicrophone } from '../src/session/microphone.ts';

let touching = false;
let context: Context;
const session = { type: 'auto' };
const page = new EventTarget();

class Context {
  state = 'suspended';
  destination = {};
  audioWorklet = { addModule: async () => {} };
  constructor() {
    context = this;
    if (touching) this.state = 'running';
  }
  async resume() {
    if (touching) this.state = 'running';
  }
  async suspend() {
    this.state = 'suspended';
  }
  async close() {
    this.state = 'closed';
  }
}
class Node {
  gain = { value: 1 };
  port = { postMessage() {} };
  connect(to: unknown) {
    return to;
  }
}

/** A page in Safari on an iPhone, or in another browser. */
function browser(userAgent: string) {
  session.type = 'auto';
  const navigator = {
    userAgent,
    platform: '',
    maxTouchPoints: 5,
    audioSession: userAgent.includes('iPhone') ? session : undefined,
    mediaDevices: {
      // as WebKit: a session that only plays cannot record
      async getUserMedia() {
        if (session.type === 'playback') throw new Error('InvalidStateError');
        return { getTracks: () => [] };
      },
    },
  };
  const globals = { navigator, window: page, AudioContext: Context, GainNode: Node, AudioWorkletNode: Node };
  for (const [name, value] of Object.entries(globals))
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}
const iphone = () => browser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari');
const desktop = () => browser('Mozilla/5.0 (X11; Linux x86_64) Chrome');

/** As the login button does. */
async function connect() {
  touching = true;
  const sound = new Sound();
  touching = false;
  await sound.open();
  return sound;
}
function touch() {
  touching = true;
  page.dispatchEvent(new Event('touchend'));
  touching = false;
}

test('on an iPhone, sound that starts long after the last touch is heard', async () => {
  iphone();
  const sound = await connect();
  sound.play(true);
  assert.equal(context.state, 'running');
  sound.play(false); // silence on the remote PC
  sound.play(true);
  assert.equal(context.state, 'running');
  sound.close();
});

test('elsewhere the output still sleeps during silence, and a touch leaves it asleep', async () => {
  desktop();
  const sound = await connect();
  assert.equal(context.state, 'suspended');
  touch();
  assert.equal(context.state, 'suspended');
  sound.close();
});

test('the next touch brings back sound that iOS has interrupted', async () => {
  iphone();
  const sound = await connect();
  context.state = 'interrupted'; // screen locked, a call, another app
  touch();
  assert.equal(context.state, 'running');
  sound.close();
  touch();
  assert.equal(context.state, 'closed');
});

test('the silent switch does not mute a session, and its end gives the sound back', async () => {
  iphone();
  const sound = await connect();
  assert.equal(session.type, 'playback');
  sound.close();
  assert.equal(session.type, 'auto');
});

test('the microphone can still be asked for while the page plays', async () => {
  iphone();
  const sound = await connect();
  assert.equal(await askMicrophone(), true);
  assert.equal(session.type, 'playback');
  sound.close();
});

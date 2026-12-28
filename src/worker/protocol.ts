import type { Clip } from './clipboard';
import type { Progress, Remote } from './files';
import type { Monitor, Region } from '../session/layout';

// Messages between the page and the render worker.
export interface Connect {
  type: 'connect';
  canvases: OffscreenCanvas[];
  gateway: string;
  udp: boolean;
  pace: boolean;
  host: string;
  port: number;
  user: string;
  domain: string;
  password: string;
  monitors: Monitor[];
  h264: boolean;
  avc444?: boolean; // combine AVC444's pictures on the GPU; undefined: if there is a real one
  sound: MessagePort | null;
  microphone: boolean;
}
/** Where to put 16 bit PCM: a ring in the core's memory, see FreeRDP's audin_emscripten.c. */
export interface Capture {
  id: number;
  memory: SharedArrayBuffer;
  capture: number;
  samples: number;
  channels: number;
  rate: number;
}
export type ToWorker =
  | Connect
  | { type: 'visible'; visible: boolean }
  | { type: 'canvas'; canvas: OffscreenCanvas } // one more window; shows something after the next layout
  | { type: 'layout'; monitors: (Monitor | null)[] } // one for each canvas; null: no longer shown
  | { type: 'microphone'; id: number; state: 'failed' | 'released' }
  | { type: 'input'; kind: Input; a: number; b: number; c: number; at?: number }
  | { type: 'certificate'; ok: boolean }
  | { type: 'clipboard'; clip: Clip }
  | { type: 'save'; folder?: FileSystemDirectoryHandle } // the files copied over there; without a folder: 'saved' returns them
  | { type: 'stopSaving' }
  | { type: 'stop' };

export const enum Input {
  Key = 1,
  Mouse,
  ExtendedMouse,
  Sync,
  Ack,
  Stop,
  ClipOffer,
  ClipRequest,
  ClipAnswer,
  Resize,
  Visible,
  Unicode,
  FileRequest,
  FileAnswer,
} // see core/client.c

export interface Stats {
  fps: number;
  mbps: number;
  paintMs: number;
  responseMs: number | null;
}
export type FromWorker =
  | { type: 'connected' }
  | { type: 'closed'; code: number; reason: string; lost: boolean } // lost: neither side wanted it
  | { type: 'regions'; regions: Region[] } // the part of the remote desktop on each canvas
  | { type: 'certificate'; fingerprint: string }
  | { type: 'clipboard'; clip: Clip }
  | { type: 'files'; list: Remote[] } // copied over there; empty: no longer
  | { type: 'progress'; progress: Progress }
  | { type: 'saved'; files: File[] }
  | { type: 'microphone'; capture: Capture }
  | { type: 'microphoneStop'; id: number }
  | { type: 'sound'; on: boolean } // off after some silence
  | { type: 'network'; udp: boolean }
  | { type: 'cursor'; css: string }
  | { type: 'stats'; stats: Stats }
  | { type: 'log'; text: string };

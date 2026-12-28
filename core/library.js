// Runs on the render worker (the module's main thread), in the order the protocol thread called it.
addToLibrary({
  rd_emit__proxy: 'async',
  rd_emit__deps: ['free'],
  rd_emit: (op, a, b, c, d, e, data, len) => {
    const bytes = data ? HEAPU8.slice(data, data + len) : null; // a copy outside shared memory
    if (data) _free(data);
    Module['onOp'](op, a, b, c, d, e, bytes);
  },

  // FreeRDP's sound backend calls this with 16 bit PCM; it takes over from its rdpsnd_emscripten.js,
  // which needs the page's thread. `queued` receives how many ms are waiting to be played.
  rdpsnd_web_play: (data, size, channels, rate, volume, queued) => {
    Module['onAudio'](HEAPU8.slice(data, data + size).buffer, channels, rate, volume / 65535, (ms) => {
      HEAP32[queued >> 2] = ms;
    });
  },

  // FreeRDP's microphone backend (audin_emscripten.c) asks its main thread for a capture into shared
  // memory. That is the render worker here, where browsers have no microphone, so the page does it.
  audin_web_start: (id, capture, samples, channels, rate) => {
    Module['onMicrophone']({ id, memory: HEAPU8.buffer, capture, samples, channels, rate }, () => {
      // failed: ends the capture thread
      Atomics.store(HEAP32, capture >>> 2, 0);
      Atomics.notify(HEAP32, (capture >>> 2) + 1);
    });
  },
  audin_web_stop: (id, capture) => {
    Module['onMicrophoneStop'](id, () => _audin_emscripten_release(capture));
  },

  // The connection to the gateway (src/socket.ts); see net.c.
  $rdSocket: { ws: null },
  rd_net_open__proxy: 'sync',
  rd_net_open__deps: ['$rdSocket', '$UTF8ToString', 'rd_net_chunk', 'rd_net_received', 'rd_net_state'],
  rd_net_open: (host, port) => {
    const ws = Module['openSocket'](UTF8ToString(host), port);
    rdSocket.ws = ws;
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => _rd_net_state(1);
    ws.onclose = () => {
      if (rdSocket.ws === ws) _rd_net_state(0);
    };
    ws.onmessage = ({ data }) => {
      const p = _rd_net_chunk(data.byteLength);
      if (!p) return ws.close();
      HEAPU8.set(new Uint8Array(data), p);
      _rd_net_received(p);
    };
  },
  rd_net_send__proxy: 'async',
  rd_net_send__deps: ['$rdSocket', 'free'],
  rd_net_send: (data, size) => {
    if (rdSocket.ws?.readyState === 1) rdSocket.ws.send(HEAPU8.slice(data, data + size));
    _free(data);
  },
  rd_net_close__proxy: 'async',
  rd_net_close__deps: ['$rdSocket'],
  rd_net_close: () => {
    rdSocket.ws?.close();
    rdSocket.ws = null;
  },
});

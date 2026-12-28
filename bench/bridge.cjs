// minimal WebSocket -> TCP bridge, no Nagle delay: node gw.js <listen port> <host> <port>
const { WebSocketServer } = require('ws'),
  net = require('net');
const [, , L, H, P] = process.argv;
new WebSocketServer({ port: +L, host: '127.0.0.1', perMessageDeflate: false, handleProtocols: (p) => [...p][0] }).on(
  'connection',
  (w, r) => {
    r.socket.setNoDelay(true);
    const t = net.connect(+P, H);
    t.setNoDelay(true);
    t.on('data', (d) => {
      w.send(d);
      if (w.bufferedAmount > 4e6) {
        t.pause();
        const i = setInterval(() => {
          if (w.bufferedAmount < 1e6) {
            clearInterval(i);
            t.resume();
          }
        }, 2);
      }
    });
    w.on('message', (d) => t.write(d));
    t.on('close', () => w.close());
    t.on('error', () => w.close());
    w.on('close', () => t.destroy());
    w.on('error', () => t.destroy());
  },
);

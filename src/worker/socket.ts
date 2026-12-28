// The connection to the gateway: WebTransport where it gets through, else a WebSocket.
// Has the part of WebSocket's interface that core/library.js uses.

interface Ticket {
  url: string;
  hash: number[];
}
const PATIENCE = 3000; // ms for UDP; it also covers the gateway's connection to the machine

export class Socket {
  binaryType = '';
  readyState = 0;
  onopen = () => {};
  onclose = () => {};
  onmessage = (_: { data: ArrayBuffer | Uint8Array }) => {};
  private ws?: WebSocket;
  private wt?: WebTransport;
  private writer?: WritableStreamDefaultWriter<Uint8Array<ArrayBuffer>>;

  /** `path` is host/port, with a query. */
  constructor(
    path: string,
    udp: boolean,
    private events: {
      using(udp: boolean): void;
      unreachable(why: string): void; // the gateway could not connect to the machine
      received(bytes: number): void;
    },
  ) {
    void this.open(path, udp);
  }

  send(data: Uint8Array<ArrayBuffer>) {
    if (this.writer)
      this.writer.write(data).catch(() => {}); // the reader reports the end
    else this.ws?.send(data);
  }

  close() {
    this.readyState = 3;
    this.ws?.close();
    this.wt?.close();
  }

  private async open(path: string, udp: boolean) {
    const stream = udp && 'WebTransport' in self ? await this.transport(path).catch(() => null) : null;
    if (this.readyState === 3) return this.close();
    this.events.using(!!stream);
    if (stream) {
      this.writer = stream.writable.getWriter();
      this.opened();
      await this.read(stream.readable.getReader()).catch(() => {});
      this.ended();
      return;
    }
    const ws = (this.ws = new WebSocket(`${self.location.origin.replace(/^http/, 'ws')}/rdp/${path}`, 'binary'));
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => this.opened();
    ws.onmessage = ({ data }) => this.message(data);
    ws.onclose = (e) => {
      if (e.code === 4502) this.events.unreachable(e.reason);
      this.ended();
    };
  }

  private async transport(path: string): Promise<WebTransportBidirectionalStream> {
    let wt: WebTransport | undefined;
    const late = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), PATIENCE));
    const stream = (async () => {
      const r = await fetch(`/api/udp/${path}`, { method: 'POST' });
      if (!r.ok) throw new Error(r.statusText);
      const { url, hash } = (await r.json()) as Ticket;
      wt = new WebTransport(url, {
        congestionControl: 'low-latency',
        serverCertificateHashes: [{ algorithm: 'sha-256', value: Uint8Array.from(hash) }],
      });
      wt.closed.catch(() => {});
      await wt.ready;
      return wt.createBidirectionalStream();
    })();
    try {
      const s = await Promise.race([stream, late]);
      this.wt = wt;
      return s;
    } catch (e) {
      stream.catch(() => {});
      wt?.close();
      throw e;
    }
  }

  private async read(reader: ReadableStreamDefaultReader<Uint8Array>) {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      this.message(value);
    }
  }

  private message(data: ArrayBuffer | Uint8Array) {
    this.events.received(data.byteLength);
    this.onmessage({ data });
  }
  private opened() {
    this.readyState = 1;
    this.onopen();
  }
  private ended() {
    this.close();
    this.onclose();
  }
}

// Servers allow only a few unacknowledged frames, so on a link with a long delay they send fewer
// than it could carry: 21 instead of 48 per second over LTE. A client may tell them not to wait
// for acknowledgements. That is only safe while there is little to send; otherwise pictures would
// queue up in the network, and the delay with them.
// Not the default: lamco-rdp-server takes the way back for a stall and drops to 5 per second.

const WINDOW = 250; // ms
const LIGHT = 100_000; // bytes in that time; 3 Mbit/s

export class Pace {
  private arrivals: [at: number, bytes: number][] = [];
  private sum = 0;

  received(bytes: number, now: number) {
    this.arrivals.push([now, bytes]);
    this.sum += bytes;
    this.forget(now);
  }

  /** Whether the server may send without waiting. */
  free(now: number) {
    this.forget(now);
    return this.sum < LIGHT;
  }

  private forget(now: number) {
    let n = 0;
    while (n < this.arrivals.length && this.arrivals[n][0] <= now - WINDOW) this.sum -= this.arrivals[n++][1];
    if (n) this.arrivals.splice(0, n);
  }
}

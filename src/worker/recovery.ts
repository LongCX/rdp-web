// A decoder of H.264 that has failed can only begin again with a key frame, and none may ever come by itself. What
// every server answers with a whole picture is a client that wanted none for a while, as if its page had been hidden.

const PAUSE = 1500; // ms; lamco-rdp-server takes less than a second for a mistake
const AGAIN = 5000; // ms from the first time, if that did not help

export class Recovery {
  private visible = true;
  private pausing = false;
  private waiting = false;
  private tell: (visible: boolean) => void;

  /** tell: tells the server whether to send pictures. */
  constructor(tell: (visible: boolean) => void) {
    this.tell = tell;
  }

  /** The page is seen, or no longer. */
  seen(visible: boolean) {
    this.visible = visible;
    if (!this.pausing) this.tell(visible);
  }

  /** A picture could not be decoded. */
  lost() {
    if (this.waiting || !this.visible) return;
    this.waiting = this.pausing = true;
    this.tell(false);
    setTimeout(() => {
      this.pausing = false;
      this.tell(this.visible);
    }, PAUSE);
    setTimeout(() => (this.waiting = false), AGAIN);
  }
}

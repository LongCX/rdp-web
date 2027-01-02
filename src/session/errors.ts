import { t } from '../i18n';

/** Failures while connecting that a new attempt may get past, see again() in session.ts. */
const TEMPORARY = [-1, 0x20004, 0x20005, 0x20006, 0x20008, 0x2000c, 0x2000d, 0x2001c, 0x2001d];
export const temporary = (code: number) => TEMPORARY.includes(code);

/**
 * Why a connection ended, for the user; nothing if they ended it themselves. The codes are FreeRDP's,
 * see its error.h: 0x1.... come from the server, 0x2.... from connecting.
 */
export function explain(code: number, reason: string): string {
  if (reason.startsWith('gateway')) return t.unreachable(reason.slice(8));
  switch (code >>> 0) {
    case 0:
    case 0x1000b:
    case 0x1000c:
      return '';
    case 0x20009:
    case 0x20014:
    case 0x20015:
      return t.wrongPassword;
    case 0x2000e:
    case 0x2000f:
    case 0x20013:
      return t.passwordExpired;
    case 0x20012:
    case 0x20018:
    case 0x20019:
      return t.accountLocked;
    case 0x20016:
    case 0x20017:
    case 0x2001a:
    case 0x10007:
    case 0x10009:
      return t.notAllowed;
    case 0x2001b:
      return t.passwordNeeded;
    case 0x2000d: // as macrdp does for a while, after some wrong passwords
      return t.turnedAway;
    case 0x10003:
      return t.idleEnd;
    case 0x10005:
      return t.takenOver;
    case 0x10019:
    case 0x1001a:
      return t.shuttingDown;
    case 0xffffffff:
      return t.notLoaded(reason);
    default:
      return t.disconnected(reason, `0x${(code >>> 0).toString(16)}`);
  }
}

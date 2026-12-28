// What a phone's keyboard does to a text field, as keys for the remote PC. Such keyboards don't
// report keys but edit text: also words already typed, as Telex does when it adds accents.
import { scancode } from '../session/keys.ts';

/** `erase` characters at the end, then `add`. */
export function edit(before: string, after: string): { erase: number; add: string } {
  const a = [...before],
    b = [...after];
  let same = 0;
  while (same < a.length && same < b.length && a[same] === b[same]) same++;
  return { erase: a.length - same, add: b.slice(same).join('') };
}

const plain = new Map<string, [string, boolean]>(); // character -> key on a US keyboard, with Shift or not
for (const c of 'abcdefghijklmnopqrstuvwxyz') {
  plain.set(c, [`Key${c.toUpperCase()}`, false]);
  plain.set(c.toUpperCase(), [`Key${c.toUpperCase()}`, true]);
}
[...'1234567890'].forEach((c, i) => {
  plain.set(c, [`Digit${c}`, false]);
  plain.set('!@#$%^&*()'[i], [`Digit${c}`, true]);
});
const rest = 'Minus Equal BracketLeft BracketRight Backslash Semicolon Quote Backquote Comma Period Slash'.split(' ');
[..."-=[]\\;'`,./"].forEach((c, i) => {
  plain.set(c, [rest[i], false]);
  plain.set('_+{}|:"~<>?'[i], [rest[i], true]);
});
plain.set(' ', ['Space', false]).set('\n', ['Enter', false]).set('\t', ['Tab', false]);

/** The key for a character; an input method over there needs keys. Undefined: only its code can be sent. */
export function keyFor(c: string): { code: number; shift: boolean } | undefined {
  const k = plain.get(c);
  return k && { code: scancode(k[0])!, shift: k[1] };
}

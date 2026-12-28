import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeList, Download, encodeList, Upload, type FileChannel, type Progress } from '../src/worker/files.ts';

test('names, sizes and folders survive the list', () => {
  const list = encodeList([{ path: 'Báo cáo' }, { path: 'Báo cáo/quý 4.docx', file: new File(['12345'], 'x') }]);
  assert.equal(list.length, 4 + 2 * 592);
  assert.deepEqual(decodeList(list), [
    { path: 'Báo cáo', size: -1, folder: true },
    { path: 'Báo cáo/quý 4.docx', size: 5, folder: false },
  ]);
});
test('names from the other PC cannot leave the folder', () => {
  const names = (...n: string[]) =>
    decodeList(encodeList(n.map((path) => ({ path, file: new File([], 'x') })))).map((f) => f && f.path);
  assert.deepEqual(names('..\\..\\evil.exe', '/etc/passwd', 'C:\\a.txt', 'a\u0001b?.txt. ', '..', 'x/../../y'), [
    'evil.exe',
    'etc/passwd',
    'C_/a.txt',
    'a_b_.txt',
    null,
    'x/y',
  ]);
  assert.deepEqual(decodeList(Uint8Array.of(255, 255, 255, 255)), []);
});

/** A folder in memory with the parts of FileSystemDirectoryHandle that Download uses. */
class Folder {
  kids = new Map<string, any>();
  async getDirectoryHandle(n: string) {
    if (!this.kids.has(n)) this.kids.set(n, new Folder());
    return this.kids.get(n);
  }
  async getFileHandle(n: string, o?: { create: boolean }) {
    if (!this.kids.has(n)) {
      if (!o?.create) throw new DOMException('', 'NotFoundError');
      const parts: Uint8Array[] = [];
      this.kids.set(n, {
        name: n,
        parts,
        getFile: async () => new File(parts as BlobPart[], n),
        createWritable: async () => ({
          write: async (b: Uint8Array) => {
            parts.push(b);
          },
          close: async () => {},
          abort: async () => {},
        }),
      });
    }
    return this.kids.get(n);
  }
  async removeEntry(n: string) {
    this.kids.delete(n);
  }
}
/** The other PC: an Upload that answers after `ms`. */
function pair(entries: ConstructorParameters<typeof Upload>[0], ms: number, reports: Progress[] = []) {
  let most = 0,
    waiting = 0;
  const up = new Upload(
    entries,
    {
      request() {},
      answer: (s, d) =>
        setTimeout(() => {
          waiting--;
          down.data(s, d as Uint8Array<ArrayBuffer> | null);
        }, ms),
    },
    () => {},
  );
  const channel: FileChannel = {
    answer() {},
    request(...a) {
      most = Math.max(most, ++waiting);
      void up.wanted(...a);
    },
  };
  const down = new Download(channel, (p) => reports.push(p));
  return { up, down, most: () => most };
}
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

test('contents arrive whole, in folders, without overwriting', async () => {
  const big = new Uint8Array(3_000_000).map((_, i) => (i * 7) % 251),
    small = random(10),
    root = new Folder() as any,
    reports: Progress[] = [];
  const entries = [
    { path: 'd' },
    { path: 'd/big.bin', file: new File([big], 'big.bin') },
    { path: 'a.txt', file: new File([small], 'a.txt') },
    { path: 'rỗng', file: new File([], 'rỗng') },
  ];
  const { up, down, most } = pair(entries, 5, reports);
  await root.getFileHandle('a.txt', { create: true });
  const top = await down.run(decodeList(up.list()), root);
  assert.deepEqual(
    top.map((f) => f.name),
    ['a (2).txt', 'rỗng'],
  );
  assert.deepEqual(new Uint8Array(await (await root.kids.get('d').kids.get('big.bin').getFile()).arrayBuffer()), big);
  assert.deepEqual(new Uint8Array(await top[0].arrayBuffer()), small);
  assert.ok(most() > 2, 'several pieces at once');
  assert.deepEqual(reports.at(-1), { direction: 'down', done: 3_000_010, total: 3_000_010, state: 'finished' });
});
test('a refused file leaves nothing behind', async () => {
  const root = new Folder() as any,
    reports: Progress[] = [];
  const down: Download = new Download({ answer() {}, request: (s) => setTimeout(() => down.data(s, null)) }, (p) =>
    reports.push(p),
  );
  await assert.rejects(down.run([{ path: 'x', size: 100, folder: false }], root));
  assert.equal(root.kids.size, 0);
  assert.equal(reports.at(-1)!.state, 'failed');
});

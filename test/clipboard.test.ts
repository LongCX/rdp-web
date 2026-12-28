import test from 'node:test';
import assert from 'node:assert/strict';
import { Clipboard, decodeHtml, decodeText, encodeHtml, encodeText, type Clip } from '../src/worker/clipboard.ts';
import { encodeList } from '../src/worker/files.ts';

const file = { request() {}, answer() {} },
  listener = { clip() {}, files() {}, progress() {} };

test('text keeps its characters and line ends', () => {
  const s = 'đường "dẫn" 😀\n\tdòng 2\n';
  assert.equal(decodeText(encodeText(s)), s);
  assert.equal(new TextDecoder('utf-16le').decode(encodeText('a\nb\r\nc')), 'a\r\nb\r\nc\0');
});
test('HTML offsets count bytes', () => {
  const body = '<b>đậm</b> 😀',
    data = encodeHtml(`<html><head><meta charset="utf-8"></head><body>${body}</body></html>`);
  assert.equal(decodeHtml(data), body);
  const all = new TextDecoder().decode(data),
    at = (k: string) => Number(all.match(`${k}:(\\d+)`)![1]);
  assert.equal(new TextDecoder().decode(data.subarray(at('StartHTML'), at('EndHTML'))).slice(0, 6), '<html>');
  assert.equal(at('EndHTML'), data.length - 1);
});
test('quick remote copies: requests never overlap and only the last arrives', async () => {
  const got: Clip[] = [],
    asked: number[] = [];
  const c = new Clipboard(
    {
      offer() {},
      answer() {},
      file,
      request: (f) => {
        asked.push(f);
      },
    },
    { ...listener, clip: (clip) => got.push(clip) },
  );
  const turn = () => new Promise((r) => setTimeout(r, 5));
  c.offered(13, 0, 0, 0);
  await turn();
  c.offered(13, 0, 0, 0);
  c.offered(13, 0, 0, 0);
  await turn();
  assert.equal(asked.length, 1);
  c.data(encodeText('old') as Uint8Array<ArrayBuffer>);
  await turn();
  assert.equal(asked.length, 2);
  c.data(encodeText('new') as Uint8Array<ArrayBuffer>);
  await turn();
  assert.deepEqual(got, [{ text: 'new' }]);
});
test('a paste that cannot be served is answered as failed', async () => {
  const answers: unknown[] = [];
  const c = new Clipboard(
    {
      offer() {},
      request() {},
      file,
      answer: (d) => {
        answers.push(d);
      },
    },
    listener,
  );
  c.local({ text: 'x' });
  await c.wanted(2);
  await c.wanted(-1);
  assert.deepEqual(answers, [null, null]);
});
test('files copied over there are listed, and forgotten with the next copy', async () => {
  const lists: unknown[] = [];
  const c = new Clipboard(
    { offer() {}, answer() {}, file, request() {} },
    { ...listener, files: (l) => lists.push(l.map((f) => f.path)) },
  );
  c.offered(0, 0, 0, 0, 77);
  await new Promise((r) => setTimeout(r, 5));
  c.data(encodeList([{ path: 'ảnh/a.png', file: new File(['x'], 'a.png') }]) as Uint8Array<ArrayBuffer>);
  await new Promise((r) => setTimeout(r, 5));
  c.offered(13, 0, 0, 0);
  assert.deepEqual(lists, [['ảnh/a.png'], []]);
});

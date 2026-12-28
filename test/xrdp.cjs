// Driven by test/xrdp.sh. Clipboard both ways and sound, against a real xrdp session.
const { chromium } = require('playwright'),
  fs = require('fs');
const go = (n) => fs.writeFileSync(`/tmp/rdpweb-test/${n}`, ''),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = () => {
  try {
    return fs
      .readFileSync(process.env.OUT, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
  } catch {
    return [];
  }
};
async function line(k) {
  for (let i = 0; i < 200; i++) {
    const l = lines().find((x) => k in x);
    if (l) return l[k];
    await sleep(100);
  }
  throw new Error(`session said nothing about ${k}`);
}
let failed = 0;
const check = (name, ok, got) => {
  console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : JSON.stringify(got));
  failed |= !ok;
};
(async () => {
  const b = await chromium.launch({
    args: [
      '--autoplay-policy=user-gesture-required',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--use-file-for-fake-audio-capture=/tmp/rdpweb-test/tone.wav',
    ],
  });
  const c = await b.newContext({
    bypassCSP: true,
    viewport: { width: 1280, height: 720 },
    permissions: process.env.DENY ? [] : ['clipboard-read', 'clipboard-write', 'microphone'],
  });
  await require('./trust.cjs')(c);
  const p = await c.newPage();
  p.on('dialog', (d) => d.accept());
  p.on('pageerror', (e) => check('page error', false, e.message));
  p.on('console', (m) => {
    if (process.env.V || (m.type() === 'error' && !/404/.test(m.text())) || m.type() === 'warning')
      console.log('  |', m.text().slice(0, 200));
  });
  // records what the page plays, on the audio thread: a recorder on the page's thread drops samples
  await p.addInitScript(() => {
    const connect = AudioNode.prototype.connect;
    window.rec = [];
    AudioNode.prototype.connect = function (to, ...a) {
      if (this instanceof GainNode && to === this.context.destination) {
        window.rate = this.context.sampleRate;
        const code = `registerProcessor('recorder', class extends AudioWorkletProcessor {
          process([[x]]) { if (x) this.port.postMessage([Date.now(), x.slice()]); return true; }
        });`;
        this.context.audioWorklet
          .addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })))
          .then(() => {
            const r = new AudioWorkletNode(this.context, 'recorder', { numberOfOutputs: 0 });
            r.port.onmessage = (e) => rec.push(e.data);
            connect.call(this, r);
          });
      }
      return connect.call(this, to, ...a);
    };
  });
  await p.addInitScript(() => {
    // records the pointer positions the page sends
    const post = Worker.prototype.postMessage;
    window.pointer = null;
    Worker.prototype.postMessage = function (m, t) {
      if (m.type === 'input' && m.kind === 2) pointer = [m.b, m.c];
      return post.call(this, m, t);
    };
  });
  await p.goto('http://localhost:8080');
  await p.waitForFunction(() => !document.querySelector('#go').disabled);
  await p.uncheck('[name=fullscreen]');
  await p.fill('[name=user]', 'rdptest');
  await p.fill('[name=password]', process.env.PASS);
  const text = process.env.TEXT ?? 'xin chào\nđường "dẫn"'; // no emoji: xrdp 0.9 turns such text into nothing
  await p.evaluate((t) => {
    // works without permission too
    const a = document.body.appendChild(document.createElement('textarea'));
    a.value = t;
    a.select();
    document.execCommand('copy');
    a.remove();
  }, text);
  await p.check('[name=microphone]');
  await p.click('#go');
  await p.waitForSelector('#screen', { timeout: 20000 });
  await line('ready');
  await sleep(1500);
  if (process.env.DENY) {
    await p.keyboard.press('Control+V');
    await sleep(700);
  }
  go('text-in');
  let got = await line('text');
  check('text, browser to remote', got.replace(/\r/g, '') === text, got);
  if (process.env.DENY) {
    console.log(
      '   permission:',
      await p.evaluate(async () => (await navigator.permissions.query({ name: 'clipboard-read' })).state),
    );
    await b.close();
    process.exit(failed);
  }
  await p.evaluate(async () => {
    const o = new OffscreenCanvas(5, 4),
      g = o.getContext('2d');
    g.fillStyle = 'rgb(250,120,20)';
    g.fillRect(0, 0, 5, 4);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': await o.convertToBlob() })]);
    window.dispatchEvent(new Event('focus'));
  });
  await sleep(700);
  go('image-in');
  got = await line('image');
  check('image, browser to remote', got[0] === 'BM' && got[1] === 5 && got[2] === 4, got);
  go('text-out');
  await sleep(1500);
  got = await p.evaluate(() => navigator.clipboard.readText());
  check('text, remote to browser', got === 'từ Linux → web\ndòng 2', got);
  go('image-out');
  await sleep(1500);
  got = await p.evaluate(async () => {
    const [i] = await navigator.clipboard.read();
    if (!i.types.includes('image/png')) return i.types;
    const m = await createImageBitmap(await i.getType('image/png')),
      g = new OffscreenCanvas(m.width, m.height).getContext('2d');
    g.drawImage(m, 0, 0);
    return [m.width, m.height, ...g.getImageData(0, 0, 1, 1).data];
  });
  check('image, remote to browser', String(got) === '3,2,10,200,30,255', got);
  const press = async (what) => {
    await p.keyboard.press('Control+Alt+Home');
    await p.click(`#bar [data-do=${what}]`);
    await sleep(100);
  };
  if (process.env.MUTE) {
    // both buttons of the bar: nothing is heard here, nor over there
    await press('sound');
    await press('microphone');
    await p.evaluate(() => {
      rec.length = 0;
    });
    go('tone');
    await line('tone');
    await sleep(3000);
    got = await p.evaluate(() => rec.reduce((m, [, x]) => Math.max(m, ...x), 0));
    check('muted sound is silent', got === 0 && (await p.evaluate(() => rec.length)) > 100, got);
    await press('sound');
    await sleep(500);
    got = await p.evaluate(() => rec.slice(-20).reduce((m, [, x]) => Math.max(m, ...x), 0));
    check('and comes back', got > 0.3, got);
    await line('toneEnd');
    go('microphone');
    await p.mouse.move(600, 400);
    await sleep(5000); // the bar has gone
    got = await p.evaluate(() => [
      document.querySelector('#recording').className,
      document.querySelector('#recording').offsetHeight,
    ]);
    check('muted microphone is shown', String(got) === 'shown,20', got);
    got = await line('microphone');
    check('muted microphone is silent', got[2] === 0, got);
    await b.close();
    process.exit(failed);
  }
  await p.evaluate(() => {
    rec.length = 0;
  });
  go('tone');
  const t0 = await line('tone');
  await sleep(8500);
  const s = await p.evaluate((t0) => {
    const all = Float32Array.from(rec.flatMap(([, x]) => [...x])),
      k = 2 * Math.cos((2 * Math.PI * 440) / rate);
    const first = rec.find(([, x]) => x.some((v) => Math.abs(v) > 0.02));
    let on = all.findIndex((v) => Math.abs(v) > 0.02),
      end = all.length;
    while (end && Math.abs(all[end - 1]) < 0.02) end--;
    let clicks = 0,
      peak = 0,
      up = 0;
    for (let i = Math.max(1, on); i < end - 1; i++) {
      if (Math.abs(all[i + 1] - k * all[i] + all[i - 1]) > 0.02) clicks++;
      peak = Math.max(peak, all[i]);
      if (all[i] < 0 && all[i + 1] >= 0) up++;
    }
    return {
      rate,
      seconds: (end - on) / rate,
      hz: up / ((end - on) / rate),
      peak,
      clicks,
      delay: first ? first[0] - t0 : null,
    };
  }, t0);
  console.log('  ', JSON.stringify(s));
  check(
    'tone is whole',
    s.seconds > 7.9 && s.seconds < 8.3 && Math.abs(s.hz - 440) < 3 && Math.abs(s.peak - 12000 / 32768) < 0.03,
    s,
  );
  check('tone has no clicks', s.clicks <= 2, s.clicks);
  check('sound delay under 250 ms', s.delay < 250, s.delay);
  await line('toneEnd');
  go('microphone');
  await sleep(3000);
  const on = await p.getAttribute('#recording', 'class');
  got = await line('microphone');
  await sleep(1000);
  const off = await p.getAttribute('#recording', 'class');
  check('microphone is heard', got[0] > 4 && got[0] < 5.3 && Math.abs(got[1] - 500) < 5 && got[2] > 500, got);
  console.log('  ', JSON.stringify(got));
  check('microphone is shown while in use', on === 'shown live' && !off, [on, off]);
  const point = async (name) => {
    await p.mouse.move(600, 300);
    await sleep(200);
    const at = await p.evaluate(() => pointer);
    check(name, String(at) === '600,300', at);
  };
  await point('pointer position');
  await p.setViewportSize({ width: 1000, height: 640 });
  await sleep(3000);
  got = await p.evaluate(() => {
    const r = document.getElementById('screen')?.getBoundingClientRect();
    return r && [r.width, r.height];
  });
  check('desktop follows the window', String(got) === '1000,640', got);
  await point('pointer position after resizing');
  await b.close();
  process.exit(failed);
})().catch((e) => {
  console.log('FAIL', e.message);
  process.exit(1);
});

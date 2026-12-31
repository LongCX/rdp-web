// Driven by `test/xrdp.sh phone`: a phone, emulated by Chromium: fingers, keys above the keyboard, typing.
const { chromium, devices } = require('playwright'),
  fs = require('fs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  remote = () => JSON.parse(fs.readFileSync(process.env.OUT, 'utf8'));
let failed = 0;
const check = (name, ok, got) => {
  console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : JSON.stringify(got));
  failed |= !ok;
};
const near = (a, b, by = 2) => a && a.every((v, i) => Math.abs(v - b[i]) <= by);
(async () => {
  const b = await chromium.launch({ channel: 'chromium' }),
    c = await b.newContext({
      ...devices['iPhone 14'],
      viewport: { width: 390, height: 844 },
      permissions: ['clipboard-read', 'clipboard-write'],
    });
  c.setDefaultTimeout(15000);
  await require('./trust.cjs')(c);
  const p = await c.newPage(),
    cdp = await c.newCDPSession(p);
  p.on('pageerror', (e) => check('page error', false, e.message));
  p.on('dialog', (d) => d.accept());
  await p.goto('http://localhost:8080');
  await p.waitForFunction(() => !document.querySelector('#go').disabled);
  if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/login.png` });
  await p.fill('[name=user]', 'rdptest');
  await p.fill('[name=password]', process.env.PASS);
  if (await p.isVisible('[name=fullscreen]')) await p.uncheck('[name=fullscreen]');
  await p.tap('#go');
  await p.waitForSelector('.screen', { timeout: 20000 });
  await sleep(3000);
  const shot = async (n) => {
    if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
  };
  const send = (type, ...at) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at.map(([x, y], id) => ({ x, y, id })) });
  const tap = async (...at) => {
    await send('touchStart', ...at);
    await sleep(40);
    await send('touchEnd');
  };
  const slide = async (from, to, before = 0) => {
    await send('touchStart', ...from);
    await sleep(before);
    for (let i = 1; i <= 10; i++) {
      await send(
        'touchMove',
        ...from.map(([x, y], k) => [x + ((to[k][0] - x) * i) / 10, y + ((to[k][1] - y) * i) / 10]),
      );
      await sleep(16);
    }
    await send('touchEnd');
  };
  const place = () =>
    p.evaluate(() => {
      const m = new DOMMatrix(getComputedStyle(document.querySelector('.screen')).transform),
        q = new DOMMatrix(getComputedStyle(document.querySelector('#pointer')).transform);
      return { scale: m.a, x: m.e, y: m.f, pointer: [(q.e - m.e) / m.a, (q.f - m.f) / m.a] };
    });
  const since = async (f) => {
    const n = remote().clicks.length;
    await f();
    await sleep(700);
    return remote().clicks.slice(n);
  };

  let r = remote(),
    v = await place();
  const all = v.scale;
  check('the desktop has the shape of the phone', r.size.join() === '768,1568', r.size);
  check('all of it is seen', Math.abs(all - 390 / 768) < 0.001, v);
  const pill = await p.locator('#pill').boundingBox(),
    screen = await p.locator('.screen').boundingBox();
  check('the buttons cover nothing of it', pill.y >= screen.y + screen.height - 0.5, [pill, screen]);
  await shot('screen');
  await slide([[200, 300]], [[140, 250]]);
  await sleep(400);
  r = remote();
  v = await place();
  check('one finger moves the pointer', near(r.pointer, v.pointer), [r.pointer, v.pointer]);
  let got = await since(() => tap([100, 500]));
  check(
    'a tap clicks at the pointer',
    got.length === 2 && got[0][0] === 'down' && near(got[0].slice(1, 3), v.pointer),
    got,
  );
  got = await since(async () => {
    await tap([100, 500]);
    await sleep(60);
    await slide([[100, 500]], [[180, 500]]);
  });
  check(
    'tap, then slide: a drag',
    got.length === 2 && got[0][0] === 'down' && got[1][0] === 'up' && got[1][1] - got[0][1] > 60,
    got,
  );
  got = await since(async () => {
    await tap([100, 500]);
    await sleep(60);
    await tap([100, 500]);
  });
  check('a double tap', got.map((x) => x[0]).join() === 'down,up,down,up', got);
  got = await since(() => tap([100, 400], [200, 400]));
  check('two fingers: right button', got.length === 2 && got[0][3] === 3, got);
  got = await since(() =>
    slide(
      [
        [100, 400],
        [200, 400],
      ],
      [
        [100, 320],
        [200, 320],
      ],
    ),
  );
  check(
    'two fingers scroll down',
    got.length > 1 && got.every((x) => x[3] === 5 || (x[0] === 'up' && x[3] === 5)),
    got,
  );
  await slide(
    [
      [150, 400],
      [250, 400],
    ],
    [
      [80, 400],
      [320, 400],
    ],
  );
  const z = await place();
  check('spreading fingers enlarges', z.scale > v.scale * 1.5, [v.scale, z.scale]);
  await slide(
    [
      [80, 400],
      [320, 400],
    ],
    [
      [160, 400],
      [240, 400],
    ],
  );
  await slide(
    [
      [80, 400],
      [320, 400],
    ],
    [
      [180, 400],
      [220, 400],
    ],
  );
  const s = await place();
  check('and pinching shows all of it', Math.abs(s.scale - all) < 0.001, s.scale);

  await p.tap('#type');
  await sleep(300);
  check('the keyboard changes no size', remote().now === '768 x 1568', remote().now);
  check('the field for typing has the focus', (await p.evaluate(() => document.activeElement.id)) === 'text', 0);
  await shot('keys');
  const keys = async (f) =>
    (await since(f))
      .filter((x) => x[0] === 'key')
      .map((x) => x[1])
      .join(' ');
  got = await keys(() => p.keyboard.type('aB?'));
  check('typing', got === 'a Shift_L B Shift_L question', got);
  got = await keys(async () => {
    await p.tap('#row button:has-text("Ctrl")');
    await p.keyboard.type('s');
  });
  check('Ctrl waits for the next key', got === 'Control_L s', got);
  got = await keys(async () => {
    await p.keyboard.type('t');
    await p.keyboard.press('Backspace');
    await p.keyboard.press('Backspace');
  });
  check('erasing, more than was typed', got === 't BackSpace BackSpace', got);
  got = await keys(async () => {
    await p.tap('#row button[aria-label="Left"]');
    await p.tap('#row button:has-text("Esc")');
  });
  check('keys of the row', got === 'Left Escape', got);
  check('the focus stays', (await p.evaluate(() => document.activeElement.id)) === 'text', 0);
  await p.tap('#row button:last-child');
  await sleep(300);
  await shot('more');
  got = await keys(async () => {
    await p.tap('#grid button:has-text("Undo")');
    await p.tap('#grid button:has-text("F5")');
  });
  check('shortcuts', got === 'Control_L z F5', got);
  await p.tap('#type');
  await p.tap('#tools');
  await sleep(300);
  await shot('tools');
  await p.tap('[data-touch=direct]');
  await p.tap('#shade', { position: { x: 100, y: 40 } });
  await sleep(200);
  v = await place();
  got = await since(() => tap([200, 420]));
  check(
    'touched directly',
    got.length === 2 && near(got[0].slice(1, 3), [(200 - v.x) / v.scale, (420 - v.y) / v.scale]),
    got,
  );
  got = await since(async () => {
    await send('touchStart', [220, 420]);
    await sleep(600);
    await send('touchEnd');
  });
  check('holding: right button', got.length === 2 && got[0][3] === 3, got);
  const sharper = async () => {
    await p.tap('#tools');
    await p.tap('[data-do=sharper]');
    await sleep(1500);
  };
  await sharper();
  v = await place();
  check('sharper: every pixel of the screen', remote().now === '1152 x 2388' && v.scale === 0.333333, [
    remote().now,
    v,
  ]);
  got = await since(() => tap([200, 420]));
  check('touched in the sharp picture', near(got[0]?.slice(1, 3), [(200 - v.x) / v.scale, (420 - v.y) / v.scale]), got);
  await sharper();
  check('and back', remote().now === '768 x 1568', remote().now);
  await p.setViewportSize({ width: 844, height: 390 });
  await sleep(1500);
  v = await place();
  r = remote();
  check('turned: the desktop too', r.now === '1472 x 722', r.now);
  check('and all of it is seen', Math.abs(v.scale - 390 / 722) < 0.001, v);
  await shot('wide');
  // an iPhone 11 in Safari: hardly more pixels than a desktop needs, so each shows one, and four are out of sight at the right
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 414, height: 742, deviceScaleFactor: 2, mobile: true });
  await sleep(1500);
  v = await place();
  check('few pixels: one for each', remote().now === '832 x 1388' && v.scale === 0.5 && v.x === 0 && v.y === 0, [
    remote().now,
    v,
  ]);
  got = await since(() => tap([380, 692]));
  check('touched there', near(got[0]?.slice(1, 3), [760, 1384]), got);
  if (process.env.SHOTS) {
    const { data } = await cdp.send('Page.captureScreenshot'); // Playwright's own would undo the size
    fs.writeFileSync(`${process.env.SHOTS}/few.png`, data, 'base64');
  }
  await p.tap('#tools');
  check('nothing to sharpen', !(await p.isVisible('[data-do=sharper]')), 0);
  await b.close();
  process.exit(failed);
})().catch((e) => {
  console.log('FAIL', e.message);
  process.exit(1);
});

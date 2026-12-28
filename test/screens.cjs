// Driven by `test/xrdp.sh screens`: two local screens (emulated by Chromium) as two remote monitors.
const { chromium } = require('playwright'),
  fs = require('fs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const remote = () => JSON.parse(fs.readFileSync(process.env.OUT, 'utf8'));
let failed = 0;
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 1); // half a pixel is lost in a window of odd height
const check = (name, ok, got) => {
  console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : JSON.stringify(got));
  failed |= !ok;
};
(async () => {
  const c = await chromium.launchPersistentContext('/tmp/rdpweb-test/profile', {
    channel: 'chromium',
    viewport: null,
    args: ['--screen-info={1280x720}{1000x800}', '--kiosk'],
  });
  c.setDefaultTimeout(20000);
  await require('./trust.cjs')(c);
  const p = c.pages()[0],
    cdp = await c.newCDPSession(p);
  await cdp.send('Browser.grantPermissions', {
    permissions: ['windowManagement', 'clipboardReadWrite', 'clipboardSanitizedWrite'],
  });
  const watch = (q) => {
    q.on('pageerror', (e) => check('page error', false, e.message));
    q.on('dialog', (d) => d.accept());
  };
  watch(p);
  c.on('page', watch);
  if (process.env.V) p.on('console', (m) => console.log('  |', m.text().slice(0, 200)));
  await p.goto('http://localhost:8080');
  await p.waitForFunction(() => !document.querySelector('#go').disabled);
  await p.fill('[name=user]', 'rdptest');
  await p.fill('[name=password]', process.env.PASS);
  await p.check('[name=screens]');
  const opened = c.waitForEvent('page');
  await p.click('#go');
  const q = await opened;
  await q.click('button.go');
  await q.waitForSelector('.screen', { timeout: 20000 });
  await sleep(4000);
  const full = await q.evaluate(() => [innerWidth, innerHeight, !!document.fullscreenElement]);
  check('second window is full screen', full[2], full);
  const H = full[1] & ~1; // headless Chromium keeps room for a title bar
  let r = remote();
  check('remote desktop spans both', r.size.join() === `2280,${H}`, r.size);
  check(
    'two remote monitors',
    /1280\/\d+x720\/\d+\+0\+0/.test(r.monitors) && new RegExp(`1000/\\d+x${H}/\\d+\\+1280\\+0`).test(r.monitors),
    r.monitors,
  );
  const colour = async (page, x, y) => {
    // of the pixel shown
    const png = (await page.screenshot({ clip: { x, y, width: 1, height: 1 } })).toString('base64');
    return p.evaluate(async (d) => {
      const b = await createImageBitmap(new Blob([Uint8Array.from(atob(d), (c) => c.charCodeAt(0))])),
        g = new OffscreenCanvas(1, 1).getContext('2d');
      g.drawImage(b, 0, 0);
      return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3);
    }, png);
  };
  for (const [name, page, x, y, ox] of [
    ['main', p, 620, 340, 0],
    ['second', q, 500, 740, 1280],
  ]) {
    const got = await colour(page, x, y),
      want = [(Math.floor((x + ox) / 40) * 5) % 256, (Math.floor(y / 40) * 9) % 256, 0x80];
    check(
      `picture on the ${name} screen`,
      got.every((v, i) => Math.abs(v - want[i]) < 8),
      [got, want],
    );
    await page.mouse.move(x, y);
    await sleep(400);
    r = remote();
    check(`pointer on the ${name} screen`, near(r.pointer, [x + ox, y]), r.pointer);
  }
  await q.mouse.down();
  await q.mouse.move(-100, 300, { steps: 4 });
  await q.mouse.up();
  await q.keyboard.press('k');
  await sleep(500);
  r = remote();
  check(
    'drag from one screen to the other',
    r.clicks[0][0] === 'down' &&
      near(r.clicks[0].slice(1, 3), [1780, 740]) &&
      r.clicks[1][0] === 'up' &&
      near(r.clicks[1].slice(1, 3), [1180, 300]),
    r.clicks,
  );
  check('keys typed on the second screen', JSON.stringify(r.clicks.at(-1)) === '["key","k"]', r.clicks);
  await q.close();
  await sleep(4000);
  check(
    'one screen after closing the second window',
    remote().now === '1280 x 720' && (await p.locator('.screen').count()) === 1,
    await p.textContent('#status'),
  );
  await p.mouse.move(700, 350);
  await sleep(400);
  r = remote();
  check('pointer after that', r.pointer.join() === '700,350', r.pointer);
  await p.screenshot({ path: '/tmp/rdpweb-test/after.png' });

  // the same from the bar, during the session
  const press = async (what) => {
    await p.keyboard.press('Control+Alt+Home');
    await p.click('#bar [data-do=screens]');
    await p.click(`#bar [data-do=${what}]`);
  };
  const again = c.waitForEvent('page');
  await press('all');
  const s = await again;
  await s.click('button.go');
  const t = Date.now();
  let lost = false;
  const settled = async (size) => {
    for (let i = 0; i < 150; i++) {
      lost ||= (await p.locator('#again.shown').count()) > 0;
      if (remote().now === size) return true;
      await sleep(100);
    }
  };
  check('the second screen is added', await settled(`2280 x ${H}`), remote().now);
  console.log(`   after ${Date.now() - t} ms${lost ? ', with a new connection' : ''}`);
  await sleep(1500);
  check(
    'it shows something',
    (await s.evaluate(() => document.querySelector('.screen').getBoundingClientRect().width)) === 1000,
    0,
  );
  await s.mouse.move(500, 300);
  await sleep(400);
  r = remote();
  check('pointer on the added screen', near(r.pointer, [1780, 300]), r.pointer);
  await press('one');
  const back = await settled('1280 x 720');
  await sleep(1500);
  check('back to one screen', s.isClosed() && back && (await p.locator('.screen:not(.lost)').count()) === 1, [
    remote().now,
    await p.textContent('#status'),
  ]);
  await c.close();
  process.exit(failed);
})().catch((e) => {
  console.log('FAIL', e.message);
  process.exit(1);
});

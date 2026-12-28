// opens freerdp-web full screen on $DISPLAY and stays until killed
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launchPersistentContext(__dirname + '/prof' + process.pid, {
    headless: false,
    channel: 'chromium',
    viewport: null,
    args: [
      '--kiosk',
      '--window-size=' + (process.env.SIZE || '1280x720').replace('x', ','),
      '--window-position=0,0',
      '--enable-unsafe-swiftshader',
      ...(process.env.CARGS || '').split(' ').filter(Boolean),
    ],
  });
  await b
    .grantPermissions(['clipboard-read', 'clipboard-write', 'local-network-access'], {
      origin: 'http://localhost:8081',
    })
    .catch(async (e) => {
      console.log('perm', e.message.slice(0, 80));
      await b.grantPermissions(['clipboard-read', 'clipboard-write']);
    });
  const p = b.pages()[0] || (await b.newPage());
  p.on('console', (m) => {
    if (process.env.V) console.log(m.text().slice(0, 200));
  });
  await p.goto(
    `http://localhost:8081/index.html?v=127.0.0.1:${process.env.GW || 6082}&u=test&fs=1&extra=` +
      encodeURIComponent(process.env.EXTRA || ''),
  );
  await p.waitForFunction(
    () => document.getElementById('status')?.textContent === 'ready' && !document.getElementById('go').disabled,
    null,
    { timeout: 40000 },
  );
  await p.fill('#pass', 'test');
  await p.click('#go');
  await p
    .waitForFunction(
      () => document.body.classList.contains('session') && document.getElementById('canvas').width > 100,
      null,
      { timeout: 30000 },
    )
    .catch(async (e) =>
      console.log(
        'NO SESSION',
        (await p.evaluate(() => document.getElementById('log')?.textContent || '')).slice(-1500),
      ),
    );
  await p.waitForTimeout(2500);
  console.log(
    'UP',
    await p.evaluate(() => {
      const c = document.getElementById('canvas'),
        r = c.getBoundingClientRect();
      return JSON.stringify({ w: c.width, h: c.height, r: [r.x, r.y, r.width, r.height], eng: window.freerdpEngine });
    }),
  );
  for (const t of ['Not now']) {
    const x = p.getByText(t, { exact: true });
    if (await x.count())
      await x
        .first()
        .click()
        .catch(() => {});
  }

  await p.waitForTimeout(6500);
  await p.mouse.move(640, 650);
  await p.mouse.down();
  await p.mouse.up();
  await p.waitForTimeout(500);
  console.log(
    'READY',
    await p.evaluate(() => {
      const c = document.getElementById('canvas'),
        r = c.getBoundingClientRect();
      return JSON.stringify({
        w: c.width,
        h: c.height,
        r: [r.x, r.y, r.width, r.height],
        focus: document.activeElement?.id,
      });
    }),
  );
  process.on('SIGUSR2', async () => {
    try {
      console.log(
        'STATS',
        JSON.stringify(
          Object.fromEntries(Object.entries((await p.evaluate(() => clientStats())) || {}).filter(([k, v]) => v)),
        ),
      );
    } catch (e) {
      console.log(e.message);
    }
  });
  process.on('SIGTERM', async () => {
    await b.close();
    process.exit();
  });
})();

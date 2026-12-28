// opens rdp-web full screen on $DISPLAY and stays until killed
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
      '--unsafely-treat-insecure-origin-as-secure=' + (process.env.URL || 'http://localhost:8080'),
    ],
  });
  await b.grantPermissions(['clipboard-read', 'clipboard-write']);
  await require('../test/trust.cjs')(b);
  const p = b.pages()[0] || (await b.newPage());
  p.on('console', (m) => console.log('C', m.text().slice(0, 300)));
  p.on('pageerror', (e) => console.log('PE', e.message));
  p.on('dialog', (d) => {
    console.log('DIALOG', d.message().replace(/\n+/g, ' | ').slice(0, 200));
    d.accept();
  });
  await p.goto((process.env.URL || 'http://localhost:8080') + '/' + (process.env.QUERY || ''));
  await p.waitForFunction(() => !document.querySelector('#go').disabled);
  await p.fill('[name=user]', 'test');
  await p.fill('[name=password]', 'test');
  await p.click('#go');
  await p
    .waitForSelector('#screen', { timeout: 20000 })
    .catch(async () => console.log('NO SESSION', await p.textContent('#status')));
  await p.waitForTimeout(3000);
  await p.mouse.move(640, 650);
  await p.mouse.down();
  await p.mouse.up();
  await p.waitForTimeout(500);
  console.log('READY', await p.textContent('#stats'));
  process.on('SIGUSR2', async () => console.log('STATS', await p.textContent('#stats').catch((e) => e.message)));
  process.on('SIGTERM', async () => {
    await b.close();
    process.exit();
  });
})();

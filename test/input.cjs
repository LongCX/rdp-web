const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  await require('./trust.cjs')(p);
  let dlg = 0;
  p.on('dialog', (d) => {
    dlg++;
    d.accept();
  });
  const go = async () => {
    await p.goto(process.env.URL || 'http://localhost:8080');
    await p.waitForFunction(() => !document.querySelector('#go').disabled);
    await p.fill('[name=user]', 'test');
    await p.uncheck('[name=fullscreen]');
    await p.fill('[name=password]', 'test');
    await p.click('#go');
    await p.waitForSelector('#screen', { timeout: 15000 });
    await p.waitForTimeout(1200);
  };
  await go();
  await p.mouse.move(100, 200);
  await p.waitForTimeout(200);
  for (const x of ['left', 'middle', 'right']) {
    await p.mouse.down({ button: x });
    await p.mouse.up({ button: x });
    await p.waitForTimeout(80);
  }
  await p.mouse.wheel(0, 120);
  await p.waitForTimeout(80);
  await p.mouse.wheel(0, -120);
  await p.waitForTimeout(80);
  await p.mouse.move(300, 400);
  await p.waitForTimeout(100);
  for (const k of [
    'a',
    'Enter',
    'ArrowLeft',
    'F5',
    'Delete',
    'ControlRight',
    'AltLeft',
    'MetaLeft',
    'NumpadEnter',
    'Slash',
    'Tab',
  ]) {
    await p.keyboard.press(k);
    await p.waitForTimeout(60);
  }
  await p.keyboard.down('ControlLeft');
  await p.evaluate(() => document.getElementById('screen').blur());
  await p.waitForTimeout(200);
  console.log('dialogs', dlg);
  await go();
  console.log('reconnect ok, dialogs still', dlg);
  await b.close();
})().catch((e) => {
  console.log(e.message);
  process.exit(1);
});

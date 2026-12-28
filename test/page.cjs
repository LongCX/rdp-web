// Driven by `test/xrdp.sh page`: typing, a frozen network, another device taking over, the end over there.
const { chromium } = require('playwright'),
  fs = require('fs'),
  { execSync } = require('child_process');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, got) => {
  console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : JSON.stringify(got));
  failed |= !ok;
};
const gateway = (signal) => process.kill(Number(process.env.GATEWAY), `SIG${signal}`);
(async () => {
  const b = await chromium.launch({
    channel: 'chromium',
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
  const open = async () => {
    const c = await b.newContext({
      viewport: { width: 1000, height: 700 },
      permissions: ['clipboard-read', 'clipboard-write', 'microphone'],
    });
    await require('./trust.cjs')(c);
    const p = await c.newPage();
    p.on('pageerror', (e) => check('page error', false, e.message));
    p.on('dialog', (d) => d.accept());
    await p.goto('http://localhost:8080');
    await p.waitForFunction(() => !document.querySelector('#go').disabled);
    await p.uncheck('[name=fullscreen]');
    await p.fill('[name=user]', 'rdptest');
    await p.fill('[name=password]', process.env.PASS);
    await p.click('#go');
    await p.waitForSelector('.screen', { timeout: 15000 });
    await sleep(2500);
    return p;
  };
  const state = (p) =>
    p.evaluate(() => ({
      session: document.body.className,
      lost: document.querySelector('#again').className,
      status: document.querySelector('#status').textContent,
    }));
  const p = await open(),
    typed = () =>
      JSON.parse(fs.readFileSync(process.env.OUT, 'utf8'))
        .clicks.filter(([k]) => k === 'key')
        .map(([, k]) => k)
        .join(' ');
  await p.mouse.click(500, 300);
  const cdp = await p.context().newCDPSession(p);
  await p.keyboard.type('a'); // then what an input method sends: no key codes
  for (const [key, vk] of [
    ['Backspace', 8],
    ['x', 231],
  ])
    for (const type of ['keyDown', 'keyUp'])
      await cdp.send('Input.dispatchKeyEvent', {
        type,
        key,
        code: '',
        windowsVirtualKeyCode: vk,
        ...(vk === 231 && type === 'keyDown' ? { text: key } : {}),
      });
  await p.keyboard.press('Control+Alt+End');
  await sleep(600);
  check('keys', typed() === 'a BackSpace x Control_L Alt_L Delete', typed());

  gateway('STOP');
  await p.waitForSelector('#again.shown', { timeout: 40000 }).catch(() => {});
  check('a frozen network is noticed', (await state(p)).lost === 'shown', await state(p));
  gateway('CONT');
  await p.waitForSelector('body.session #again:not(.shown)', { state: 'attached', timeout: 30000 }).catch(() => {});
  await sleep(1500);
  let s = await state(p);
  check('and the session restored', s.session === 'session' && !s.lost, s);

  const mic = '#bar [data-do=microphone]';
  await p.keyboard.press('Control+Alt+Home');
  await p.click(mic);
  check('the microphone needs a new connection', await p.isVisible('#bar [data-panel=ask]'), 0);
  await p.click('#bar [data-do=accept]');
  await p.waitForSelector('#again.shown', { timeout: 3000 }).catch(() => check('reconnecting is shown', false, 0));
  await p.waitForSelector('body.session #again:not(.shown)', { state: 'attached', timeout: 15000 }).catch(() => {});
  await sleep(1000);
  s = await state(p);
  check(
    'and is on after it',
    s.session === 'session' && !s.lost && (await p.getAttribute(mic, 'aria-pressed')) === 'true',
    s,
  );
  const before = typed();
  await p.keyboard.type('z');
  await sleep(500);
  check('keys after it', typed() === `${before} z`, typed());

  const q = await open();
  await sleep(8000);
  s = [await state(p), await state(q)];
  check(
    'another device takes over for good',
    !s[0].session && !!s[0].status && s[1].session === 'session' && !s[1].lost,
    s,
  );
  execSync('pkill -u rdptest -f session.py');
  await sleep(4000);
  s = await state(q);
  check('the end over there ends it here', !s.session && !!s.status, s);
  await b.close();
  process.exit(failed);
})().catch((e) => {
  console.log('FAIL', e.message);
  process.exit(1);
});

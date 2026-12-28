// Driven by `test/xrdp.sh udp`: the page uses UDP, and a firewall that swallows it only costs a delay.
const { chromium } = require('playwright'),
  dgram = require('dgram');
let failed = 0,
  swallowed = 0;
const check = (name, ok, got) => {
  console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : JSON.stringify(got));
  failed |= !ok;
};
(async () => {
  const silent = dgram.createSocket('udp4');
  silent.on('message', () => swallowed++);
  await new Promise((r) => silent.bind(0, '127.0.0.1', r));
  const b = await chromium.launch({ channel: 'chromium', args: ['--disable-features=LocalNetworkAccessChecks'] });
  for (const [name, port, expected] of [
    ['open', 0, 'UDP'],
    ['swallowed', silent.address().port, 'TCP'],
    ['refused', 8444, 'TCP'],
  ]) {
    const p = await (await b.newContext()).newPage();
    await require('./trust.cjs')(p);
    if (process.env.V)
      p.on('console', (m) => /x509|tls_|freerdp/.test(m.text()) || console.log('  |', m.text().slice(0, 300)));
    p.on('pageerror', (e) => check('page error', false, e.message));
    p.on('dialog', (d) => d.accept());
    // the page may only connect to the gateway's real address, so that policy has to go here
    if (port)
      await p.context().route('**/*.js', async (r) => {
        const a = await r.fetch(),
          headers = a.headers();
        delete headers['content-security-policy'];
        await r.fulfill({ response: a, headers });
      });
    if (port)
      await p.context().route('**/api/udp/**', async (r) => {
        const a = await r.fetch(),
          t = await a.json();
        await r.fulfill({ response: a, json: { ...t, url: t.url.replace(':8443', ':' + port) } });
      });
    await p.goto('http://localhost:8080');
    await p.waitForFunction(() => !document.querySelector('#go').disabled);
    await p.uncheck('[name=fullscreen]');
    await p.fill('[name=user]', 'rdptest');
    await p.fill('[name=password]', process.env.PASS);
    const t = Date.now();
    await p.click('#go');
    await p
      .waitForSelector('.screen', { timeout: 12000 })
      .catch(async () => console.log('status:', await p.textContent('#status')));
    const ms = Date.now() - t;
    const network = await p
      .waitForFunction(() => /(UDP|TCP)$/.exec(document.querySelector('#stats').textContent)?.[1], null, {
        timeout: 5000,
      })
      .then(
        (h) => h.jsonValue(),
        (e) => e.message,
      );
    check(
      `UDP ${name}: uses ${expected}, connected after ${ms} ms`,
      network === expected && ms < 6000 && (name !== 'swallowed' || ms >= 3000),
      [network, ms],
    );
    await p.context().close();
  }
  check('the page did try UDP', swallowed > 0, swallowed);
  await b.close();
  silent.close();
  process.exit(failed);
})().catch((e) => {
  console.log('FAIL', e.message);
  process.exit(1);
});

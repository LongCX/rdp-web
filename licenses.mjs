// Collects the licenses of everything inside a package into release/THIRD-PARTY.txt:
// licenses/ for the page and the core, the crates' own files (or gateway/licenses/) for the gateway.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const target = 'x86_64-unknown-linux-musl';
const cargo = (...args) =>
  execFileSync('cargo', args, {
    cwd: 'gateway',
    encoding: 'utf8',
    maxBuffer: 1 << 28,
    stdio: ['ignore', 'pipe', 'inherit'],
  });

const used = new Set(
  cargo('tree', '--locked', '--target', target, '-e', 'normal', '--prefix', 'none', '-f', '{p}')
    .split('\n')
    .map((l) => l.split(' ').slice(0, 2).join(' ')),
);
const { packages } = JSON.parse(cargo('metadata', '--locked', '--format-version', '1'));
const texts = new Map(); // text -> what it covers

const add = (text, name) => texts.set(text, [...(texts.get(text) ?? []), name]);
for (const file of readdirSync('licenses').sort())
  add(readFileSync(join('licenses', file), 'utf8').trim(), file.replace('.txt', ''));
add(readFileSync('public/fonts/OFL.txt', 'utf8').trim(), 'Be Vietnam Pro');
for (const p of packages) {
  const name = `${p.name} v${p.version}`;
  if (!used.has(name) || p.name === 'rdp-web-gateway') continue;
  const folder = dirname(p.manifest_path);
  const files = readdirSync(folder).filter(
    (f) => /^(license|licence|copying|notice|unlicense)/i.test(f) && !f.includes('.d'),
  );
  if (files.length) for (const f of files) add(readFileSync(join(folder, f), { encoding: 'utf8' }).trim(), name);
  // some crates are published without their text: ours is a copy from their repository
  else add(readFileSync(`gateway/licenses/${p.name}.txt`, 'utf8').trim(), name);
}

const line = '='.repeat(80);
const out = [...texts].map(([text, names]) => `${line}\n${names.join(', ')}\n${line}\n\n${text}\n`);
writeFileSync('release/THIRD-PARTY.txt', `rdp-web contains the following software.\n\n${out.join('\n')}`);

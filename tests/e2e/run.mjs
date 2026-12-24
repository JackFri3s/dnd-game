// Runs the browser tests against a running copy of the game.
//   BASE=http://localhost:4173 [WORKERS=2] [REPEAT=5] [SHARD=1/3] node tests/e2e/run.mjs [name-filter]
// Each test gets fresh browser windows; the run fails if any test fails or a page
// throws an error. Screenshots of failures go to tests/e2e/output/.
// WORKERS runs that many tests at the same time (each test plays its own game, so they
// don't meet); REPEAT runs each test that many times, to catch tests that fail now and then.
// SHARD=2/3 runs the second of three equal parts (CI gives each part its own machine).

import { chromium } from 'playwright';
import { mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const base = process.env.BASE || 'http://localhost:4173';
const workers = Math.max(1, Number(process.env.WORKERS) || 1);
const repeat = Math.max(1, Number(process.env.REPEAT) || 1);
const filter = process.argv[2] ?? '';
const out = join(here, 'output');
mkdirSync(out, { recursive: true });

const [part, parts] = (process.env.SHARD || '1/1').split('/').map(Number);
if (!(part >= 1 && part <= parts)) throw new Error(`SHARD should look like 1/3, not ${process.env.SHARD}`);
const files = readdirSync(here)
  .filter((f) => f.endsWith('.test.mjs') && f.includes(filter))
  .sort()
  .filter((_, i) => i % parts === part - 1);
const queue = Array.from({ length: repeat }, (_, r) => files.map((file) => ({ file, run: r + 1 }))).flat();
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});

/** The same number for the same test name: the seed for Math.random on its pages. */
const seedOf = (name) => [...name].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);

const failures = [];
async function runOne({ file, run }) {
  const test = await import(join(here, file));
  const lines = [];
  const t = { base, errors: [], seed: seedOf(file), log: (...a) => lines.push(`    ${a.join(' ')}`) };
  // Every window the test opens, so its screenshots can be kept if it fails.
  const contexts = [];
  t.browser = { newContext: async (o) => { const c = await browser.newContext(o); contexts.push(c); return c; } };
  const name = repeat > 1 ? `${file} #${run}` : file;
  const started = Date.now();
  try {
    await test.default(t);
    if (t.errors.length) throw new Error(`errors on a page: ${t.errors.join(' | ')}`);
    lines.unshift(`✓ ${name} (${((Date.now() - started) / 1000).toFixed(0)} s)`);
  } catch (e) {
    failures.push(name);
    lines.unshift(`✗ ${name}: ${String(e.message).split('\n').slice(0, 6).join('\n    ')}`);
    let n = 0;
    const shot = repeat > 1 ? `${file}-${run}` : file;
    for (const c of contexts) for (const p of c.pages()) await p.screenshot({ path: join(out, `${shot}-${n++}.png`) }).catch(() => {});
  }
  for (const c of contexts) await c.close().catch(() => {});
  console.log(lines.join('\n'));
}

const started = Date.now();
await Promise.all(Array.from({ length: Math.min(workers, queue.length) }, async () => {
  while (queue.length) await runOne(queue.shift());
}));
await browser.close();

const total = files.length * repeat;
const time = `${((Date.now() - started) / 1000).toFixed(0)} s`;
console.log(failures.length ? `${failures.length} of ${total} failed (${time}): ${failures.join(', ')}` : `all ${total} passed (${time})`);
process.exit(failures.length ? 1 : 0);

// Runs the browser tests against a running copy of the game.
//   BASE=http://localhost:4173 [WORKERS=2] [REPEAT=5] [SHARD=1/5] node tests/e2e/run.mjs [name-filter]
// Each test gets fresh browser windows; the run fails if any test fails or a page
// throws an error. Screenshots of failures go to tests/e2e/output/.
// WORKERS runs that many tests at the same time (each test plays its own game, so they
// don't meet); REPEAT runs each test that many times, to catch tests that fail now and then.
// SHARD=2/5 runs the second of five parts of about equal time (CI gives each part its own machine).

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
if (!(part >= 1 && part <= parts)) throw new Error(`SHARD should look like 1/5, not ${process.env.SHARD}`);
// Seconds each test takes in CI, to share them out evenly. A test not listed counts as 40.
const seconds = {
  '05-editor': 150, '36-fog-inn': 84, '18-items': 83, '38-grid': 82, '48-more-reactions': 81,
  '15-actions': 71, '07-camera-follow': 69, '51-fight-polish': 69, '23-treasure': 65, '11-doors': 63,
  '54-app': 61, '31-map-drawing': 60, '46-crowds': 60, '28-town': 55, '33-rest': 53, '45-fight-taps': 53,
  '31-turns': 51, '56-devices': 50, '34-phone': 49, '31-joining': 48, '50-group-turn': 48,
  '52-fight-effects': 48, '29-travel': 47, '33-weapon-mastery': 45, '44-wall': 45, '03-places': 44,
  '42-townsfolk': 44, '42-ui-speed': 43, '12-open-land': 42, '25-handouts': 41, '35-map-look': 40,
  '02-combat': 38, '49-something-else': 36, '39-region-map': 35, '40-country': 34, '37-art': 32,
  '53-every-blow-shows': 32, '06-safety': 30, '17-spells': 30, '16-reactions': 28, '47-fight-screens': 28,
  '55-carry': 28, '01-campaign': 26, '07-camera': 25, '19-death': 24, '14-traps': 23, '33-creation': 23,
  '43-secret-door-fog': 23, '24-story': 22, '09-prep': 21, '20-summons': 21, '27-upstairs': 21, '13-fog':
  20, '35-keep-out': 20, '08-real-dice': 19, '39-unseen-target': 19, '04-saves': 15, '10-help-app': 14,
  '30-language': 10, '26-accounts': 9, '41-speedtest': 8, '21-multiclass': 7, '32-new-version': 3, '59-test-table': 40, '60-newcomer': 25,
};
const timeOf = (file) => seconds[file.replace('.test.mjs', '')] ?? 40;
const all = readdirSync(here).filter((f) => f.endsWith('.test.mjs') && f.includes(filter)).sort();
// Longest first, each into the part with the least time so far: the same split on every machine.
const load = Array(parts).fill(0);
const partOf = new Map();
for (const file of [...all].sort((a, b) => timeOf(b) - timeOf(a))) {
  const i = load.indexOf(Math.min(...load));
  load[i] += timeOf(file);
  partOf.set(file, i + 1);
}
const files = all.filter((f) => partOf.get(f) === part);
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

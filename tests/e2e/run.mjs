// Runs the browser tests against a running copy of the game.
//   BASE=http://localhost:4173 node tests/e2e/run.mjs [name-filter]
// Each test gets fresh browser windows; the run fails if any test fails or a page
// throws an error. Screenshots of failures go to tests/e2e/output/.

import { chromium } from 'playwright';
import { mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const base = process.env.BASE || 'http://localhost:4173';
const filter = process.argv[2] ?? '';
const out = join(here, 'output');
mkdirSync(out, { recursive: true });

const files = readdirSync(here).filter((f) => f.endsWith('.test.mjs') && f.includes(filter)).sort();
let failed = 0;
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});

for (const file of files) {
  const test = await import(join(here, file));
  const t = { browser, base, errors: [], log: (...a) => console.log('   ', ...a) };
  const contextsBefore = new Set(browser.contexts());
  const started = Date.now();
  try {
    await test.default(t);
    if (t.errors.length) throw new Error(`errors on a page: ${t.errors.join(' | ')}`);
    console.log(`✓ ${file} (${((Date.now() - started) / 1000).toFixed(0)} s)`);
  } catch (e) {
    failed++;
    console.log(`✗ ${file}: ${String(e.message).split('\n').slice(0, 6).join('\n    ')}`);
    let n = 0;
    for (const c of browser.contexts()) {
      if (contextsBefore.has(c)) continue;
      for (const p of c.pages()) await p.screenshot({ path: join(out, `${file}-${n++}.png`) }).catch(() => {});
    }
  }
  for (const c of browser.contexts()) if (!contextsBefore.has(c)) await c.close();
}

await browser.close();
console.log(failed ? `${failed} of ${files.length} failed` : `all ${files.length} passed`);
process.exit(failed ? 1 : 0);

// Screenshots of generated places on the Main Screen, for looking at the map's art.
//
//   node scripts/shots.mjs --base http://localhost:4199 --out DIR [options] SHOT... | --file shots.json
//
// A shot is "key=value ..." (or an object in the JSON list):
//   kind=village seed=42 size=medium   the place to generate (kind and size as the DM's menu;
//                                      building=inn|smithy|... for kind=building)
//   view=whole | square | X,Y          the whole place, its square (or middle), or a point in squares
//   zoom=60                            screen pixels per square (not for view=whole)
//   hour=noon | morning | dusk | night
//   about=palisade                     a word or two the DM would write (palisade walls a village)
//   biome=snow                       the country (shared/biomes.ts: snow, desert, swamp...)
//   doors=open                       every second door near the middle of the view stands open
//   name=...                           the file name (default from the fields); ref=PATH puts a
//                                      reference picture beside it
// Options:
//   --before URL   the same shots from a second build, saved as before | after
//   --sheet N      each shot for N seeds from its seed on, in one grid picture
//   --small        960x540 pictures (an agent's own checks); default 1920x1080 for people
//   --sharp        twice as fine (3840x2160), for pictures people look at closely
//   --quality ultra|high|medium|low (default ultra) · --art local|none (default local: art-build/art)
// Waits for data-painted="yes" before each picture. Needs `npm run build` and a server running.
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { startGame } from '../tests/e2e/helpers.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => {
  const i = args.indexOf(`--${k}`);
  if (i < 0) return d;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const flag = (k) => {
  const i = args.indexOf(`--${k}`);
  if (i >= 0) args.splice(i, 1);
  return i >= 0;
};
const BASE = opt('base', 'http://localhost:4199');
const OUT = opt('out', '.');
const BEFORE = opt('before', null);
const SHEET = Number(opt('sheet', 0));
const QUALITY = opt('quality', 'ultra');
const ART = opt('art', 'local');
const file = opt('file', null);
const SMALL = flag('small');
const SHARP = flag('sharp');
const [W, H] = SMALL ? [960, 540] : [1920, 1080];
const HOURS = { noon: { time: 'day', daylight: 'midday' }, morning: { time: 'day', daylight: 'morning' }, dusk: { time: 'day', daylight: 'evening' }, night: { time: 'night' } };

const parse = (s) => Object.fromEntries(s.split(/\s+/).filter(Boolean).map((kv) => kv.split('=')));
const shots = (file ? JSON.parse(readFileSync(file, 'utf8')) : args.map(parse)).map((s) => ({ kind: 'village', size: 'medium', view: 'square', hour: 'noon', zoom: 60, ...s, seed: Number(s.seed ?? 1) }));
if (!shots.length) throw new Error('No shots: give "seed=1 view=square ..." or --file shots.json');
const nameOf = (s, seed = s.seed) => s.name ? (SHEET ? `${s.name}-${seed}` : s.name) : `${s.building ?? s.kind}-${seed}-${typeof s.view === 'string' ? s.view.replace(',', '_') : `${s.view.x}_${s.view.y}`}-${s.hour}`;
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();

/** Takes the shots against one build; returns the file of each shot (by name). */
async function run(base, tag) {
  const contexts = [];
  const wrap = {
    newContext: async (o = {}) => {
      const table = o.viewport?.width >= 1280 && !o.acceptDownloads;
      const c = await browser.newContext(table ? { ...o, viewport: { width: W, height: H }, deviceScaleFactor: SHARP ? 2 : 1 } : o);
      contexts.push(c);
      await c.addInitScript(({ art, quality }) => {
        try {
          if (art === 'local') localStorage.setItem('dnd.art', 'local');
          const s = JSON.parse(localStorage.getItem('dnd.settings') || '{}');
          s.graphics = quality;
          localStorage.setItem('dnd.settings', JSON.stringify(s));
        } catch {}
        // (the DM's socket, to ask for places, and the last place it was sent)
        const WS = window.WebSocket;
        window.WebSocket = class extends WS {
          constructor(...a) {
            super(...a);
            window.__ws = this;
            this.addEventListener('message', (e) => typeof e.data === 'string' && e.data.includes('"features"') && (window.__last = e.data));
          }
        };
      }, { art: ART, quality: QUALITY });
      return c;
    },
  };
  const { dm, table } = await startGame({ browser: wrap, base, errors: [], seed: 777 }, { campaign: 'Shots', players: [] });
  let id = 90000;
  const send = (m) => dm.evaluate((m) => window.__ws.send(JSON.stringify(m)), { id: id++, ...m });
  const findPlace = (o) => (!o || typeof o !== 'object' ? null : Array.isArray(o.features) && o.size && o.kind ? o : Object.values(o).reduce((r, v) => r ?? findPlace(v), null));
  const painted = async () => {
    await table.waitForTimeout(1500);
    await table.waitForFunction(() => document.querySelector('[data-painted]')?.getAttribute('data-painted') === 'yes', null, { timeout: 60_000 }).catch(() => console.warn('not painted after 60 s'));
    await table.waitForTimeout(1200);
  };
  const files = {};
  let current = '';
  let place = null;
  for (const s of shots)
    for (const seed of SHEET ? Array.from({ length: SHEET }, (_, i) => s.seed + i) : [s.seed]) {
      const key = `${s.kind}/${s.building ?? ''}/${seed}/${s.size}/${s.about ?? ''}/${s.biome ?? ''}`;
      if (key !== current) {
        await send({ type: 'place:generate', kind: s.kind, ...(s.building ? { building: s.building } : {}), seed, context: { description: s.about ?? '', mood: 'peaceful', size: s.size, level: 1, ...(s.biome ? { biome: s.biome } : {}) }, go: true });
        await dm.waitForTimeout(3000);
        await send({ type: 'campaign:settings', settings: { fog: false } });
        await dm.waitForTimeout(800);
        place = findPlace(JSON.parse(await dm.evaluate(() => window.__last)));
        current = key;
      }
      const sq = place.features.find((f) => f.t === 'square');
      const mid = sq ? { x: sq.poly.reduce((a, q) => a + q.x, 0) / sq.poly.length, y: sq.poly.reduce((a, q) => a + q.y, 0) / sq.poly.length } : { x: place.size.w / 2, y: place.size.h / 2 };
      const k = W / 1920;
      const [at, scale] =
        s.view === 'whole' ? [{ x: place.size.w / 2, y: place.size.h / 2 }, Math.min(W / place.size.w, H / place.size.h)]
        : s.view === 'square' ? [mid, s.zoom * k]
        : [typeof s.view === 'string' ? { x: +s.view.split(',')[0], y: +s.view.split(',')[1] } : s.view, s.zoom * k];
      await send({ type: 'campaign:settings', settings: HOURS[s.hour] });
      if (s.doors === 'open') {
        const near = place.features.filter((f) => f.t === 'door' && f.id && !f.locked && !f.open && Math.hypot(f.x - at.x, f.y - at.y) < 9);
        for (const d of near.filter((_, i) => i % 2 === 0)) await send({ type: 'door:toggle', id: d.id });
      }
      await send({ type: 'view:set', x: at.x, y: at.y, scale });
      await painted();
      const path = `${OUT}/${tag ? `${tag}-` : ''}${nameOf(s, seed)}.png`;
      await table.screenshot({ path });
      (files[nameOf(s, seed)] ??= []).push(path);
      // (and the tiles painted so far on the Main Screen: how many, ms each on average)
      const tiles = await table.evaluate(() => document.querySelector('[data-tiles]')?.getAttribute('data-tiles') ?? '');
      console.log(`${path}${tiles ? `  tiles: ${tiles.replace(' ', ', ms each ')}` : ''}`);
    }
  for (const c of contexts) await c.close();
  return files;
}

/** Pictures side by side (rows of `cols`), each labelled, saved as one PNG. */
async function compose(out, items, cols = items.length) {
  const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
  const cell = SMALL ? 480 : 960;
  const img = (p) => `data:image/${p.endsWith('.jpg') ? 'jpeg' : 'png'};base64,${readFileSync(p).toString('base64')}`;
  await page.setContent(`<body style="margin:0;background:#141414;font:14px sans-serif;color:#eee;display:grid;grid-template-columns:repeat(${cols},${cell}px)">${items
    .map(([label, p]) => `<figure style="margin:0"><figcaption style="padding:4px 8px">${label}</figcaption><img src="${img(p)}" style="width:${cell}px;display:block"></figure>`)
    .join('')}</body>`);
  await page.waitForLoadState('load');
  await page.screenshot({ path: out, fullPage: true });
  await page.close();
  console.log(out);
}

const after = await run(BASE, BEFORE ? 'after' : '');
const before = BEFORE ? await run(BEFORE, 'before') : null;
for (const s of shots) {
  const names = SHEET ? Array.from({ length: SHEET }, (_, i) => nameOf(s, s.seed + i)) : [nameOf(s)];
  if (SHEET) await compose(`${OUT}/${s.name ?? nameOf(s)}-sheet.png`, names.map((n) => [n, after[n][0]]), Math.min(3, SHEET));
  for (const n of names) {
    const row = [...(s.ref ? [['reference', s.ref]] : []), ...(before ? [['before', before[n][0]]] : []), [before ? 'after' : n, after[n][0]]];
    if (row.length > 1) await compose(`${OUT}/${n}-side.png`, row);
  }
}
writeFileSync(`${OUT}/shots.json`, JSON.stringify({ base: BASE, before: BEFORE, shots }, null, 2));
await browser.close();

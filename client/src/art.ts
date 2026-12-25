// The art from the packs, on this screen (see shared/art.ts and docs/ART.md).
//
// Once this device is in a game it asks the game for a pass, downloads the art index and the
// atlases at this device's graphics quality (Settings, or picked from the device), and waits until
// the pictures are decoded. Only then does the map switch from drawn shapes to pictures, in one
// go: the painted map is drawn again once, never half-loaded. Without art (no storage yet, a
// failed download) nothing changes. Pictures too big for this device (a TV's browser has little
// memory) make way for lighter ones, a level at a time, and the device remembers what fits.

import { useSyncExternalStore } from 'react';
import { ART_INDEX, ART_LEVELS, atlasAt, autoArtLevel, isArtLevel, isTvBrowser, lighterLevel, parseArtIndex, pickVariant, type ArtIndex, type ArtLevel, type ArtSprite } from '../../shared/art.ts';
import { reportError } from './errors.ts';
import { getSettings } from './settings.ts';

export interface LoadedArt {
  index: ArtIndex;
  /** The atlases, as local object URLs, in index order. */
  urls: string[];
  /** The atlases, decoded (for the shadows of the hour, board/shadows.ts). */
  images: HTMLImageElement[];
  /** Their pixel sizes as downloaded. */
  sizes: { w: number; h: number }[];
  /** The level's scale: 1 for the sharpest atlases, less for lighter ones (sprite positions are for the sharpest). */
  k: number;
  level: ArtLevel;
  /** How many times lighter pictures took the place of too heavy ones on this page. */
  swaps: number;
  /** Repeating pictures by texture key (shared/art.ts TEXTURES): a local URL and one tile's size in map units. */
  tex: Record<string, { url: string; w: number; h: number }>;
  /** Every decoded picture, kept so the browser doesn't drop and decode them again. */
  kept: HTMLImageElement[];
}

let art: LoadedArt | null = null;
/** Fetches one more file of the art, with this device's pass (once the art is in). */
let more: ((file: string) => Promise<Response>) | null = null;
let loading = false;
const listeners = new Set<() => void>();

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** The art, once it is ready on this screen (null until then, and when there is none). */
export function useArt(): LoadedArt | null {
  return useSyncExternalStore(subscribe, () => art);
}

/**
 * For trying the art on this computer without the private storage: `?art=local` (remembered on
 * this device, `?art=off` to forget) asks for the files the local test server serves from
 * art-build/ (see vite.config.ts). On the real site there is no such server: nothing loads.
 */
function localArt(): boolean {
  try {
    const p = new URLSearchParams(location.search).get('art');
    if (p === 'local') localStorage.setItem('dnd.art', 'local');
    if (p === 'off') localStorage.removeItem('dnd.art');
    return localStorage.getItem('dnd.art') === 'local';
  } catch {
    return false;
  }
}

/** Calls `fn` once, when the art has come in. */
export function whenArt(fn: () => void) {
  const stop = subscribe(() => {
    stop();
    fn();
  });
}

/** This device's graphics quality: the one chosen in Settings, or picked from the device. */
export function artLevel(mainScreen: boolean): ArtLevel {
  const chosen = getSettings().graphics;
  if (chosen !== 'auto') return chosen;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const level = autoArtLevel({ mainScreen, minSide: Math.min(screen.width, screen.height), dpr: window.devicePixelRatio || 1, memory, tv: isTvBrowser(navigator.userAgent) });
  const most = remembered(FITS);
  return most && ART_LEVELS[most].k < ART_LEVELS[level].k ? most : level;
}

/** The sharpest level that fits this device, once a sharper one didn't. */
const FITS = 'dnd.artFits';
/** The level being unpacked now: still there at the next visit, the browser gave up on the page. */
const TRYING = 'dnd.artTrying';

function remembered(key: string): ArtLevel | null {
  try {
    const v = localStorage.getItem(key);
    return isArtLevel(v) ? v : null;
  } catch {
    return null;
  }
}
function remember(key: string, level: ArtLevel | null) {
  try {
    if (level) localStorage.setItem(key, level);
    else localStorage.removeItem(key);
  } catch {
    // (a private window: then it finds out again next time)
  }
}

/** Forgets what didn't fit: somebody chose the map's detail in Settings. */
export const forgetArtFit = () => remember(FITS, null);

/** The pictures of a level don't fit in this device's memory. */
class TooHeavy extends Error {}

/** Writes down that a level is too heavy, and gives the next lighter one (null: there is none). */
function tooHeavy(level: ArtLevel, why: string): ArtLevel | null {
  reportError(new Error(`Map pictures too heavy for this device: ${level} (${why})`));
  const next = lighterLevel(level);
  if (next) remember(FITS, next);
  return next;
}

/** Loads the art for this game (once per page; tried again on the next connection if it failed). */
export async function startArt(askTicket: () => Promise<{ ticket: string | null }>, code: string, level: ArtLevel) {
  if (art || loading) return;
  loading = true;
  try {
    const { ticket } = await askTicket();
    const local = localArt();
    if (!ticket && !local) return;
    const headers = { 'x-game': code, 'x-art-ticket': ticket ?? 'local' };
    const get = async (file: string) => {
      const res = await fetch(`/api/art/${encodeURIComponent(file)}`, { headers });
      if (!res.ok) throw new Error(`art ${res.status}`);
      return res;
    };
    const index = parseArtIndex(await (await get(ART_INDEX)).json());
    if (!index || !index.atlases.length) return;
    more = get;
    // (the browser gave up on the page the last time it unpacked this level)
    const gaveUp = remembered(TRYING);
    const from = gaveUp && ART_LEVELS[level].k >= ART_LEVELS[gaveUp].k ? tooHeavy(gaveUp, 'the page was closed') : level;
    remember(TRYING, null);
    await loadLevel(index, from ?? 'low', 0);
  } catch {
    // No art this time: the drawn map stays.
  } finally {
    loading = false;
  }
}

/** Loads the pictures at `level`, or at the first lighter one that fits, and puts them on the map. */
async function loadLevel(index: ArtIndex, level: ArtLevel, swaps: number) {
  for (let l: ArtLevel | null = level; l; ) {
    try {
      const next = await unpack(index, l, swaps);
      const old = art;
      art = next;
      listeners.forEach((fn) => fn());
      if (old) for (const u of [...old.urls, ...Object.values(old.tex).map((t) => t.url)]) URL.revokeObjectURL(u);
      return;
    } catch (e) {
      if (!(e instanceof TooHeavy)) throw e;
      l = tooHeavy(l, e.message);
    }
  }
}

async function unpack(index: ArtIndex, level: ArtLevel, swaps: number): Promise<LoadedArt> {
  const get = more!;
  const texList = Object.entries(index.textures ?? {});
  const files = [...index.atlases, ...texList.map(([, t]) => t.file)];
  const blobs = await Promise.all(files.map(async (f) => (await get(atlasAt(f, level))).blob()));
  const all = blobs.map((b) => URL.createObjectURL(b));
  remember(TRYING, level);
  addEventListener('pagehide', done);
  try {
    const images = await Promise.all(
      all.map(async (u) => {
        const img = new Image();
        img.src = u;
        await img.decode();
        return img;
      }),
    );
    // (the map's painter unpacks them as well: only after that is it sure)
    setTimeout(done, 20000);
    const n = index.atlases.length;
    const tex = Object.fromEntries(texList.map(([key, t], i) => [key, { url: all[n + i], w: t.w, h: t.h }]));
    return { index, urls: all.slice(0, n), images: images.slice(0, n), sizes: images.slice(0, n).map((i) => ({ w: i.naturalWidth, h: i.naturalHeight })), k: ART_LEVELS[level].k, level, swaps, tex, kept: images };
  } catch (e) {
    done();
    for (const u of all) URL.revokeObjectURL(u);
    throw new TooHeavy(String((e as Error)?.message ?? e));
  }
}

function done() {
  removeEventListener('pagehide', done);
  remember(TRYING, null);
}

/** The map's painter couldn't unpack these pictures (local addresses): lighter ones take their place. */
export async function artLost(lost: string[]) {
  const now = art;
  if (!now || loading || !lost.some((u) => now.urls.includes(u) || Object.values(now.tex).some((t) => t.url === u))) return;
  const next = tooHeavy(now.level, 'the painter');
  if (!next) return;
  loading = true;
  try {
    await loadLevel(now.index, next, now.swaps + 1);
  } catch {
    // (no connection: what there is stays)
  } finally {
    loading = false;
  }
}

/**
 * The pictures of the fight's effects, on a sheet of their own (scripts/art/effects.ts): asked for
 * when a fight starts. Sharp for the Main Screen and big screens, half size on phones. Null: this
 * screen has no art (or not yet), or art from before there was such a sheet.
 */
export function loadEffectSheet(): Promise<{ image: ImageBitmap; places: Record<string, [number, number, number, number]>; k: number }> | null {
  const fx = art?.index.fx;
  if (!fx || !more || !art) return null;
  const level: ArtLevel = art.k >= 1 ? 'ultra' : 'medium';
  return more(atlasAt(fx.file, level))
    .then((r) => r.blob())
    // (unpacked beside the page: as a plain picture the page unpacks it once more, in the middle of a fight)
    .then((blob) => createImageBitmap(blob))
    .then((image) => ({ image, places: fx.at, k: image.width / fx.w }));
}

/** The sprite number for the first of `keys` that has pictures, chosen the same way on every screen. */
export function spriteFor(a: LoadedArt, keys: string[], seed: number, salt: string, variant?: number, size?: { w: number; h: number }): number | null {
  for (const key of keys) {
    let list = a.index.things[key];
    if (!list?.length) continue;
    // Furniture: the pictures made for a box its shape (a 2 × 1 table, not a square one squashed), if any.
    // (by the space it really fills first: a bar named 5 × 1 is drawn about 3 long)
    if (size && list.length > 1) {
      const real = list.filter((n) => sameShape(a.index.sprites[n], size.w, size.h, true));
      const fit = real.length ? real : list.filter((n) => sameShape(a.index.sprites[n], size.w, size.h));
      if (fit.length) list = fit;
    }
    // A variant set by the map (neighbours of a kind get different ones), taken modulo the pictures.
    if (variant !== undefined && Number.isInteger(variant)) return list[((variant % list.length) + list.length) % list.length];
    return list[pickVariant(list.length, seed, salt)];
  }
  return null;
}

/**
 * The space a picture really fills, in whole squares: its named frame, except along a side where
 * what's drawn falls a square or so short of it (the packs' 5 × 1 bar is about 3.4 long, their
 * 5 × 2 long table 3.3 × 1.1): there its drawn size, rounded.
 */
function realFrame(sp: ArtSprite): { w: number; h: number } {
  const side = (drawn: number, named: number) => (drawn <= named - 0.75 ? Math.max(1, Math.round(drawn)) : named);
  return { w: side(sp.w / sp.u, sp.fw), h: side(sp.h / sp.u, sp.fh) };
}

/** Whether a picture was drawn for a space the shape of a w × h box (`real`: the space it really fills). */
function sameShape(sp: ArtSprite, w: number, h: number, real = false, tol = 0.3) {
  if (!sp.fw || !sp.fh || !(w > 0) || !(h > 0)) return false;
  const f = real ? realFrame(sp) : { w: sp.fw, h: sp.fh };
  return Math.abs(Math.log(f.w / f.h / (w / h))) < tol;
}

/**
 * Where a piece of furniture's picture goes in its box (w × h around its middle, before its
 * turn). Drawn for a space of the box's shape: at its own size, the space stretched to the box,
 * so a chair that fills half its square stays half a square. Drawn smaller than its named space
 * (see realFrame) and the box that shape: at its own size, in the box's middle. Otherwise (a long
 * table's picture with room round it): what's drawn, as big as fits in the box, in its middle.
 * Never blown up much past the picture's own size (things keep their true size against each other).
 */
/** How far seats are drawn forward of their square's middle (they face +y, before their turn). */
const SEAT_PULL: Record<string, number> = { 'furniture:chair': 0.04, 'furniture:bench': 0, 'furniture:stool': 0.1 };

/** How long the faded end of the packs' bar pieces is (squares). */
const BAR_FADE = 0.2;

/** Things that stand with their back to a wall (their back at -y, before their turn). */
const WALL_BACKED = new Set(['furniture:oven', 'furniture:stores', 'furniture:workbench', 'furniture:counter', 'furniture:cupboard', 'furniture:shelf', 'furniture:wine rack', 'furniture:keg', 'furniture:rack', 'furniture:tool rack']);

/**
 * pictureBox for a thing (`key`, as `furniture:oven`): seats drawn up to what they face, and a deep
 * picture of a thing against a wall moved out from it a little, so it doesn't cover the wall (the
 * oven's bricks on the stones).
 */
export function thingBox(key: string | undefined, sp: ArtSprite, w: number, h: number) {
  const b = pictureBox(sp, w, h);
  // A straight run of bar is laid as one counter: each piece reaches its box's ends and a little
  // past (no gap at the joins), its faded end (the picture's left, made to tuck under the piece
  // before it) past its start.
  if (key === 'furniture:bar' && sp.u && sp.w > sp.h * 1.5 && w >= 1.5) {
    const cw = sp.w / sp.u;
    const len = ((w + 0.1) / Math.max(0.5, cw - BAR_FADE)) * cw;
    return { ...b, x: w / 2 + 0.05 - len, w: len };
  }
  // (seats are drawn up tight to what they face: their table, the bar)
  const pull = key ? SEAT_PULL[key] : undefined;
  if (pull) return { ...b, y: b.y + pull };
  if (!key || !WALL_BACKED.has(key)) return b;
  const into = -h / 2 + 0.18 - b.y;
  return into > 0 ? { ...b, y: b.y + Math.min(0.25, into) } : b;
}

function pictureBox(sp: ArtSprite, w: number, h: number): { x: number; y: number; w: number; h: number } {
  if (!sp.u || !sp.w || !sp.h) return { x: -w / 2, y: -h / 2, w, h };
  // (a picture drawn well short of its named space, as the packs' long tables named 5 × 2 and
  // about 3.3 × 1.15: by the space it really fills, never squeezed into its named frame's share)
  const real = realFrame(sp);
  const short = real.w !== sp.fw || real.h !== sp.fh;
  if (!short && sameShape(sp, w, h, false, 0.35)) {
    // (never blown up: a 1 × 1 table in a 2 × 2 box stays a 1 × 1 table, in its middle)
    const up = Math.min(w / sp.fw, h / sp.fh) > 1.2;
    const sx = up ? 1 : w / sp.fw;
    const sy = up ? 1 : h / sp.fh;
    return { x: -(sp.cx / sp.u) * sx, y: -(sp.cy / sp.u) * sy, w: (sp.w / sp.u) * sx, h: (sp.h / sp.u) * sy };
  }
  const cw = sp.w / sp.u;
  const ch = sp.h / sp.u;
  if (short || sameShape(sp, w, h, true, 0.35)) {
    // (its own size, a little smaller where the box is: never bigger than it is)
    // (and drawn within its box, give or take what hangs over its edges: a long table's food)
    const k = Math.min(1, w / real.w, h / real.h, (w + 0.15) / cw, (h + 0.15) / ch);
    return { x: (-cw * k) / 2, y: (-ch * k) / 2, w: cw * k, h: ch * k };
  }
  const k = Math.min(w / cw, h / ch, 1.15);
  return { x: (-cw * k) / 2, y: (-ch * k) / 2, w: cw * k, h: ch * k };
}

export const hasArt = (a: LoadedArt | null, keys: string[]) => !!a && keys.some((k) => a.index.things[k]?.length);

export const spriteId = (n: number) => `art-${n}`;


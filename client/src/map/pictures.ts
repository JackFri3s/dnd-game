// Which picture a thing gets, and where in its box it goes. (Numbers only: no page, no network, so
// the unit tests check with it what really shows.)

import { pickVariant, type ArtIndex, type ArtSprite } from '../../../shared/art.ts';

/** The sprite number for the first of `keys` that has pictures, chosen the same way on every screen. */
export function spriteFor(a: { index: Pick<ArtIndex, 'things' | 'sprites'> }, keys: string[], seed: number, salt: string, variant?: number, size?: { w: number; h: number }): number | null {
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
const WALL_BACKED = new Set(['furniture:oven', 'furniture:stores', 'furniture:workbench', 'furniture:counter', 'furniture:cupboard', 'furniture:shelf', 'furniture:wine rack', 'furniture:keg', 'furniture:rack', 'furniture:tool rack', 'wall-rack']);

/**
 * pictureBox for a thing (`key`, as `furniture:oven`): seats drawn up to what they face, and a deep
 * picture of a thing against a wall moved out from it a little, so it doesn't cover the wall (the
 * oven's bricks on the stones).
 */
export function thingBox(key: string | undefined, sp: ArtSprite, w: number, h: number) {
  const b = pictureBox(sp, w, h);
  // A shop's counter in pieces: each as long as its squares, no gap between.
  if (key === 'furniture:counter' && w >= 1.5) b.x = -(b.w = w) / 2;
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

import { memo, useMemo } from 'react';
import type { Point } from '../../../shared/geometry.ts';
import type { Place } from '../../../shared/places.ts';
import type { RoomState, Token } from '../../../shared/protocol.ts';
import { inBuilding, type Feature } from '../../../shared/places.ts';
import { CELL, REGION, alwaysDark, fromB64, exploredBit, knownRoofs, lightsOf, litAtNight, roofedBuildings, seenRoofs, sightBlockers, sightOf, visibility, type Sight, type Unseen, type Viewer } from '../../../shared/vision.ts';

// Fog of war: what the viewers can't see now is darkened; what nobody has seen yet
// is dark. Light, darkvision, walls, closed doors and windows all count.

export type FogMode = 'mine' | 'party' | 'dm';

const pts = (poly: Point[]) => poly.map((p) => `${p.x},${p.y}`).join(' ');

/** The tokens whose eyes count for this screen. */
function viewersFor(state: RoomState, mode: FogMode, meId?: string): Token[] {
  const party = state.tokens.filter((t) => t.kind === 'player');
  if (mode !== 'mine') return party;
  const mine = party.filter((t) => t.ownerId === meId);
  return mine.length ? mine : party;
}

export function useSight(state: RoomState, mode: FogMode, meId?: string): { sight: Sight; viewers: Viewer[] } | null {
  const place = state.place;
  const on = !!place && state.settings.fog;
  const tokens = viewersFor(state, mode, meId);
  const viewers: Viewer[] = tokens.map((t) => ({ x: t.x, y: t.y, darkvision: state.darkvision?.[t.id] ?? 0, light: t.light ?? 0 }));
  const carried = state.tokens.filter((t) => t.kind !== 'player' && t.light);
  const key = JSON.stringify([viewers, carried.map((t) => [t.x, t.y, t.light]), state.doors, state.settings.time, state.settings.weather]);
  return useMemo(
    () => (on && place && viewers.length ? { sight: sightOf({ ...place, doors: state.doors }, viewers, state.settings.time, state.settings.weather, state.doors, carried), viewers } : null),
    [on, place, key], // eslint-disable-line react-hooks/exhaustive-deps
  );
}

/** For the DM: why the party can't see a creature (fog of war hides it from the players' screens). */
export function unseenText(why: Unseen) {
  if (why === 'wall') return "The party can't see it: a wall or closed door is in the way.";
  if (why === 'dark') return "The party can't see it: it's dark there. A torch, a fire or Darkvision would show it.";
  return "The party can't see it: it's too far away to make out (at night or in this weather).";
}

/** How many image pixels per explored cell: enough for a smooth, round edge when stretched. */
const SMOOTH = 4;

/**
 * Explored regions as small images: black where explored. Each is drawn bigger than its
 * cells and blurred (looking into the regions around it, so there are no seams), so the
 * edge of what the party has seen is soft instead of stepped in squares.
 */
function useExploredImages(explored: Record<string, string> | undefined) {
  return useMemo(() => {
    if (!explored || typeof document === 'undefined') return [];
    const decoded = new Map<string, Uint8Array>();
    for (const [key, data] of Object.entries(explored)) decoded.set(key, fromB64(data));
    const cellSet = (cx: number, cy: number) => {
      const bits = decoded.get(`${Math.floor(cx / REGION)},${Math.floor(cy / REGION)}`);
      const i = (((cy % REGION) + REGION) % REGION) * REGION + (((cx % REGION) + REGION) % REGION);
      return !!bits && exploredBit(bits, i);
    };
    const out: { x: number; y: number; href: string }[] = [];
    for (const key of decoded.keys()) {
      const [rx, ry] = key.split(',').map(Number);
      const alpha = smoothCells(rx * REGION, ry * REGION, cellSet);
      const size = REGION * SMOOTH;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      const img = ctx.createImageData(size, size);
      for (let i = 0; i < size * size; i++) img.data[i * 4 + 3] = alpha[i];
      ctx.putImageData(img, 0, 0);
      out.push({ x: rx * REGION * CELL, y: ry * REGION * CELL, href: canvas.toDataURL() });
    }
    return out;
  }, [explored]);
}

/**
 * One region's explored cells as a soft picture (SMOOTH pixels per cell, 0-255): the
 * cells are blown up, with two cells of the neighbours around them, then box-blurred
 * three times (close to a gentle Gaussian blur, about half a cell wide).
 */
function smoothCells(cx0: number, cy0: number, isSet: (cx: number, cy: number) => boolean): Uint8ClampedArray {
  const PAD = 2;
  const n = (REGION + PAD * 2) * SMOOTH;
  let a = new Float32Array(n * n);
  for (let cy = -PAD; cy < REGION + PAD; cy++)
    for (let cx = -PAD; cx < REGION + PAD; cx++) {
      if (!isSet(cx0 + cx, cy0 + cy)) continue;
      for (let y = 0; y < SMOOTH; y++) {
        const row = ((cy + PAD) * SMOOTH + y) * n;
        a.fill(1, row + (cx + PAD) * SMOOTH, row + (cx + PAD + 1) * SMOOTH);
      }
    }
  const R = 2;
  let b = new Float32Array(n * n);
  for (let pass = 0; pass < 3; pass++)
    for (const step of [1, n]) {
      // A running sum along each row (step 1) or column (step n).
      for (let line = 0; line < n; line++) {
        const start = step === 1 ? line * n : line;
        const at = (k: number) => a[start + Math.min(n - 1, Math.max(0, k)) * step];
        let sum = 0;
        for (let k = -R; k <= R; k++) sum += at(k);
        for (let k = 0; k < n; k++) {
          b[start + k * step] = sum / (2 * R + 1);
          sum += at(k + R + 1) - at(k - R);
        }
      }
      [a, b] = [b, a];
    }
  const size = REGION * SMOOTH;
  const out = new Uint8ClampedArray(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) out[y * size + x] = Math.round(a[(y + PAD * SMOOTH) * n + x + PAD * SMOOTH] * 255);
  return out;
}

type Building = Extract<Feature, { t: 'building' }>;

/** A building's outline, filled (black, for the fog's masks). */
function BuildingShape({ b, fill = '#000' }: { b: Building; fill?: string }) {
  if (!b.parts?.length) return <polygon points={pts(b.poly)} fill={fill} />;
  return (
    <>
      {b.parts.map((p, i) =>
        p.round ? (
          <circle key={i} cx={p.x} cy={p.y} r={p.w / 2 + 0.1} fill={fill} />
        ) : (
          <rect key={i} x={p.x - p.w / 2 - 0.1} y={p.y - p.h / 2 - 0.1} width={p.w + 0.2} height={p.h + 0.2} transform={`rotate(${(p.a * 180) / Math.PI} ${p.x} ${p.y})`} fill={fill} />
        ),
      )}
    </>
  );
}

/** Where it's dark (before lights and darkvision), as shapes. */
function darkShapes(place: Place, night: boolean) {
  if (alwaysDark(place)) return 'all';
  if (!night) return [];
  // (As darkness() in shared/vision.ts: inns, temples and keeps keep their lamps lit.)
  if (place.kind === 'building') {
    const main = place.features.find((f): f is Building => f.t === 'building');
    return main && litAtNight(main) ? [] : 'all';
  }
  return place.features.flatMap((f) => (f.t === 'building' && !f.ruined && f.parts?.length && !litAtNight(f) ? f.parts : []));
}

export const FogLayer = memo(function FogLayer({ state, mode, meId, sight }: { state: RoomState; mode: FogMode; meId?: string; sight: { sight: Sight; viewers: Viewer[] } | null }) {
  const place = state.place!;
  const images = useExploredImages(state.explored);
  const night = state.settings.time === 'night';
  const dark = useMemo(() => darkShapes(place, night), [place, night]);
  // Outdoors, roofs show where the ground right outside them is seen; buildings someone
  // from the party is in have their roof off (their inside is fogged like anywhere else).
  const partyAt = JSON.stringify(state.tokens.filter((t) => t.kind === 'player').map((t) => [t.x, t.y]));
  const { roofs, open } = useMemo(() => {
    const party = state.tokens.filter((t) => t.kind === 'player');
    const all = roofedBuildings(place);
    const isOpen = (b: Building) => party.some((t) => inBuilding(b, t));
    return { roofs: all.filter((b) => !isOpen(b)), open: all.filter(isOpen) };
  }, [place, partyAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const seen = useMemo(() => (sight ? seenRoofs(roofs, sight.sight, sight.viewers) : []), [roofs, sight]);
  const known = useMemo(() => knownRoofs(roofs, state.explored), [roofs, state.explored]);
  const lights = useMemo(() => {
    if (!sight) return [];
    const segs = sightBlockers({ ...place, doors: state.doors }, state.doors);
    return lightsOf(place, state.tokens)
      .filter((l) => sight.viewers.some((v) => Math.hypot(l.x - v.x, l.y - v.y) < 60 + l.r))
      .map((l) => ({ ...l, poly: visibility(l, segs, l.r) }));
  }, [place, state.doors, state.tokens, sight]);
  if (!sight) return null;
  const { w, h } = place.size;
  const box = { x: -10, y: -10, width: w + 20, height: h + 20 };
  const range = sight.sight.range;
  const dm = mode === 'dm';
  const id = `fog-${mode}`;

  // Black = can be seen now (used by the masks below).
  const visible = (
    <g id={`${id}-visible`}>
      {sight.viewers.map((v, i) => (
        <g key={i} clipPath={`url(#${id}-v${i})`}>
          {range === null ? <rect {...box} fill="#000" mask={`url(#${id}-ambient)`} /> : <circle cx={v.x} cy={v.y} r={range} fill="#000" mask={`url(#${id}-ambient)`} />}
          {/* Inside a building the weather and the moonlight don't limit sight (as in sightOf). */}
          {range !== null &&
            open
              .filter((b) => inBuilding(b, v))
              .map((b, j) => (
                <g key={`in${j}`} mask={`url(#${id}-ambient)`}>
                  <BuildingShape b={b} />
                </g>
              ))}
          {v.darkvision > 0 && <circle cx={v.x} cy={v.y} r={v.darkvision / 5} fill="#000" />}
          <circle cx={v.x} cy={v.y} r={1.5} fill="#000" />
          {lights.map((l, j) => (
            <circle key={j} cx={l.x} cy={l.y} r={l.r} fill="#000" clipPath={`url(#${id}-l${j})`} />
          ))}
        </g>
      ))}
      {seen.map((b, i) => (
        <BuildingShape key={b.id ?? i} b={b} />
      ))}
    </g>
  );

  return (
    <g className={`fog ${dm ? 'fog-dm' : ''} ${range !== null ? 'fog-outside' : ''}`} pointerEvents="none" data-testid="fog">
      <defs>
        {sight.sight.polys.map((poly, i) => (
          <clipPath key={i} id={`${id}-v${i}`}>
            <polygon points={pts(poly)} />
          </clipPath>
        ))}
        {lights.map((l, j) => (
          <clipPath key={j} id={`${id}-l${j}`}>
            <polygon points={pts(l.poly)} />
          </clipPath>
        ))}
        <mask id={`${id}-ambient`} maskUnits="userSpaceOnUse" {...box}>
          {dark !== 'all' && <rect {...box} fill="#fff" />}
          {dark !== 'all' &&
            dark.map((p, i) =>
              p.round ? (
                <circle key={i} cx={p.x} cy={p.y} r={p.w / 2} fill="#000" />
              ) : (
                <rect key={i} x={p.x - p.w / 2} y={p.y - p.h / 2} width={p.w} height={p.h} transform={`rotate(${(p.a * 180) / Math.PI} ${p.x} ${p.y})`} fill="#000" />
              ),
            )}
        </mask>
        {visible}
        <mask id={`${id}-now`} maskUnits="userSpaceOnUse" {...box}>
          <rect {...box} fill="#fff" />
          <use href={`#${id}-visible`} />
        </mask>
        <mask id={`${id}-unexplored`} maskUnits="userSpaceOnUse" {...box}>
          <rect {...box} fill="#fff" />
          {/* Outdoors, the land as far as one can see is known (only dimmed where it's
              hidden now, e.g. behind a house), except inside buildings the party is in. */}
          {range !== null && sight.viewers.map((v, i) => <circle key={i} cx={v.x} cy={v.y} r={range} fill="#000" />)}
          {range !== null && open.map((b, i) => <BuildingShape key={b.id ?? i} b={b} fill="#fff" />)}
          {known.map((b, i) => (
            <BuildingShape key={b.id ?? i} b={b} />
          ))}
          {images.map((im) => (
            <image key={`${im.x},${im.y}`} href={im.href} x={im.x} y={im.y} width={REGION * CELL} height={REGION * CELL} preserveAspectRatio="none" />
          ))}
          <use href={`#${id}-visible`} />
        </mask>
      </defs>
      <rect {...box} className="fog-unexplored" mask={`url(#${id}-unexplored)`} />
      <rect {...box} className="fog-remembered" mask={`url(#${id}-now)`} />
      {night && <rect {...box} className="fog-night" />}
    </g>
  );
});

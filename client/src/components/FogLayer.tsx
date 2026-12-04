import { memo, useMemo } from 'react';
import type { Point } from '../../../shared/geometry.ts';
import type { Place } from '../../../shared/places.ts';
import type { RoomState, Token } from '../../../shared/protocol.ts';
import { CELL, REGION, alwaysDark, fromB64, exploredBit, lightsOf, sightBlockers, sightOf, visibility, type Sight, type Viewer } from '../../../shared/vision.ts';

// Fog of war: what the viewers can't see now is darkened; what nobody has seen yet
// is dark. Light, darkvision, walls, closed doors and windows all count.

export type FogMode = 'mine' | 'party' | 'dm';

const pts = (poly: Point[]) => poly.map((p) => `${p.x},${p.y}`).join(' ');

/** The tokens whose eyes count for this screen. */
export function viewersFor(state: RoomState, mode: FogMode, meId?: string): Token[] {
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

/** Explored regions as small images: black where explored (smoothed when scaled up, for soft edges). */
function useExploredImages(explored: Record<string, string> | undefined) {
  return useMemo(() => {
    if (!explored || typeof document === 'undefined') return [];
    const out: { x: number; y: number; href: string }[] = [];
    for (const [key, data] of Object.entries(explored)) {
      const [rx, ry] = key.split(',').map(Number);
      const bits = fromB64(data);
      const canvas = document.createElement('canvas');
      canvas.width = REGION;
      canvas.height = REGION;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      const img = ctx.createImageData(REGION, REGION);
      for (let i = 0; i < REGION * REGION; i++) if (exploredBit(bits, i)) img.data[i * 4 + 3] = 255;
      ctx.putImageData(img, 0, 0);
      out.push({ x: rx * REGION * CELL, y: ry * REGION * CELL, href: canvas.toDataURL() });
    }
    return out;
  }, [explored]);
}

/** Where it's dark (before lights and darkvision), as shapes. */
function darkShapes(place: Place, night: boolean) {
  if (alwaysDark(place) || (night && place.kind === 'building')) return 'all';
  if (!night) return [];
  return place.features.flatMap((f) => (f.t === 'building' && !f.ruined && f.parts?.length ? f.parts : []));
}

export const FogLayer = memo(function FogLayer({ state, mode, meId, sight }: { state: RoomState; mode: FogMode; meId?: string; sight: { sight: Sight; viewers: Viewer[] } | null }) {
  const place = state.place!;
  const images = useExploredImages(state.explored);
  const night = state.settings.time === 'night';
  const dark = useMemo(() => darkShapes(place, night), [place, night]);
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
          {v.darkvision > 0 && <circle cx={v.x} cy={v.y} r={v.darkvision / 5} fill="#000" />}
          <circle cx={v.x} cy={v.y} r={1.5} fill="#000" />
          {lights.map((l, j) => (
            <circle key={j} cx={l.x} cy={l.y} r={l.r} fill="#000" clipPath={`url(#${id}-l${j})`} />
          ))}
        </g>
      ))}
    </g>
  );

  return (
    <g className={`fog ${dm ? 'fog-dm' : ''}`} pointerEvents="none" data-testid="fog">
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

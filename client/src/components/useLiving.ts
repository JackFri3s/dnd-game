// The map hands the place over to be lived in (board/living/): with the art, unless this device
// asked for a still map (its switch, or less motion) or can't keep up.

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import type { Point } from '../../../shared/geometry.ts';
import type { Place } from '../../../shared/places.ts';
import { partOutline } from '../../../shared/shapes.ts';
import { exploredIn } from '../../../shared/vision.ts';
import type { LoadedArt } from '../art.ts';
import type { MapEngine } from '../board/engine.ts';
import { lightFor, type Hour } from '../board/light.ts';
import { planWalks } from '../board/living/plan.ts';
import { walksBetween, type Walk } from '../board/living/walks.ts';
import type { Settings } from '../settings.ts';
import type { useSight } from './FogLayer.tsx';

const stillness = typeof window === 'undefined' ? null : window.matchMedia?.('(prefers-reduced-motion: reduce)');
const onLessMotion = (fn: () => void) => {
  stillness?.addEventListener('change', fn);
  return () => stillness?.removeEventListener('change', fn);
};
/** A phone: less of everything on the map. */
export const smallScreen = typeof window !== 'undefined' && Math.min(window.screen.width, window.screen.height) < 600;

/** Keeps the map's place alive. Whether it is, so the still things it moves are left out. */
export function useLiving(o: {
  engine: RefObject<MapEngine | null>;
  /** Changes when the engine has arrived. */
  ready: unknown;
  settings: Settings;
  art: LoadedArt | null;
  place: Place | null | undefined;
  hour: Hour;
  openRoofs: string;
  weather: string;
  sight: ReturnType<typeof useSight>;
  explored: Record<string, string> | undefined;
  /** Who stepped out of the scenery (useDrawn). */
  gone: string;
  /** Where the party stands: villagers walk round them. */
  party: Point[];
  fight: boolean;
  /** The DM's map: nothing is hidden. */
  all: boolean;
}): boolean {
  const { engine, settings, art, place, hour, openRoofs, weather, sight, explored, gone, party, fight, all } = o;
  const lessMotion = useSyncExternalStore(onLessMotion, () => !!stillness?.matches);
  const [tooSlow, setTooSlow] = useState(false);
  // (the map as it was last, to see who has moved on since: once for each new map)
  const last = useRef<{ place: Place; walks: Walk[] } | null>(null);
  if (place && last.current?.place !== place) {
    const before = last.current?.place;
    last.current = { place, walks: before && before.id === place.id ? walksBetween(before, place, new Set(gone.split(';')), last.current?.walks) : [] };
  }
  const living = settings.living === 'on' && !lessMotion && !tooSlow && !!art && Object.keys(art.tex).length > 0 && (place?.kind === 'village' || place?.kind === 'wild' || place?.kind === 'building');
  useEffect(() => {
    if (engine.current) engine.current.onQuit = () => setTooSlow(true);
  }, [engine, o.ready]);
  useLayoutEffect(() => {
    const e = engine.current;
    if (!e) return;
    if (!living || !place || !art) return e.live(null);
    const known = sight && explored ? exploredIn(explored) : null;
    const lifted = openRoofs.split(',');
    planWalks(place, last.current?.walks ?? [], party);
    e.live({
      place,
      art,
      hour,
      light: lightFor(place, hour, [], openRoofs),
      rain: weather === 'rain' && place.kind !== 'building',
      lifted,
      open: place.features.flatMap((f) => (f.t === 'building' && f.id && lifted.includes(f.id) ? (f.parts?.length ? f.parts.map(partOutline) : [f.poly]) : [])),
      sees: !sight || all ? null : (p, now) => (!now && !!known?.(p)) || sight.sight.sees(p),
      explored,
      gone,
      walks: last.current?.walks ?? [],
      fight,
      party,
      small: smallScreen,
      calm: settings.effects === 'calm',
    });
  }, [o.ready, living, place, art, hour, openRoofs, weather, sight, explored, gone, fight, all, settings.effects]); // eslint-disable-line react-hooks/exhaustive-deps
  return living;
}

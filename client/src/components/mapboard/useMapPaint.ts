// What is painted into the map's canvas when the game changes: the hour's shadows, the tiles of
// the map that never moves, the fog of war and the light.

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { MapEngine } from '../../board/engine.ts';
import { exploredPictures, paintFog, type FogColours, type FogPicture } from '../../board/fog.ts';
import { gradeOf, hourOf, lightFor } from '../../board/light.ts';
import type { Baked } from '../../board/shadows.ts';
import type { SvgWalker } from '../../board/walk.ts';
import type { LoadedArt } from '../../art.ts';
import type { RoomState } from '../../../../shared/protocol.ts';
import { alwaysDark } from '../../../../shared/vision.ts';
import { mapSeen, type useSight } from '../FogLayer.tsx';
import type { useLiving } from '../useLiving.ts';
import { shadowsOf } from './helpers.ts';
import type { Props } from './types.ts';

export function useMapPaint({
  engineRef,
  engineState,
  sourceRef,
  boxRef,
  walker,
  fogPicture,
  state,
  seen,
  place,
  gone,
  hour,
  art,
  openRoofs,
  roofs,
  showLocks,
  gridOn,
  tex,
  styleTick,
  living,
  fog,
  fogLook,
  sight,
}: Pick<Props, 'state' | 'showLocks' | 'fog'> & {
  engineRef: RefObject<MapEngine | null>;
  engineState: string;
  sourceRef: RefObject<SVGSVGElement | null>;
  boxRef: RefObject<HTMLDivElement | null>;
  walker: SvgWalker;
  fogPicture: RefObject<FogPicture | null>;
  seen: RoomState;
  place: RoomState['place'];
  gone: string;
  hour: ReturnType<typeof hourOf>;
  art: LoadedArt | null;
  openRoofs: string;
  roofs: NonNullable<Props['roofs']>;
  gridOn: boolean;
  tex: boolean;
  styleTick: number;
  living: ReturnType<typeof useLiving>;
  fogLook: string;
  sight: ReturnType<typeof useSight>;
}) {
  const fogDoors = useRef(state.doors);
  // ---- the shadows of the hour: one picture per map and time of day, in the tiles ----
  const [sun, setSun] = useState<{ place: unknown; hour: ReturnType<typeof hourOf>; url: Baked | null } | null>(null);
  useEffect(() => {
    if (!place) return;
    let stale = false;
    void shadowsOf(place, hour, art).then((url) => !stale && setSun({ place, hour, url }));
    return () => {
      stale = true;
    };
  }, [place, hour.name, art]); // eslint-disable-line react-hooks/exhaustive-deps
  // (the last hour's shadows stay until the new ones are made, so the tiles are painted once;
  // the roofs' light changes with them)
  const sunUrl = sun && sun.place === place ? sun.url : null;
  const sunHour = sun && sun.place === place ? sun.hour : hour;

  // (villagers wait with setting off until the map is painted with them)
  const shaded = !place || (sun?.place === place && sun.hour === hour);
  useLayoutEffect(() => {
    if (engineRef.current) engineRef.current.shaded = shaded;
  }, [engineRef, engineState, shaded]);

  // ---- the map that never moves: read from its drawing, painted into tiles ----
  const lastScene = useRef('');
  useLayoutEffect(() => {
    const e = engineRef.current;
    const svg = sourceRef.current;
    if (!e || !svg) return;
    // (lighter pictures in the place of too heavy ones: as another map, so the heavy ones are let go)
    const sceneKey = `${place?.id ?? ''}:${place?.seed ?? ''}:${styleTick}:${art?.swaps ?? 0}`;
    const another = sceneKey !== lastScene.current;
    if (another) walker.anew();
    const walked = walker.walk(svg);
    // The hour's colour grade over the map's tiles (the art has the midday one already).
    const grade = place ? gradeOf(place, sunHour) : null;
    if (grade) walked.ops.push({ k: 'grade', w: Math.ceil(state.board.w), h: Math.ceil(state.board.h), ...grade });
    if (gridOn) {
      // The squares: faint lines over everything, hidden when zoomed far out (and on textured maps
      // fainter the further out, as the art carries the picture).
      const look = e.css.get('path.grid-line', tex);
      const c = look.stroke ?? { color: 0x808080, alpha: 0.15 };
      walked.ops.push({ k: 'grid', w: Math.floor(state.board.w), h: Math.floor(state.board.h), colour: `#${c.color.toString(16).padStart(6, '0')}`, alpha: c.alpha * look.opacity, px: e.resolution, minPx: 10 * e.resolution, fade: tex ? 0.35 : undefined });
    }
    e.tiles.setScene(walked, another);
    lastScene.current = sceneKey;
  }, [engineState, place, gone, state.board, state.doors, art, openRoofs, roofs, showLocks, gridOn, styleTick, sunUrl, hour.name, living]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- the fog of war: one picture, painted again when what is seen changes ----
  // (of the creatures, the fog only cares where the party is and the lights carried: a monster
  // walking in the dark doesn't paint it again)
  const fogTokens = JSON.stringify(seen.tokens.filter((t) => t.kind === 'player' || t.light).map((t) => [t.kind === 'player', t.x, t.y, t.light ?? 0, t.up ?? 0]));
  useLayoutEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    const place = seen.place;
    // ("The whole map, but no creatures": no veil; the creatures nobody sees are left out)
    if (!place || !fog || !sight || fogLook === 'open') {
      fogPicture.current = null;
      e.overlay.setFog(null);
      e.request();
      return;
    }
    // "The lay of the land": outdoors the unseen land stays readable; inside and underground the unknown is dark.
    const land = place.kind !== 'building' && !alwaysDark(place);
    const cls = `g.fog${fog === 'dm' ? '.fog-dm' : ''}${land ? '.fog-land' : ''}`;
    const read = (c: string) => {
      const l = e.css.get(`${cls}>rect.${c}`);
      const f = l.fill ?? { color: 0, alpha: 0 };
      return { css: `#${f.color.toString(16).padStart(6, '0')}`, alpha: f.alpha * l.opacity };
    };
    const u = read('fog-unexplored');
    const r = read('fog-remembered');
    const n = read('fog-night');
    // (outdoors the night's blue comes with the light of the hour)
    const colours: FogColours = { unexplored: u.css, unexploredAlpha: u.alpha, remembered: r.css, rememberedAlpha: r.alpha, night: n.css, nightAlpha: land ? 0 : n.alpha };
    // (in tasks of their own, after the sight was worked out: none holds the screen up for long;
    // after a door the door itself comes first, painted meanwhile by the tiles' worker)
    const door = fogDoors.current !== seen.doors;
    fogDoors.current = seen.doors;
    let timer = setTimeout(() => {
      const explored = exploredPictures(seen.explored, mapSeen(place), seen.doors);
      timer = setTimeout(() => {
        const pic = paintFog(fogPicture.current, seen, sight, explored, colours);
        if (pic === fogPicture.current) return;
        fogPicture.current = pic;
        // (counted on the page, for checks that the fog isn't painted again for nothing)
        if (boxRef.current) boxRef.current.dataset.fogPaints = String(Number(boxRef.current.dataset.fogPaints ?? 0) + 1);
        e.overlay.setFog(pic);
        e.request();
      });
    }, door ? 80 : 0);
    return () => clearTimeout(timer);
  }, [engineState, seen.place, fog, fogLook, sight, seen.explored, fogTokens, seen.doors, seen.settings.time, styleTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- the light of the hour: a tint over the map, glowing fires and windows ----
  const carriedLights = JSON.stringify(state.tokens.filter((t) => t.light).map((t) => [t.x, t.y, t.light]));
  useLayoutEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    const carried = JSON.parse(carriedLights) as [number, number, number][];
    const spec = place ? lightFor(place, hourOf(state.settings.time, state.settings.daylight), carried.map(([x, y, light]) => ({ x, y, light })), openRoofs) : null;
    e.overlay.setLight(spec);
    // (the textured map's darkened screen edges, as on the approved test scene)
    e.setVignette(tex ? (spec?.vignette ?? null) : null);
    e.request();
  }, [engineState, place, state.settings.time, state.settings.daylight, carriedLights, tex, openRoofs]); // eslint-disable-line react-hooks/exhaustive-deps

  return { sunUrl, sunHour };
}

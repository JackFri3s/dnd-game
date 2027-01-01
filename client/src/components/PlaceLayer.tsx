import { memo, useMemo, type ReactNode } from 'react';
import { doorState, inBuilding, type Door, type DoorState, type Entrance, type Feature, type Place } from '../../../shared/places.ts';
import { drawPlace, outerDoors, roofedOver, type Item, type Layer, type Spot } from '../map/art.ts';
import { roofSun } from '../map/roofs.ts';
import { rampartSun } from '../map/rampart.ts';
import { castOf, climateOf, coatAt, dressTexture, litCoat, type Climate } from '../map/climate.ts';
import type { Coat, CoatRef } from '../board/coat.ts';
import { flatShade } from '../board/relief.ts';
import type { Baked } from '../board/shadows.ts';
import { HOURS, sunOf, type Hour } from '../board/light.ts';
import { RUG_COLORS } from '../../../shared/furnish.ts';
import { groundOf, type Ground, type Pic } from '../map/textured.ts';
import { furnitureKey, hashKey, placeSalt } from '../../../shared/art.ts';
import { hasArt, spriteFor, thingBox, useArt, type LoadedArt } from '../art.ts';
import { COUNTER_FADE, settle, type Box, type Gaps } from '../map/settle.ts';
import { DRAWN_AS, HEAP_OF, ROWS, bitsOf, drawnAt, fallenChair, pictureOf, squaresOf, sizeOf } from '../map/clutter.ts';
import { Sprite } from './ArtSprites.tsx';
import type { IconName } from './Icon.tsx';

export const ENTRANCE_ICON: Record<Entrance['kind'], IconName> = { building: 'house', cave: 'up', deeper: 'down', up: 'up', exit: 'undo' };
const deg = (a: number) => (a * 180) / Math.PI;
/**
 * The ground's textured layers (map/textured.ts): each a texture shown through its own mask
 * picture. Cobbles: the stones, re-laid patches (turned and shifted), earth washed over them, in
 * the joints and in the gaps of missing stones, and their shade.
 */
type GroundPattern = { key: string; coat?: CoatRef; deg: number; ox: number; oy: number };
const GROUND_TEX = ['ground:grass', 'ground:grass2', 'ground:wild', 'ground:worn', 'ground:dirt', 'ground:cobble', 'ground:cobble2', 'ground:water'];
/** Every mask picture the ground uses, with an id each. */
function groundMasks(g: Ground, id: string): [string, Pic][] {
  const out: [string, Pic][] = [];
  if (g.grass2) out.push([`grass2-${id}`, g.grass2]);
  if (g.wild) out.push([`wild-${id}`, g.wild]);
  if (g.worn) out.push([`worn-${id}`, g.worn]);
  if (g.dirt) out.push([`dirt-${id}`, g.dirt]);
  if (g.stream) out.push([`water-${id}`, g.stream.water], [`shallow-${id}`, g.stream.shallow], [`bank-${id}`, g.stream.bank]);
  g.cobbles.forEach((c, k) => {
    out.push([`cob-${k}-${id}`, c.base], [`cgrass-${k}-${id}`, c.grass], [`grime-${k}-${id}`, c.grime], [`joints-${k}-${id}`, c.joints]);
    c.laid.forEach((l, j) => out.push([`laid-${k}-${j}-${id}`, l.mask]));
  });
  return out;
}

/**
 * The drawn map of a place: a painted village, or an inked interior, cave or dungeon.
 * See map/art.ts for how it's worked out, and `.v-*` / `.i-*` in styles/map-*.css for colours.
 */
/**
 * The part of the map a screen has painted (map units, snapped outwards to whole cells so it
 * only changes now and then), and whether it is zoomed so far out that small things vanish.
 */
export interface PlaceView {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  far: boolean;
}
export const PlaceLayer = memo(function PlaceLayer({
  place,
  openRoofs = '',
  seeThrough,
  view,
  sun,
  hour,
  gone = '',
  living = false,
}: {
  place: Place;
  openRoofs?: string;
  seeThrough?: boolean;
  /** The shadows of the hour as pictures (board/shadows.ts); without them, the drawn shadows. */
  sun?: Baked | null;
  /** The hour (board/light.ts): the light on the roofs (with textures) and the chimneys' smoke. */
  hour?: Hour;
  /** With the textures on: only the pictures in this part are drawn (see placeView). */
  view?: PlaceView;
  /** People in the scenery who became tokens since this place was drawn ("x,y;x,y"): left out. */
  gone?: string;
  /** The place is alive (board/living/): its smoke and chickens move, so they aren't in the picture. */
  living?: boolean;
}) {
  const drawing = useMemo(() => drawPlace(place), [place]);
  const open = useMemo(() => new Set(openRoofs.split(',')), [openRoofs]);
  const { w, h } = place.size;
  const climate = climateOf(place);
  // (things on a square or in a yard carry its id too: only the ones in a house are indoors)
  const houses = useMemo(() => new Set(place.features.flatMap((f) => (f.t === 'building' && f.id ? [f.id] : []))), [place]);
  // With the art: pictures instead of the drawn shapes they replace, in the same place in the
  // drawing order (the first of a group's layers). Without it, exactly the drawn map.
  const art = useArt();
  // With its textures too: the whole map is textured (the layers marked 'tex' instead of 'plain').
  const tex = art && Object.keys(art.tex).length ? art : null;
  // (caves and dungeons draw their camps their own way)
  const under = place.kind === 'cave' || place.kind === 'dungeon';
  const ground = useMemo(() => (tex ? groundOf(place) : null), [tex, place]);
  const pictured = useMemo(() => {
    const groups = new Map<string, Spot[]>();
    if (!art) return groups;
    for (const spot of [...drawing.spots, ...(ground?.decor ?? [])]) {
      if (!hasArt(art, spot.keys)) continue;
      if (!groups.has(spot.group)) groups.set(spot.group, []);
      groups.get(spot.group)!.push(spot);
    }
    return groups;
  }, [art, drawing, ground]);
  // Each texture once per direction it's laid in (a pattern each), defined before use.
  const patterns = useMemo(() => {
    const used = new Map<string, GroundPattern>();
    if (!tex) return used;
    const look = (l: Layer) => {
      const key = texKey(tex, l.tex);
      if (!key || l.when === 'plain') return;
      const d = texDeg(key, l.rot);
      const [ox, oy] = l.org ?? [0, 0];
      used.set(patternId(key, d, ox, oy, l.coat), { key, coat: l.coat, deg: d, ox, oy });
    };
    drawing.layers.forEach(look);
    drawing.roofs?.forEach((r) => r.layers.forEach(look));
    const want = (key: string, deg = 0, ox = 0, oy = 0) => {
      const [as, coat] = dressTexture(climate, key);
      const k = texKey(tex, as);
      if (k) used.set(patternId(k, deg, ox, oy, coat), { key: k, coat, deg, ox, oy });
    };
    if (ground) {
      GROUND_TEX.forEach((k) => want(k));
      for (const c of ground.cobbles) for (const l of c.laid) want(l.tex, l.deg, l.ox, l.oy);
    }
    return used;
  }, [tex, drawing, ground, climate]);
  // With the textures (thousands of pictures on a big map): only the pictures where this screen
  // looks, no plants when zoomed far out, and no furniture under a roof that is on. The drawn
  // map without the art keeps everything.
  const cull = tex && view ? view : null;
  const viewKey = cull ? `${cull.x0},${cull.y0},${cull.x1},${cull.y1},${cull.far}` : '';
  const inView = (x: number, y: number, r: number) => !cull || (x + r >= cull.x0 && x - r <= cull.x1 && y + r >= cull.y0 && y - r <= cull.y1);
  const visible = useMemo(() => {
    const out = new Map<string, Spot[]>();
    for (const [group, spots] of pictured) {
      if (cull?.far && (group === 'decor' || group === 'rampart-foot-weeds')) out.set(group, []);
      else out.set(group, cull ? spots.filter((s) => inView(s.x, s.y, Math.max(s.w, s.h))) : spots);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pictured, viewKey]);
  const covered = useMemo(() => {
    if (!cull || seeThrough) return null;
    return roofedOver(place, drawing, open);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place, drawing, open, seeThrough, !!cull]);
  const inSight = useMemo(
    () =>
      !cull
        ? drawing.items
        : drawing.items.filter((it) => {
            if (it.k !== 'furniture' && it.k !== 'rug') return true;
            const f = it.f;
            if (!inView(f.x, f.y, Math.max(f.w, f.h))) return false;
            return !covered?.some((b) => inBuilding(b, f));
          }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [drawing, viewKey, covered],
  );
  const items = useMemo(() => {
    const away = new Set(gone ? gone.split(';') : []);
    // (what the living layer draws: only those the art has a picture for, else they'd be gone)
    const moves = (f: Extract<Item, { k: 'furniture' }>['f']) => (f.kind === 'chicken' || f.kind === 'cat' || f.kind === 'townsfolk') && !!art && spriteFor(art, [pictureOf(f).key], 0, '') !== null;
    return away.size || living ? inSight.filter((it) => !(it.k === 'furniture' && ((living && moves(it.f)) || (it.f.kind === 'townsfolk' && away.has(`${it.f.x},${it.f.y}`))))) : inSight;
  }, [inSight, gone, living, art]);
  // (each thing keeps its key when another is left out, so the others aren't drawn and read again)
  const places = useMemo(() => new Map(drawing.items.map((it, i) => [it, i])), [drawing]);
  const sunHour = hour ?? HOURS.midday;
  const toSun = useMemo(() => sunOf(sunHour), [sunHour]);
  // (the light of the hour on the roofs: with textures only)
  const roofLight = useMemo(() => (tex && (place.kind === 'village' || climate) ? roofSun(place, toSun, castOf(sunHour.shadow, climate)) : new Map<string, Layer[]>()), [tex, place, sunHour, toSun, climate]);
  const shown = new Set<string>();
  const maskId = `dirt-${place.id}-${place.seed}`;
  const layer = (l: Layer, i: number) => {
    if (l.when === (tex ? 'plain' : 'tex')) return null;
    if (l.slot === 'sun') {
      if (sun?.ground) return <image key={i} className="v-sun" href={sun.ground} x={0} y={0} width={w} height={h} preserveAspectRatio="none" />;
      if (tex && climate)
        return (
          <g key={i} className="v-sun">
            <rect x={0} y={0} width={w} height={h} fill={flatShade(climate)} />
          </g>
        );
      return tex ? null : <path key={i} d={l.d} className={l.className} />;
    }
    if (l.slot === 'inshade') return sun?.inside ? <image key={i} className="v-sun" href={sun.inside} x={0} y={0} width={w} height={h} preserveAspectRatio="none" /> : null;
    if (l.slot === 'wallsun') return art && l.art && pictured.has(l.art) ? rampartSun(visible.get(l.art)!, toSun).map((q, j) => <path key={`${i}-${j}`} d={q.d} className={q.className} />) : null;
    if (l.slot === 'smoke') {
      if (living || !art || !l.art || !pictured.has(l.art)) return null;
      return <SpotPictures key={i} art={art} seed={place.seed} spots={visible.get(l.art)!} opacity={sunHour.name === 'night' ? 0.25 : 0.38} />;
    }
    if (l.slot) {
      if (ground && tex && (l.slot === 'grass2' || l.slot === 'wild' || l.slot === 'worn' || l.slot === 'dirt')) {
        const pic = ground[l.slot];
        const fill = groundFill(tex, climate, `ground:${l.slot}`);
        if (!pic || !fill) return null;
        return <rect key={i} className={`t-${l.slot}`} x={pic.x} y={pic.y} width={pic.w} height={pic.h} fill={fill} mask={`url(#${l.slot}-${maskId})`} />;
      }
      if (ground && tex && l.slot === 'cobbles') return <CobbleLayers key={i} climate={climate} ground={ground} tex={tex} maskId={maskId} />;
      if (ground?.stream && tex && l.slot === 'water') return <StreamLayers key={i} climate={climate} ground={ground} tex={tex} maskId={maskId} />;
      if (l.slot === 'shade' && ground?.shade) return <image key={i} className="t-shade" href={ground.shade} x={0} y={0} width={w} height={h} preserveAspectRatio="none" />;
      if (l.slot === 'decor' && art && pictured.has('decor')) return <SpotPictures key={i} art={art} seed={place.seed} spots={visible.get('decor')!} climate={climate} sun={toSun} />;
      return null;
    }
    if (art && l.art && pictured.has(l.art)) {
      if (shown.has(l.art)) return null;
      shown.add(l.art);
      return <SpotPictures key={i} art={art} seed={place.seed} spots={visible.get(l.art)!} climate={l.className.startsWith('i-') ? null : climate} sun={toSun} />;
    }
    if (l.image) return <image key={i} className={l.className} {...(l.image.href.startsWith('roofsnow:') ? { 'data-src': l.image.href } : { href: l.image.href })} x={l.image.x} y={l.image.y} width={l.image.w} height={l.image.h} preserveAspectRatio="none" />;
    if (!l.d) return null;
    const key = tex ? texKey(tex, l.tex) : null;
    const [ox, oy] = l.org ?? [0, 0];
    const paint = key ? `url(#${patternId(key, texDeg(key, l.rot), ox, oy, l.coat)})` : null;
    const style = paint ? (l.width ? { stroke: paint } : { fill: paint }) : l.fill ? { fill: l.fill } : undefined;
    // (a tone laid over the floors is multiplied: the map's painter blends groups, not paths)
    if (l.className.startsWith('i-floor-tone'))
      return (
        <g key={i} className="i-tone">
          <path d={l.d} className={l.className} />
        </g>
      );
    return <path key={i} d={l.d} className={l.className} style={style} strokeWidth={l.width} />;
  };
  return (
    <g className={`place place-${place.kind} ${place.context?.underground ? `u-${place.context.underground}` : ''} ${tex ? 'tex' : ''} biome-${place.context?.biome ?? 'woodland'}`} pointerEvents="none">
      <defs>
        <clipPath id="place-clip">
          <rect x={0} y={0} width={w} height={h} />
        </clipPath>
        <FloorPatterns />
        {tex &&
          [...patterns].map(([id, p]) => {
            const t = tex.tex[p.key];
            return (
              <pattern key={id} id={id} patternUnits="userSpaceOnUse" width={t.w} height={t.h} patternTransform={p.deg || p.ox || p.oy ? `translate(${p.ox} ${p.oy}) rotate(${p.deg})` : undefined}>
                <image href={t.url} width={t.w} height={t.h} preserveAspectRatio="none" data-coat={p.coat} />
              </pattern>
            );
          })}
        {ground &&
          tex &&
          groundMasks(ground, maskId).map(([id, m]) => (
            <mask key={id} id={id} maskUnits="userSpaceOnUse" x={m.x} y={m.y} width={m.w} height={m.h}>
              <image href={m.href} x={m.x} y={m.y} width={m.w} height={m.h} preserveAspectRatio="none" />
            </mask>
          ))}
      </defs>
      <g clipPath="url(#place-clip)">
        {place.kind !== 'village' && place.kind !== 'wild' && place.kind !== 'blank' && <rect className={place.kind === 'cave' || place.kind === 'dungeon' ? 'i-void' : 'i-paper'} x={0} y={0} width={w} height={h} />}
        {drawing.layers.map(layer)}
        {drawing.shading && !tex && <image href={drawing.shading} x={0} y={0} width={w} height={h} preserveAspectRatio="none" className="v-shading" />}
        {items.map((item) => (
          <ItemView key={places.get(item)} item={item} art={art} seed={place.seed} under={under} climate={item.k !== 'stall' && item.f.bid && houses.has(item.f.bid) ? null : climate} />
        ))}
        {/* The tall things' shadows falling on the low things standing in them (stalls, carts). */}
        {sun?.over && <image className="v-sun" href={sun.over} x={0} y={0} width={w} height={h} preserveAspectRatio="none" />}
        {/* Roofs: lifted where someone is inside; the DM sees through them. */}
        {drawing.roofs?.map((r) =>
          (r.inside ? !open.has(r.id) && !seeThrough : open.has(r.id)) ? null : (
            <g key={r.id} className={`roof ${seeThrough ? 'see-through' : ''}`} data-roof={r.id}>
              {r.layers.map((l, i) => (l.slot === 'roofsun' ? (roofLight.get(r.id) ?? []).map((q, j) => layer(q, i * 100 + j)) : layer(l, i)))}
            </g>
          ),
        )}
      </g>
    </g>
  );
});

/** A texture's turn in whole degrees (patterns are shared by everything laid the same way). */
// A texture's turn, in whole degrees: wall bands exactly (their courses must run along the wall),
// floors, roofs and fields to 3 degrees (no one sees 1.5 degrees, and buildings at free angles
// would otherwise each need their own patterns).
const texDeg = (key: string, rot?: number) => {
  // (fences and low walls wander: a pattern per few degrees is plenty for their wood and stone)
  const step = key === 'wall:fence' || key === 'wall:low' ? 4 : key.startsWith('wall:') ? 1 : 3;
  return (((Math.round(deg(rot ?? 0) / step) * step) % 360) + 360) % 360;
};
/** The texture a layer uses: its own, or for the newer roof coverings the older roof, if the art has only that. */
const texKey = (tex: LoadedArt, key: string | undefined): string | null => {
  if (!key) return null;
  if (tex.tex[key]) return key;
  const alt = key.startsWith('roof:tile') ? 'roof:wood' : key === 'wall:frame' ? 'wall:stone' : key === 'wall:beam' ? 'wall:wood' : key === 'floor:wood2' || key === 'floor:wood3' ? 'floor:wood' : null;
  return alt && tex.tex[alt] ? alt : null;
};
const patternId = (key: string, d: number, ox = 0, oy = 0, coat?: CoatRef) => `tx-${key.replace(/[^a-z0-9]/g, '-')}${coat ? `-${coat.replace('~', '_')}` : ''}-${d}${ox || oy ? `-${Math.round(ox * 100)}-${Math.round(oy * 100)}` : ''}`;

/** The fill of a piece of ground, as it is in the place's climate (null: the art has no such picture). */
const groundFill = (tex: LoadedArt, climate: Climate, name: string, deg = 0, ox = 0, oy = 0) => {
  const [as, coat] = dressTexture(climate, name);
  const key = texKey(tex, as);
  return key ? `url(#${patternId(key, deg, ox, oy, coat)})` : null;
};

/**
 * A square's cobbles (map/textured.ts): the stones through their mask, re-laid patches, grass in
 * the joints near the edge, earth washed over them, earth in the joints (lighten), their shade
 * (multiplied), missing stones.
 */
function CobbleLayers({ climate, ground, tex, maskId }: { climate: Climate; ground: Ground; tex: LoadedArt; maskId: string }) {
  const cobble = groundFill(tex, climate, 'ground:cobble');
  const dirt = groundFill(tex, climate, 'ground:dirt');
  const grass = groundFill(tex, climate, 'ground:grass');
  if (!cobble) return null;
  return (
    <>
      {ground.cobbles.map((c, k) => {
        const box = { x: c.base.x, y: c.base.y, width: c.base.w, height: c.base.h };
        return (
          <g key={k} className="t-cobbles">
            <rect {...box} fill={cobble} mask={`url(#cob-${k}-${maskId})`} />
            {c.laid.map((l, j) => {
              const fill = groundFill(tex, climate, l.tex, l.deg, l.ox, l.oy);
              return fill && <rect key={j} {...box} fill={fill} mask={`url(#laid-${k}-${j}-${maskId})`} />;
            })}
            {grass && <rect {...box} fill={grass} mask={`url(#cgrass-${k}-${maskId})`} />}
            {dirt && <rect {...box} fill={dirt} mask={`url(#grime-${k}-${maskId})`} />}
            <g className="t-joints" mask={`url(#joints-${k}-${maskId})`}>
              <rect {...box} />
            </g>
            <image className="t-cobble-shade" href={c.shade.href} x={c.shade.x} y={c.shade.y} width={c.shade.w} height={c.shade.h} preserveAspectRatio="none" />
            {c.pits && dirt && <path className="t-pits" d={c.pits} fill={dirt} />}
            {c.pits && <path className="t-pits-shade" d={c.pits} />}
          </g>
        );
      })}
    </>
  );
}

/**
 * A place's streams (map/stream.ts): the mud of the banks, the water through its uneven mask,
 * light shallows near the banks, ripples and foam. Its depth and wet rim are in the ground's shade.
 */
function StreamLayers({ climate, ground, tex, maskId }: { climate: Climate; ground: Ground; tex: LoadedArt; maskId: string }) {
  const s = ground.stream!;
  const water = groundFill(tex, climate, 'ground:water');
  const dirt = groundFill(tex, climate, 'ground:dirt');
  const box = (p: Pic) => ({ x: p.x, y: p.y, width: p.w, height: p.h });
  return (
    <g className="t-stream">
      {dirt && <rect {...box(s.bank)} fill={dirt} mask={`url(#bank-${maskId})`} />}
      {water && <rect {...box(s.water)} fill={water} mask={`url(#water-${maskId})`} />}
      <rect className="t-shallow" {...box(s.shallow)} mask={`url(#shallow-${maskId})`} />
      {s.ripples && <path className="t-ripples" d={s.ripples} />}
      {s.foam && <path className="t-foam" d={s.foam} />}
    </g>
  );
}

/** The key a spot's picture is found under (the first the art has). */
const coatKey = (art: LoadedArt, keys: string[]) => keys.find((k) => art.index.things[k]?.length) ?? keys[0];

/** Pictures for a group of spots (all the trees, all the wells…). */
const SpotPictures = memo(function SpotPictures({ art, seed, spots, opacity, climate = null, sun }: { art: LoadedArt; seed: number; spots: Spot[]; opacity?: number; climate?: Climate; sun?: { x: number; y: number } }) {
  return (
    <g className="art-spots">
      {spots.map((s, i) => {
        const n = spriteFor(art, s.keys, seed, placeSalt(s.x, s.y), s.v);
        if (n === null) return null;
        // Plants, doors and windows keep their picture's shape.
        const sp = art.index.sprites[n];
        const sh = s.fit && sp.w ? (s.w * sp.h) / sp.w : s.h;
        return <Sprite key={i} n={n} x={s.x - s.w / 2} y={s.y - sh / 2} w={s.w} h={sh} rotate={s.a ? `rotate(${deg(s.a).toFixed(1)} ${s.x} ${s.y})` : undefined} opacity={opacity} coat={s.coat ?? (sun ? litCoat(coatAt(climate, coatKey(art, s.keys), seed, s), coatKey(art, s.keys), sun, s.a) : undefined)} />;
      })}
    </g>
  );
});


/** A picture in a thing's box, turned with it (furniture at its own size, rugs filling it). */
function BoxPicture({ art, n, x, y, w, h, a, fill, flip, thing, coat, keep }: { coat?: Coat; art: LoadedArt; n: number; x: number; y: number; w: number; h: number; a: number; fill?: boolean; flip?: boolean; thing?: string; keep?: (b: Box) => Box }) {
  const own = fill ? { x: -w / 2, y: -h / 2, w, h } : thingBox(thing, art.index.sprites[n], w, h);
  const b = keep ? keep(own) : own;
  return (
    <g transform={`translate(${x} ${y}) rotate(${deg(a)})${flip ? ' scale(-1 1)' : ''}`}>
      <Sprite n={n} x={b.x} y={b.y} w={b.w} h={b.h} coat={coat} />
    </g>
  );
}

/** Where an item's picture goes in the end: off the walls and its neighbours, a counter's piece run in under the one before. */
function fitted(item: Extract<Item, { k: 'furniture' | 'rug' }>, own: Box): Box {
  const b = settle(item.k === 'rug' ? 'rug' : item.f.kind, own, item.f.w, item.f.h, item.gaps);
  return item.k === 'furniture' && item.join ? { ...b, x: b.x - COUNTER_FADE, w: b.w + COUNTER_FADE } : b;
}

/** A row's gaps for the thing on its i-th square. */
const rowGaps = (g: Gaps | undefined, i: number, n: number, t: number): Gaps | undefined => g && { ...g, l: i ? undefined : g.l, r: i < n - 1 ? undefined : g.r, t: g.t + t };

/** Which of the rugs' pictures a colour is (one from an older map or of someone's own: any, always the same). */
const rugLook = (color = '') => (RUG_COLORS.includes(color) ? RUG_COLORS.indexOf(color) : hashKey(color) % 97);

/** A long carpet: its two ends, and between them the middle over and over, each a hair over the next so no seam shows. */
function Runner({ f, art }: { f: Extract<Item, { k: 'rug' }>['f']; art: LoadedArt }) {
  const [wide, long] = [Math.min(f.w, f.h), Math.max(f.w, f.h)];
  const pick = (key: string) => spriteFor(art, [key], 0, '', rugLook(f.color))!;
  const end = wide / 2;
  const n = Math.max(1, Math.round((long - end * 2) / wide));
  const each = (long - end * 2) / n;
  return (
    <g transform={`translate(${f.x} ${f.y}) rotate(${deg(f.a) + (f.w > f.h ? 90 : 0)})`}>
      {Array.from({ length: n }, (_, i) => (
        <Sprite key={i} n={pick('runner')} x={-wide / 2} y={-long / 2 + end + i * each - 0.02} w={wide} h={each + 0.04} />
      ))}
      {[0, 180].map((t) => (
        <g key={t} transform={`rotate(${t})`}>
          <Sprite n={pick('runner-end')} x={-wide / 2} y={-long / 2} w={wide} h={end} />
        </g>
      ))}
    </g>
  );
}

const ItemView = memo(function ItemView({ item, art, seed, under, climate = null }: { climate?: Climate; item: Item; art: LoadedArt | null; seed: number; under: boolean }) {
  // Furniture and rugs: a picture from the art when it has one.
  if (art && (item.k === 'furniture' || item.k === 'rug')) {
    const f = item.k === 'furniture' ? drawnAt(item.f, item.base) : item.f;
    // A row of barrels or crates: one picture a square.
    if (item.k === 'furniture' && ROWS[item.f.kind]) {
      const parts = squaresOf(item.f, ROWS[item.f.kind], seed);
      return (
        <>
          {parts.map((p, i) => (
            <ItemView key={i} item={{ k: 'furniture', f: p, gaps: rowGaps(item.gaps, i, parts.length, p.a - item.f.a) }} art={art} seed={seed} under={under} climate={climate} />
          ))}
        </>
      );
    }
    if (item.k === 'rug' && art.index.things.runner && Math.max(f.w, f.h) >= Math.min(f.w, f.h) * 2.5) return <Runner f={item.f} art={art} />;
    const picture = item.k === 'furniture' ? pictureOf(item.f) : { key: 'set-rug' };
    const fallen = item.k === 'furniture' && fallenChair(item.f, seed);
    const n = spriteFor(art, [...(fallen ? ['chair-fallen'] : []), picture.key], seed, placeSalt(f.x, f.y), fallen ? undefined : item.k === 'rug' ? rugLook(item.f.color) : picture.v, item.k === 'furniture' && !fallen ? f : undefined);
    const k = item.k === 'furniture' ? sizeOf(item.f) : 1;
    if (n !== null) {
      // (and the small things on it or round it, from the seed)
      const bits = item.k === 'furniture' ? bitsOf(f as typeof item.f, seed, item.room, item.use) : [];
      return (
        <>
          {/* (people cast no baked shadow: they move. The same soft one a token has.) */}
          {item.k === 'furniture' && item.f.kind === 'townsfolk' && [[0.5, 0.2], [0.36, 0.22]].map(([r, a]) => <ellipse key={r} cx={f.x + 0.06} cy={f.y + 0.08} rx={r} ry={r * 0.92} fill={`rgba(15,12,8,${a})`} />)}
          <BoxPicture art={art} n={n} x={f.x} y={f.y} w={f.w * k} h={f.h * k} a={f.a} fill={item.k === 'rug'} flip={item.k === 'furniture' && item.flip} thing={item.k === 'furniture' ? picture.key : undefined} keep={(b) => fitted(item, b)} coat={item.k === 'furniture' ? coatAt(climate, furnitureKey(item.f.kind), seed, item.f) : undefined} />
          {bits.map((b, i) => {
            const m = spriteFor(art, [b.key], seed, placeSalt(b.x, b.y), b.v);
            return m === null ? null : <BoxPicture key={i} art={art} n={m} x={b.x} y={b.y} w={b.w} h={b.h} a={b.a} />;
          })}
        </>
      );
    }
  }
  if (item.k === 'rug') {
    const { x, y, w, h, a, color } = item.f;
    return (
      <g transform={`translate(${x} ${y}) rotate(${deg(a)})`}>
        <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={0.08} fill={color} className="i-rug" />
        <rect x={-w / 2 + 0.25} y={-h / 2 + 0.25} width={w - 0.5} height={h - 0.5} className="i-rug-border" />
        <rect x={-w / 2 + 0.5} y={-h / 2 + 0.5} width={w - 1} height={h - 1} className="i-rug-border thin" />
      </g>
    );
  }
  if (item.k === 'stall') {
    const { x, y, w, h, a, color } = item.f;
    return (
      <g transform={`translate(${x} ${y}) rotate(${deg(a)})`}>
        <rect x={-w / 2 + 0.15} y={-h / 2 + 0.2} width={w} height={h} className="v-item-shadow" />
        <rect x={-w / 2} y={-h / 2} width={w} height={h} fill={color} className="ink-thin" />
        {[-0.25, 0.25].map((k) => (
          <line key={k} x1={w * k} y1={-h / 2} x2={w * k} y2={h / 2} className="stripe" />
        ))}
      </g>
    );
  }
  return <Furniture f={item.f} under={under} />;
});

/**
 * Furniture fills whole squares (so pictures sized in squares fit); the drawn shapes of small
 * pieces take only part of theirs: [share of the width, share of the depth, against the back].
 */
const DRAWN_SIZE: Record<string, [number, number, boolean?]> = {
  chair: [0.6, 0.6],
  chest: [0.85, 0.6, true],
  shelf: [1, 0.5, true],
  rack: [1, 0.5, true],
  crate: [0.85, 0.85],
  sack: [0.8, 0.7],
  barrel: [0.9, 0.9],
  anvil: [0.9, 0.6],
  urn: [0.6, 0.6],
  pew: [1, 0.6],
  bench: [1, 0.5],
  throne: [0.9, 0.9, true],
  niche: [1, 1, true],
  'torture rack': [0.8, 1],
  hearth: [1, 0.85, true],
  oven: [1, 0.85, true],
  counter: [1, 0.8, true],
  bar: [1, 0.8, true],
};

/** One piece of furniture, drawn around its centre. */
/** Things drawn differently under the ground (see Furniture). */
const CAMP_THINGS_BELOW = new Set(['tent', 'campfire', 'bedroll', 'log', 'weapons', 'cart']);

function Furniture({ f, under }: { f: Extract<Feature, { t: 'furniture' }>; under: boolean }) {
  // Newer kinds borrow a drawn shape; rows and heaps are drawn as the things in them.
  if (DRAWN_AS[f.kind]) return <Furniture f={{ ...f, kind: DRAWN_AS[f.kind] }} under={under} />;
  const parts = ROWS[f.kind] ? squaresOf(f, ROWS[f.kind], 0) : HEAP_OF[f.kind] ? squaresOf(f, 'crate', 0).map((p, i) => ({ ...p, kind: HEAP_OF[f.kind][i % HEAP_OF[f.kind].length] })) : null;
  if (parts) return <>{parts.map((p, i) => <Furniture key={i} f={p} under={under} />)}</>;
  // (Older maps have their furniture at its own size: drawn as it is.)
  const [kw, kh, back] = (Number.isInteger(f.w) && Number.isInteger(f.h) && DRAWN_SIZE[f.kind]) || [1, 1];
  const w = f.w * kw * sizeOf(f);
  const h = f.h * kh * sizeOf(f);
  const dy = back ? -(f.h - h) / 2 : 0;
  const x0 = -w / 2;
  const y0 = -h / 2;
  const box = (cls: string, extra?: ReactNode, rx = 0.08) => (
    <>
      <rect x={x0} y={y0} width={w} height={h} rx={rx} className={cls} />
      {extra}
    </>
  );
  // A colour that stays the same for this piece on every screen.
  const pick = <T,>(list: T[]) => list[Math.abs(Math.round(f.x * 7 + f.y * 13)) % list.length];
  let body: ReactNode;
  // Camps are made both out in the land (shared/sites.ts) and under the ground (shared/dungeons.ts):
  // the ones below are drawn in their own, torch-lit way.
  const kind = under && CAMP_THINGS_BELOW.has(f.kind) ? `${f.kind} below` : f.kind;
  switch (kind) {
    case 'table':
    case 'long table':
    case 'counter':
    case 'bar':
    case 'workbench':
    case 'desk':
      body = box(
        'fu-wood',
        <>
          {[0.33, 0.66].map((k) => (
            <line key={k} x1={x0 + 0.1} x2={x0 + w - 0.1} y1={y0 + h * k} y2={y0 + h * k} className="fu-grain" />
          ))}
          {f.kind === 'desk' && <rect x={x0 + w * 0.2} y={y0 + h * 0.2} width={w * 0.3} height={h * 0.45} className="fu-paper" />}
          {(f.kind === 'table' || f.kind === 'long table') && <circle cx={w * 0.15} cy={0} r={0.12} className="fu-candle" />}
          {f.kind === 'bar' && [0.2, 0.45, 0.7].map((k) => <circle key={k} cx={x0 + w * k} cy={y0 + h * 0.35} r={0.13} className="fu-mug" />)}
          {f.kind === 'workbench' && <rect x={x0 + w * 0.6} y={y0 + 0.15} width={w * 0.25} height={0.18} className="fu-metal" />}
        </>,
      );
      break;
    case 'chair':
      body = (
        <>
          <rect x={x0} y={y0} width={w} height={h} rx={0.08} className="fu-wood-dark" />
          <line x1={x0 + 0.05} x2={x0 + w - 0.05} y1={y0 + 0.08} y2={y0 + 0.08} className="fu-ink" />
        </>
      );
      break;
    case 'bed': {
      const blanket = pick(['#8b3a3a', '#3a5a8b', '#4f6b3a', '#8b6f3a', '#6b4a7a']);
      body = (
        <>
          <rect x={x0} y={y0} width={w} height={h} rx={0.1} className="fu-wood" />
          <rect x={x0 + 0.08} y={y0 + h * 0.3} width={w - 0.16} height={h * 0.66} rx={0.06} fill={blanket} className="ink-thin" />
          <line x1={x0 + 0.08} x2={x0 + w - 0.08} y1={y0 + h * 0.42} y2={y0 + h * 0.42} className="fu-fold" />
          <rect x={x0 + w * 0.15} y={y0 + 0.1} width={w * 0.7} height={h * 0.18} rx={0.08} className="fu-pillow" />
        </>
      );
      break;
    }
    case 'chest':
      body = box(
        'fu-chest',
        <>
          <line x1={x0 + w * 0.25} x2={x0 + w * 0.25} y1={y0} y2={y0 + h} className="fu-band" />
          <line x1={x0 + w * 0.75} x2={x0 + w * 0.75} y1={y0} y2={y0 + h} className="fu-band" />
          <rect x={-0.08} y={y0 + h - 0.2} width={0.16} height={0.16} className="fu-gold" />
        </>,
      );
      break;
    case 'barrel':
      body = (
        <>
          <circle r={w / 2} className="fu-barrel" />
          <circle r={w / 2 - 0.12} className="fu-hoop" />
          <circle r={w / 4} className="fu-hoop" />
        </>
      );
      break;
    case 'millstone':
      body = (
        <>
          <circle r={w / 2} className="fu-urn" />
          <circle r={w / 2 - 0.25} className="fu-hoop" />
          <circle r={w / 8} className="fu-dark" />
        </>
      );
      break;
    case 'urn':
      body = (
        <>
          <circle r={w / 2} className="fu-urn" />
          <circle r={w / 5} className="fu-dark" />
        </>
      );
      break;
    case 'crate':
      body = box(
        'fu-crate',
        <>
          <rect x={x0 + 0.1} y={y0 + 0.1} width={w - 0.2} height={h - 0.2} className="fu-grain-box" />
          <path d={`M${x0 + 0.1},${y0 + 0.1}L${-x0 - 0.1},${-y0 - 0.1}M${-x0 - 0.1},${y0 + 0.1}L${x0 + 0.1},${-y0 - 0.1}`} className="fu-grain-box" />
        </>,
        0.04,
      );
      break;
    case 'sack':
      body = (
        <>
          <ellipse rx={w / 2} ry={h / 2} className="fu-sack" />
          <path d={`M${-w * 0.1},${-h * 0.45}l${w * 0.1},${h * 0.15}l${w * 0.1},${-h * 0.15}`} className="fu-ink" />
        </>
      );
      break;
    case 'shelf':
    case 'rack':
      body = box(
        'fu-wood-dark',
        <>
          {Array.from({ length: Math.max(2, Math.floor((w - 0.1) / 0.35)) }, (_, i) => (
            <rect
              key={i}
              x={x0 + 0.1 + i * 0.35}
              y={y0 + 0.08}
              width={0.22}
              height={Math.max(0.1, h - 0.16)}
              fill={f.kind === 'rack' ? '#8d8d8d' : ['#8b3a3a', '#3a5a8b', '#6b5a2a', '#4f6b3a'][(i * 7 + Math.abs(Math.round(f.x))) % 4]}
              className="ink-thin"
            />
          ))}
        </>,
        0.04,
      );
      break;
    case 'hearth':
    case 'oven':
    case 'forge':
      body = (
        <>
          <rect x={x0} y={y0} width={w} height={h} rx={0.1} className="fu-stone" />
          <rect x={x0 + w * 0.18} y={y0 + h * 0.25} width={w * 0.64} height={h * 0.55} rx={0.12} className="fu-coals" />
          <ellipse cx={0} cy={y0 + h * 0.52} rx={w * 0.22} ry={h * 0.2} className="fu-fire" />
          <ellipse cx={0} cy={y0 + h * 0.55} rx={w * 0.1} ry={h * 0.1} className="fu-fire-core" />
        </>
      );
      break;
    case 'anvil':
      body = <path d={`M${x0},${y0 + h * 0.2}L${x0 + w},${y0}L${x0 + w * 0.75},${y0 + h}L${x0 + w * 0.25},${y0 + h}Z`} className="fu-iron" />;
      break;
    case 'altar':
      body = (
        <>
          <rect x={x0} y={y0} width={w} height={h} rx={0.06} className="fu-stone-light" />
          <rect x={x0 + w * 0.3} y={y0 - 0.05} width={w * 0.4} height={h + 0.1} className="fu-cloth" />
          <circle cx={x0 + 0.25} cy={0} r={0.12} className="fu-candle" />
          <circle cx={-x0 - 0.25} cy={0} r={0.12} className="fu-candle" />
        </>
      );
      break;
    case 'pew':
      body = box('fu-wood', <line x1={x0} x2={x0 + w} y1={y0 + h - 0.12} y2={y0 + h - 0.12} className="fu-ink" />, 0.05);
      break;
    case 'throne':
      body = (
        <>
          <rect x={x0} y={y0} width={w} height={h} rx={0.15} className="fu-gold-wood" />
          <rect x={x0 + 0.2} y={y0 + 0.3} width={w - 0.4} height={h - 0.45} rx={0.1} className="fu-cloth" />
        </>
      );
      break;
    case 'hay':
      body = (
        <>
          <ellipse rx={w / 2} ry={h / 2} className="fu-hay" />
          {[-0.25, 0, 0.25].map((k) => (
            <line key={k} x1={-w * 0.35} x2={w * 0.35} y1={h * k} y2={h * k + 0.1} className="fu-hay-line" />
          ))}
        </>
      );
      break;
    case 'stall':
      body = (
        <>
          <rect x={x0} y={y0} width={w} height={h} className="fu-straw" />
          <path d={`M${x0},${y0 + h}V${y0}H${x0 + w}V${y0 + h}`} className="fu-fence" />
        </>
      );
      break;
    case 'sarcophagus':
      body = (
        <>
          <rect x={x0 + 0.1} y={y0 + 0.15} width={w} height={h} rx={0.2} className="fu-shadow" />
          <rect x={x0} y={y0} width={w} height={h} rx={0.2} className="fu-stone-light" />
          <rect x={x0 + 0.18} y={y0 + 0.18} width={w - 0.36} height={h - 0.36} rx={0.14} className="fu-carving" />
          <path d={`M0,${y0 + h * 0.25}V${y0 + h * 0.65}M${-w * 0.18},${y0 + h * 0.38}H${w * 0.18}`} className="fu-carving" />
        </>
      );
      break;
    case 'bones':
    case 'rubble':
      body = (
        <g className={f.kind === 'bones' ? 'fu-bones' : 'fu-rubble'}>
          {[0, 1, 2, 3].map((i) => {
            const a = i * 1.7 + f.x;
            const cx = Math.cos(a) * w * 0.25;
            const cy = Math.sin(a) * h * 0.25;
            return f.kind === 'bones' ? (
              <line key={i} x1={cx - 0.2} y1={cy - 0.05 * i} x2={cx + 0.2} y2={cy + 0.05 * i} />
            ) : (
              <path key={i} d={`M${cx - w * 0.18},${cy}L${cx},${cy - h * 0.2}L${cx + w * 0.2},${cy + h * 0.05}L${cx + w * 0.02},${cy + h * 0.18}Z`} />
            );
          })}
        </g>
      );
      break;
    // Under the ground: what's left of fights, camps, tombs, mines and lairs.
    case 'body': {
      const cloth = pick(['#6b2f2f', '#3f4f6b', '#55603a', '#5a4a3a', '#4a3a5a']);
      body = (
        <g className="fu-body">
          <path d={`M${-w * 0.08},${-h * 0.12}L${-w * 0.38},${-h * 0.36}M${w * 0.08},${-h * 0.12}L${w * 0.36},${-h * 0.22}M${-w * 0.06},${h * 0.18}L${-w * 0.18},${h * 0.46}M${w * 0.06},${h * 0.18}L${w * 0.26},${h * 0.44}`} className="fu-limb" />
          <ellipse cx={0} cy={h * 0.02} rx={w * 0.17} ry={h * 0.24} fill={cloth} className="ink-thin" />
          <circle cx={0} cy={-h * 0.3} r={w * 0.11} className="fu-skin" />
        </g>
      );
      break;
    }
    case 'skeleton':
      body = (
        <g className="fu-skeleton">
          <path d={`M0,${-h * 0.22}V${h * 0.2}M${-w * 0.14},${-h * 0.12}H${w * 0.14}M${-w * 0.12},${-h * 0.02}H${w * 0.12}M${-w * 0.1},${h * 0.08}H${w * 0.1}M${-w * 0.04},${-h * 0.18}L${-w * 0.36},${-h * 0.02}M${w * 0.04},${-h * 0.18}L${w * 0.32},${-h * 0.34}M0,${h * 0.2}L${-w * 0.16},${h * 0.46}M0,${h * 0.2}L${w * 0.2},${h * 0.44}`} />
          <circle cx={0} cy={-h * 0.32} r={w * 0.1} className="fu-skull" />
        </g>
      );
      break;
    case 'weapons below':
      body = (
        <g>
          <path d={`M${-w * 0.35},${-h * 0.3}L${w * 0.2},${h * 0.25}`} className="fu-blade" />
          <path d={`M${-w * 0.42},${-h * 0.18}L${-w * 0.22},${-h * 0.38}`} className="fu-hilt" />
          <path d={`M${w * 0.35},${-h * 0.35}L${-w * 0.05},${h * 0.38}`} className="fu-hilt" />
          <path d={`M${w * 0.3},${-h * 0.42}l${w * 0.16},${h * 0.1}l${-w * 0.06},${h * 0.14}z`} className="fu-iron" />
        </g>
      );
      break;
    case 'shield':
      body = (
        <>
          <circle r={w * 0.36} className="fu-shield" />
          <circle r={w * 0.3} className="fu-hoop" />
          <circle r={w * 0.08} className="fu-iron" />
        </>
      );
      break;
    case 'cage':
      body = (
        <>
          <rect x={x0 + 0.05} y={y0 + 0.05} width={w - 0.1} height={h - 0.1} className="fu-cage-floor" />
          {[0.25, 0.5, 0.75].map((k) => (
            <line key={k} x1={x0 + w * k} x2={x0 + w * k} y1={y0 + 0.05} y2={y0 + h - 0.05} className="fu-bars" />
          ))}
          <rect x={x0 + 0.05} y={y0 + 0.05} width={w - 0.1} height={h - 0.1} className="fu-cage" />
        </>
      );
      break;
    case 'torture rack':
      body = (
        <>
          <rect x={x0 + w * 0.1} y={y0} width={w * 0.8} height={h} rx={0.05} className="fu-wood-dark" />
          <rect x={x0} y={y0 + 0.05} width={w} height={0.22} rx={0.1} className="fu-wood" />
          <rect x={x0} y={y0 + h - 0.27} width={w} height={0.22} rx={0.1} className="fu-wood" />
          <path d={`M${-w * 0.15},${y0 + 0.3}V${y0 + h - 0.3}M${w * 0.15},${y0 + 0.3}V${y0 + h - 0.3}`} className="fu-rope" />
        </>
      );
      break;
    case 'treasure':
    case 'hoard': {
      const big = f.kind === 'hoard';
      const n = big ? 26 : 7;
      const coins = Array.from({ length: n }, (_, i) => {
        const a = i * 2.39996 + f.x;
        const r = Math.sqrt((i + 0.5) / n) * w * 0.4;
        return { x: Math.cos(a) * r, y: Math.sin(a) * r * (h / w) };
      });
      body = (
        <>
          <ellipse rx={w * 0.46} ry={h * 0.42} className="fu-gold-pile" />
          {coins.map((c, i) => (
            <circle key={i} cx={c.x} cy={c.y} r={big ? 0.13 : 0.08} className={i % 9 === 4 ? 'fu-gem' : 'fu-coin'} />
          ))}
          {big && <rect x={-0.45} y={-0.75} width={0.9} height={0.6} rx={0.06} className="fu-chest" />}
        </>
      );
      break;
    }
    case 'bedroll below':
      body = (
        <>
          <rect x={x0 + w * 0.15} y={y0 + 0.05} width={w * 0.7} height={h - 0.1} rx={0.2} fill={pick(['#6b5a3a', '#5a3a3a', '#3a4a5a', '#4f5a3a'])} className="ink-thin" />
          <rect x={x0 + w * 0.2} y={y0 + 0.1} width={w * 0.6} height={0.3} rx={0.14} className="fu-pillow" />
        </>
      );
      break;
    case 'campfire below':
    case 'brazier':
      body = (
        <>
          <circle r={0.9} className="fu-glow" />
          {kind === 'campfire below' ? (
            <>
              {Array.from({ length: 8 }, (_, i) => (
                <circle key={i} cx={Math.cos((i / 8) * Math.PI * 2) * 0.33} cy={Math.sin((i / 8) * Math.PI * 2) * 0.33} r={0.09} className="fu-stone" />
              ))}
              <path d="M-0.25,-0.1L0.25,0.1M-0.1,0.25L0.1,-0.25" className="fu-logs" />
            </>
          ) : (
            <circle r={0.36} className="fu-iron" />
          )}
          <circle r={0.2} className="fu-fire" />
          <circle r={0.09} className="fu-fire-core" />
        </>
      );
      break;
    case 'candles':
      body = (
        <>
          <circle r={0.55} className="fu-glow" />
          {[[-0.15, -0.1], [0.14, -0.05], [0, 0.16]].map(([cx, cy], i) => (
            <circle key={i} cx={cx} cy={cy} r={0.07} className="fu-candle" />
          ))}
        </>
      );
      break;
    case 'log below':
      body = <rect x={x0 + 0.05} y={-h * 0.2} width={w - 0.1} height={h * 0.4} rx={0.18} className="fu-log" />;
      break;
    case 'tent below':
      body = (
        <>
          <rect x={x0 + 0.08} y={y0 + 0.12} width={w - 0.16} height={h - 0.2} rx={0.05} className="fu-canvas" />
          <line x1={0} x2={0} y1={y0 + 0.12} y2={y0 + h - 0.08} className="fu-ink" />
        </>
      );
      break;
    case 'cart below':
      body = (
        <>
          {[-1, 1].map((sx) => [-0.3, 0.3].map((k) => <rect key={`${sx}${k}`} x={sx * w * 0.42 - 0.06} y={h * k - 0.14} width={0.12} height={0.28} className="fu-iron" />))}
          <rect x={x0 + 0.1} y={y0 + 0.12} width={w - 0.2} height={h - 0.24} rx={0.08} className="fu-cart" />
          <rect x={x0 + 0.2} y={y0 + 0.25} width={w - 0.4} height={h - 0.5} rx={0.06} className="fu-ore" />
        </>
      );
      break;
    case 'ore':
      body = (
        <g>
          {[[-0.18, 0.1, 0.2], [0.15, 0.12, 0.17], [0, -0.14, 0.18], [0.22, -0.18, 0.1]].map(([cx, cy, r], i) => (
            <circle key={i} cx={cx} cy={cy} r={r} className="fu-ore" />
          ))}
          <circle cx={-0.1} cy={0.05} r={0.05} className="fu-gem" />
          <circle cx={0.12} cy={-0.16} r={0.04} className="fu-coin" />
        </g>
      );
      break;
    case 'tools':
      body = <path d={`M${-w * 0.3},${h * 0.3}L${w * 0.25},${-h * 0.25}M${w * 0.05},${-h * 0.38}Q${w * 0.3},${-h * 0.35} ${w * 0.38},${-h * 0.08}M${w * 0.3},${h * 0.32}L${-w * 0.1},${-h * 0.05}`} className="fu-tools" />;
      break;
    case 'beam':
      body = (
        <>
          <rect x={x0 + 0.05} y={-0.11} width={w - 0.1} height={0.22} className="fu-wood-dark" />
          <rect x={x0} y={-0.2} width={0.36} height={0.4} className="fu-wood" />
          <rect x={-x0 - 0.36} y={-0.2} width={0.36} height={0.4} className="fu-wood" />
        </>
      );
      break;
    case 'circle': {
      const star = Array.from({ length: 5 }, (_, i) => {
        const a = -Math.PI / 2 + ((i * 2) % 5) * ((Math.PI * 2) / 5);
        return `${i ? 'L' : 'M'}${(Math.cos(a) * w * 0.38).toFixed(2)},${(Math.sin(a) * w * 0.38).toFixed(2)}`;
      }).join('');
      body = (
        <g className="fu-circle">
          <circle r={w * 0.46} />
          <circle r={w * 0.38} />
          <path d={`${star}Z`} />
        </g>
      );
      break;
    }
    case 'mushroom':
    case 'fungus': {
      const cap = pick(['#7d4fa0', '#3f8f8a', '#a0507a', '#5a6fb0']);
      const caps = f.kind === 'mushroom' ? [[0, 0, w * 0.42]] : [[-0.18, -0.1, 0.18], [0.16, 0.05, 0.15], [-0.02, 0.22, 0.12]];
      body = (
        <>
          <circle r={w * 0.55} fill={cap} className="fu-glow-soft" />
          {caps.map(([cx, cy, r], i) => (
            <g key={i}>
              <circle cx={cx} cy={cy} r={r} fill={cap} className="ink-thin" />
              <circle cx={cx - r * 0.3} cy={cy - r * 0.25} r={r * 0.18} className="fu-spot" />
              <circle cx={cx + r * 0.35} cy={cy + r * 0.1} r={r * 0.12} className="fu-spot" />
            </g>
          ))}
        </>
      );
      break;
    }
    case 'crystal':
      body = (
        <>
          <circle r={0.55} className="fu-glow-crystal" />
          <path d="M-0.05,0.3L-0.2,-0.25L0,-0.4L0.08,0.28ZM0.05,0.3L0.3,-0.12L0.36,0.02L0.15,0.32ZM-0.1,0.32L-0.36,0L-0.3,-0.08L-0.02,0.3Z" className="fu-crystal" />
        </>
      );
      break;
    case 'nest':
      body = (
        <>
          <ellipse rx={w * 0.45} ry={h * 0.4} className="fu-nest" />
          <ellipse rx={w * 0.26} ry={h * 0.22} className="fu-nest-in" />
          <path d={`M${-w * 0.15},0L${w * 0.12},${h * 0.08}`} className="fu-bone" />
        </>
      );
      break;
    case 'niche':
      body = (
        <>
          <rect x={x0 + 0.08} y={y0} width={w - 0.16} height={h * 0.55} className="fu-niche" />
          <circle cx={-w * 0.15} cy={y0 + h * 0.25} r={0.1} className="fu-skull" />
          <path d={`M${w * 0.02},${y0 + h * 0.3}L${w * 0.3},${y0 + h * 0.2}`} className="fu-bone" />
        </>
      );
      break;
    case 'grate':
      body = (
        <>
          <rect x={x0 + 0.15} y={y0 + 0.15} width={w - 0.3} height={h - 0.3} className="fu-grate-hole" />
          <path d={[0.3, 0.5, 0.7].map((k) => `M${x0 + w * k},${y0 + 0.15}V${y0 + h - 0.15}M${x0 + 0.15},${y0 + h * k}H${x0 + w - 0.15}`).join('')} className="fu-bars" />
        </>
      );
      break;
    case 'junk':
      body = (
        <g className="fu-junk">
          <rect x={-0.3} y={-0.2} width={0.25} height={0.15} transform="rotate(20)" />
          <rect x={0.05} y={0.05} width={0.2} height={0.22} transform="rotate(-15)" />
          <path d="M-0.2,0.25L0.3,0.15M0.1,-0.3L0.25,-0.05" />
        </g>
      );
      break;
    case 'sconce':
      // A torch in an iron ring on the wall (the wall is above, at the square's edge).
      body = (
        <g transform="translate(0 -0.36)">
          <circle cy={-0.08} r={0.42} className="fu-glow" />
          <rect x={-0.13} y={-0.16} width={0.26} height={0.1} rx={0.03} className="fu-iron" />
          <rect x={-0.045} y={-0.12} width={0.09} height={0.3} rx={0.03} className="fu-log" />
          <circle cy={0.16} r={0.1} className="fu-fire" />
          <circle cy={0.16} r={0.045} className="fu-fire-core" />
        </g>
      );
      break;
    case 'cobweb': {
      // In the corner at the top left: threads out from the corner and rings across them.
      const c = -0.5;
      const angles = [0, 0.4, 0.8, 1.2, 1.57];
      const at = (t: number, r: number) => `${(c + Math.cos(t) * r).toFixed(2)},${(c + Math.sin(t) * r).toFixed(2)}`;
      const spokes = angles.map((t) => `M${c},${c}L${at(t, 0.85)}`).join('');
      // Each ring sags a little towards the corner between two threads.
      const rings = [0.3, 0.52, 0.72].map((r) => `M${at(0, r)}${angles.slice(1).map((t, i) => `Q${at((t + angles[i]) / 2, r * 0.86)} ${at(t, r)}`).join('')}`).join('');
      body = <path d={spokes + rings} className="fu-web" />;
      break;
    }
    case 'planks':
      body = (
        <g className="fu-planks">
          <rect x={-0.42} y={-0.22} width={0.75} height={0.16} rx={0.03} transform="rotate(12)" />
          <rect x={-0.3} y={0.02} width={0.62} height={0.15} rx={0.03} transform="rotate(-20)" />
          <path d="M0.33,-0.16l0.08,0.05l-0.06,0.06M-0.36,0.22l-0.07,0.05" className="fu-ink" />
        </g>
      );
      break;
    // Things out in the land (camps, wrecks, battlefields; see shared/sites.ts).
    case 'tent': {
      const cloth = pick(['#d8ccb0', '#a8483a', '#6f7f4a', '#8a6a48', '#c9b98a']);
      body = (
        <>
          <rect x={x0 + 0.15} y={y0 + 0.2} width={w} height={h} rx={0.1} className="fu-shadow" />
          {/* (two slopes of canvas from the ridge: the lit one and the one in shade) */}
          <path d={`M${x0 + 0.1},${y0 + 0.15}L${x0 + w - 0.1},${y0 + 0.15}L${x0 + w},0L${x0},0Z`} fill={cloth} className="fu-tent" />
          <path d={`M${x0},0L${x0 + w},0L${x0 + w - 0.1},${y0 + h - 0.15}L${x0 + 0.1},${y0 + h - 0.15}Z`} fill={cloth} className="fu-tent fu-tent-dark" />
          <line x1={x0} x2={x0 + w} y1={0} y2={0} className="fu-ink" />
          <path d={`M${-0.3},${y0 + h - 0.1}L0,0L${0.3},${y0 + h - 0.1}`} className="fu-tent-door" />
        </>
      );
      break;
    }
    case 'campfire':
      body = (
        <>
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <circle key={i} cx={Math.cos((i * Math.PI) / 4) * 0.42} cy={Math.sin((i * Math.PI) / 4) * 0.42} r={0.1} className="fu-stone" />
          ))}
          <circle r={0.33} className="fu-coals" />
          <path d="M-0.28,-0.12L0.28,0.12M-0.12,0.28L0.12,-0.28" className="fu-firewood" />
          <circle r={0.2} className="fu-fire" />
          <circle r={0.09} className="fu-fire-core" />
        </>
      );
      break;
    case 'bedroll':
      body = (
        <>
          <rect x={-w * 0.3} y={y0 + 0.1} width={w * 0.6} height={h - 0.2} rx={0.18} fill={pick(['#7a3f35', '#46607a', '#6d6a3a', '#5b4a6e'])} className="ink-thin" />
          <rect x={-w * 0.22} y={y0 + 0.18} width={w * 0.44} height={0.3} rx={0.1} className="fu-pillow" />
        </>
      );
      break;
    case 'log':
      body = (
        <>
          <rect x={x0 + 0.1} y={-0.22} width={w - 0.2} height={0.44} rx={0.2} className="fu-log" />
          <circle cx={x0 + w - 0.25} cy={0} r={0.18} className="fu-log-end" />
        </>
      );
      break;
    case 'lean-to':
      body = (
        <>
          <rect x={x0 + 0.15} y={y0 + 0.2} width={w} height={h} className="fu-shadow" />
          <rect x={x0} y={y0} width={w} height={h * 0.8} className="fu-leanto" />
          {[0.15, 0.32, 0.5, 0.68, 0.85].map((k) => (
            <line key={k} x1={x0 + w * k} x2={x0 + w * k} y1={y0} y2={y0 + h * 0.8} className="fu-grain" />
          ))}
          <line x1={x0} x2={x0 + w} y1={y0 + h * 0.8} y2={y0 + h * 0.8} className="fu-ink" />
        </>
      );
      break;
    case 'cart':
      body = (
        <>
          <rect x={x0 + 0.15} y={y0 + 0.2} width={w} height={h} rx={0.1} className="fu-shadow" />
          {[-1, 1].map((sx) => [-0.22, 0.22].map((k) => <rect key={`${sx}${k}`} x={sx * w * 0.44 - 0.1} y={h * k - 0.4} width={0.2} height={0.8} rx={0.06} className="fu-iron" />))}
          <rect x={-w * 0.38} y={y0 + 0.2} width={w * 0.76} height={h * 0.7} className="fu-wood" />
          {[0.3, 0.5, 0.7].map((k) => (
            <line key={k} x1={-w * 0.38} x2={w * 0.38} y1={y0 + 0.2 + h * 0.7 * k} y2={y0 + 0.2 + h * 0.7 * k} className="fu-grain" />
          ))}
          <path d={`M${-w * 0.2},${y0 + 0.2 + h * 0.7}L${-0.1},${y0 + h}M${w * 0.2},${y0 + 0.2 + h * 0.7}L${0.1},${y0 + h}`} className="fu-shaft" />
        </>
      );
      break;
    case 'banner':
      body = (
        <>
          <path d="M0,0L0.55,-0.2L0.45,0.1L0.7,0.35L0,0.3Z" fill={pick(['#8b2f2f', '#2f4f8b', '#7a6a2a', '#3f6b3a'])} className="ink-thin" />
          <circle r={0.09} className="fu-wood-dark" />
        </>
      );
      break;
    case 'weapons':
      body = (
        <g className="fu-weapons">
          <line x1={-0.4} y1={-0.3} x2={0.4} y2={0.3} />
          <line x1={-0.35} y1={0.35} x2={0.3} y2={-0.3} />
          <line x1={-0.15} y1={-0.05} x2={-0.05} y2={-0.15} className="fu-hilt" />
        </g>
      );
      break;
    case 'mushrooms':
      body = (
        <>
          {[
            [-0.2, -0.1, 0.17],
            [0.18, 0.05, 0.13],
            [-0.02, 0.24, 0.1],
          ].map(([cx, cy, r]) => (
            <g key={cx}>
              <circle cx={cx} cy={cy} r={r} className="fu-mush" />
              <circle cx={cx - r * 0.3} cy={cy - r * 0.3} r={r * 0.25} className="fu-mush-spot" />
            </g>
          ))}
        </>
      );
      break;
    case 'hull': {
      // A boat on its side: pointed bow and stern, planks, a broken hole.
      const hw = w / 2;
      const hh = h / 2;
      const outline = `M0,${-hh}Q${hw},${-hh * 0.5} ${hw},0Q${hw},${hh * 0.6} 0,${hh}Q${-hw},${hh * 0.6} ${-hw},0Q${-hw},${-hh * 0.5} 0,${-hh}Z`;
      body = (
        <>
          <path d={outline} transform="translate(0.25 0.3)" className="fu-shadow" />
          <path d={outline} className="fu-hull" />
          {[-0.5, -0.2, 0.1, 0.4].map((k) => (
            <path key={k} d={`M${hw * k * 1.6},${-hh * 0.85}Q${hw * k * 2},0 ${hw * k * 1.6},${hh * 0.85}`} className="fu-grain" />
          ))}
          <path d={`M${hw * 0.3},${-hh * 0.2}L${hw * 0.7},${-hh * 0.05}L${hw * 0.5},${hh * 0.2}L${hw * 0.15},${hh * 0.1}Z`} className="fu-dark" />
          <line x1={0} y1={-hh} x2={0} y2={hh} className="fu-ink" />
        </>
      );
      break;
    }
    case 'grave':
      body = (
        <>
          <ellipse cx={0} cy={0.25} rx={w * 0.32} ry={h * 0.32} className="fu-mound" />
          <rect x={-w * 0.3} y={y0 + 0.1} width={w * 0.6} height={0.3} rx={0.12} className="fu-stone-light" />
        </>
      );
      break;
    case 'firewood':
      body = (
        <>
          {[-0.22, 0, 0.22].map((k) => (
            <rect key={k} x={-0.38} y={k - 0.1} width={0.76} height={0.2} rx={0.09} className="fu-log" />
          ))}
        </>
      );
      break;
    case 'rib':
      body = <path d={`M${x0 + 0.2},${y0 + 0.2}Q${-x0},0 ${x0 + 0.2},${-y0 - 0.2}`} className="fu-rib" />;
      break;
    default:
      body = box('fu-wood', null);
  }
  return (
    <g transform={`translate(${f.x} ${f.y}) rotate(${deg(f.a)})${dy ? ` translate(0 ${dy})` : ''}`} className={`fu fu-${f.kind.replace(/\s+/g, '-')}`}>
      {body}
    </g>
  );
}

/** Floor materials as repeating patterns (in map units, so they scale with the map). */
function FloorPatterns() {
  return (
    <>
      <pattern id="mat-wood" patternUnits="userSpaceOnUse" width={3} height={0.8}>
        <rect width={3} height={0.8} className="m-wood" />
        <path d="M0,0.4H3M0,0.8H3M1.1,0V0.4M2.4,0.4V0.8M0.3,0.4V0.8" className="m-wood-line" />
        <path d="M0.2,0.2H0.9M1.6,0.6H2.2M2.5,0.15H2.9" className="m-wood-grain" />
      </pattern>
      <pattern id="mat-stone" patternUnits="userSpaceOnUse" width={2} height={1.4}>
        <rect width={2} height={1.4} className="m-stone" />
        <rect x={0.05} y={0.05} width={0.9} height={0.6} className="m-stone-2" rx={0.08} />
        <rect x={1.05} y={0.05} width={0.9} height={0.6} className="m-stone-3" rx={0.08} />
        <rect x={0.55} y={0.75} width={0.9} height={0.6} className="m-stone-3" rx={0.08} />
        <rect x={-0.45} y={0.75} width={0.9} height={0.6} className="m-stone-2" rx={0.08} />
        <rect x={1.55} y={0.75} width={0.9} height={0.6} className="m-stone-2" rx={0.08} />
      </pattern>
      <pattern id="mat-flag" patternUnits="userSpaceOnUse" width={2} height={2}>
        <rect width={2} height={2} className="m-flag" />
        <rect x={1} y={0} width={1} height={1} className="m-flag-2" />
        <rect x={0} y={1} width={1} height={1} className="m-flag-3" />
        <path d="M0,0H2M0,1H2M0,0V2M1,0V2" className="m-flag-line" />
      </pattern>
      <pattern id="mat-tile" patternUnits="userSpaceOnUse" width={1} height={1}>
        <rect width={1} height={1} className="m-tile" />
        <rect width={0.5} height={0.5} className="m-tile-2" />
        <rect x={0.5} y={0.5} width={0.5} height={0.5} className="m-tile-2" />
      </pattern>
      <pattern id="mat-earth" patternUnits="userSpaceOnUse" width={2} height={2}>
        <rect width={2} height={2} className="m-earth" />
        <path d="M0.3,0.4h0.05M1.2,0.2h0.05M0.8,1.1h0.05M1.6,1.5h0.05M0.2,1.7h0.05M1.5,0.8h0.05" className="m-earth-dot" />
      </pattern>
      <pattern id="mat-cave" patternUnits="userSpaceOnUse" width={3} height={3}>
        <rect width={3} height={3} className="m-cave" />
        <path d="M0.4,0.6q0.3,-0.2 0.6,0M1.8,1.6q0.3,-0.2 0.6,0M0.9,2.4q0.3,-0.2 0.6,0M2.4,0.4h0.05M0.3,1.5h0.05M1.5,2.7h0.05" className="m-cave-line" />
      </pattern>
    </>
  );
}

/**
 * Where each group of monsters has its name (how far below or above its mark): just under
 * the ring, or above it, or further down, so that no two names overlap.
 */
export function encounterLabelRows(place: Place): number[] {
  const taken: [number, number, number, number][] = [];
  const clash = (b: [number, number, number, number]) => taken.some((t) => b[0] < t[2] && t[0] < b[2] && b[1] < t[3] && t[1] < b[3]);
  return (place.encounters ?? []).map((m) => {
    const half = ((String(m.count).length + 3 + m.monster.length) * 0.5 * 0.55) / 2;
    const tries = [1.75, -1.75, 2.4, -2.4, 3.05, -3.05, 0];
    const y = tries.find((dy) => !clash([m.x - half, m.y + dy - 0.3, m.x + half, m.y + dy + 0.3])) ?? 1.75;
    taken.push([m.x - half, m.y + y - 0.3, m.x + half, m.y + y + 0.3]);
    return y;
  });
}

/**
 * The doors a screen shows: doors inside a building only once its roof is off (or the DM sees
 * through the roofs).
 */
export function shownDoors(place: Place, openRoofs: string, seeThrough: boolean): Door[] {
  const inside = place.kind !== 'village' && place.kind !== 'wild';
  const buildings = place.features.filter((f): f is Extract<Feature, { t: 'building' }> => f.t === 'building');
  const open = new Set(openRoofs.split(','));
  return place.features
    .filter((f): f is Door => f.t === 'door')
    .filter((d) => {
      if (inside || seeThrough) return true;
      const n = { x: -Math.sin(d.a) * 0.5, y: Math.cos(d.a) * 0.5 };
      const b = buildings.find((b) => inBuilding(b, { x: d.x + n.x, y: d.y + n.y }) && inBuilding(b, { x: d.x - n.x, y: d.y - n.y }));
      return !b?.id || open.has(b.id);
    });
}

/** Doors, open or closed (drawn into the map; taps land on the map's hit layer). */
export function DoorLayer({
  place,
  doors,
  showLocks,
  openRoofs = '',
  seeThrough = true,
}: {
  place: Place;
  doors: Record<string, DoorState>;
  showLocks?: boolean;
  /** As for PlaceLayer: doors inside a building only show once its roof is off (or see-through). */
  openRoofs?: string;
  seeThrough?: boolean;
}) {
  const inside = place.kind !== 'village' && place.kind !== 'wild';
  const list = useMemo(() => shownDoors(place, openRoofs, seeThrough), [place, openRoofs, seeThrough]);
  // How far out from the middle of its wall each outside door stands (in the door's own frame).
  const outward = useMemo(() => {
    const at = new Map(outerDoors(place).map((o) => [`${o.x},${o.y}`, o.out]));
    return new Map(list.flatMap((d) => {
      const o = at.get(`${d.x},${d.y}`);
      return o ? [[d, 0.09 * Math.sign(-Math.sin(d.a) * o.x + Math.cos(d.a) * o.y)] as const] : [];
    }));
  }, [place, list]);
  // With the art: a door picture (iron-bound in caves and dungeons), the drawn leaf kept on top
  // only as an outline for locks.
  const art = useArt();
  const doorKeys = place.kind === 'cave' || place.kind === 'dungeon' ? ['door-stone', 'door-wood'] : ['door-wood'];
  return (
    <g className={`doors ${inside ? 'inside' : 'outside'}`}>
      {list.map((d) => {
        const { open, locked, broken, secret, found } = doorState(doors, d);
        const thick = inside ? 0.3 : 0.34;
        const angle = deg(d.a);
        const n = art && !broken ? spriteFor(art, doorKeys, place.seed, placeSalt(d.x, d.y)) : null;
        const sp = n !== null && art ? art.index.sprites[n] : null;
        // The pictures are doors seen from above: a little thicker than life, to read from across the
        // table. Wide doorways get two leaves; outside doors stand at the wall's outer face (the
        // roof covers the inner one).
        const two = !!sp && d.w >= 1.6;
        const len = two ? d.w / 2 : d.w;
        const h = sp ? Math.min(0.24, (len * 1.35 * sp.h) / sp.w) : thick;
        const out = outward.get(d) ?? 0;
        const leaf = (hinge: -1 | 1, turn: number) =>
          sp ? (
            <g key={hinge} transform={`translate(${(hinge * d.w) / 2} ${out}) rotate(${turn}) scale(${-hinge} ${(h * sp.w) / (len * sp.h)})`}>
              <Sprite n={n!} x={0} y={(-len * sp.h) / sp.w / 2} w={len} h={(len * sp.h) / sp.w} />
              <rect className="door-leaf pic" x={0} y={(-len * sp.h) / sp.w / 2} width={len} height={(len * sp.h) / sp.w} />
            </g>
          ) : (
            <rect key={hinge} className="door-leaf" x={-d.w / 2} y={-thick / 2} width={turn ? d.w * 0.95 : d.w} height={thick} transform={turn ? `rotate(${turn} ${-d.w / 2} 0)` : undefined} />
          );
        return (
          <g
            key={d.id ?? `${d.x},${d.y}`}
            className={`door ${broken ? 'broken' : open ? 'open' : 'closed'} ${showLocks && locked ? 'locked' : ''} ${showLocks && secret && !found ? 'secret' : ''}`}
            transform={`translate(${d.x} ${d.y}) rotate(${angle})`}
          >
            {broken ? (
              <>
                {/* splinters left in the doorway */}
                <rect className="door-leaf" x={-d.w / 2 - 0.05} y={-thick / 2} width={d.w * 0.22} height={thick} transform={`rotate(-25 ${-d.w / 2} 0)`} />
                <rect className="door-leaf" x={d.w * 0.3} y={-thick / 2} width={d.w * 0.2} height={thick} transform={`rotate(30 ${d.w / 2} 0)`} />
                <rect className="door-leaf" x={-d.w * 0.1} y={d.w * 0.35} width={d.w * 0.3} height={thick * 0.8} transform="rotate(70)" />
              </>
            ) : open ? (
              <>
                {!sp && <path className="door-swing" d={`M${d.w / 2},0 A${d.w},${d.w} 0 0 0 ${-d.w / 2 + d.w * Math.cos(1.4)},${-d.w * Math.sin(1.4)}`} />}
                {leaf(-1, -80)}
                {two && leaf(1, 80)}
              </>
            ) : (
              <>
                {leaf(-1, 0)}
                {two && leaf(1, 0)}
              </>
            )}
            {showLocks && locked && <circle className="door-lock" r={0.16} />}
          </g>
        );
      })}
    </g>
  );
}

// What the canvas's layers draw of the game as it is played: creatures, ranges, areas, paths and labels.
// Plain functions of what the map board knows; nothing here keeps state.

import { spellsOn } from '../../../../shared/spells.ts';
import { spanOf } from '../../../../shared/grid.ts';
import type { Step } from '../../../../shared/grid.ts';
import type { Point } from '../../../../shared/geometry.ts';
import type { MoveWorld } from '../../../../shared/movement.ts';
import type { Area, RoomState, Token } from '../../../../shared/protocol.ts';
import { doorState, isHiddenDoor, type Door } from '../../../../shared/places.ts';
import type { Stance } from '../../../../shared/stand.ts';
import { TRAPS } from '../../../../shared/traps.ts';
import type { Container } from '../../../../shared/treasure.ts';
import { wayTo } from '../../../../shared/walk.ts';
import { mapText } from '../../i18n.ts';
import { bleeds } from '../../board/fx/table.ts';
import type { OverlaySpec, Picked, TokenSpec } from '../../board/overlay.ts';
import { elementOf } from '../../board/elements.ts';
import { tagSizes } from '../../board/tags.ts';
import type { LoadedArt } from '../../art.ts';
import { climateOf } from '../../map/climate.ts';
import { SIDE_ROTATION } from '../../seats.ts';
import type { useSettings } from '../../settings.ts';
import { downState } from '../../down.ts';
import { ENTRANCE_ICON } from '../PlaceLayer.tsx';
import { isHurt } from '../fight.ts';
import { smallScreen } from '../useLiving.ts';
import { tokenSprite, tokenSquares } from '../ArtSprites.tsx';
import { DRAG_SEARCH, dragText, speechBubbles } from './helpers.ts';
import type { Drag, Props, TokenInfo, Way } from './types.ts';

const NO_ROOFS: Point[][] = [];

/** The creatures this screen shows, in the order they are drawn, each as it is drawn. */
export function tokenViews({
  state,
  art,
  unseen,
  drag,
  dragUp,
  stanceOf,
  posOf,
  faceSeats,
  seatSide,
  unseenBy,
}: Pick<Props, 'state' | 'faceSeats'> & {
  art: LoadedArt | null;
  unseen: (t: Token) => boolean;
  drag: Drag | null;
  dragUp: number | undefined;
  stanceOf: (t: Token) => Stance;
  posOf: (t: Token) => Step;
  seatSide: (ownerId: string | null) => keyof typeof SIDE_ROTATION;
  unseenBy: (t: Token) => TokenInfo['why'];
}): TokenInfo[] {
  const tokenList = (art ? [...state.tokens].sort((a, b) => tokenSquares(b) - tokenSquares(a)) : state.tokens).filter((t) => !unseen(t))
    // (whoever is up on the wall over whoever walks under it)
    .sort((a, b) => Number(!!a.up) - Number(!!b.up));
  return tokenList.map((token) => {
    const dragging = drag?.id === token.id;
    const at: Stance & { up?: number } = { ...stanceOf(token), up: posOf(token).up, ...(dragging && drag.far ? { x: drag.at.x, y: drag.at.y, up: dragUp } : {}) };
    const rotation = faceSeats && token.kind === 'player' ? SIDE_ROTATION[seatSide(token.ownerId)] : 0;
    const conditions = token.conditions ?? [];
    const spells = spellsOn(token, state.tokens);
    const out = downState(token, state);
    // Dying: a "dying" tag instead of the conditions (a dead or dropped creature just lies there).
    const shown = out === 'dying' ? ['dying'] : conditions.filter((c) => c !== 'unconscious');
    const conditionText = shown.length ? `${shown[0]}${shown.length > 1 ? ` +${shown.length - 1}` : ''}`.replace(/^[a-z]+/, (w) => mapText(w)) : null;
    const why = unseenBy(token);
    const pic = tokenSprite(art, token, state);
    const span = spanOf(token) || 1;
    // (in a fight, everyone sees who is badly hurt)
    const bloodied = !!state.combat && !out && isHurt(state, token);
    return { token, dragging, at, rotation, spells, out, conditionText, bloodied, why, pic, span };
  });
}

/** The things tapped: each glows in its own shape (creatures have their own light under them). */
export function pickedSpots({
  state,
  place,
  doorList,
  containers,
  selectedDoorId,
  selectedEntranceId,
  selectedTrapId,
  selectedContainerKey,
  waking,
  chosen,
}: Pick<Props, 'state' | 'selectedDoorId' | 'selectedEntranceId' | 'selectedTrapId' | 'selectedContainerKey' | 'waking' | 'chosen'> & {
  place: RoomState['place'];
  doorList: Door[];
  containers: Container[];
}): Picked[] {
  const picked: Picked[] = [];
  if (place) {
    const door = selectedDoorId ? doorList.find((d) => d.id === selectedDoorId) : undefined;
    if (door) {
      const { open, broken } = doorState(state.doors ?? {}, door);
      // (an open door's leaf stands turned on its hinge, as DoorLayer draws it)
      const turn = open && !broken ? (-80 * Math.PI) / 180 : 0;
      const at = { x: -door.w / 2 + (Math.cos(turn) * door.w) / 2, y: (Math.sin(turn) * door.w) / 2 };
      const [cos, sin] = [Math.cos(door.a), Math.sin(door.a)];
      picked.push({ x: door.x + at.x * cos - at.y * sin, y: door.y + at.x * sin + at.y * cos, w: door.w, h: 0.3, a: door.a + turn });
    }
    const way = place.entrances.find((e) => e.id === selectedEntranceId && !e.embedded);
    if (way) picked.push({ x: way.x, y: way.y, w: 1.3, h: 1.3, a: 0 });
    const trap = state.traps?.find((t) => t.id === selectedTrapId);
    if (trap) picked.push({ x: trap.x, y: trap.y, w: trap.r, h: trap.r, a: 0 });
    const box = selectedContainerKey ? containers.find((c) => c.key === selectedContainerKey) : undefined;
    const thing = box && place.features.find((f) => f.t === 'furniture' && f.kind === box.kind && f.x === box.x && f.y === box.y);
    // (the pictures keep their shape, so they fill a little less than their box)
    if (thing?.t === 'furniture') picked.push({ x: thing.x, y: thing.y, w: thing.w * 0.75, h: thing.h * 0.75, a: thing.a });
    for (const p of waking ?? []) picked.push({ x: p.x, y: p.y, w: 0.4, h: 0.4, a: 0 });
  }
  if (chosen && 'at' in chosen) picked.push({ x: chosen.at.x, y: chosen.at.y, w: 0.5, h: 0.5, a: 0 });
  return picked;
}

export function overlaySpec({
  state,
  camera,
  px,
  tex,
  art,
  place,
  settings,
  tool,
  tokenInfo,
  selectedTokenId,
  chosen,
  currentTokenId,
  lit,
  preview,
  coverMarks,
  targets,
  showHp,
  drag,
  dragEnd,
  dragSpan,
  way,
  goer,
  noWay,
  moveWorld,
  stanceOf,
  seatSide,
  faceSeats,
  local,
  highlight,
  localHighlight,
  field,
  aims,
  areaShapes,
  strikes,
  walls,
  closedRoofs,
  roofs,
  showLocks,
  entranceR,
  doorList,
  picked,
  encounterRows,
  tableArea,
  bubbles,
}: Pick<Props, 'state' | 'camera' | 'tool' | 'selectedTokenId' | 'chosen' | 'currentTokenId' | 'coverMarks' | 'targets' | 'showHp' | 'faceSeats' | 'localHighlight' | 'aims' | 'strikes' | 'showLocks' | 'bubbles'> & {
  px: number;
  tex: boolean;
  art: LoadedArt | null;
  place: RoomState['place'];
  settings: ReturnType<typeof useSettings>;
  tokenInfo: TokenInfo[];
  lit: Props['inArea'];
  preview: OverlaySpec['preview'];
  drag: Drag | null;
  dragEnd: Point | null;
  dragSpan: number;
  way: Way | null;
  goer: Token | null;
  noWay: string | null;
  moveWorld: MoveWorld;
  stanceOf: (t: Token) => Stance;
  seatSide: (ownerId: string | null) => keyof typeof SIDE_ROTATION;
  local: Highlights;
  highlight: Highlights;
  field: Field | null;
  areaShapes: { area: Area; d: string; label: Point }[];
  walls: OverlaySpec['effects']['walls'];
  closedRoofs: Point[][];
  roofs: NonNullable<Props['roofs']>;
  entranceR: number;
  doorList: Door[];
  picked: Picked[];
  encounterRows: number[];
  tableArea: { w: number; h: number; center: Point } | null;
}): OverlaySpec {
  const tagSize = tagSizes(
    tokenInfo.map(({ token, dragging, at, span }) => {
      const tapped = selectedTokenId === token.id || (!!chosen && 'tokenIds' in chosen && chosen.tokenIds.includes(token.id));
      return { id: token.id, x: at.x, y: at.y, span, label: token.label, rank: dragging || tapped || currentTokenId === token.id ? 0 : token.kind === 'player' ? 1 : 2 };
    }),
    camera.scale,
  );
  const specOf = ({ token, dragging, at, rotation, spells, out, conditionText, bloodied, why, pic, span }: TokenInfo): TokenSpec => {
    const sp = pic !== null && art ? art.index.sprites[pic] : null;
    // (the picture drawn one square across, as the old map did: k units per sprite pixel)
    const k = sp ? 1 / sp.fw / sp.u : 0;
    return {
      id: token.id,
      x: at.x,
      y: at.y,
      span,
      color: token.color,
      label: token.label,
      kind: token.kind,
      look: (at.a * Math.PI) / 180,
      size: at.size ?? 1,
      rotation,
      chosen: chosen && 'tokenIds' in chosen && chosen.tokenIds.includes(token.id) ? Math.round((1.08 + (2 * Math.max(0.5, 16 * px)) / span) * 10) / 10 : 0,
      selected: selectedTokenId === token.id,
      dragging,
      hidden: !!token.hidden,
      current: currentTokenId === token.id,
      out: out === 'out' || out === 'dying' || out === 'stable' ? out : null,
      bleeds: bleeds(token.stats),
      editing: !!tool,
      pic:
        sp && art
          ? { url: art.urls[sp.a], sx: sp.x * art.k, sy: sp.y * art.k, sw: sp.w * art.k, sh: sp.h * art.k, x: -sp.cx * k, y: -sp.cy * k, w: sp.w * k, h: sp.h * k, key: `${pic}` }
          : null,
      inArea: lit?.some((x) => x.id === token.id) ? (lit.find((x) => x.id === token.id)!.ally ? 'ally' : (preview?.element ?? 'magic')) : null,
      condition: conditionText ? { text: conditionText, dying: out === 'dying' } : null,
      tag: tagSize.get(token.id) ?? 1,
      // (zoomed out the word would be too small to read)
      bloodied: bloodied ? (camera.scale * span < 45 ? '' : mapText('Bloodied')) : null,
      spells: spells.length,
      cover: coverMarks?.[token.id] ? String(coverMarks[token.id]) : null,
      unseen: !!why,
      outOfReach: targets?.[token.id] === 'no',
      up: !!at.up,
      hp: showHp && token.stats?.hp ? { current: token.stats.hp.current, max: token.stats.hp.max } : null,
    };
  };
  // Where they mean to go, someone pale stands already (not while they are dragged there themselves).
  const goes = way && way.line.length > 1 && !drag ? tokenInfo.find((x) => x.token.id === goer!.id) : undefined;
  const ghost: TokenSpec | null = goes
    ? { ...specOf({ ...goes, at: { ...goes.at, x: way!.at.x, y: way!.at.y, a: (Math.atan2(way!.at.y - way!.line[way!.line.length - 2].y, way!.at.x - way!.line[way!.line.length - 2].x) * 180) / Math.PI } }), id: 'ghost', ghost: true, tag: 0, dragging: true, current: false, chosen: 0, condition: null, bloodied: null, spells: 0, hp: null, cover: null, outOfReach: false }
    : null;
  const effects: OverlaySpec['effects'] = {
    scenes: [...new Set(strikes?.map((s) => s.scene) ?? [])],
    walls,
    roofs: roofs === 'see-through' ? NO_ROOFS : closedRoofs,
    areas: state.areas.map((a) => a.id),
    fight: !!state.combat,
    calm: settings.effects === 'calm',
    blood: settings.blood === 'on',
    small: smallScreen,
  };
  return {
    px,
    tex,
    pale: !place || place.ground === 'paper' || climateOf(place) === 'snow',
    // (the one being aimed comes first: it wins over a shared one round the same creature)
    reach: [local, highlight].flatMap((h) => h?.reach ?? []).filter((r, i, all) => all.findIndex((x) => x.id === r.id) === i),
    targets: tokenInfo.flatMap(({ token, at, span }) => {
      const can = targets?.[token.id];
      return can && can !== 'no' ? [{ id: token.id, x: at.x, y: at.y, size: span, stroke: can === 'far' ? 'far' : localHighlight?.kind === 'spell' ? 'charm' : 'reach' }] : [];
    }),
    aims: (aims ?? []).flatMap(({ from, to, lit }) => {
      const [a, b] = [from, to].map((id) => state.tokens.find((t) => t.id === id));
      return a && b ? [{ id: from, from: { x: stanceOf(a).x, y: stanceOf(a).y }, to: { x: stanceOf(b).x, y: stanceOf(b).y }, strong: !!lit }] : [];
    }),
    fields: [highlight?.field, local?.field, field].flatMap((f) => (f ? [f] : [])).filter((f, i, all) => all.findIndex((x) => x.key === f.key) === i),
    areas: areaShapes.map(({ area, d, label: at }) => {
      const caster = state.tokens.find((t) => t.id === area.tokenId);
      const rot = faceSeats && caster?.kind === 'player' ? SIDE_ROTATION[seatSide(caster.ownerId)] : 0;
      return { id: area.id, d, element: elementOf(area.label), label: area.label, at, rot };
    }),
    labels: areaShapes.map(({ area, label: at }) => {
      const caster = state.tokens.find((t) => t.id === area.tokenId);
      const rot = faceSeats && caster?.kind === 'player' ? SIDE_ROTATION[seatSide(caster.ownerId)] : 0;
      return { area: area.id, text: area.label, x: at.x, y: at.y, rot, size: 0.34 };
    }),
    effects,
    preview,
    traps: place
      ? (state.traps ?? []).map((t) => {
          const pit = !!t.sprung && (t.kind === 'pit' || t.kind === 'spiked-pit');
          const dm = !!showLocks;
          return {
            id: t.id,
            x: t.x,
            y: t.y,
            r: t.r,
            pit,
            found: !!t.found,
            disarmed: !!t.disarmed,
            label: dm || t.found ? `${TRAPS[t.kind].name}${t.disarmed ? ' (disarmed)' : t.sprung && !pit ? ' (sprung)' : ''}` : null,
          };
        })
      : [],
    entrances: place
      ? place.entrances.filter((e) => !e.embedded).map((e) => ({ id: e.id, x: e.x, y: e.y, icon: ENTRANCE_ICON[e.kind], kind: e.kind, hidden: !!e.hidden, r: entranceR, object: !tex && (e.kind === 'cave' || e.kind === 'deeper' || e.kind === 'up') }))
      : [],
    secretDoors: showLocks ? doorList.filter((d) => isHiddenDoor(state.doors, d)).map((d) => ({ x: d.x, y: d.y, w: d.w, a: d.a })) : [],
    picked,
    encounters: place?.encounters?.map((m, i) => ({ x: m.x, y: m.y, dy: encounterRows[i] ?? 1.75, text: `${m.count} × ${m.monster.replace(/-/g, ' ')}` })) ?? [],
    frame: tableArea ? { x: tableArea.center.x - tableArea.w / 2, y: tableArea.center.y - tableArea.h / 2, w: tableArea.w, h: tableArea.h } : null,
    // (from where one is drawn, not from the middle of its square)
    path: way && goer ? { line: way.line.map((p, i) => (i || drag ? p : { ...p, x: stanceOf(goer).x, y: stanceOf(goer).y })), over: way.over, at: way.at, span: Math.max(1, spanOf(goer)) } : null,
    tokens: [...(ghost ? [ghost] : []), ...tokenInfo.map(specOf)],
    // (the DM sees every exit's name; the table and the phones once the party is near it)
    bubbles: bubbles ? speechBubbles(state.tokens.map((t) => ({ ...t, ...stanceOf(t) })), bubbles) : [],
    scene: state.placeId,
    wayOf: (id, from, to) => {
      const t = state.tokens.find((x) => x.id === id);
      const plan = t && wayTo({ ...moveWorld, budget: { left: DRAG_SEARCH } }, { ...t, ...from, up: undefined }, to, { fight: false });
      return plan && 'route' in plan ? plan.route.steps : [from, to];
    },
    // (walking about nobody counts feet: only why it can't go there)
    distance: way && goer
      ? { lines: way.lines, x: way.at.x, y: way.at.y + spanOf(goer) / 2 + 0.2, over: way.over }
      : noWay && dragEnd
        ? { lines: [dragText(noWay)], x: dragEnd.x, y: dragEnd.y + dragSpan / 2 + 0.2, over: true }
        : null,
  };
}

type Field = NonNullable<OverlaySpec['fields']>[number];
type Highlights = { field: Field | null; reach: OverlaySpec['reach'] } | null;

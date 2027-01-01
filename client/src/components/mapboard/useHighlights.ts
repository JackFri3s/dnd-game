// What a move or a spell can reach: the ranges lit on the ground, the spell areas and the one being aimed,
// the way a creature would take, and telling the other screens what is being chosen here.

import { useEffect, useMemo, useRef } from 'react';
import { sameSide } from '../../../../shared/spells.ts';
import { wayTo } from '../../../../shared/walk.ts';
import type { Aiming, Area, Highlight, RoomState, Token } from '../../../../shared/protocol.ts';
import { coverBetween } from '../../../../shared/cover.ts';
import { fromCaster, geometryOfArea, geometryPath, inAreaSquares, squaresOfArea, type Point } from '../../../../shared/geometry.ts';
import { cellsOf, snapToSquare, spanOf, squaresCovered, type Box, type Step } from '../../../../shared/grid.ts';
import { planMove, reachable, type MoveWorld } from '../../../../shared/movement.ts';
import { heightAt } from '../../../../shared/rampart.ts';
import { tallNear } from '../../../../shared/solid.ts';
import { allWalls, doorLine, doorState } from '../../../../shared/places.ts';
import { sightBlockers } from '../../../../shared/vision.ts';
import type { Stance } from '../../../../shared/stand.ts';
import { mapText } from '../../i18n.ts';
import type { ReachSpec, Stroke } from '../../board/reach.ts';
import { elementOf } from '../../board/elements.ts';
import { formatDistance, type useSettings } from '../../settings.ts';
import { moveLeft } from '../fight.ts';
import { DRAG_SEARCH, dragText } from './helpers.ts';
import type { AreaPreview, Drag, Props } from './types.ts';

/** What goes out from a creature on every side reads as a round light (its corner squares stay in it). */
const softCorners = (a: { shape: Area['shape'] }) => (a.shape === 'emanation' ? 1 : 0);

/** A moment to draw what was tapped before the other screens hear of it, and then not too often. */
const TELL_MS = 90;

export function useHighlights({
  state,
  posOf,
  stanceOf,
  unseen,
  fight,
  pending,
  drag,
  movedFt,
  localHighlight,
  aimsOf,
  areaPreview,
  inArea,
  moveAnywhere,
  goTo,
  reachOf,
  unit,
  onAim,
}: Pick<Props, 'state' | 'movedFt' | 'localHighlight' | 'aimsOf' | 'areaPreview' | 'inArea' | 'moveAnywhere' | 'goTo' | 'reachOf' | 'onAim'> & {
  posOf: (t: Token) => Step;
  stanceOf: (t: Token) => Stance;
  unseen: (t: Token) => boolean;
  fight: boolean;
  pending: Record<string, Step & { face?: number }>;
  drag: Drag | null;
  unit: ReturnType<typeof useSettings>['unit'];
}) {
  // ---- movement and range highlights, in squares ----
  // What a move needs to know: the map with its doors as they are now, spell areas, creatures.
  const moveWorld: MoveWorld = useMemo(
    () => ({ board: state.board, place: state.place ? { ...state.place, doors: state.doors ?? {} } : null, areas: state.areas, tokens: state.tokens }),
    [state.board, state.place, state.doors, state.areas, state.tokens],
  );
  /** The squares a creature can still get to with this many feet, as light on the ground. */
  const fieldFor = (t: Token, feet: number) => {
    const at = posOf(t);
    const squares = squaresCovered(reachable(moveWorld, { ...t, ...(fight ? at : snapToSquare(at, spanOf(t) || 1)), up: at.up }, feet).map((r) => r.at), spanOf(t) || 1);
    const reach = feet / 5 + 3;
    const shut = moveWorld.place?.features.flatMap((f) => (f.t === 'door' && !doorState(moveWorld.place!.doors, f).open ? [doorLine(f)] : [])) ?? [];
    const walls = moveWorld.place ? [...allWalls(moveWorld.place), ...shut].filter((w) => Math.min(w[0], w[2]) < at.x + reach && Math.max(w[0], w[2]) > at.x - reach && Math.min(w[1], w[3]) < at.y + reach && Math.max(w[1], w[3]) > at.y - reach) : [];
    // (friends between the lit squares stand in the light too)
    for (const o of state.tokens) {
      if (o.left || unseen(o) || !sameSide(t, o)) continue;
      for (const c of squaresCovered([posOf(o)], spanOf(o) || 1)) {
        const [x, y] = c.split(',').map(Number);
        if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => squares.has(`${x + dx},${y + dy}`))) squares.add(c);
      }
    }
    const from = stanceOf(t);
    return { key: `${from.x},${from.y},${feet}/${[...squares].join(' ')}/${shut.length}`, squares, walls, tall: tallNear(state.place?.features, at, reach), from: { x: from.x, y: from.y }, reach: feet / 5 + (spanOf(t) || 1) / 2 - 0.5 };
  };
  const squaresFor = (h: Highlight | null | undefined) => {
    const t = h && state.tokens.find((x) => x.id === h.tokenId);
    if (!h || !t) return null;
    const at = posOf(t);
    const span = spanOf(t) || 1;
    if (h.kind === 'move') {
      // The squares it can still reach this turn: walls, closed doors and creatures in the way,
      // difficult ground costing double.
      return { field: fieldFor(t, Math.max(0, h.feet - (movedFt?.(t) ?? 0))), reach: [] };
    }
    // A range counts squares from the creature's space (diagonals too).
    const range = (feet: number, stroke: Stroke): ReachSpec => {
      const squares = Math.floor(feet / 5 + 1e-6);
      const box = cellsOf(at, span);
      return { id: `${t.id} ${stroke === 'far' ? 'far' : 'near'}`, stroke, box, squares, ...behindWalls(state.place, state.doors, at, box, squares), board: state.board };
    };
    const near = h.kind === 'spell' ? 'magic' : h.longFeet || h.feet > 15 ? 'shot' : 'reach';
    return { field: null, reach: [...(h.longFeet ? [range(h.longFeet, 'far')] : []), range(h.feet, near)] };
  };
  const highlight = useMemo(() => squaresFor(state.highlight), [state.highlight, moveWorld, pending, movedFt]); // eslint-disable-line react-hooks/exhaustive-deps
  const sameAsShared =
    !!localHighlight && !!state.highlight && localHighlight.tokenId === state.highlight.tokenId && localHighlight.kind === state.highlight.kind && localHighlight.feet === state.highlight.feet;
  const local = useMemo(() => (sameAsShared ? null : squaresFor(localHighlight)), [sameAsShared, localHighlight, moveWorld, pending, movedFt]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- spell areas (their true shape; who is in them goes by the squares, see geometry.ts), and the one being aimed ----
  const areaShapes = useMemo(
    () => {
      // Each spell's name sits on the top edge of its area, not on the caster's token, and
      // names that would land on the same spot stack instead of piling up.
      const labels: Point[] = [];
      return state.areas.map((a) => {
        const g = geometryOfArea(a, state.tokens);
        // Circles and squares: above the top edge. Cones and lines: beyond their far end.
        const far = (p: Point) => Math.hypot(p.x - a.origin.x, p.y - a.origin.y);
        const reach = a.shape === 'cone' || a.shape === 'line';
        const top =
          g.kind === 'circle'
            ? { x: g.cx, y: g.cy - g.r }
            : reach
              ? g.points.reduce((best, p) => (far(p) > far(best) ? p : best), g.points[0])
              : g.points.reduce((best, p) => (p.y < best.y ? p : best), g.points[0]);
        const label = { x: top.x, y: top.y - 0.12 };
        while (labels.some((l) => Math.abs(l.x - label.x) < 2 && Math.abs(l.y - label.y) < 0.4)) label.y -= 0.42;
        labels.push(label);
        return { area: a, d: geometryPath(g, softCorners(a)), label };
      });
    },
    [state.areas, state.tokens],
  );
  // (what someone else is aiming shows the same, when nothing is aimed here)
  const theirs = aimsOf?.find((a) => a.kind === 'area' && state.tokens.some((t) => t.id === a.area.tokenId));
  const aimed: AreaPreview | null = areaPreview ?? (theirs?.kind === 'area' ? theirs.area : null);
  const lit = useMemo(() => {
    if (areaPreview || !aimed) return inArea;
    const caster = state.tokens.find((t) => t.id === aimed.tokenId)!;
    const squares = squaresOfArea(aimed, state.tokens);
    return state.tokens
      .filter((t) => !unseen(t) && !t.left && !t.conditions?.includes('dead') && inAreaSquares(squares, t) && (t.id !== caster.id || !fromCaster(aimed, aimed.rangeFt)))
      .map((t) => ({ id: t.id, ally: sameSide(caster, t) }));
  }, [aimed, areaPreview, inArea, state.tokens]); // eslint-disable-line react-hooks/exhaustive-deps
  const preview = useMemo(
    () => (aimed ? { d: geometryPath(geometryOfArea(aimed, state.tokens), softCorners(aimed)), element: elementOf(aimed.damage || aimed.label) } : null),
    [aimed, state.tokens],
  );

  // ---- the way there while dragging a token, or once a spot is chosen: square by square ----
  const dragToken = drag ? state.tokens.find((t) => t.id === drag.id) : null;
  const dragSpan = dragToken ? spanOf(dragToken) || 1 : 1;
  const dragEnd = drag ? (fight ? snapToSquare(drag.at, dragSpan, state.board) : { x: Math.round(drag.at.x * 20) / 20, y: Math.round(drag.at.y * 20) / 20 }) : null;
  const dragUp = drag && dragEnd ? heightAt(state.place?.features, dragEnd, !!drag.from.up, dragSpan) || undefined : undefined;
  // (asked again at each new square, not at every bit of a move)
  const dragKey = drag && dragEnd ? `${drag.id}:${Math.floor(dragEnd.x)},${Math.floor(dragEnd.y)}:${drag.far}` : '';
  // (walking about it only says why it can't go there)
  const noWay = useMemo(() => {
    if (!drag?.far || !dragToken || !dragEnd || fight) return null;
    const plan = wayTo({ ...moveWorld, budget: { left: DRAG_SEARCH } }, { ...dragToken, ...drag.from }, dragEnd, { dm: moveAnywhere, fight });
    return ('error' in plan && plan.error) || null;
  }, [dragKey, moveWorld]); // eslint-disable-line react-hooks/exhaustive-deps
  // In a fight: whose way is shown (dragged here, chosen here, or as someone else means to go).
  const turnOf = state.combat?.order[state.combat.turn]?.tokenId;
  const shared = aimsOf?.find((a) => a.kind === 'move' && a.tokenId === turnOf);
  const going = !fight ? null : drag ? (drag.far && dragEnd ? { tokenId: drag.id, to: dragEnd } : null) : (goTo ?? (shared?.kind === 'move' ? shared : null));
  const goer = going && state.tokens.find((t) => t.id === going.tokenId && !unseen(t));
  // (what is left changes with a Dash too)
  const goerLeft = goer ? moveLeft(state, goer).left : 0;
  const wayKey = goer ? `${goer.id}:${going.to.x},${going.to.y}:${!!drag}:${goerLeft}` : '';
  const way = useMemo(() => {
    if (!goer || !going) return null;
    const from = drag ? drag.from : posOf(goer);
    const plan = planMove({ ...moveWorld, budget: { left: DRAG_SEARCH } }, { ...goer, ...from }, going.to, !!moveAnywhere && !!drag);
    const left = goerLeft;
    const turn = state.combat!.round > 0 && state.combat!.order[state.combat!.turn]?.tokenId === goer.id;
    if ('error' in plan) return { line: [], at: plan.to, over: true, lines: plan.error ? [dragText(plan.error)] : [] };
    const ft = plan.route.squares * 5;
    const over = turn && ft > left + 0.5;
    const feet = formatDistance(Math.round(ft), unit);
    const rough = plan.route.squares > plan.route.steps.length - 1 ? ` · ${mapText('rough ground')}` : '';
    return { line: plan.route.steps, at: plan.to, over, lines: [feet + rough, ...(turn ? [over ? mapText('over speed') : mapText(`${formatDistance(Math.round(left - ft), unit)} left`)] : [])] };
  }, [wayKey, moveWorld, unit]); // eslint-disable-line react-hooks/exhaustive-deps
  // The light over where one can get to: while choosing the way, and for whoever's turn it is here.
  const reacher = fight ? (goer && state.combat!.order[state.combat!.turn]?.tokenId === goer.id ? goer : state.tokens.find((t) => t.id === reachOf)) : undefined;
  const reachLeft = reacher ? moveLeft(state, reacher).left : 0;
  const field = useMemo(() => (reacher && reachLeft >= 5 && !areaPreview ? fieldFor(reacher, reachLeft) : null), [reacher?.id, reachLeft, moveWorld, pending, !!areaPreview]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tells the other screens what is being chosen here, a moment after it shows here.
  const mine: Aiming | null = areaPreview ? { kind: 'area', area: areaPreview } : going && goer && (drag || goTo) ? { kind: 'move', tokenId: goer.id, to: going.to } : null;
  const mineKey = onAim && mine ? JSON.stringify(mine) : '';
  const told = useRef({ key: '', at: 0 });
  useEffect(() => {
    if (!onAim || told.current.key === mineKey) return;
    const timer = setTimeout(
      () => {
        told.current = { key: mineKey, at: Date.now() };
        onAim(mine);
      },
      mineKey ? Math.max(0, told.current.at + TELL_MS - Date.now()) : 0,
    );
    return () => clearTimeout(timer);
  }, [mineKey]); // eslint-disable-line react-hooks/exhaustive-deps

  return { moveWorld, highlight, local, areaShapes, aimed, lit, preview, dragSpan, dragEnd, dragUp, noWay, goer, way, field, reacher };
}

const NOTHING_BEHIND: Pick<ReachSpec, 'behind' | 'walls'> = { behind: new Set(), walls: [] };
/** Squares looked at round someone: beyond that a range is a matter of distance (who stands behind a wall shows on them). */
const CLOSE = 3;
let lastBehind: { key: string; place: unknown; doors: unknown; out: Pick<ReachSpec, 'behind' | 'walls'> } | null = null;
/** The squares close by that a wall cuts off (Total Cover), and the walls there: a reach stops at them. */
function behindWalls(place: RoomState['place'], doors: RoomState['doors'], at: Step, box: Box, squares: number): Pick<ReachSpec, 'behind' | 'walls'> {
  if (!place || squares > CLOSE) return NOTHING_BEHIND;
  const key = JSON.stringify([at.x, at.y, at.up, box, squares]);
  if (lastBehind?.key === key && lastBehind.place === place && lastBehind.doors === doors) return lastBehind.out;
  const [x0, y0, x1, y1] = [box.x0 - squares, box.y0 - squares, box.x1 + squares, box.y1 + squares];
  const walls = sightBlockers(place, doors).filter((w) => Math.min(w[0], w[2]) < x1 && Math.max(w[0], w[2]) > x0 && Math.min(w[1], w[3]) < y1 && Math.max(w[1], w[3]) > y0);
  const behind = new Set<string>();
  if (walls.length)
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (coverBetween(place, doors, at, { x: x + 0.5, y: y + 0.5, up: at.up }).level === 'total') behind.add(`${x},${y}`);
  lastBehind = { key, place, doors, out: { behind, walls } };
  return lastBehind.out;
}

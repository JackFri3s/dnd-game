import { spellsOn } from '../../../shared/spells.ts';
import { mapText } from '../i18n.ts';
import { FogLayer, unseenText, useSight, type FogMode } from './FogLayer.tsx';
import { WeatherLayer } from './WeatherLayer.tsx';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { type Area, type Highlight, type RoomState, type Token } from '../../../shared/protocol.ts';
import { coverText, type CoverLevel } from '../../../shared/cover.ts';
import {
  clampToBoard,
  dist,
  geometryOfArea,
  geometryPath,
  onBoard,
  squaresOfArea,
  type Point,
} from '../../../shared/geometry.ts';
import { cellsOf, snapToSquare, spanOf, squaresCovered, squaresPath, squaresText } from '../../../shared/grid.ts';
import { planMove, reachable, type MoveWorld } from '../../../shared/movement.ts';
import { SIDE_ROTATION, facingSide } from '../seats.ts';
import { formatDistance, useSettings } from '../settings.ts';
import type { Entrance } from '../../../shared/places.ts';
import { DoorLayer, EntranceMarkers, EntranceNames, PlaceLayer, TrapLayer, placeView } from './PlaceLayer.tsx';
import type { Trap } from '../../../shared/traps.ts';
import { inBuilding, type Door } from '../../../shared/places.ts';
import { shownView } from '../camera.ts';
import { downState } from '../down.ts';
import { useArt } from '../art.ts';
import { ArtDefs, TokenClips, TokenPicture, tokenSprite, tokenSquares } from './ArtSprites.tsx';

export interface Camera {
  x: number; // centre of the view, in map units (1 unit = 5 ft)
  y: number;
  scale: number; // screen pixels per map unit
}

/** A map tool that takes presses on the map (the DM's map editor). */
export interface MapTool {
  /** A press on the map: return true to take it (the map then doesn't pan). */
  down(at: Point): boolean;
  move(at: Point): void;
  up(at: Point): void;
  /** Drawn over the map (handles, the shape being drawn). `px` is one screen pixel in map units. */
  overlay?: (px: number) => ReactNode;
}

/** An area being aimed (not placed yet), drawn dashed. */
export type AreaPreview = Omit<Area, 'id' | 'placedBy' | 'at'>;

interface Props {
  state: RoomState;
  camera: Camera;
  /** Phones and the DM can pan and zoom their own view; the Main Screen can't. */
  onCameraChange?: (camera: Camera) => void;
  canDrag: (token: Token) => boolean;
  onMoveToken: (token: Token, to: Point) => Promise<unknown>;
  selectedTokenId?: string | null;
  onSelectToken?: (token: Token | null) => void;
  /** Turn token labels to face the player sitting at the token owner's seat (Main Screen). */
  faceSeats?: boolean;
  /** DM only: show (and let them drag) the area the Main Screen is showing. */
  tableFrame?: { onMove: (center: Point) => void; following?: boolean; onFollow?: () => void };
  /** Tapping the map (e.g. to aim a spell). */
  onTapMap?: (at: Point) => void;
  /** A spell area being aimed. */
  areaPreview?: AreaPreview | null;
  /** How far a token has moved this turn (combat), to count its remaining movement. */
  movedFt?: (token: Token) => number;
  /** Whose turn it is in combat. */
  currentTokenId?: string | null;
  /** DM: show monsters' hit points under their tokens. */
  showHp?: boolean;
  /** A range shown only on this screen (dashed), before it is shown on the table. */
  localHighlight?: Highlight | null;
  /** Tapping a door, cave mouth or stairs. */
  onTapEntrance?: (entrance: Entrance) => void;
  selectedEntranceId?: string | null;
  /** The DM's map editor: takes presses, tokens can't be dragged meanwhile. */
  tool?: MapTool | null;
  /** Tapping a door (open or close it; the DM can also lock it). */
  onTapDoor?: (door: Door) => void;
  selectedDoorId?: string | null;
  /** DM: show which doors are locked. */
  showLocks?: boolean;
  /** Roofs: lifted where the party is inside (default), or see-through everywhere (DM). */
  roofs?: 'party' | 'see-through';
  /** Fog of war: whose eyes count ('mine': a player's own character; 'party': the Main Screen; 'dm': all, faintly). */
  fog?: FogMode;
  meId?: string;
  /** While aiming: the cover each possible target has from the attacker. */
  coverMarks?: Record<string, CoverLevel> | null;
  /** While aiming an area: the creatures inside it (allies get a warning ring). */
  inArea?: { id: string; ally: boolean }[];
  /** Tapping a trap (players: one they found; the DM: any). */
  onTapTrap?: (trap: Trap) => void;
  /** What people just said, by token: shown as speech bubbles. */
  bubbles?: Record<string, string>;
  selectedTrapId?: string | null;
  /**
   * How much of each edge is covered by controls floating over the map (pixels): the camera's
   * centre is then the middle of the part that shows, not of the whole board.
   */
  inset?: { top?: number; right?: number; bottom?: number; left?: number };
  /** Where the art's credit goes (the Main Screen's left corner has the game's name and code). */
  creditRight?: boolean;
  /** The DM: dragged tokens go through walls and creatures (the path still counts the squares). */
  moveAnywhere?: boolean;
}

const MIN_SCALE = 8;

// Paper textures (drawn by the browser from SVG noise) for the parchment style.
const GRAIN = `data:image/svg+xml;utf8,${encodeURIComponent(
  "<svg xmlns='http://www.w3.org/2000/svg' width='256' height='256'><filter id='g'><feTurbulence type='fractalNoise' baseFrequency='0.8' numOctaves='3' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0.36 0 0 0 0 0.26 0 0 0 0 0.13 0 0 0 0.2 0'/></filter><rect width='256' height='256' filter='url(#g)'/></svg>",
)}`;
const STAINS = `data:image/svg+xml;utf8,${encodeURIComponent(
  "<svg xmlns='http://www.w3.org/2000/svg' width='768' height='768'><filter id='s'><feTurbulence type='fractalNoise' baseFrequency='0.005' numOctaves='4' seed='5' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0.5 0 0 0 0 0.36 0 0 0 0 0.16 0 0 0 0.6 -0.25'/></filter><rect width='768' height='768' filter='url(#s)'/></svg>",
)}`;
const MAX_SCALE = 220;

/** Draws the map (on its 5 ft squares) with its tokens. Used on the Main Screen, phones and the DM device. */
export function MapBoard({
  state,
  camera,
  onCameraChange,
  canDrag,
  onMoveToken,
  selectedTokenId,
  onSelectToken,
  faceSeats,
  tableFrame,
  onTapMap,
  areaPreview,
  movedFt,
  currentTokenId,
  showHp,
  localHighlight,
  onTapEntrance,
  selectedEntranceId,
  tool,
  onTapDoor,
  selectedDoorId,
  showLocks,
  roofs = 'party',
  fog,
  meId,
  coverMarks,
  inArea,
  onTapTrap,
  bubbles,
  selectedTrapId,
  inset,
  creditRight,
  moveAnywhere,
}: Props) {
  const sight = useSight(state, fog ?? 'dm', meId);
  const art = useArt();
  // Players' screens show only the creatures their characters can see.
  const unseen = (t: Token) => !!sight && fog !== 'dm' && t.kind !== 'player' && !sight.sight.sees(t);
  // The DM's map marks the creatures the party can't see, and says why (players don't get them).
  const unseenBy = (t: Token) => (sight && fog === 'dm' && t.kind !== 'player' && !t.hidden ? sight.sight.why(t) : null);
  const toolPointer = useRef<number | null>(null);
  const { unit } = useSettings();
  const boxRef = useRef<HTMLDivElement>(null);
  const layerRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [size, setSize] = useState({ w: 0, h: 0 });
  // While panning or zooming, the camera lives here and the drawn layers are just moved
  // (by the graphics card); the map is only drawn again when the gesture ends.
  const live = useRef<Camera>(camera);
  const gesturing = useRef(false);
  const wheelTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The layers are drawn a bit bigger than the screen, so panning doesn't show empty edges.
  const margin = { x: Math.round(size.w * 0.25), y: Math.round(size.h * 0.25) };
  // Where the camera's centre is on the board: the middle of what isn't covered.
  const mid = {
    x: Math.max(0, size.w + (inset?.left ?? 0) - (inset?.right ?? 0)) / 2,
    y: Math.max(0, size.h + (inset?.top ?? 0) - (inset?.bottom ?? 0)) / 2,
  };
  // A token being dragged: where it started and where the finger/mouse is now (map units).
  const [drag, setDrag] = useState<{ id: string; from: Point; at: Point } | null>(null);
  // Moves sent to the server but not yet confirmed, shown right away.
  const [pending, setPending] = useState<Record<string, Point>>({});
  const [frameDrag, setFrameDrag] = useState<{ start: Point; offset: Point } | null>(null);
  const frameGrab = useRef<Point | null>(null);
  const pointers = useRef(new Map<number, Point>()); // screen positions, for panning/pinching
  const pinch = useRef<{ dist: number; scale: number } | null>(null);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The painted map is only drawn again when the zoom changes or the view has moved past
  // the extra margin drawn around it: panning a little costs no drawing at all.
  const [paintedCam, setPaintedCam] = useState<Camera>(camera);
  const painted = useRef(paintedCam);
  painted.current = paintedCam;

  /** Moves the drawn layers to where the live camera is (no drawing). */
  function placeLayers() {
    const now = live.current;
    [painted.current, camera].forEach((base, i) => {
      const el = layerRefs.current[i];
      if (!el) return;
      const k = now.scale / base.scale;
      const cx = mid.x + margin.x;
      const cy = mid.y + margin.y;
      const tx = (base.x - now.x) * now.scale + cx - k * cx;
      const ty = (base.y - now.y) * now.scale + cy - k * cy;
      el.style.transform = k === 1 && Math.abs(tx) < 0.01 && Math.abs(ty) < 0.01 ? '' : `translate(${tx}px, ${ty}px) scale(${k})`;
    });
  }
  // A new camera from outside glides there (a short, smooth move); the end of a gesture is already there.
  const glide = useRef<{ to: Camera; frame: number } | null>(null);
  const gliding = useRef(state.placeId);
  useLayoutEffect(() => {
    // Another place: cut straight there (gliding across a map the party isn't on looks odd).
    const newPlace = gliding.current !== state.placeId;
    gliding.current = state.placeId;
    const same = (a: Camera, b: Camera) => a.x === b.x && a.y === b.y && a.scale === b.scale;
    if (!gesturing.current && !same(live.current, camera) && !(glide.current && same(glide.current.to, camera))) {
      if (glide.current) cancelAnimationFrame(glide.current.frame);
      glide.current = null;
      const from = live.current;
      const far = Math.hypot(from.x - camera.x, from.y - camera.y) > 80;
      if (far || newPlace || !size.w) {
        live.current = camera;
      } else {
        const to = camera;
        const start = performance.now();
        const step = (now: number) => {
          const t = Math.min(1, (now - start) / 380);
          const e = 1 - (1 - t) ** 3;
          live.current = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, scale: from.scale * (to.scale / from.scale) ** e };
          placeLayers();
          if (t < 1 && glide.current) glide.current.frame = requestAnimationFrame(step);
          else glide.current = null;
        };
        glide.current = { to, frame: requestAnimationFrame(step) };
      }
    }
    const p = painted.current;
    const far = Math.abs(p.x - camera.x) * camera.scale > margin.x * 0.7 || Math.abs(p.y - camera.y) * camera.scale > margin.y * 0.7;
    if (!gesturing.current && (p.scale !== camera.scale || far)) setPaintedCam(camera);
    placeLayers();
  });

  function moveCamera(next: Camera) {
    live.current = next;
    placeLayers();
  }
  function endGesture() {
    gesturing.current = false;
    const c = live.current;
    if (c.x !== camera.x || c.y !== camera.y || c.scale !== camera.scale) onCameraChange?.(c);
  }

  // Once the server confirms a move (or the token is moved elsewhere), drop the pending copy.
  useEffect(() => {
    setPending((p) => {
      const next = { ...p };
      for (const t of state.tokens) if (next[t.id] && dist(next[t.id], t) < 0.01) delete next[t.id];
      return next;
    });
  }, [state.tokens]);

  // Another place: nothing from the old map is pending any more.
  useEffect(() => setPending({}), [state.placeId]);

  const toMap = (clientX: number, clientY: number): Point => {
    const rect = boxRef.current!.getBoundingClientRect();
    const c = live.current;
    return {
      x: (clientX - rect.left - mid.x) / c.scale + c.x,
      y: (clientY - rect.top - mid.y) / c.scale + c.y,
    };
  };
  const posOf = (t: Token): Point => pending[t.id] ?? t;

  // ---- movement and range highlights, in squares ----
  // What a move needs to know: the map with its doors as they are now, spell areas, creatures.
  const moveWorld: MoveWorld = useMemo(
    () => ({ board: state.board, place: state.place ? { ...state.place, doors: state.doors ?? {} } : null, areas: state.areas, tokens: state.tokens }),
    [state.board, state.place, state.doors, state.areas, state.tokens],
  );
  const squaresFor = (h: Highlight | null | undefined) => {
    const t = h && state.tokens.find((x) => x.id === h.tokenId);
    if (!h || !t) return null;
    const at = posOf(t);
    const span = spanOf(t) || 1;
    if (h.kind === 'move') {
      // The squares it can still reach this turn: walls, closed doors and creatures in the way,
      // difficult ground costing double.
      const left = Math.max(0, h.feet - (movedFt?.(t) ?? 0));
      const spots = reachable(moveWorld, { ...t, ...at }, left).map((r) => r.at);
      return { kind: h.kind, near: squaresPath(squaresCovered(spots, span)), far: '' };
    }
    // A range counts squares from the creature's space (diagonals too): a square around it.
    const me = cellsOf(at, span);
    const ring = (feet: number) => {
      const n = Math.floor(feet / 5 + 1e-6);
      return `M${me.x0 - n},${me.y0 - n}H${me.x1 + n}V${me.y1 + n}H${me.x0 - n}Z`;
    };
    return { kind: h.kind, near: ring(h.feet), far: h.longFeet ? ring(h.longFeet) : '' };
  };
  const highlight = useMemo(() => squaresFor(state.highlight), [state.highlight, moveWorld, pending, movedFt]); // eslint-disable-line react-hooks/exhaustive-deps
  const sameAsShared =
    !!localHighlight && !!state.highlight && localHighlight.tokenId === state.highlight.tokenId && localHighlight.kind === state.highlight.kind && localHighlight.feet === state.highlight.feet;
  const local = useMemo(() => (sameAsShared ? null : squaresFor(localHighlight)), [sameAsShared, localHighlight, moveWorld, pending, movedFt]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- spell areas (the squares they cover), and the one being aimed ----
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
        return { area: a, d: squaresPath(squaresOfArea(a, state.tokens)), shape: geometryPath(g), label };
      });
    },
    [state.areas, state.tokens],
  );
  const preview = useMemo(
    () => (areaPreview ? { d: squaresPath(squaresOfArea(areaPreview, state.tokens)), shape: geometryPath(geometryOfArea(areaPreview, state.tokens)) } : null),
    [areaPreview, state.tokens],
  );

  // ---- the path and distance while dragging a token: square by square ----
  const dragToken = drag ? state.tokens.find((t) => t.id === drag.id) : null;
  const dragSpan = dragToken ? spanOf(dragToken) || 1 : 1;
  const dragEnd = drag ? snapToSquare(drag.at, dragSpan, state.board) : null;
  const dragKey = drag && dragEnd ? `${drag.id}:${dragEnd.x},${dragEnd.y}` : '';
  const dragInfo = useMemo(() => {
    if (!drag || !dragToken || !dragEnd) return null;
    const plan = planMove(moveWorld, { ...dragToken, ...drag.from }, dragEnd, !!moveAnywhere);
    if ('error' in plan) return { ft: 0, over: false, blocked: true, why: plan.error, steps: [drag.from, dragEnd], difficult: false };
    // Difficult terrain costs double.
    const ft = plan.route.squares * 5;
    const limit = dragToken.speedFt - (movedFt?.(dragToken) ?? 0);
    // Speed only counts in a fight, on that creature's own turn.
    const turn = state.combat?.order[state.combat.turn]?.tokenId;
    const counts = !!state.combat && state.combat.round > 0 && turn === dragToken.id;
    return { ft, over: counts && ft > limit + 0.5, blocked: false, why: '', steps: plan.route.steps, difficult: plan.route.squares > plan.route.steps.length - 1 };
  }, [dragKey, moveWorld]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- panning & zooming (phones and DM) ----
  function onBackgroundPointerDown(e: React.PointerEvent) {
    if (tool && pointers.current.size === 0 && tool.down(toMap(e.clientX, e.clientY))) {
      (e.target as Element).setPointerCapture?.(e.pointerId);
      toolPointer.current = e.pointerId;
      return;
    }
    if (!onCameraChange) {
      if (onTapMap) onTapMap(toMap(e.clientX, e.clientY));
      else onSelectToken?.(null);
      return;
    }
    (e.target as Element).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    gesturing.current = true;
    if (glide.current) {
      cancelAnimationFrame(glide.current.frame);
      glide.current = null;
    }
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), scale: live.current.scale };
    }
  }
  function onBackgroundPointerMove(e: React.PointerEvent) {
    if (toolPointer.current === e.pointerId) {
      tool?.move(toMap(e.clientX, e.clientY));
      return;
    }
    const prev = pointers.current.get(e.pointerId);
    if (!prev || !onCameraChange) return;
    const now = { x: e.clientX, y: e.clientY };
    pointers.current.set(e.pointerId, now);
    const c = live.current;
    if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const scale = clamp((pinch.current.scale * Math.hypot(a.x - b.x, a.y - b.y)) / pinch.current.dist, MIN_SCALE, MAX_SCALE);
      moveCamera({ ...c, scale });
    } else if (pointers.current.size === 1) {
      moveCamera({ ...c, x: c.x - (now.x - prev.x) / c.scale, y: c.y - (now.y - prev.y) / c.scale });
    }
  }
  function onBackgroundPointerUp(e: React.PointerEvent) {
    if (toolPointer.current === e.pointerId) {
      toolPointer.current = null;
      tool?.up(toMap(e.clientX, e.clientY));
      return;
    }
    const start = pointers.current.get(e.pointerId);
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (pointers.current.size === 0 && gesturing.current) endGesture();
    if (start && Math.hypot(start.x - e.clientX, start.y - e.clientY) < 6) {
      if (onTapMap) onTapMap(toMap(e.clientX, e.clientY));
      else onSelectToken?.(null);
    }
  }
  function onWheel(e: React.WheelEvent) {
    if (!onCameraChange) return;
    const c = live.current;
    const scale = clamp(c.scale * Math.exp(-e.deltaY * 0.0015), MIN_SCALE, MAX_SCALE);
    const at = toMap(e.clientX, e.clientY);
    gesturing.current = true;
    moveCamera({ scale, x: at.x - (at.x - c.x) * (c.scale / scale), y: at.y - (at.y - c.y) * (c.scale / scale) });
    clearTimeout(wheelTimer.current);
    wheelTimer.current = setTimeout(endGesture, 150);
  }

  // ---- dragging tokens ----
  function onTokenPointerDown(e: React.PointerEvent, token: Token) {
    e.stopPropagation();
    if (onTapMap) {
      onTapMap(posOf(token)); // aiming at a creature
      return;
    }
    onSelectToken?.(token);
    if (!canDrag(token)) return;
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    setDrag({ id: token.id, from: posOf(token), at: toMap(e.clientX, e.clientY) });
  }
  function onTokenPointerMove(e: React.PointerEvent, token: Token) {
    if (drag?.id !== token.id) return;
    setDrag({ ...drag, at: toMap(e.clientX, e.clientY) });
  }
  function onTokenPointerUp(e: React.PointerEvent, token: Token) {
    if (drag?.id !== token.id) return;
    const raw = toMap(e.clientX, e.clientY);
    // It lands on squares (the server lines it up the same way).
    const to = snapToSquare(clampToBoard(raw, state.board), spanOf(token) || 1, state.board);
    // Someone standing there: not even asked. Walls and doors: the server says why (shown to the player).
    const blocked = dragInfo?.blocked && /is in the way\.$/.test(dragInfo.why) && !/^A /.test(dragInfo.why);
    const noWay = dragInfo?.blocked && !blocked;
    setDrag(null);
    if (dist(to, posOf(token)) < 0.01 || !onBoard(raw, state.board) || blocked) return;
    // (shown there right away, unless it has no way there: then it stays while the server answers)
    if (!noWay) setPending((p) => ({ ...p, [token.id]: to }));
    onMoveToken(token, to).catch(() =>
      setPending((p) => {
        const next = { ...p };
        delete next[token.id];
        return next;
      }),
    );
  }

  // ---- the Main Screen frame on the DM's map ----
  const tableArea = (() => {
    const t = state.table;
    if (!tableFrame || !t.viewport) return null;
    // What the Main Screen really shows (it reports it), else what it was told to show.
    const shown = shownView(state);
    const unitPx = shown.scale;
    const center = frameDrag ? { x: frameDrag.start.x + frameDrag.offset.x, y: frameDrag.start.y + frameDrag.offset.y } : shown;
    return { w: t.viewport.w / unitPx, h: t.viewport.h / unitPx, center };
  })();

  const seatSide = (ownerId: string | null) => facingSide(state.members.find((m) => m.id === ownerId));

  // Buildings someone from the party is in: their roofs come off.
  const openRoofs = useMemo(() => {
    const place = state.place;
    if (!place || roofs === 'see-through') return '';
    const party = state.tokens.filter((t) => t.kind === 'player');
    return place.features
      .filter((f): f is Extract<typeof f, { t: 'building' }> => f.t === 'building' && !!f.id && party.some((t) => inBuilding(f, t)))
      .map((b) => b.id)
      .sort()
      .join(',');
  }, [state.place, state.tokens, roofs]);
  // The part of the map the painted layer covers (pictures elsewhere aren't drawn; see PlaceLayer).
  const viewNow = placeView(
    paintedCam.x,
    paintedCam.y,
    paintedCam.scale,
    2 * Math.max(mid.x + margin.x, size.w + margin.x - mid.x),
    2 * Math.max(mid.y + margin.y, size.h + margin.y - mid.y),
  );
  const viewKey = `${viewNow.x0},${viewNow.y0},${viewNow.x1},${viewNow.y1},${viewNow.far}`;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const paintedView = useMemo(() => viewNow, [viewKey]);
  const transformOf = (c: Camera) => `translate(${mid.x + margin.x} ${mid.y + margin.y}) scale(${c.scale}) translate(${-c.x} ${-c.y})`;
  const transform = transformOf(camera);
  const px = 1 / camera.scale; // one screen pixel in map units, for line widths
  const layerBox = { left: -margin.x, top: -margin.y, width: size.w + margin.x * 2, height: size.h + margin.y * 2 };
  // Weather outdoors, on the Main Screen and phones (not over the insides of buildings: see WeatherLayer).
  const weather = fog && fog !== 'dm' && state.place && state.settings.weather !== 'clear' && !['cave', 'dungeon', 'building'].includes(state.place.kind) ? state.settings.weather : null;

  return (
    <div
      ref={boxRef}
      className={`map-board ${onTapMap ? 'aiming' : ''} ${tool ? 'editing' : ''}`}
      onPointerDown={onBackgroundPointerDown}
      onPointerMove={onBackgroundPointerMove}
      onPointerUp={onBackgroundPointerUp}
      onPointerCancel={onBackgroundPointerUp}
      onWheel={onWheel}
    >
      {/* The art's pictures, defined once for both layers (only when the art is loaded). */}
      {art && <ArtDefs art={art} />}
      {/* The painted map: drawn once per camera position, then only moved. */}
      <div className="map-layer" style={layerBox} ref={(el) => void (layerRefs.current[0] = el)}>
        <svg width={layerBox.width} height={layerBox.height}>
          <g transform={transformOf(paintedCam)}>
        <defs>
          {/* Parchment style: paper grain and stains that move and zoom with the map */}
          <pattern id="board-grain" patternUnits="userSpaceOnUse" width={4} height={4}>
            <image href={GRAIN} width={4} height={4} />
          </pattern>
          <pattern id="board-stains" patternUnits="userSpaceOnUse" width={24} height={24}>
            <image href={STAINS} width={24} height={24} />
          </pattern>
          {/* The squares (5 ft each): one faint pattern for the whole board, drawn with the map, not per frame. */}
          <pattern id="board-grid" patternUnits="userSpaceOnUse" width={1} height={1}>
            <path className="grid-line" d="M1,0V1H0" fill="none" strokeWidth={1 / paintedCam.scale} />
          </pattern>
          {/* A soft darkening towards the map's edges (Parchment and Fantasy): light, so the edges stay readable. */}
          <radialGradient id="board-vignette" cx="50%" cy="50%" r="70%">
            <stop offset="72%" stopColor="rgb(110,75,30)" stopOpacity={0} />
            <stop offset="100%" stopColor="rgb(110,75,30)" stopOpacity={0.18} />
          </radialGradient>
        </defs>
        <rect className="board-bg" x={0} y={0} width={state.board.w} height={state.board.h} rx={0.2} />
        {state.place && <PlaceLayer place={state.place} openRoofs={openRoofs} seeThrough={roofs === 'see-through'} view={paintedView} />}
        <rect className="board-tex" x={0} y={0} width={state.board.w} height={state.board.h} fill="url(#board-stains)" />
        <rect className="board-tex" x={0} y={0} width={state.board.w} height={state.board.h} fill="url(#board-grain)" />
        <rect className="board-vignette" x={0} y={0} width={state.board.w} height={state.board.h} fill="url(#board-vignette)" />
        {/* Over the ground, under the tokens (they're on the layer above); hidden when zoomed far out. */}
        {state.settings.grid !== false && paintedCam.scale >= 10 && (
          <rect className="board-grid" x={0} y={0} width={Math.floor(state.board.w)} height={Math.floor(state.board.h)} fill="url(#board-grid)" data-testid="grid" />
        )}
          </g>
        </svg>
      </div>
      {/* What changes during play: ranges, areas, doors, tokens, the editor. */}
      <div className="map-layer live" style={layerBox} ref={(el) => void (layerRefs.current[1] = el)}>
        <svg width={layerBox.width} height={layerBox.height}>
          <g transform={transform}>
        {art && <TokenClips />}

        {[highlight, local].map((h, i) =>
          h ? (
            <g key={i} className={i === 1 ? 'local-highlight' : ''}>
              {h.far && <path className={`highlight ${h.kind} far`} d={h.far} strokeWidth={1.5 * px} />}
              <path
                className={`highlight ${h.kind}`}
                d={h.near || 'M0,0Z'}
                strokeWidth={2 * px}
                strokeDasharray={i === 1 ? `${8 * px} ${6 * px}` : undefined}
                data-testid={i === 1 ? 'local-highlight' : 'highlight'}
              />
            </g>
          ) : null,
        )}
        {/* Spell areas: the squares they cover, with the spell's true shape drawn faintly over them. */}
        {areaShapes.map(({ area, d, shape }) => (
          <g key={area.id}>
            <path className="area" d={d} strokeWidth={1.5 * px} data-testid={`area-${area.label}`} />
            <path className="area-shape" d={shape} strokeWidth={1.5 * px} />
          </g>
        ))}
        {/* A spell just cast flares up in its colour (fire, cold, lightning…). */}
        {areaShapes.map(({ area, d }) =>
          Date.now() - area.at < 4000 ? <path key={`fx-${area.id}`} className={`area-fx fx-${spellElement(area.label)}`} d={d} strokeWidth={6 * px} data-testid="spell-effect" /> : null,
        )}
        {preview && (
          <>
            <path className="area preview" d={preview.d || 'M0,0Z'} strokeWidth={3 * px} data-testid="area-preview" />
            <path className="area-shape" d={preview.shape} strokeWidth={1.5 * px} />
          </>
        )}
        {state.place && <DoorLayer place={state.place} doors={state.doors ?? {}} selectedId={selectedDoorId} showLocks={showLocks} onTap={onTapMap || tool ? undefined : onTapDoor} openRoofs={openRoofs} seeThrough={roofs === 'see-through'} />}
        {state.place && state.traps?.length ? <TrapLayer traps={state.traps} dm={!!showLocks} selectedId={selectedTrapId} onTap={onTapMap || tool ? undefined : onTapTrap} /> : null}
        {state.place && <EntranceMarkers place={state.place} scale={camera.scale} selectedId={selectedEntranceId} onTap={onTapMap ? undefined : onTapEntrance} />}
        {/* The Main Screen's frame: under the tokens, so a token under its edge can still be dragged. */}
        {tableArea && (
          <g
            className="table-frame"
            onPointerDown={(e) => {
              e.stopPropagation();
              (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
              frameGrab.current = toMap(e.clientX, e.clientY);
              // Where the frame was when grabbed: while following, the Main Screen keeps reporting
              // new views, and the frame must not jump under the finger.
              setFrameDrag({ start: { x: tableArea.center.x, y: tableArea.center.y }, offset: { x: 0, y: 0 } });
            }}
            onPointerMove={(e) => {
              if (!frameGrab.current) return;
              const now = toMap(e.clientX, e.clientY);
              const offset = { x: now.x - frameGrab.current.x, y: now.y - frameGrab.current.y };
              setFrameDrag((d) => (d ? { ...d, offset } : d));
            }}
            onPointerUp={() => {
              // Only a real drag points the Main Screen somewhere. A tap on the frame (easy to do
              // while it sits on the party) must not quietly stop it following the party.
              const dragged = frameDrag && Math.hypot(frameDrag.offset.x, frameDrag.offset.y) / px > 6;
              if (frameGrab.current && tableArea && dragged) tableFrame!.onMove(tableArea.center);
              frameGrab.current = null;
              setFrameDrag(null);
            }}
            onPointerCancel={() => {
              frameGrab.current = null;
              setFrameDrag(null);
            }}
          >
            <rect className="frame" x={tableArea.center.x - tableArea.w / 2} y={tableArea.center.y - tableArea.h / 2} width={tableArea.w} height={tableArea.h} strokeWidth={4 * px} />
            {/* the handle: grab it to move what the Main Screen shows */}
            <rect className="handle" x={tableArea.center.x - tableArea.w / 2} y={tableArea.center.y - tableArea.h / 2} width={200 * px} height={30 * px} rx={4 * px} data-testid="table-frame-handle" />
            <text className="handle-text" x={tableArea.center.x - tableArea.w / 2 + 10 * px} y={tableArea.center.y - tableArea.h / 2 + 20 * px} fontSize={13 * px} data-testid="table-frame-label">
              {/* In a fight it follows whoever's turn it is, not the party. */}
              {tableFrame!.following ? (state.combat && state.combat.round > 0 ? 'Following the fight' : 'Following the party') : 'Main Screen: you choose'}
            </text>
            {/* Not following: one tap to follow the party again, right on the frame. */}
            {!tableFrame!.following && tableFrame!.onFollow && (
              <g
                className="frame-follow"
                role="button"
                aria-label="Follow the party"
                data-testid="frame-follow"
                onPointerDown={(e) => e.stopPropagation()}
                onPointerUp={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  tableFrame!.onFollow!();
                }}
              >
                <rect x={tableArea.center.x - tableArea.w / 2 + 206 * px} y={tableArea.center.y - tableArea.h / 2} width={140 * px} height={30 * px} rx={4 * px} />
                <text x={tableArea.center.x - tableArea.w / 2 + 216 * px} y={tableArea.center.y - tableArea.h / 2 + 20 * px} fontSize={13 * px}>
                  ⟲ Follow the party
                </text>
              </g>
            )}
          </g>
        )}
        {/* The way it goes, square by square: each square it passes, and a line through them. */}
        {drag && dragInfo && (
          <g className={`move-path ${dragInfo.over || dragInfo.blocked ? 'over' : ''}`} data-testid="move-path">
            <path className="move-squares" d={squaresPath(squaresCovered(dragInfo.steps.slice(1), dragSpan))} />
            <polyline className={`move-line ${dragInfo.over || dragInfo.blocked ? 'over' : ''}`} points={dragInfo.steps.map((p) => `${p.x},${p.y}`).join(' ')} strokeWidth={4 * px} fill="none" />
          </g>
        )}

        {/* With pictures, big creatures go first: a Large picture spreads past its square, and
            the creatures standing next to it are drawn over it instead of hidden under it. */}
        {(art ? [...state.tokens].sort((a, b) => tokenSquares(b) - tokenSquares(a)) : state.tokens).map((token) => {
          if (unseen(token)) return null;
          const dragging = drag?.id === token.id;
          const at = dragging && dragEnd ? dragEnd : posOf(token);
          const rotation = faceSeats && token.kind === 'player' ? SIDE_ROTATION[seatSide(token.ownerId)] : 0;
          const selected = selectedTokenId === token.id;
          const conditions = token.conditions ?? [];
          // Spells on it: just a small marker with how many (the names show when it's tapped).
          const spells = spellsOn(token, state.tokens);
          const out = downState(token, state);
          // Dying: a "dying" tag instead of the conditions (a dead or dropped creature gets a cross).
          const shown = out === 'dying' ? ['dying'] : conditions.filter((c) => c !== 'unconscious');
          const down = out === 'out';
          const hp = token.stats?.hp;
          const why = unseenBy(token);
          // A picture from the art, if it has one for this creature (else the coloured disc).
          const pic = tokenSprite(art, token, state);
          return (
            <g
              key={token.id}
              className={`token ${token.kind} ${token.hidden ? 'hidden-token' : ''} ${selected ? 'selected' : ''} ${dragging ? 'dragging' : ''} ${canDrag(token) ? 'draggable' : ''} ${currentTokenId === token.id ? 'current' : ''} ${down ? 'down' : ''} ${out === 'dying' ? 'dying' : ''} ${out === 'stable' ? 'stable' : ''}`}
              transform={`translate(${at.x} ${at.y})${spanOf(token) && spanOf(token) !== 1 ? ` scale(${spanOf(token)})` : ''}`}
              onPointerDown={(e) => onTokenPointerDown(e, token)}
              onPointerMove={(e) => onTokenPointerMove(e, token)}
              onPointerUp={(e) => onTokenPointerUp(e, token)}
              onPointerCancel={() => setDrag(null)}
              data-testid={`token-${token.name}`}
            >
              {/* outer ring stays visible around a miniature's base */}
              <circle r={0.47} className="token-ring" stroke={token.color} />
              {pic !== null && art ? (
                <>
                  {/* (drawn one square across: the token is scaled to its size as a whole) */}
                  <TokenPicture art={art} n={pic} squares={1} />
                  {/* the ring again on top, so the owner's colour and the selection stay visible */}
                  <circle r={0.47} className="token-ring token-ring-top" stroke={token.color} style={{ fill: 'none' }} />
                  {/* the short name ("G2") on a small tag, so same-looking creatures can be told apart */}
                  <g transform={`translate(0.34 0.3) rotate(${rotation})`} className="token-tag">
                    <circle r={0.16} fill={token.color} />
                    <text className="token-label" dy="0.35em" fontSize={0.17}>
                      {token.label}
                    </text>
                  </g>
                </>
              ) : (
                <>
                  <circle r={0.36} fill={token.color} className="token-body" />
                  <text transform={`rotate(${rotation})`} className="token-label" dy="0.35em">
                    {token.label}
                  </text>
                  {token.kind === 'monster' && <circle r={0.36} className="token-monster-mark" />}
                </>
              )}
              {currentTokenId === token.id && <circle r={0.58} className="turn-ring" />}
              {inArea?.some((x) => x.id === token.id) && <circle r={0.64} className={`in-area-ring ${inArea.find((x) => x.id === token.id)!.ally ? 'ally' : ''}`} data-testid={`in-area-${token.name}`} />}
              {down && <path d="M-0.25,-0.25L0.25,0.25M0.25,-0.25L-0.25,0.25" className="down-cross" />}
              {out === 'dying' && <circle r={0.53} className="dying-ring" data-testid={`dying-${token.name}`} />}
              {shown.length > 0 && <ConditionTag text={`${shown[0]}${shown.length > 1 ? ` +${shown.length - 1}` : ''}`} rotation={rotation} dying={out === 'dying'} />}
              {spells.length > 0 && (
                <g transform={`translate(-0.42 -0.42) rotate(${rotation})`} className="spell-mark" data-testid={`spells-${token.name}`}>
                  <title>{spells.map((x) => x.spell).join(', ')}</title>
                  <circle r={0.17} />
                  <text dy="0.35em" fontSize={0.19}>{spells.length > 1 ? `✦${spells.length}` : '✦'}</text>
                </g>
              )}
              {coverMarks?.[token.id] ? (
                <g transform={`translate(0.42 -0.42) rotate(${rotation})`} className={`cover-mark cover-${coverMarks[token.id]}`} data-testid={`cover-${token.name}`}>
                  <title>{coverText(coverMarks[token.id])}</title>
                  <circle r={0.2} />
                  <text dy="0.35em" fontSize={0.2}>
                    {coverMarks[token.id] === 'total' ? '✕' : coverMarks[token.id] === 5 ? '¾' : '½'}
                  </text>
                </g>
              ) : null}
              {why && (
                <g transform={`translate(0.42 0.42) rotate(${rotation})`} className="unseen-mark" data-testid={`unseen-${token.name}`} data-why={why}>
                  <title>{unseenText(why)}</title>
                  <circle r={0.2} />
                  <text dy="0.35em" fontSize={0.22}>
                    ⊘
                  </text>
                </g>
              )}
              {showHp && hp && (
                <g transform="translate(-0.4 -0.62)">
                  <rect className="hp-bar-bg" width={0.8} height={0.09} rx={0.04} />
                  <rect className="hp-bar" width={0.8 * Math.max(0, hp.current / hp.max)} height={0.09} rx={0.04} />
                </g>
              )}
            </g>
          );
        })}
        {state.place && <EntranceNames place={state.place} scale={camera.scale} tokens={state.tokens} />}
        {bubbles && <SpeechBubbles tokens={state.tokens} bubbles={bubbles} />}

        {areaShapes.map(({ area, label: at }) => {
          const caster = state.tokens.find((t) => t.id === area.tokenId);
          const rot = faceSeats && caster?.kind === 'player' ? SIDE_ROTATION[seatSide(caster.ownerId)] : 0;
          return (
            <text key={area.id} className="area-label" x={at.x} y={at.y} transform={`rotate(${rot} ${at.x} ${at.y})`} fontSize={0.34}>
              {area.label}
            </text>
          );
        })}
        {state.place && fog && <FogLayer state={state} mode={fog} meId={meId} sight={sight} />}
        {drag && dragInfo && dragEnd && (() => {
          // "30 ft · 6 squares": feet first (or metres), the squares to count on the map.
          // (the map isn't translated with the page: each part is translated here)
          const text = dragInfo.blocked
            ? mapText(/closed door/.test(dragInfo.why) ? 'Open the door first (tap it)' : dragInfo.why.startsWith('A ') || dragInfo.why.startsWith('There') ? 'No way through' : 'Someone is there')
            : [formatDistance(Math.round(dragInfo.ft), unit), squaresText(dragInfo.ft), dragInfo.difficult ? 'rough ground' : '', dragInfo.over ? 'over speed' : ''].filter(Boolean).map(mapText).join(' · ');
          const w = text.length * 0.15 + 0.5;
          return (
            <g transform={`translate(${dragEnd.x} ${dragEnd.y - dragSpan / 2 - 0.35})`} data-testid="move-distance">
              <rect className={`distance-tag ${dragInfo.over || dragInfo.blocked ? 'over' : ''}`} x={-w / 2} y={-0.24} width={w} height={0.44} rx={0.22} />
              <text className="distance-text" dy="0.02" fontSize={0.26}>
                {text}
              </text>
            </g>
          );
        })()}
        {tool?.overlay?.(px)}
          </g>
        </svg>
        {weather && state.place && (
          <WeatherLayer weather={weather} place={state.place} openRoofs={openRoofs} transform={transform} layer={layerBox} screen={{ left: margin.x, top: margin.y, width: size.w, height: size.h }} />
        )}
      </div>
      {/* The art packs ask for this credit wherever their pictures are shown. */}
      {art && (
        <div className="art-credit" style={creditRight ? { right: (inset?.right ?? 0) + 8, bottom: (inset?.bottom ?? 0) + 6, textAlign: 'right' } : { left: (inset?.left ?? 0) + 6, bottom: (inset?.bottom ?? 0) + 4 }} data-testid="art-credit">
          {art.index.credit}
        </div>
      )}
    </div>
  );
}

/**
 * A creature's condition ("prone", "dying"…) on a small tag over the bottom of its own ring,
 * so it can't be read as belonging to a creature standing just below.
 */
function ConditionTag({ text: raw, rotation, dying }: { text: string; rotation: number; dying: boolean }) {
  // The map isn't translated with the page: the label is translated here.
  const text = raw.replace(/^[a-z]+/, (w) => mapText(w));
  const w = text.length * 0.1 + 0.16;
  return (
    <g transform={`rotate(${rotation}) translate(0 0.44)`} className={`condition-tag ${dying ? 'dying' : ''}`} pointerEvents="none">
      <rect x={-w / 2} y={-0.12} width={w} height={0.24} rx={0.12} />
      <text className="condition-label" dy="0.06" fontSize={0.17}>
        {text}
      </text>
    </g>
  );
}

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v));
}

/** Speech bubbles over the people who just spoke (map units; wrapped by hand). */
function SpeechBubbles({ tokens, bubbles }: { tokens: Token[]; bubbles: Record<string, string> }) {
  return (
    <g className="speech-bubbles" pointerEvents="none">
      {Object.entries(bubbles).map(([id, text]) => {
        const t = tokens.find((x) => x.id === id);
        if (!t) return null;
        const words = (text.length > 140 ? text.slice(0, 137) + '…' : text).split(' ');
        const lines: string[] = [];
        for (const w of words) {
          if (lines.length && (lines[lines.length - 1] + ' ' + w).length <= 28) lines[lines.length - 1] += ' ' + w;
          else lines.push(w);
        }
        const fs = 0.3;
        const w = Math.max(...lines.map((l) => l.length)) * fs * 0.52 + 0.4;
        const h = lines.length * fs * 1.25 + 0.3;
        // Above the speaker, unless that hides someone standing there: then below.
        const hidden = (top: number) => tokens.filter((o) => o.id !== t.id && Math.abs(o.x - t.x) < w / 2 + 0.4 && o.y > top - 0.4 && o.y < top + h + 0.4).length;
        const below = hidden(t.y - 0.6 - h) > hidden(t.y + 0.6);
        const top = below ? 0 : -h;
        return (
          <g key={id} transform={`translate(${t.x} ${below ? t.y + 0.6 : t.y - 0.6})`} data-testid={`bubble-${t.name}`}>
            <rect x={-w / 2} y={top} width={w} height={h} rx={0.18} className="bubble-box" />
            <path d={below ? `M-0.15,0.01 L0,-0.2 L0.15,0.01Z` : `M-0.15,-0.01 L0,0.2 L0.15,-0.01Z`} className="bubble-box" />
            {lines.map((l, i) => (
              <text key={i} x={0} y={top + 0.15 + fs * 1.25 * (i + 0.8)} fontSize={fs} textAnchor="middle" className="bubble-text">
                {l}
              </text>
            ))}
          </g>
        );
      })}
    </g>
  );
}

/** The look of a spell's flare, from its name. */
function spellElement(name: string): 'fire' | 'cold' | 'storm' | 'poison' | 'dark' | 'light' | 'magic' {
  const n = name.toLowerCase();
  if (/fire|flame|burn|scorch|inferno|meteor|heat|ember|incendiary/.test(n)) return 'fire';
  if (/cold|ice|frost|freez|sleet|snow|chill/.test(n)) return 'cold';
  if (/lightning|thunder|shock|storm|wave/.test(n)) return 'storm';
  if (/poison|stinking|cloud|acid|insect|plague/.test(n)) return 'poison';
  if (/necrotic|blight|death|darkness|hunger|shadow|fear/.test(n)) return 'dark';
  if (/radiant|sacred|holy|sun|moon|daylight|spirit|guardian|bless|heal|faerie/.test(n)) return 'light';
  return 'magic';
}

import { sameSide, spellsOn } from '../../../shared/spells.ts';
import { mapText } from '../i18n.ts';
import { folkGone, mapSeen, unseenText, useSight, type FogMode } from './FogLayer.tsx';
import { WeatherLayer } from './WeatherLayer.tsx';
import { type Stance, stances } from '../../../shared/stand.ts';
import { wayTo } from '../../../shared/walk.ts';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { MapEngine } from '../board/engine.ts';
import { drawPlace, roofedOver } from '../map/art.ts';
import { partOutline } from '../../../shared/shapes.ts';
import { bleeds } from '../board/fx/table.ts';
import type { OverlaySpec, Picked, TokenSpec } from '../board/overlay.ts';
import type { ReachSpec, Stroke } from '../board/reach.ts';
import { elementOf } from '../board/elements.ts';
import { tagSizes } from '../board/tags.ts';
import { SvgWalker } from '../board/walk.ts';
import { exploredPictures, paintFog, type FogColours, type FogPicture } from '../board/fog.ts';
import { hourOf, gradeOf, lightFor } from '../board/light.ts';
import { bakeShadows, type Baked } from '../board/shadows.ts';
import type { LoadedArt } from '../art.ts';
import { type Aiming, type Area, type Highlight, type RoomState, type Token } from '../../../shared/protocol.ts';
import { coverBetween, coverText, type CoverLevel } from '../../../shared/cover.ts';
import {
  clampToBoard,
  dist,
  fromCaster,
  geometryOfArea,
  geometryPath,
  inAreaSquares,
  squaresOfArea,
  type Point,
} from '../../../shared/geometry.ts';
import { type Box, type Step, cellsOf, snapToSquare, spanOf, squaresCovered } from '../../../shared/grid.ts';
import { planMove, reachable, type MoveWorld } from '../../../shared/movement.ts';
import { heightAt } from '../../../shared/rampart.ts';
import { openWallRoofs } from '../map/rampart.ts';
import { tallNear } from '../../../shared/solid.ts';
import { climateOf } from '../map/climate.ts';
import { SIDE_ROTATION, facingSide } from '../seats.ts';
import { formatDistance, useSettings } from '../settings.ts';
import type { Entrance } from '../../../shared/places.ts';
import { DoorLayer, ENTRANCE_ICON, PlaceLayer, encounterLabelRows, shownDoors, type PlaceView } from './PlaceLayer.tsx';
import type { Trap } from '../../../shared/traps.ts';
import { allWalls, doorLine, doorState, inBuilding, isHiddenDoor, type Door } from '../../../shared/places.ts';
import { alwaysDark, exploredIn, sightBlockers } from '../../../shared/vision.ts';
import { TRAPS } from '../../../shared/traps.ts';
import { containersOf, type Container } from '../../../shared/treasure.ts';
import { shownView } from '../camera.ts';
import { downState } from '../down.ts';
import { artLost, useArt } from '../art.ts';
import { StrikeNumbers, type SeenStrike } from './Strikes.tsx';
import type { Targets } from './targeting.ts';
import { isHurt, moveLeft } from './fight.ts';
import { ArtDefs, tokenSprite, tokenSquares } from './ArtSprites.tsx';

export interface Camera {
  x: number; // centre of the view, in map units (1 unit = 5 ft)
  y: number;
  scale: number; // screen pixels per map unit
}

/** This device asks for less motion: the place stands still. */
const stillness = typeof window === 'undefined' ? null : window.matchMedia?.('(prefers-reduced-motion: reduce)');
const onLessMotion = (fn: () => void) => {
  stillness?.addEventListener('change', fn);
  return () => stillness?.removeEventListener('change', fn);
};
const smallScreen = typeof window !== 'undefined' && Math.min(window.screen.width, window.screen.height) < 600;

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
/** What goes out from a creature on every side reads as a round light (its corner squares stay in it). */
const softCorners = (a: { shape: Area['shape'] }) => (a.shape === 'emanation' ? 1 : 0);

/** A moment to draw what was tapped before the other screens hear of it, and then not too often. */
const TELL_MS = 90;

/** `damage`: what it does, for its colour ("8d6 Fire"). */
export type AreaPreview = Omit<Area, 'id' | 'placedBy' | 'at'> & { damage?: string };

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
  /** `id`: the creature tapped (someone beside it may stand on the same spot, inside a bigger one's space). */
  onTapMap?: (at: Point, id?: string) => void;
  /** Tapping empty ground while nothing is being aimed (a player's turn: "This spot"). */
  onTapGround?: (at: Step) => void;
  /** While aiming: the area drawn on the map is taken along with the finger (without it, only taps move it). */
  onDragArea?: (at: Point) => void;
  /** A tap that could mean several creatures standing close together: the page asks which one. */
  onCrowd?: (tokens: Token[], at: Point) => void;
  /** Who (one, or the crowd a tap could mean) or where was tapped to act on: it glows. */
  chosen?: { tokenIds: string[] } | { at: Point } | null;
  /** A spell area being aimed. */
  areaPreview?: AreaPreview | null;
  /** How far a token has moved this turn (combat), to count its remaining movement. */
  movedFt?: (token: Token) => number;
  /** Whose turn it is in combat. */
  currentTokenId?: string | null;
  /** DM: show monsters' hit points under their tokens. */
  showHp?: boolean;
  /** Where the one whose turn it is means to go (chosen, not dragged): the way there shows. */
  goTo?: { tokenId: string; to: Point } | null;
  /** Shows where this creature can still get to in this fight. */
  reachOf?: string | null;
  /** What others are choosing right now, to show here too. */
  aimsOf?: Aiming[];
  /** Tells the other screens what is being chosen here (null: nothing any more). */
  onAim?: (aim: Aiming | null) => void;
  /** A range shown only on this screen, before it is shown on the table. */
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
  /** Roofs: lifted where the party is inside (default), see-through everywhere or off everywhere (the DM's choice). */
  roofs?: 'party' | 'see-through' | 'off';
  /** Fog of war: whose eyes count ('mine': a player's own character; 'party': the Main Screen; 'dm': all, faintly). */
  fog?: FogMode;
  meId?: string;
  /** While aiming: the cover each possible target has from the attacker. */
  coverMarks?: Record<string, CoverLevel> | null;
  /** While aiming: who can be chosen. */
  targets?: Targets | null;
  /** While aiming an area: the creatures inside it (allies get a warning ring). */
  inArea?: { id: string; ally: boolean }[];
  /** Tapping a trap (players: one they found; the DM: any). */
  onTapTrap?: (trap: Trap) => void;
  /** What just happened to whom: a number at each creature. */
  strikes?: SeenStrike[];
  /** Who is about to attack whom: a stroke each. */
  aims?: { from: string; to: string; lit?: boolean }[];
  /** What people just said, by token: shown as speech bubbles. */
  bubbles?: Record<string, string>;
  selectedTrapId?: string | null;
  /** DM: tapping someone standing about in the scenery (townsfolk), to bring them to life. */
  onTapFolk?: (at: Point) => void;
  /** Townsfolk being brought to life right now: they glow until they are a person. */
  waking?: Point[];
  /** DM: tapping a chest, barrel, crate or desk, to see or decide what's inside. */
  onTapContainer?: (box: Container) => void;
  /** The chest (or the like) whose contents are open: it glows. */
  selectedContainerKey?: string | null;
  /**
   * How much of each edge is covered by controls floating over the map (pixels): the camera's
   * centre is then the middle of the part that shows, not of the whole board.
   */
  inset?: { top?: number; right?: number; bottom?: number; left?: number };
  /** Where the art's credit goes (the Main Screen's left corner has the game's name and code). */
  creditRight?: boolean;
  /** The page shows the credit itself (a phone: under the actions, where it covers nobody). */
  creditElsewhere?: boolean;
  /** The DM: dragged tokens go through walls and creatures (the path still counts the squares). */
  moveAnywhere?: boolean;
  /** The speed test: numbers about the map (frames, tiles) as they come. */
  onEngine?: (engine: MapEngine | null) => void;
}

/** The hit layer's pixels a map unit before the camera's zoom (its children are laid out in these). */
const NO_ROOFS: Point[][] = [];
const U = 100;
/** Screen pixels at the top of the DM's map under the toolbar: the Main Screen frame's label stays below them. */
const FRAME_TOP_PX = 64;
/** The whole map, for the drawing that goes into tiles (they cover all of it, in time). */
const ALL_VIEW: PlaceView = { x0: -1e6, y0: -1e6, x1: 1e6, y1: 1e6, far: false };

/** How far from the middle of a fingertip a tap may still mean something (screen pixels). */
const FINGER_PX = 14;
/** Squares looked at for a way while a creature is dragged: a blocked spot in a town would take half a second. */
const DRAG_SEARCH = 2500;

const MIN_SCALE = 8;

const MAX_SCALE = 220;

/**
 * Draws the map (on its 5 ft squares) with its tokens. Used on the Main Screen, phones and the
 * DM device. The map that never moves is drawn by the map's own drawing code (PlaceLayer, as a
 * hidden SVG that is read into a display list) and painted into tiles in a worker; tokens,
 * ranges, fog and the rest are PixiJS layers on top (board/). Over them lies a see-through layer
 * of the things that can be tapped (tokens, doors, entrances, traps, the Main Screen's frame),
 * so taps and drags work as on any page.
 */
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
  onTapGround,
  onDragArea,
  onCrowd,
  chosen,
  areaPreview,
  movedFt,
  currentTokenId,
  showHp,
  localHighlight,
  goTo,
  reachOf,
  aimsOf,
  onAim,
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
  targets,
  inArea,
  onTapTrap,
  bubbles,
  strikes,
  aims,
  selectedTrapId,
  onTapFolk,
  waking,
  selectedContainerKey,
  onTapContainer,
  inset,
  creditRight,
  creditElsewhere,
  moveAnywhere,
  onEngine,
}: Props) {
  // What the party sees, and the fog, follow the game a moment later: a token that was moved or a
  // door that was opened shows at once, and the sight and the fog catch up just after that frame
  // (on a new map at once, so nothing of the old one shows).
  const lagged = useAfterFrame(state);
  const latest = lagged.placeId === state.placeId && lagged.place === state.place ? lagged : state;
  // (sight and fog look at the drawn map: someone stepping out of the scenery changes neither)
  const seenPlace = useDrawn(latest.place).place;
  const seen = seenPlace === latest.place ? latest : { ...latest, place: seenPlace };
  const sight = useSight(seen, fog ?? 'dm', meId);
  const fogLook = state.settings.fogLook ?? 'land';
  const art = useArt();
  // Players' screens show only the creatures their characters can see.
  const unseen = (t: Token) => !!sight && fog !== 'dm' && t.kind !== 'player' && !sight.sight.sees(t);
  // The DM's map marks the creatures the party can't see, and says why (players don't get them).
  const unseenBy = (t: Token) => (sight && fog === 'dm' && t.kind !== 'player' && !t.hidden ? sight.sight.why(t) : null);
  const toolPointer = useRef<number | null>(null);
  const settings = useSettings();
  const { unit } = settings;
  const boxRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const sourceRef = useRef<SVGSVGElement>(null);
  const hitsRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<MapEngine | null>(null);
  const [engineState, setEngineState] = useState<'loading' | 'ready' | 'no-webgl' | 'failed'>('loading');
  const walker = useMemo(() => new SvgWalker(), []);
  const fogPicture = useRef<FogPicture | null>(null);
  const fogDoors = useRef(state.doors);
  const [styleTick, setStyleTick] = useState(0);
  const [size, setSize] = useState({ w: 0, h: 0 });
  // While panning or zooming, the camera lives here: the map is drawn from it each frame, and
  // the rest of the page hears of the new camera when the gesture ends.
  const live = useRef<Camera>(camera);
  const gesturing = useRef(false);
  const wheelTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Where the camera's centre is on the board: the middle of what isn't covered.
  const mid = {
    x: Math.max(0, size.w + (inset?.left ?? 0) - (inset?.right ?? 0)) / 2,
    y: Math.max(0, size.h + (inset?.top ?? 0) - (inset?.bottom ?? 0)) / 2,
  };
  // A token being dragged: where it started and where the finger/mouse is now (map units).
  // (`by`: from the finger to its middle; `far`: moved more than a tap does)
  const [drag, setDrag] = useState<{ id: string; from: Step; at: Point; by: Point; tap: Point; far: boolean } | null>(null);
  // Moves sent to the server but not yet confirmed, shown right away.
  const [pending, setPending] = useState<Record<string, Step & { face?: number }>>({});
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

  // The map's canvas, once this device can draw it (PixiJS is downloaded with the first map).
  useEffect(() => {
    let dead = false;
    const host = hostRef.current;
    if (!host) return;
    import('../board/engine.ts').then(
      async ({ MapEngine, hasWebGL }) => {
        if (dead) return;
        if (!hasWebGL()) return setEngineState('no-webgl');
        try {
          const e = await MapEngine.create(host, host.clientWidth, host.clientHeight);
          if (dead) return e.destroy();
          e.tiles.onLost = (pictures) => void artLost(pictures);
          engineRef.current = e;
          setEngineState('ready');
        } catch {
          if (!dead) setEngineState('no-webgl');
        }
      },
      () => !dead && setEngineState('failed'),
    );
    return () => {
      dead = true;
      walker.stop();
      fogPicture.current = null;
      engineRef.current?.destroy();
      engineRef.current = null;
    };
  }, []);
  useEffect(() => {
    onEngine?.(engineState === 'ready' ? engineRef.current : null);
  }, [engineState]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    engineRef.current?.resize(size.w, size.h);
  }, [size.w, size.h, engineState]);

  // A new theme or look: the map's colours are read again.
  useEffect(() => {
    const again = () => {
      walker.forget();
      engineRef.current?.css.forget();
      engineRef.current?.overlay.restyle();
      setStyleTick((n) => n + 1);
    };
    const mo = new MutationObserver(again);
    mo.observe(document.documentElement, { attributes: true });
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    mq?.addEventListener?.('change', again);
    return () => {
      mo.disconnect();
      mq?.removeEventListener?.('change', again);
    };
  }, [walker]);

  /** Puts the map where the live camera is (the canvas and the layer of things to tap). */
  function placeLayers() {
    const c = live.current;
    engineRef.current?.view(c, mid, gesturing.current || !!glide.current);
    const el = hitsRef.current;
    if (el) {
      el.style.transform = `translate(${mid.x - c.x * c.scale}px, ${mid.y - c.y * c.scale}px) scale(${c.scale / U})`;
      el.style.setProperty('--inv', String(U / c.scale));
    }
    // (where the map is, for the browser tests: centre, pixels a square, and the centre on the board)
    boxRef.current?.setAttribute('data-camera', `${c.x},${c.y},${c.scale},${mid.x},${mid.y}`);
  }
  // A new camera from outside glides there (a short, smooth move); the end of a gesture is already there.
  const glide = useRef<{ to: Camera; frame: number } | null>(null);
  const gliding = useRef(state.placeId);
  const asked = useRef(camera);
  useLayoutEffect(() => {
    // Another place: cut straight there (gliding across a map the party isn't on looks odd).
    const newPlace = gliding.current !== state.placeId;
    gliding.current = state.placeId;
    const same = (a: Camera, b: Camera) => a.x === b.x && a.y === b.y && a.scale === b.scale;
    // (asked to look somewhere right after a turn of the wheel: that counts, not where the wheel had got
    // to, also when it is the very view asked for last time)
    if (asked.current !== camera && gesturing.current && !pointers.current.size) {
      clearTimeout(wheelTimer.current);
      gesturing.current = false;
    }
    asked.current = camera;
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
    placeLayers();
  });

  function moveCamera(next: Camera) {
    live.current = next;
    placeLayers();
  }
  /** The hand takes over from a glide still under way. */
  function stopGlide() {
    if (glide.current) cancelAnimationFrame(glide.current.frame);
    glide.current = null;
  }
  function endGesture() {
    gesturing.current = false;
    placeLayers();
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
  const posOf = (t: Token): Step => pending[t.id] ?? t;
  // In a fight the squares count; otherwise everyone walks and stands freely.
  const fight = !!state.combat;
  // Where everyone is drawn, and which way they look (only from the creatures this screen shows).
  const standing = useMemo(() => {
    const here = state.tokens.filter((t) => !unseen(t)).map((t) => (pending[t.id] ? { ...t, off: undefined, ...pending[t.id] } : t));
    return stances(here, state.place && { ...state.place, doors: state.doors ?? {} }, fight);
  }, [state.tokens, pending, state.place, state.doors, sight, fight]); // eslint-disable-line react-hooks/exhaustive-deps
  const stanceOf = (t: Token): Stance => standing.get(t.id) ?? { x: posOf(t).x, y: posOf(t).y, a: t.face ?? 90 };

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

  // ---- aiming: a press inside the area takes it along ----
  const areaDrag = useRef<{ id: number; from: Point; by: Point; tap: Point; moved: boolean } | null>(null);
  /** Whether this press takes hold of the area being aimed. `tap`: what it means if it doesn't move. */
  function grabArea(e: React.PointerEvent, tap: Point): boolean {
    if (!onDragArea || !areaPreview || pointers.current.size) return false;
    const at = toMap(e.clientX, e.clientY);
    if (!inAreaSquares(squaresOfArea(areaPreview, state.tokens), at)) return false;
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    // (a ball keeps its distance to the finger; a cone points at it)
    const own = fromCaster(areaPreview, areaPreview.rangeFt);
    areaDrag.current = { id: e.pointerId, from: { x: e.clientX, y: e.clientY }, by: own ? { x: 0, y: 0 } : { x: areaPreview.target.x - at.x, y: areaPreview.target.y - at.y }, tap, moved: false };
    return true;
  }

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
    // (someone walking past under the finger: they are meant, though they stand further on already)
    const walker = engineRef.current?.overlay.walkerAt(toMap(e.clientX, e.clientY));
    const walking = walker && !pointers.current.size && state.tokens.find((t) => t.id === walker);
    if (walking) return onTapMap ? onTapMap(posOf(walking), walking.id) : onSelectToken?.(walking);
    if (grabArea(e, toMap(e.clientX, e.clientY))) return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    gesturing.current = true;
    stopGlide();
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
    const held = areaDrag.current;
    if (held?.id === e.pointerId) {
      held.moved ||= Math.hypot(held.from.x - e.clientX, held.from.y - e.clientY) >= 6;
      const at = toMap(e.clientX, e.clientY);
      if (held.moved) onDragArea?.({ x: at.x + held.by.x, y: at.y + held.by.y });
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
    if (areaDrag.current?.id === e.pointerId) {
      if (!areaDrag.current.moved) onTapMap?.(areaDrag.current.tap);
      areaDrag.current = null;
      return;
    }
    const start = pointers.current.get(e.pointerId);
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (pointers.current.size === 0 && gesturing.current) endGesture();
    if (start && Math.hypot(start.x - e.clientX, start.y - e.clientY) < 6) {
      // (just beside creatures drawn smaller than a fingertip: that meant them, not the ground)
      const near = onCrowd && live.current.scale < 2 * FINGER_PX ? under(e) : [];
      if (near.length > 1) onCrowd!(near, toMap(e.clientX, e.clientY));
      else if (near.length === 1) onTapMap ? onTapMap(posOf(near[0]), near[0].id) : onSelectToken?.(near[0]);
      else if (onTapMap) onTapMap(toMap(e.clientX, e.clientY));
      else if (onTapGround) {
        // (the middle of the square tapped, up on the wall if that's what is there)
        const at = snapToSquare(clampToBoard(toMap(e.clientX, e.clientY), state.board), 1, state.board);
        onTapGround({ ...at, up: heightAt(state.place?.features, at, false) || undefined });
      } else onSelectToken?.(null);
    }
  }
  function onWheel(e: React.WheelEvent) {
    if (!onCameraChange) return;
    stopGlide();
    const c = live.current;
    const scale = clamp(c.scale * Math.exp(-e.deltaY * 0.0015), MIN_SCALE, MAX_SCALE);
    const at = toMap(e.clientX, e.clientY);
    gesturing.current = true;
    moveCamera({ scale, x: at.x - (at.x - c.x) * (c.scale / scale), y: at.y - (at.y - c.y) * (c.scale / scale) });
    clearTimeout(wheelTimer.current);
    wheelTimer.current = setTimeout(endGesture, 150);
  }

  // ---- crowds: a fingertip covers more than one creature when they stand close and are drawn small ----
  function under(e: React.PointerEvent): Token[] {
    const at = toMap(e.clientX, e.clientY);
    const reach = FINGER_PX / live.current.scale;
    return tokenInfo.filter((x) => Math.abs(x.at.x - at.x) < x.span / 2 + reach && Math.abs(x.at.y - at.y) < x.span / 2 + reach).map((x) => x.token);
  }

  // ---- dragging tokens ----
  function onTokenPointerDown(e: React.PointerEvent, token: Token) {
    e.stopPropagation();
    if (onCrowd && !canDrag(token)) {
      const crowd = under(e);
      if (crowd.length > 1) return onCrowd(crowd, toMap(e.clientX, e.clientY));
    }
    if (onTapMap) {
      if (!grabArea(e, posOf(token))) onTapMap(posOf(token), token.id); // aiming at a creature
      return;
    }
    onSelectToken?.(token);
    if (!canDrag(token)) return;
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    const [at, tap] = [stanceOf(token), toMap(e.clientX, e.clientY)];
    setDrag({ id: token.id, from: posOf(token), at, by: { x: at.x - tap.x, y: at.y - tap.y }, tap: { x: e.clientX, y: e.clientY }, far: false });
  }
  function onTokenPointerMove(e: React.PointerEvent, token: Token) {
    if (drag?.id !== token.id) return;
    const far = drag.far || Math.hypot(e.clientX - drag.tap.x, e.clientY - drag.tap.y) >= 6;
    if (!far) return;
    const at = toMap(e.clientX, e.clientY);
    setDrag({ ...drag, at: clampToBoard({ x: at.x + drag.by.x, y: at.y + drag.by.y }, state.board), far });
  }
  function onTokenPointerUp(e: React.PointerEvent, token: Token) {
    if (drag?.id !== token.id) return;
    const raw = toMap(e.clientX, e.clientY);
    const down = clampToBoard({ x: raw.x + drag.by.x, y: raw.y + drag.by.y }, state.board);
    // In a fight it lands on squares; walking about, as near as it fits (the server works it out the same way).
    const wish = fight ? snapToSquare(down, spanOf(token) || 1, state.board) : down;
    const moved = drag.far && dist(wish, posOf(token)) > 0.01;
    const plan = moved ? wayTo(moveWorld, { ...token, ...drag.from }, wish, { dm: moveAnywhere, fight }) : null;
    const to = plan?.to ?? wish;
    const why = plan && 'error' in plan ? plan.error : '';
    // Someone standing there: not even asked. Walls and doors: the server says why (shown to the player).
    const blocked = /is in the way\.$/.test(why) && !/^A /.test(why);
    setDrag(null);
    if (onCrowd && !moved) {
      // (your own creature can be dragged, so it only asks once the finger is lifted without a move)
      const crowd = under(e);
      if (crowd.length > 1) onCrowd(crowd, raw);
      return;
    }
    // (let go past the map's edge: it goes to the edge, where it shows while dragged)
    if (!moved || blocked) return;
    // (shown there right away, unless it has no way there: then it stays while the server answers)
    // (on the wall or on the ground, as the server will say)
    const up = heightAt(state.place?.features, to, !!posOf(token).up, spanOf(token) || 1) || undefined;
    const shown: Step & { face?: number } = { x: to.x, y: to.y, up };
    if (plan && 'route' in plan) {
      const [from, at] = plan.route.steps.slice(-2);
      if (at && dist(from, at) > 0.05) shown.face = (Math.atan2(at.y - from.y, at.x - from.x) * 180) / Math.PI;
      setPending((p) => ({ ...p, [token.id]: shown }));
    }
    // (then it is where the server says, which can be short of there: a pit on the way)
    const settled = () => setPending((p) => (p[token.id] === shown ? Object.fromEntries(Object.entries(p).filter(([id]) => id !== token.id)) : p));
    onMoveToken(token, to).then(settled, settled);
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

  // Buildings someone from the party is in: their roofs come off (or every roof, when the DM
  // has taken them off his own map to see inside).
  const openRoofs = useMemo(() => {
    const place = state.place;
    if (!place || roofs === 'see-through') return '';
    const party = state.tokens.filter((t) => t.kind === 'player');
    const houses = place.features.filter((f): f is Extract<typeof f, { t: 'building' }> => f.t === 'building' && !!f.id && (roofs === 'off' || party.some((t) => inBuilding(f, t))));
    // (and the roofs up on its walls, for whoever stands under one)
    return [...houses.map((b) => b.id!), ...openWallRoofs(place, roofs === 'off' ? 'all' : state.tokens)]
      .sort()
      .join(',');
  }, [state.place, state.tokens, roofs]);
  const px = 1 / camera.scale; // one screen pixel in map units, for line widths
  // Weather outdoors, on the Main Screen and phones (not over the insides of buildings: see WeatherLayer).
  const weather = fog && fog !== 'dm' && state.place && state.settings.weather !== 'clear' && !['cave', 'dungeon', 'building'].includes(state.place.kind) ? state.settings.weather : null;

  // The place alive (board/living/): with the art, unless this device asked for a still map or can't keep up.
  const lessMotion = useSyncExternalStore(onLessMotion, () => !!stillness?.matches);
  const [tooSlow, setTooSlow] = useState(false);
  const living = settings.living === 'on' && !lessMotion && !tooSlow && !!art && Object.keys(art.tex).length > 0 && (state.place?.kind === 'village' || state.place?.kind === 'wild');

  // The map as drawn: the same drawing (and shadows, and tiles) when only people stepped out of
  // the scenery to become tokens; those figures are left out of it (`drawn.gone`).
  const drawn = useDrawn(state.place);
  const place = drawn.place;
  // (someone who came to life stands on their old figure: the token and the card first, the
  // figure under it goes a frame later)
  const late = useAfterFrame(drawn);
  const gone = late.place === place ? late.gone : drawn.gone;

  // ---- the shadows of the hour: one picture per map and time of day, in the tiles ----
  const hour = hourOf(state.settings.time, state.settings.daylight);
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

  // ---- the map that never moves: read from its drawing, painted into tiles ----
  const gridOn = !!state.settings.grid || !!tool;
  const tex = !!art && Object.keys(art.tex).length > 0;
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

  // ---- what changes during play, for the PixiJS layers ----
  // (the tap area covers the way's picture: a cave's mouth, stairs, a trapdoor)
  const entranceR = Math.max(0.9, Math.min(1.4, 12 / camera.scale));
  const encounterRows = useMemo(() => (place ? encounterLabelRows(place) : []), [place]);
  const tokenList = (art ? [...state.tokens].sort((a, b) => tokenSquares(b) - tokenSquares(a)) : state.tokens).filter((t) => !unseen(t))
    // (whoever is up on the wall over whoever walks under it)
    .sort((a, b) => Number(!!a.up) - Number(!!b.up));
  const tokenInfo = tokenList.map((token) => {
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
  const tagSize = tagSizes(
    tokenInfo.map(({ token, dragging, at, span }) => {
      const tapped = selectedTokenId === token.id || (!!chosen && 'tokenIds' in chosen && chosen.tokenIds.includes(token.id));
      return { id: token.id, x: at.x, y: at.y, span, label: token.label, rank: dragging || tapped || currentTokenId === token.id ? 0 : token.kind === 'player' ? 1 : 2 };
    }),
    camera.scale,
  );
  // Doors on this screen (only tappable ones catch taps).
  const doorList = useMemo(() => (place ? shownDoors(place, openRoofs, roofs === 'see-through') : []), [place, openRoofs, roofs]);
  const tapContainer = onTapMap || tool ? undefined : onTapContainer;
  const containers = useMemo(() => (place && tapContainer ? containersOf(place) : []), [place, !!tapContainer]); // eslint-disable-line react-hooks/exhaustive-deps
  // The things tapped: each glows in its own shape (creatures have their own light under them).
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
  const specOf = ({ token, dragging, at, rotation, spells, out, conditionText, bloodied, why, pic, span }: (typeof tokenInfo)[number]): TokenSpec => {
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
  // The blows and spells, played on the map (board/fx/).
  const closedRoofs = useMemo(
    () => (place ? roofedOver(place, drawPlace(place), new Set(openRoofs.split(','))).flatMap((b) => (b.parts?.length ? b.parts.map(partOutline) : [b.poly])) : []),
    [place, openRoofs],
  );
  // (a house with its roof on is shut: no light falls in at a window, over its roof)
  const walls = useMemo(
    () => (place ? [...sightBlockers(place, state.doors), ...closedRoofs.flatMap((r) => r.map((p, i) => [p.x, p.y, r[(i + 1) % r.length].x, r[(i + 1) % r.length].y]))] : []),
    [place, state.doors, closedRoofs],
  );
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
  useLayoutEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    e.onQuit = () => setTooSlow(true);
    if (!living || !place || !art) return e.live(null);
    const known = sight && seen.explored ? exploredIn(seen.explored) : null;
    const lifted = openRoofs.split(',');
    e.live({
      place,
      art,
      hour,
      light: lightFor(place, hour, [], openRoofs),
      rain: state.settings.weather === 'rain',
      lifted,
      open: place.features.flatMap((f) => (f.t === 'building' && f.id && lifted.includes(f.id) ? (f.parts?.length ? f.parts.map(partOutline) : [f.poly]) : [])),
      sees: !sight || fog === 'dm' ? null : (p, now) => (!now && !!known?.(p)) || sight.sight.sees(p),
      explored: seen.explored,
      small: smallScreen,
      calm: settings.effects === 'calm',
    });
  }, [engineState, living, place, art, hour, openRoofs, state.settings.weather, sight, seen.explored, fog, settings.effects]); // eslint-disable-line react-hooks/exhaustive-deps
  const spec: OverlaySpec = {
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
  useLayoutEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    e.overlay.update(spec);
    e.request();
  });

  const tapDoor = onTapMap || tool ? undefined : onTapDoor;
  const tapTrap = onTapMap || tool ? undefined : onTapTrap;
  const tapEntrance = onTapMap ? undefined : onTapEntrance;
  const tapFolk = onTapMap || tool ? undefined : onTapFolk;
  // (only where someone can tap them: the scenery stays out of the hit layer elsewhere)
  const folk = useMemo(() => (state.place && tapFolk ? state.place.features.flatMap((f) => (f.t === 'furniture' && f.kind === 'townsfolk' ? [{ x: f.x, y: f.y }] : [])) : []), [state.place, !!tapFolk]); // eslint-disable-line react-hooks/exhaustive-deps
  const box = (x: number, y: number, w: number, h: number, extra?: React.CSSProperties): React.CSSProperties => ({ left: x * U, top: y * U, width: w * U, height: h * U, ...extra });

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
      {/* The map's drawing, never shown itself: it is read into tiles (see board/walk.ts). */}
      <div className="map-source" aria-hidden="true">
        {art && <ArtDefs art={art} />}
        <svg ref={sourceRef} width={0} height={0}>
          <defs>
            {/* A soft darkening towards the map's edges: light, so the edges stay readable. */}
            <radialGradient id="board-vignette" cx="50%" cy="50%" r="70%">
              <stop offset="72%" stopColor="rgb(110,75,30)" stopOpacity={0} />
              <stop offset="100%" stopColor="rgb(110,75,30)" stopOpacity={0.18} />
            </radialGradient>
          </defs>
          <rect className="board-bg" x={0} y={0} width={state.board.w} height={state.board.h} rx={0.2} />
          {place && <PlaceLayer place={place} openRoofs={openRoofs} seeThrough={roofs === 'see-through'} view={ALL_VIEW} sun={sunUrl} hour={sunHour} gone={gone} living={living} />}
          <rect className="board-vignette" x={0} y={0} width={state.board.w} height={state.board.h} fill="url(#board-vignette)" />
          {place && <DoorLayer place={place} doors={state.doors ?? {}} showLocks={showLocks} openRoofs={openRoofs} seeThrough={roofs === 'see-through'} />}
        </svg>
      </div>
      {/* The map itself (PixiJS draws into a canvas here). */}
      <div className="map-canvas" ref={hostRef} />
      {engineState === 'no-webgl' && (
        <div className="map-message" data-testid="map-no-webgl">
          This device can't draw the map: it needs WebGL, which is missing or switched off in this browser. Try another browser, or switch on hardware acceleration in the browser's settings.
        </div>
      )}
      {engineState === 'failed' && (
        <div className="map-message" data-testid="map-failed">
          The map couldn't be loaded. Check the connection and reload the page.
        </div>
      )}
      {weather && place && !(living && weather === 'rain') && (
        <WeatherLayer
          weather={weather}
          place={place}
          openRoofs={openRoofs}
          transform={`translate(${mid.x} ${mid.y}) scale(${camera.scale}) translate(${-camera.x} ${-camera.y})`}
          layer={{ width: size.w, height: size.h }}
          screen={{ left: 0, top: 0, width: size.w, height: size.h }}
        />
      )}
      {/* The things to tap, see-through, over the drawn map; moved with the camera. */}
      <div className="map-hits" ref={hitsRef}>
        <div className="map-area" style={box(0, 0, state.board.w, state.board.h)} data-testid="board" data-squares={state.board.w} data-place={place?.kind} data-biome={place?.context?.biome ?? 'woodland'} data-underground={place?.context?.underground} />
        {gridOn && camera.scale >= 10 && <div className="map-area" style={box(0, 0, Math.floor(state.board.w), Math.floor(state.board.h))} data-testid="grid" data-squares={Math.floor(state.board.w)} />}
        {fog && sight && place && <div className="map-mark" style={box(0, 0, state.board.w, state.board.h)} data-testid="fog" />}
        {[highlight, local].map((h, i) => {
          const t = h && state.tokens.find((x) => x.id === (i ? localHighlight : state.highlight)?.tokenId);
          return h && t ? <div key={i} className="map-mark" style={box(posOf(t).x - 0.5, posOf(t).y - 0.5, 1, 1)} data-testid={i ? 'local-highlight' : 'highlight'} /> : null;
        })}
        {areaShapes.map(({ area, label: at }) => (
          <div key={area.id} className="map-mark" style={box(at.x - 0.5, at.y, 1, 0.5)} data-testid={`area-${area.label}`}>
            {Date.now() - area.at < 4000 && <i data-testid="spell-effect" />}
          </div>
        ))}
        {preview && aimed && <div className="map-mark" style={box(aimed.origin.x - 0.5, aimed.origin.y - 0.5, 1, 1)} data-testid="area-preview" data-target={`${aimed.target.x},${aimed.target.y}`} />}
        {/* Chests and the like first: doors, traps, townsfolk and tokens over them win the tap. */}
        {tapContainer &&
          containers.map((c) => {
            const r = Math.min(Math.max(c.r, 0.4), 0.9);
            return (
              <div
                key={c.key}
                className={`container-hit ${selectedContainerKey === c.key ? 'selected' : ''}`}
                style={box(c.x - r, c.y - r, 2 * r, 2 * r)}
                title="What’s inside"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  tapContainer(c);
                }}
                data-testid={`container-${c.kind}`}
              />
            );
          })}
        {place &&
          doorList.map((d) => {
            const { open, locked, broken, secret, found } = doorState(state.doors ?? {}, d);
            return (
              <div
                key={d.id ?? `${d.x},${d.y}`}
                className={`door ${broken ? 'broken' : open ? 'open' : 'closed'} ${showLocks && locked ? 'locked' : ''} ${showLocks && secret && !found ? 'secret' : ''} ${selectedDoorId === d.id ? 'selected' : ''} ${tapDoor ? 'tappable' : ''}`}
                style={box(d.x - d.w / 2, d.y - 0.4, d.w, 0.8, { transform: `rotate(${(d.a * 180) / Math.PI}deg)` })}
                onPointerDown={(e) => {
                  if (!tapDoor) return;
                  e.stopPropagation();
                  tapDoor(d);
                }}
                data-testid={`door-${d.id}`}
              />
            );
          })}
        {place &&
          (state.traps ?? []).map((t) => {
            const r = Math.max(t.r, 0.45);
            return (
              <div
                key={t.id}
                className={`trap ${t.found ? 'found' : 'unfound'} ${t.sprung ? 'sprung' : ''} ${t.disarmed ? 'disarmed' : ''} ${selectedTrapId === t.id ? 'selected' : ''} ${tapTrap ? 'tappable' : ''}`}
                style={box(t.x - r, t.y - r, 2 * r, 2 * r)}
                onPointerDown={(e) => {
                  if (!tapTrap) return;
                  e.stopPropagation();
                  tapTrap(t);
                }}
                data-testid={`trap-${t.kind}`}
              />
            );
          })}
        {tapFolk &&
          folk.map((f) => (
            <div
              key={`${f.x},${f.y}`}
              className={`folk ${waking?.some((w) => w.x === f.x && w.y === f.y) ? 'waking' : ''}`}
              style={box(f.x - 0.45, f.y - 0.45, 0.9, 0.9)}
              title="Bring to life"
              onPointerDown={(e) => {
                e.stopPropagation();
                tapFolk({ x: f.x, y: f.y });
              }}
              data-testid="folk"
            />
          ))}
        {place && (
          <div className="entrances">
            {place.entrances
              .filter((e) => !e.embedded)
              .map((e) => (
                <div
                  key={e.id}
                  className={`entrance ${e.kind} ${e.hidden ? 'hidden' : ''} ${e.targetId ? 'made' : ''} ${selectedEntranceId === e.id ? 'selected' : ''} ${tapEntrance ? 'tappable' : ''}`}
                  style={box(e.x - entranceR, e.y - entranceR, 2 * entranceR, 2 * entranceR)}
                  onPointerDown={(ev) => {
                    if (!tapEntrance) return;
                    ev.stopPropagation();
                    tapEntrance(e);
                  }}
                  data-testid={`entrance-${e.name}`}
                />
              ))}
          </div>
        )}
        {/* The Main Screen's frame: its handle, to move what the Main Screen shows. */}
        {tableArea && (
          <div
            className="table-frame"
            style={(() => {
              // The handle sits at the frame's top-left corner, but kept on screen: a frame bigger
              // than the DM's view would push its label off the map's edge (and under the toolbar,
              // which covers the top FRAME_TOP_PX pixels).
              const left = tableArea.center.x - tableArea.w / 2;
              const top = tableArea.center.y - tableArea.h / 2;
              const seenLeft = camera.x - mid.x / camera.scale + 8 / camera.scale;
              const seenTop = camera.y - mid.y / camera.scale + FRAME_TOP_PX / camera.scale;
              const x = Math.max(left, Math.min(seenLeft, left + tableArea.w - 200 / camera.scale));
              const y = Math.max(top, Math.min(seenTop, top + tableArea.h - 30 / camera.scale));
              return { left: x * U, top: y * U };
            })()}
          >
            <div
              className="handle"
              data-testid="table-frame-handle"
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
              <span data-testid="table-frame-label">
                {/* In a fight it follows whoever's turn it is, not the party. */}
                {tableFrame!.following ? (state.combat && state.combat.round > 0 ? 'Following the fight' : 'Following the party') : 'Main Screen: you choose'}
              </span>
            </div>
            {/* Not following: one tap to follow the party again, right on the frame. */}
            {!tableFrame!.following && tableFrame!.onFollow && (
              <button
                className="frame-follow"
                aria-label="Follow the party"
                data-testid="frame-follow"
                onPointerDown={(e) => e.stopPropagation()}
                onPointerUp={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  tableFrame!.onFollow!();
                }}
              >
                Follow the party
              </button>
            )}
          </div>
        )}
        {spec.path && <div className="map-mark" style={box(spec.path.at.x - 0.5, spec.path.at.y - 0.5, 1, 1)} data-testid="move-path" />}
        {spec.distance && (
          <div className="map-mark" style={box(spec.distance.x - 0.5, spec.distance.y, 1, 0.5)} data-testid="move-distance">
            {spec.distance.lines.join(' · ')}
          </div>
        )}
        {field && <div className="map-mark" style={box(stanceOf(reacher!).x - 0.5, stanceOf(reacher!).y - 0.5, 1, 1)} data-testid="move-light" data-squares={field.squares.size} />}
        {chosen && 'at' in chosen && <div className="map-mark" style={box(chosen.at.x - 0.5, chosen.at.y - 0.5, 1, 1)} data-testid="chosen-spot" />}
        {tokenInfo.map(({ token, dragging, at, rotation, spells, out, conditionText, bloodied, why, pic, span }) => (
          <div
            key={token.id}
            className={`token ${token.kind} ${token.hidden ? 'hidden-token' : ''} ${selectedTokenId === token.id ? 'selected' : ''} ${dragging ? 'dragging' : ''} ${canDrag(token) ? 'draggable' : ''} ${currentTokenId === token.id ? 'current' : ''} ${out === 'out' ? 'down' : ''} ${out === 'dying' ? 'dying' : ''} ${out === 'stable' ? 'stable' : ''} ${chosen && 'tokenIds' in chosen && chosen.tokenIds.includes(token.id) ? 'chosen' : ''}`}
            style={box(at.x - span / 2, at.y - span / 2, span, span)}
            onPointerDown={(e) => onTokenPointerDown(e, token)}
            onPointerMove={(e) => onTokenPointerMove(e, token)}
            onPointerUp={(e) => onTokenPointerUp(e, token)}
            onPointerCancel={() => setDrag(null)}
            data-testid={`token-${token.name}`}
            data-face={Math.round(at.a)}
            aria-label={token.name}
          >
            <i className="token-ring" />
            {pic !== null ? (
              <>
                <i className="token-pic" />
                <i className="token-ring-top" />
                <span className="token-tag">
                  <span className="token-label" data-rotation={rotation}>
                    {token.label}
                  </span>
                </span>
              </>
            ) : (
              <span className="token-label" data-rotation={rotation}>
                {token.label}
              </span>
            )}
            {out === 'dying' && <i className="dying-ring" data-testid={`dying-${token.name}`} />}
            {lit?.some((x) => x.id === token.id) && <i data-testid={`in-area-${token.name}`} />}
            {conditionText && <span className="condition-label">{conditionText}</span>}
            {bloodied && <span className="condition-label" data-testid={`bloodied-${token.name}`}>Bloodied</span>}
            {spells.length > 0 && (
              <span className="spell-mark" data-testid={`spells-${token.name}`} title={spells.map((x) => x.spell).join(', ')} />
            )}
            {coverMarks?.[token.id] ? <span className={`cover-mark cover-${coverMarks[token.id]}`} data-testid={`cover-${token.name}`} title={coverText(coverMarks[token.id])} /> : null}
            {targets?.[token.id] && <i data-testid={`target-${token.name}`} data-reach={targets[token.id]} />}
            {at.up ? <span className="wall-mark" data-testid={`on-wall-${token.name}`} title="Up on the wall" /> : null}
            {why && <span className="unseen-mark" data-testid={`unseen-${token.name}`} data-why={why} title={unseenText(why)} />}
          </div>
        ))}
        {spec.aims.map((a) => <div key={a.id} className="map-mark" style={box(a.to.x - 0.5, a.to.y - 0.5, 1, 1)} data-testid="aim-line" />)}
        {strikes && <StrikeNumbers strikes={strikes} tokens={state.tokens} at={stanceOf} unit={U} />}
        {bubbles &&
          Object.keys(bubbles).map((id) => {
            const t = state.tokens.find((x) => x.id === id);
            return t ? <div key={id} className="map-mark" style={box(t.x - 0.5, t.y - 1.2, 1, 0.6)} data-testid={`bubble-${t.name}`} /> : null;
          })}
        {/* The map editor's handles and the shape being drawn (map units). */}
        {tool?.overlay && (
          <svg className="map-edit" style={box(0, 0, state.board.w, state.board.h)} viewBox={`0 0 ${state.board.w} ${state.board.h}`}>
            {tool.overlay(px)}
          </svg>
        )}
      </div>
      {/* The art packs ask for this credit wherever their pictures are shown. */}
      {art && !creditElsewhere && (
        <div className="art-credit" style={creditRight ? { right: (inset?.right ?? 0) + 8, bottom: (inset?.bottom ?? 0) + 6, textAlign: 'right' } : { left: (inset?.left ?? 0) + 6, bottom: (inset?.bottom ?? 0) + 4 }} data-testid="art-credit">
          {art.index.credit}
        </div>
      )}
    </div>
  );
}

/** Why it can't go there, in few words. (The map isn't translated with the page: it is here.) */
const dragText = (why: string) => mapText(/closed door/.test(why) ? 'Open the door first (tap it)' : why.startsWith('A ') || why.startsWith('There') ? 'No way through' : 'Someone is there');

/** Speech bubbles over the people who just spoke (map units; wrapped by hand). */
function speechBubbles(tokens: Token[], bubbles: Record<string, string>) {
  return Object.entries(bubbles).flatMap(([id, text]) => {
    const t = tokens.find((x) => x.id === id);
    if (!t) return [];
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
    return [{ id, x: t.x, y: below ? t.y + 0.6 : t.y - 0.6, lines, below, w, h, fs }];
  });
}

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v));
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

/** A value, one frame after it changed: for heavy work that can wait until what matters is on screen. */
function useAfterFrame<T>(value: T): T {
  const [late, setLate] = useState(value);
  useEffect(() => {
    if (late === value) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => (timer = setTimeout(() => setLate(value))));
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return late;
}

type DrawnPlace = NonNullable<RoomState['place']>;

/**
 * The place to draw: the one drawn before when the only change is people in the scenery who
 * became tokens (their figures taken out of the features) or the place's people (npcs), so
 * waking someone doesn't draw the whole village, its shadows and its tiles again. `gone` lists
 * the figures to leave out ("x,y;x,y").
 */
function useDrawn(place: DrawnPlace | undefined): { place: DrawnPlace | undefined; gone: string } {
  const last = useRef<{ real: DrawnPlace | undefined; out: { place: DrawnPlace | undefined; gone: string } } | null>(null);
  const l = last.current;
  if (l && l.real === place) return l.out;
  const away = l?.real && place ? folkGone(l.real, place) : null;
  const out = away && l ? (away.length ? { place: l.out.place, gone: [l.out.gone, ...away].filter(Boolean).join(';') } : l.out) : { place, gone: '' };
  last.current = { real: place, out };
  return out;
}

/** Baked shadows, kept for the last few maps and hours (each a picture address). */
const baked: { place: unknown; hour: string; art: unknown; url: Promise<Baked | null> }[] = [];
function shadowsOf(place: NonNullable<RoomState['place']>, hour: ReturnType<typeof hourOf>, art: LoadedArt | null): Promise<Baked | null> {
  const have = baked.find((b) => b.place === place && b.hour === hour.name && b.art === art);
  if (have) return have.url;
  const url = bakeShadows(place, hour, art).catch(() => null);
  baked.push({ place, hour: hour.name, art, url });
  // (the pictures stay: the map's painter may still read them)
  while (baked.length > 4) baked.shift();
  return url;
}

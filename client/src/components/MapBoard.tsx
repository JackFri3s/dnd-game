import { useSight } from './FogLayer.tsx';
import { WeatherLayer } from './WeatherLayer.tsx';
import { type Stance, stances } from '../../../shared/stand.ts';
import { wayTo } from '../../../shared/walk.ts';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MapEngine } from '../board/engine.ts';
import { drawPlace, roofedOver } from '../map/art.ts';
import { partOutline } from '../../../shared/shapes.ts';
import { SvgWalker } from '../board/walk.ts';
import { type FogPicture } from '../board/fog.ts';
import { hourOf } from '../board/light.ts';
import { type Token } from '../../../shared/protocol.ts';
import { clampToBoard, dist, fromCaster, inAreaSquares, squaresOfArea, type Point } from '../../../shared/geometry.ts';
import { type Step, snapToSquare, spanOf } from '../../../shared/grid.ts';
import { heightAt } from '../../../shared/rampart.ts';
import { openWallRoofs } from '../map/rampart.ts';
import { facingSide } from '../seats.ts';
import { useSettings } from '../settings.ts';
import { DoorLayer, PlaceLayer, encounterLabelRows, shownDoors, type PlaceView } from './PlaceLayer.tsx';
import { inBuilding } from '../../../shared/places.ts';
import { sightBlockers } from '../../../shared/vision.ts';
import { containersOf } from '../../../shared/treasure.ts';
import { useArt } from '../art.ts';
import { useLiving } from './useLiving.ts';
import { ArtDefs } from './ArtSprites.tsx';
import type { Camera, Drag, Props } from './mapboard/types.ts';
import { overlaySpec, pickedSpots, tokenViews } from './mapboard/overlaySpec.ts';
import { useMapPaint } from './mapboard/useMapPaint.ts';
import { useMapEngine } from './mapboard/useMapEngine.ts';
import { useHighlights } from './mapboard/useHighlights.ts';
import { TableFrame, useTableFrame } from './mapboard/TableFrame.tsx';
import { GroundMarks, TokenHits } from './mapboard/TokenHits.tsx';
import { MapThings } from './mapboard/MapThings.tsx';
import { U, box, clamp, useAfterFrame, useDrawn } from './mapboard/helpers.ts';

/** The whole map, for the drawing that goes into tiles (they cover all of it, in time). */
const ALL_VIEW: PlaceView = { x0: -1e6, y0: -1e6, x1: 1e6, y1: 1e6, far: false };

/** How far from the middle of a fingertip a tap may still mean something (screen pixels). */
const FINGER_PX = 14;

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
  const walker = useMemo(() => new SvgWalker(), []);
  const fogPicture = useRef<FogPicture | null>(null);
  const { engineState, styleTick, size } = useMapEngine({ boxRef, hostRef, engineRef, walker, fogPicture, onEngine });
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
  // A token being dragged.
  const [drag, setDrag] = useState<Drag | null>(null);
  // Moves sent to the server but not yet confirmed, shown right away.
  const [pending, setPending] = useState<Record<string, Step & { face?: number }>>({});
  const frame = useTableFrame(state, tableFrame);
  const { tableArea } = frame;
  const pointers = useRef(new Map<number, Point>()); // screen positions, for panning/pinching
  const pinch = useRef<{ dist: number; scale: number } | null>(null);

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

  const { moveWorld, highlight, local, areaShapes, aimed, lit, preview, dragSpan, dragEnd, dragUp, noWay, goer, way, field, reacher } = useHighlights({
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
  });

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

  // The map as drawn: the same drawing (and shadows, and tiles) when only people stepped out of
  // the scenery to become tokens; those figures are left out of it (`drawn.gone`).
  const drawn = useDrawn(state.place);
  const place = drawn.place;
  // (someone who came to life stands on their old figure: the token and the card first, the
  // figure under it goes a frame later)
  const late = useAfterFrame(drawn);
  const gone = late.place === place ? late.gone : drawn.gone;

  // ---- shadows, tiles, fog and light ----
  const hour = hourOf(state.settings.time, state.settings.daylight);
  const living = useLiving({ engine: engineRef, ready: engineState, settings, art, place, hour, openRoofs, weather: state.settings.weather, sight, explored: seen.explored, all: fog === 'dm' });
  const gridOn = !!state.settings.grid || !!tool;
  const tex = !!art && Object.keys(art.tex).length > 0;
  const { sunUrl, sunHour } = useMapPaint({ engineRef, engineState, sourceRef, boxRef, walker, fogPicture, state, seen, place, gone, hour, art, openRoofs, roofs, showLocks, gridOn, tex, styleTick, living, fog, fogLook, sight });

  // ---- what changes during play, for the PixiJS layers ----
  // (the tap area covers the way's picture: a cave's mouth, stairs, a trapdoor)
  const entranceR = Math.max(0.9, Math.min(1.4, 12 / camera.scale));
  const encounterRows = useMemo(() => (place ? encounterLabelRows(place) : []), [place]);
  const tokenInfo = tokenViews({ state, art, unseen, drag, dragUp, stanceOf, posOf, faceSeats, seatSide, unseenBy });
  // Doors on this screen (only tappable ones catch taps).
  const doorList = useMemo(() => (place ? shownDoors(place, openRoofs, roofs === 'see-through') : []), [place, openRoofs, roofs]);
  const tapContainer = onTapMap || tool ? undefined : onTapContainer;
  const containers = useMemo(() => (place && tapContainer ? containersOf(place) : []), [place, !!tapContainer]); // eslint-disable-line react-hooks/exhaustive-deps
  const picked = pickedSpots({ state, place, doorList, containers, selectedDoorId, selectedEntranceId, selectedTrapId, selectedContainerKey, waking, chosen });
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
  const spec = overlaySpec({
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
    goer: goer || null,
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
  });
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
        <GroundMarks
          state={state}
          camera={camera}
          place={place}
          gridOn={gridOn}
          fog={fog}
          sight={sight}
          highlight={highlight}
          local={local}
          localHighlight={localHighlight}
          posOf={posOf}
          areaShapes={areaShapes}
          preview={preview}
          aimed={aimed}
        />
        <MapThings
          state={state}
          place={place}
          containers={containers}
          tapContainer={tapContainer}
          selectedContainerKey={selectedContainerKey}
          doorList={doorList}
          tapDoor={tapDoor}
          selectedDoorId={selectedDoorId}
          showLocks={showLocks}
          tapTrap={tapTrap}
          selectedTrapId={selectedTrapId}
          folk={folk}
          tapFolk={tapFolk}
          waking={waking}
          entranceR={entranceR}
          tapEntrance={tapEntrance}
          selectedEntranceId={selectedEntranceId}
        />
        {tableArea && <TableFrame frame={frame} tableArea={tableArea} tableFrame={tableFrame!} state={state} camera={camera} mid={mid} px={px} toMap={toMap} />}
        <TokenHits
          state={state}
          spec={spec}
          field={field}
          reacher={reacher}
          stanceOf={stanceOf}
          chosen={chosen}
          tokenInfo={tokenInfo}
          selectedTokenId={selectedTokenId}
          canDrag={canDrag}
          currentTokenId={currentTokenId}
          onTokenPointerDown={onTokenPointerDown}
          onTokenPointerMove={onTokenPointerMove}
          onTokenPointerUp={onTokenPointerUp}
          onTokenPointerCancel={() => setDrag(null)}
          lit={lit}
          coverMarks={coverMarks}
          targets={targets}
          strikes={strikes}
          bubbles={bubbles}
        />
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

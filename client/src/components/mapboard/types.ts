import type { ReactNode } from 'react';
import type { MapEngine } from '../../board/engine.ts';
import type { Aiming, Area, Highlight, RoomState, Token } from '../../../../shared/protocol.ts';
import type { CoverLevel } from '../../../../shared/cover.ts';
import type { Point } from '../../../../shared/geometry.ts';
import type { Step } from '../../../../shared/grid.ts';
import type { Door, Entrance } from '../../../../shared/places.ts';
import type { Trap } from '../../../../shared/traps.ts';
import type { Container } from '../../../../shared/treasure.ts';
import type { spellsOn } from '../../../../shared/spells.ts';
import type { Stance } from '../../../../shared/stand.ts';
import type { downState } from '../../down.ts';
import type { tokenSprite } from '../ArtSprites.tsx';
import type { FogMode, useSight } from '../FogLayer.tsx';
import type { SeenStrike } from '../Strikes.tsx';
import type { Targets } from '../targeting.ts';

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
/** `damage`: what it does, for its colour ("8d6 Fire"). */
export type AreaPreview = Omit<Area, 'id' | 'placedBy' | 'at'> & { damage?: string };

export interface Props {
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
  onTapFolk?: (at: Point, to?: Point) => void;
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

/** A creature as this screen draws it. */
export interface TokenInfo {
  token: Token;
  dragging: boolean;
  at: Stance & { up?: number };
  rotation: number;
  spells: ReturnType<typeof spellsOn>;
  out: ReturnType<typeof downState>;
  conditionText: string | null;
  bloodied: boolean;
  why: ReturnType<NonNullable<ReturnType<typeof useSight>>['sight']['why']> | null;
  pic: ReturnType<typeof tokenSprite>;
  span: number;
}

/**
 * A token being dragged: where it started and where the finger/mouse is now (map units).
 * `by`: from the finger to its middle; `far`: moved more than a tap does.
 */
export interface Drag {
  id: string;
  from: Step;
  at: Point;
  by: Point;
  tap: Point;
  far: boolean;
}

/** The way shown while choosing a move: square by square, and what it costs. */
export interface Way {
  line: Point[];
  at: Point;
  over: boolean;
  lines: string[];
}

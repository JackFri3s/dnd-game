import { isBloodied } from '../../shared/options.ts';
import type { Attempt, DiceRoll, Member, RoomPeek, RoomState, Strike, Token } from '../../shared/protocol.ts';
import { SUMMONINGS } from '../../shared/effects.ts';
import { TELEPORTS } from '../../shared/spells.ts';
import { exploredIn, type Sight } from '../../shared/vision.ts';
import { regionShown } from './region.ts';
import { partyLevels } from './tokens.ts';
import { darkvisionOf, shopMoods } from './rules.ts';
import type { StoredRoom } from './types.ts';

const MAX_MESSAGES_SHOWN = 100;

/** Everything about the game as the DM sees it (before what's kept from players is taken out). */
export function fullState(room: StoredRoom, members: Member[]): RoomState {
  const place = room.places[room.placeId];
  return {
    code: room.code,
    members,
    phase: room.phase,
    campaign: room.campaign && { name: room.campaign.name },
    table: room.table,
    view: room.view,
    board: room.board,
    tokens: Object.values(room.tokens),
    highlight: room.highlight,
    characters: Object.values(room.characters),
    rolls: room.rolls,
    areas: room.areas,
    homebrew: room.homebrew,
    combat: room.combat,
    placeId: room.placeId,
    placeRev: room.placeRev,
    places: [],
    settings: room.settings,
    doors: place?.doors ?? {},
    traps: place?.traps ?? [],
    darkvision: Object.fromEntries(Object.values(room.tokens).flatMap((t) => (t.kind === 'player' && darkvisionOf(room, t) ? [[t.id, darkvisionOf(room, t)]] : []))),
    searched: Object.entries(place?.loot ?? {}).filter(([, l]) => l.searchedBy).map(([k]) => k),
    loot: place?.loot ?? {},
    party: room.party ?? { gold: 0, items: [] },
    xpPending: room.xpPending ?? null,
    restAsks: room.restAsks ?? [],
    ...(room.attempts?.length ? { attempts: room.attempts } : {}),
    deals: Object.fromEntries(Object.entries(place?.shops ?? {}).map(([k, v]) => [k, v.deals ?? {}])),
    sold: Object.fromEntries(Object.entries(place?.shops ?? {}).map(([k, v]) => [k, v.sold ?? {}])),
    moods: shopMoods(room),
    quests: room.quests ?? [],
    talks: Object.values(room.talks ?? {}).filter((t) => t.placeId === room.placeId),
    recap: room.recap ?? null,
    log: (room.log ?? []).slice(-40),
    handouts: room.handouts ?? [],
    showing: (room.showing && room.handouts?.find((h) => h.id === room.showing)) || null,
    messages: (room.messages ?? []).slice(-MAX_MESSAGES_SHOWN),
    // Only what the party knows (see regionShown), so the same for everyone.
    region: regionShown(room, partyLevels(room)),
  };
}

/** The game as players and the Main Screen get it: hidden tokens (and what gives them away) left out. */
/** What only one player sees: the handouts given to their character, and their messages with the DM. */
export function personal(room: StoredRoom, memberId: string): Pick<RoomState, 'handouts' | 'messages'> {
  const mine = new Set(Object.values(room.characters).filter((c) => c.ownerId === memberId).map((c) => c.id));
  if (!mine.size) return { handouts: [], messages: [] };
  return {
    handouts: (room.handouts ?? [])
      .filter((h) => Object.keys(h.given).some((id) => mine.has(id)))
      .map((h) => ({ ...h, given: Object.fromEntries(Object.entries(h.given).filter(([id]) => mine.has(id))) })),
    messages: (room.messages ?? []).filter((m) => mine.has(m.characterId)).slice(-MAX_MESSAGES_SHOWN),
  };
}

/** What someone with only the code may know: what the page for joining shows, and nothing of the game itself. */
export function peekOf(room: StoredRoom): RoomPeek {
  return {
    code: room.code,
    campaign: room.campaign && { name: room.campaign.name },
    table: { flat: room.table.flat },
    members: Object.values(room.members).flatMap((m): RoomPeek['members'] =>
      m.role === 'dm' ? [{ id: m.id, role: 'dm', name: m.name, ...(m.coDm ? { coDm: true } : {}) }] : m.role === 'player' ? [{ id: m.id, role: 'player', seat: m.seat }] : [],
    ),
  };
}

/** Whether the players see a creature: the same test as forPlayers (what their screens get). */
export function playersSee(sight: Sight | null, t: Token): boolean {
  return !t.hidden && (!sight || t.kind === 'player' || sight.sees(t));
}

/**
 * Whether someone the DM tapped in the scenery stays in the picture though nobody sees them now: the
 * figure was on the players' map as well, so they would vanish before everyone's eyes. As long as they
 * stand where they stood, on ground that shows on that map (all of it, while the party isn't there).
 */
function stillInPicture(room: StoredRoom, t: Token): boolean {
  if (!t.stood || t.hidden) return false;
  if (!Object.values(room.tokens).some((o) => o.kind === 'player' && !o.hidden)) return true;
  return Math.hypot(t.x - t.stood.x, t.y - t.stood.y) < 1 && exploredIn(room.places[room.placeId]?.explored ?? {})(t);
}

/** No more of them than the figure showed: nothing that happens to them out of sight. */
const asFigure = ({ id, x, y, name, label, color, kind, ownerId, speedFt, npcId, look, face, stood }: Token): Token => ({ id, x, y, name, label, color, kind, ownerId, speedFt, npcId, look, face, stood });

/** A roll as players get it: nothing of a creature they couldn't see when it was rolled (null: nothing left). */
export function rollSeen({ unseen, ...roll }: DiceRoll): DiceRoll | null {
  if (!unseen) return roll;
  const outcomes = roll.outcomes?.filter((o) => (o.targetId ? !unseen.targets.includes(o.targetId) : !unseen.by));
  const names = (roll.outcomes ?? []).filter((o) => o.targetId && unseen.targets.includes(o.targetId)).map((o) => o.target);
  if (unseen.by && !outcomes?.length) return null;
  // (what hit them they do learn, not who it was; notes and working out can hold names)
  return {
    ...roll,
    label: names.reduce((l, n) => l.replaceAll(n, 'someone'), roll.label),
    ...(unseen.by ? { byName: 'Something', label: 'Something attacks' } : {}),
    ...(outcomes ? { outcomes: outcomes.map(({ note: _note, detail: _detail, ...o }) => o) } : {}),
  };
}

/** Whether a creature belongs to the players: a character, or what one of them summoned. */
export const partys = (t: Token) => t.kind === 'player' || !!t.ownerId;

/**
 * Whether players notice that this creature works harmless magic on `on`: always one of their own;
 * anyone else only when it shows on somebody else they see. What it does to itself stays with the
 * DM: the innkeeper who quietly casts a spell isn't what they seem.
 */
export function magicShows(room: StoredRoom, sight: Sight | null, by: Token, on: string[]): boolean {
  if (!playersSee(sight, by)) return false;
  return partys(by) || on.some((id) => id !== by.id && !!room.tokens[id] && playersSee(sight, room.tokens[id]));
}

/** What players are told of what happened: only to creatures they see, and by whom only if they see that one too. */
export function strikesSeen(strikes: Strike[], room: StoredRoom, sight: Sight | null): Strike[] {
  const seen = (id: string | undefined) => !!id && !!room.tokens[id] && playersSee(sight, room.tokens[id]);
  // (nor where the magic of someone unseen gathers or bursts: only what it does to those they see)
  // (a teleport and a summoning they see happen; an area lies on their map)
  const plain = (s: Strike) => !!s.areaId || (!!s.spell && (s.spell in TELEPORTS || s.spell in SUMMONINGS));
  const quiet = (s: Strike) => s.how === 'cast' || (s.how === 'heal' && !!s.spell && seen(s.by));
  const shows = (s: Strike) => !!s.by && !!room.tokens[s.by] && magicShows(room, sight, room.tokens[s.by], strikes.filter((o) => o.id === s.id).map((o) => o.to));
  return strikes
    .filter((s) => seen(s.to) && (s.how !== 'cast' || seen(s.by)) && (!quiet(s) || plain(s) || shows(s)))
    .map(({ by, areaId, ...s }) => (seen(by) ? { ...s, by, ...(areaId ? { areaId } : {}) } : s));
}

/** Something being tried, without what only the DM knows: the number to beat (unless shown), what is planned, and creatures out of sight. */
function asPlayersSee({ dc, effect, happened, targetId, ...a }: Attempt, seen: (id: string) => boolean): Attempt {
  return {
    ...a,
    ...(a.showDc ? { dc } : {}),
    ...(targetId && seen(targetId) ? { targetId } : {}),
    ...(happened && (!effect || seen(effect.targetId)) ? { happened } : {}),
  };
}

/** A creature as players see it: a monster's hit points stay with the DM, only Bloodied shows. */
function withoutNumbers({ faceDm: _, spent: __, ...t }: Token): Token {
  // (their own characters and what they summoned keep theirs)
  if (!t.stats || t.kind === 'player' || t.ownerId) return t;
  const { hp, ...stats } = t.stats;
  return { ...t, stats: stats as Token['stats'], ...(isBloodied(hp) ? { bloodied: true } : {}) };
}

/** What a creature that isn't the players' quietly works on itself stays with the DM; what shows on others, or lies on the map, players may know. */
function withoutQuietMagic(t: Token, all: Token[]): Token {
  if (partys(t) || (!t.concentration && !t.buffs)) return t;
  const { concentration: c, buffs, ...rest } = t;
  const shows = !!c && (!!c.areaId || c.conditions?.some((x) => x.tokenId !== t.id) || all.some((o) => o.buffs?.some((b) => b.by === t.id && b.spell === c.spell && (o.id !== t.id || b.mark))));
  const known = buffs?.filter((b) => b.by !== t.id || b.mark);
  return { ...rest, ...(shows ? { concentration: c } : {}), ...(known?.length ? { buffs: known } : {}) };
}

export function forPlayers(full: RoomState, room: StoredRoom, sight: Sight | null): RoomState {
  // What the DM put in containers stays secret until they're searched; so do quests not
  // given yet, how people feel about the characters, and the DM's log.
  const { loot: _, log: __, travel: ___, keptOut: ____, playing: _____, ...rest } = full;
  const combatSeen = full.combat && { ...full.combat };
  if (combatSeen) {
    // (who acts together, and which kinds the DM plays one by one, could name a hidden one)
    delete combatSeen.together;
    if (combatSeen.apart) combatSeen.apart = combatSeen.apart.filter((k) => full.tokens.some((t) => t.stats?.monster === k && room.tokens[t.id] && playersSee(sight, room.tokens[t.id])));
  }
  const state: RoomState = {
    ...rest,
    combat: combatSeen,
    rolls: (full.rolls ?? []).flatMap((r) => rollSeen(r) ?? []),
    handouts: [],
    messages: [],
    ...(full.attempts ? { attempts: full.attempts.map((a) => asPlayersSee(a, (id) => !!room.tokens[id] && playersSee(sight, room.tokens[id]))) } : {}),
    quests: full.quests.filter((q) => q.status !== 'secret'),
    talks: full.talks.map((t) => ({ ...t, attitude: {} })),
  };
  // Hidden by the DM, or out of the party's sight.
  const hidden = new Set(Object.values(room.tokens).filter((t) => !playersSee(sight, t)).map((t) => t.id));
  // Players learn a door is locked by trying it.
  const doors = Object.fromEntries(Object.entries(state.doors).map(([id, d]) => [id, { open: d.open, ...(d.broken ? { broken: true } : {}) }]));
  const traps = (state.traps ?? []).filter((t) => t.found || t.sprung);
  const inSight = state.tokens.filter((t) => !hidden.has(t.id));
  const tokens = state.tokens.flatMap((t) => (!hidden.has(t.id) ? [withoutQuietMagic(withoutNumbers(t), inSight)] : stillInPicture(room, room.tokens[t.id]) ? [asFigure(t)] : []));
  if (!hidden.size) return { ...state, places: [], tokens, doors, traps };
  let combat = state.combat;
  if (combat) {
    const current = combat.order[combat.turn]?.tokenId;
    const order = combat.order.filter((o) => !hidden.has(o.tokenId));
    const known = <T>(of: Record<string, T>) => Object.fromEntries(Object.entries(of).filter(([id]) => !hidden.has(id)));
    combat = { ...combat, order, used: known(combat.used), moved: known(combat.moved), turn: order.findIndex((o) => o.tokenId === current) };
  }
  return {
    ...state,
    places: [],
    tokens,
    areas: state.areas.filter((a) => !a.tokenId || !hidden.has(a.tokenId)),
    highlight: state.highlight && hidden.has(state.highlight.tokenId) ? null : state.highlight,
    combat,
    doors,
    traps,
  };
}

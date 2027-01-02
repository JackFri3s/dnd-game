import { type Point, crowds, dist, freeSpotNear, inRange } from '../../shared/geometry.ts';
import { onSquares, snapToSquare, spanOf, type Step } from '../../shared/grid.ts';
import { inParty, tokenForCharacter, tokensOfLeaver } from '../../shared/party.ts';
import { crossesWall } from '../../shared/places.ts';
import { putDown } from '../../shared/walk.ts';
import { heightAt, inRampart, settleHeight } from '../../shared/rampart.ts';
import { filled } from '../../shared/solid.ts';
import { luck } from '../../shared/stand.ts';
import { type Character, SEATS, type SeatId, type Token } from '../../shared/protocol.ts';
import { characterOf, deleteToken, hasCondition, removeFromCombat } from './rules.ts';
import { GameError, type StoredMember, type StoredRoom } from './types.ts';
import { requirePerson } from './clean.ts';

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[1][0] : name.trim().slice(0, 2);
  return letters.toUpperCase() || '?';
}

/**
 * The letters on a token: its initials, unless another token already shows those (Ana the
 * fighter and Ana the baker): then the same letters and a number, so they can be told apart.
 */
function labelFor(room: StoredRoom, name: string, exceptId?: string): string {
  const used = new Set(Object.values(room.tokens).filter((t) => t.id !== exceptId).map((t) => t.label));
  const base = initials(name);
  if (!used.has(base)) return base;
  // (all the letters: two Goblin Warriors read "GW" and "GW2", plainly the same kind)
  for (let n = 2; n < 100; n++) if (!used.has(`${base}${n}`)) return `${base}${n}`;
  return base;
}

/** The nearest free place to `start` where a creature `span` squares across fits: on the squares in a fight, anywhere outside one. */
export function freeSpot(room: StoredRoom, start: Step, exceptId?: string, span = 1): Step {
  if (!room.combat && !heightAt(room.places[room.placeId]?.features, start, !!start.up, span)) return putDown(standing(room), { x: start.x, y: start.y }, span, exceptId);
  const taken = Object.values(room.tokens).filter((t) => t.id !== exceptId && !t.left);
  const place = room.places[room.placeId];
  const up = heightAt(place?.features, start, !!start.up, span);
  // Up on the wall: along the top of it.
  if (up) {
    const spot = freeSpotNear({ x: start.x, y: start.y, up }, taken, room.board, (p) => !heightAt(place.features, p, true, span), span);
    return { ...spot, up: heightAt(place.features, spot, true, span) };
  }
  // Not on the other side of a wall from where it was wanted.
  return freeSpotNear({ x: start.x, y: start.y }, taken, room.board, (p) => crossesWall(place, start, p) || inRampart(place.features, p) || filled(place?.features, p), span);
}

/** Where someone stands in the picture (before the fight it stood there). */
const drawnAt = (t: Token): Point => ({ x: t.x + (t.off?.x ?? 0), y: t.y + (t.off?.y ?? 0) });

const standing = (room: StoredRoom) => ({ board: room.board, place: room.places[room.placeId], tokens: Object.values(room.tokens) });

/**
 * In a fight everyone has squares of their own: whoever isn't lined up with them (the fight
 * just began, or it grew bigger) gets the nearest free ones, and `off` keeps how far from them
 * it stands, so nobody is seen to jump. Those the players see go first: none of them may stand
 * aside for someone hidden. After the fight they simply stay where they are drawn.
 * Called before every save, so the server always has the last word on where things stand.
 */
export function settleOnSquares(room: StoredRoom, seen: (t: Token) => boolean = (t) => !t.hidden) {
  const features = room.places[room.placeId]?.features;
  if (!room.combat) {
    for (const t of Object.values(room.tokens)) {
      if (t.off) Object.assign(t, { x: t.x + t.off.x, y: t.y + t.off.y });
      delete t.off;
      settleHeight(features, t, spanOf(t) || 1);
    }
    return;
  }
  // (and up on the wall or down from it, by where they stand now)
  const levels = () => Object.values(room.tokens).forEach((t) => settleHeight(features, t, spanOf(t) || 1));
  const loose = new Set(Object.values(room.tokens).filter((t) => !onSquares(t, spanOf(t) || 1)));
  if (!loose.size) return levels();
  const place = room.places[room.placeId];
  const unseen = new Set(Object.values(room.tokens).filter((t) => t.kind !== 'player' && !seen(t)));
  // (someone hidden gives way, also when it had the square first)
  for (const t of unseen) loose.add(t);
  const rank = (t: Token) => (t.kind === 'player' ? 0 : unseen.has(t) ? 2 : 1);
  for (const t of [...loose].sort((a, b) => rank(a) - rank(b))) {
    loose.delete(t);
    const others = Object.values(room.tokens).filter((o) => o.id !== t.id && !o.left && !loose.has(o));
    if (onSquares(t, spanOf(t) || 1) && !crowds(t, spanOf(t) || 1, others)) continue;
    const from = { x: t.x, y: t.y };
    // (not on a stall or a wagon next to it, unless it was put up there)
    const top = filled(features, from);
    const span = spanOf(t) || 1;
    const bad = (p: Point) => crossesWall(place, from, p) || (!top && filled(features, p));
    // Whoever stood right beside someone is still within 5 ft of them: rounding mustn't pull them apart.
    const beside = others.filter((o) => dist(from, drawnAt(o)) < (span + (spanOf(o) || 1)) / 2 + 0.3);
    const near = freeSpotNear(from, others, room.board, bad, span);
    const apart = (p: Point) => beside.filter((o) => !inRange({ ...t, ...p }, o, 5)).length;
    const spots = !apart(near) ? [] : [-1, 0, 1].flatMap((dx) => [-1, 0, 1].map((dy) => snapToSquare({ x: near.x + dx, y: near.y + dy }, span, room.board))).filter((p) => dist(p, from) < 1.2 && !bad(p) && !crowds(p, span, others));
    Object.assign(t, [near, ...spots].sort((a, b) => apart(a) - apart(b) || dist(a, from) - dist(b, from))[0]);
    const [x, y] = [from.x - t.x, from.y - t.y].map((v) => Math.round(v * 1000) / 1000);
    if (Math.hypot(x, y) <= 1.5) t.off = { x, y };
    else delete t.off;
  }
  levels();
}

/**
 * A spot for someone joining the scene (an NPC or a monster put on the map): near `start`,
 * but not pressed against the party (so neither the token nor its speech bubble hides them)
 * nor on a way in or out (its marker would be hidden).
 * Falls back to the nearest free spot when there's no room (a tiny room).
 */
export function roomySpot(room: StoredRoom, start: Point, span = 1) {
  const place = room.places[room.placeId];
  const party = Object.values(room.tokens).filter((t) => t.kind === 'player' && !t.hidden);
  const ways = (place?.entrances ?? []).filter((e) => !e.embedded);
  // Not side by side with anyone in the party: a square on the diagonal is fine (a creature
  // put there is still within 5 feet of them, and ground shows between the two tokens).
  // (Outside a fight there are no squares: some ground between the two.)
  const beside = (t: Point, p: Point) => {
    if (!room.combat) return Math.hypot(t.x - p.x, t.y - p.y) - (span + 1) / 2 < 0.3;
    const gx = Math.abs(t.x - p.x) - (span + 1) / 2;
    const gy = Math.abs(t.y - p.y) - (span + 1) / 2;
    return gx < 0.01 && gy < 0.01 && (gx < -0.99 || gy < -0.99);
  };
  const crowded = (p: Point) => party.some((t) => beside(t, p)) || ways.some((e) => Math.hypot(e.x - p.x, e.y - p.y) < 1.3);
  if (heightAt(place?.features, start, false, span)) return freeSpot(room, start, undefined, span);
  const spot = room.combat
    ? freeSpotNear(start, Object.values(room.tokens).filter((t) => !t.left), room.board, (p) => crossesWall(place, start, p) || inRampart(place?.features, p) || filled(place?.features, p) || crowded(p), span)
    : putDown(standing(room), start, span, undefined, (p) => !crowded(p));
  return crowded(spot) || crossesWall(place, start, spot) ? freeSpot(room, start, undefined, span) : spot;
}

/**
 * A spot for one more monster of a gang: they stand about loosely round each other, some close
 * together, one ahead, one behind, never in rows. The same places for the same gang.
 */
export function gangSpot(room: StoredRoom, start: Point, span = 1, chosen = false) {
  const put = (at: Point) => (chosen ? freeSpot(room, at, undefined, span) : roomySpot(room, at, span));
  const place = room.places[room.placeId];
  const gang = Object.values(room.tokens).filter((t) => t.kind === 'monster' && !t.left && !t.up && Math.hypot(t.x - start.x, t.y - start.y) < 7);
  if (!gang.length) return put(start);
  const middle = { x: gang.reduce((s, t) => s + t.x, 0) / gang.length, y: gang.reduce((s, t) => s + t.y, 0) / gang.length };
  const key = `${room.placeId}:${gang.map((t) => t.id).join()}`;
  const [turn, way] = [luck(`turn${key}`) * Math.PI * 2, 0.5 + 0.55 * Math.sqrt(gang.length) + luck(`way${key}`) * 0.8];
  const at = { x: middle.x + Math.cos(turn) * way * Math.max(1, span), y: middle.y + Math.sin(turn) * way * Math.max(1, span) };
  const open = at.x > 1 && at.y > 1 && at.x < room.board.w - 1 && at.y < room.board.h - 1 && !crossesWall(place, start, at);
  return put(open ? at : start);
}

/**
 * A name no other token has: two tokens with one name can't be told apart. A person gets their
 * full name (`full`) if that is free, anything else a number ("Goblin 2").
 */
export function uniqueName(room: StoredRoom, name: string, full?: string): string {
  const names = new Set(Object.values(room.tokens).map((t) => t.name));
  if (!names.has(name)) return name;
  if (full && !names.has(full)) return full;
  let n = 2;
  while (names.has(`${name} ${n}`)) n++;
  return `${name} ${n}`;
}

export function addToken(
  room: StoredRoom,
  t: Pick<Token, 'name' | 'kind' | 'color' | 'ownerId' | 'x' | 'y'>,
): Token {
  const id = `t${room.nextTokenId++}`;
  const token: Token = { id, label: labelFor(room, t.name), speedFt: 30, ...t };
  room.tokens[id] = token;
  return token;
}

/**
 * Puts a player's character on the map. No character yet: no token (so nobody without a
 * character rolls initiative, travels or gets attacked). Their character's token is reused
 * if it is already there, even parked or held by another device of theirs.
 */
export function ensurePlayerToken(room: StoredRoom, member: StoredMember) {
  const character = Object.values(room.characters).find((c) => c.ownerId === member.id);
  if (!character) {
    const empty = Object.values(room.tokens).filter((t) => t.ownerId === member.id && t.kind === 'player' && !t.characterId);
    // A newcomer walks about before they have a class (not in a fight); any other empty token goes.
    if (!member.isNew || room.combat) for (const t of empty) delete room.tokens[t.id];
    else if (!empty.length) addToken(room, { name: member.name, kind: 'player', color: member.color, ownerId: member.id, ...roomySpot(room, partyCentre(room) ?? room.view) });
    return;
  }
  const mine = tokenForCharacter(Object.values(room.tokens), character.id, member.id);
  if (mine) {
    takeToken(room, mine, member);
    if (!mine.characterId) Object.assign(mine, { characterId: character.id, name: character.name, label: labelFor(room, character.name, mine.id), speedFt: character.summary.speedFt });
    return;
  }
  const token = addToken(room, {
    name: character.name,
    kind: 'player',
    color: member.color,
    ownerId: member.id,
    // Join the party where it is (or where the table is looking).
    // (beside the others with some room between them; in a fight the nearest free square)
    ...(room.combat ? freeSpot : roomySpot)(room, partyCentre(room) ?? room.view),
  });
  Object.assign(token, { characterId: character.id, speedFt: character.summary.speedFt });
}

/** A player takes over a token: any other player token of theirs goes, and a parked one comes back. */
export function takeToken(room: StoredRoom, token: Token, member: StoredMember) {
  for (const t of Object.values(room.tokens)) {
    if (t.ownerId !== member.id || t.kind !== 'player' || t.id === token.id) continue;
    // Another character's token waits out of sight for the DM; an empty one goes.
    if (t.characterId && room.characters[t.characterId]) {
      Object.assign(t, { ownerId: null, left: true, hidden: true });
      if (room.combat) removeFromCombat(room.combat, t.id);
    } else deleteToken(room, t.id);
  }
  Object.assign(token, { ownerId: member.id, color: member.color });
  if (token.left) {
    delete token.left;
    delete token.hidden;
  }
}

/** Someone left or was removed: their character's token is parked out of sight, an empty one goes. */
export function parkTokensOf(room: StoredRoom, memberId: string, keepEmpty = false) {
  const { park, remove } = tokensOfLeaver(Object.values(room.tokens), memberId, (id) => !!room.characters[id]);
  for (const id of keepEmpty ? [] : remove) delete room.tokens[id];
  for (const id of keepEmpty ? [...park, ...remove] : park) Object.assign(room.tokens[id], { left: true, hidden: true });
  for (const id of [...park, ...remove]) if (room.combat) removeFromCombat(room.combat, id);
}

/**
 * A new session (or a campaign opened): tokens of players who aren't in this game are parked.
 * Even empty ones are kept (out of sight): they come from a save, and the DM may still want them.
 */
function parkAbsentPlayers(room: StoredRoom) {
  const owners = new Set(Object.values(room.tokens).flatMap((t) => (t.kind === 'player' && t.ownerId && !t.left && room.members[t.ownerId]?.role !== 'player' ? [t.ownerId] : [])));
  for (const id of owners) parkTokensOf(room, id, true);
}

/** Puts every player in the game on the map (those with a character), and parks the absent ones. */
export function seatParty(room: StoredRoom) {
  parkAbsentPlayers(room);
  for (const m of Object.values(room.members)) if (m.role === 'player') ensurePlayerToken(room, m);
}

/** Where the party is: the middle of the players' tokens (the living ones). */
function partyCentre(room: StoredRoom): Point | null {
  const party = Object.values(room.tokens).filter((t) => inParty(t) && t.ownerId && room.members[t.ownerId] && !hasCondition(t, 'dead'));
  if (!party.length) return null;
  return { x: party.reduce((a, t) => a + t.x, 0) / party.length, y: party.reduce((a, t) => a + t.y, 0) / party.length };
}

/** Keeps the token of a character in step with it: name, initials, speed. */
export function syncCharacterToken(room: StoredRoom, c: Character) {
  // A player who just made their character (during the game) joins the party now.
  const owner = c.ownerId ? room.members[c.ownerId] : undefined;
  if (owner?.role === 'player' && room.phase === 'playing') ensurePlayerToken(room, owner);
  const token = Object.values(room.tokens).find((t) => t.characterId === c.id) ?? (c.ownerId ? tokenForCharacter(Object.values(room.tokens), c.id, c.ownerId) : undefined);
  if (!token) return;
  Object.assign(token, { characterId: c.id, name: c.name, label: labelFor(room, c.name, token.id), speedFt: c.summary.speedFt });
}

/** Who rolls for a creature: its player, else the DM (else whoever asked). */
export function rollerOf(room: StoredRoom, t: Token, fallbackId: string) {
  return t.ownerId ?? Object.values(room.members).find((m) => m.role === 'dm')?.id ?? fallbackId;
}

/** A character's token and character, checked to be the asker's own (the DM may use any). */
export function ownCharacter(room: StoredRoom, me: StoredMember | undefined, tokenId: string) {
  requirePerson(me);
  const token = room.tokens[tokenId];
  if (!token) throw new GameError('Token not found.');
  if (me.role === 'player' && token.ownerId !== me.id) throw new GameError('You can only do this with your own character.');
  const c = characterOf(room, token);
  if (!c) throw new GameError('Only characters can do that.');
  return { token, c };
}

function takenSeats(room: StoredRoom, exceptId: string) {
  return new Set(
    Object.values(room.members)
      .filter((m) => m.role === 'player' && m.id !== exceptId && m.seat)
      .map((m) => m.seat!),
  );
}

export function firstFreeSeat(room: StoredRoom, memberId: string): SeatId | null {
  const taken = takenSeats(room, memberId);
  return SEATS.find((s) => !taken.has(s.id))?.id ?? null;
}

export function assertSeatFree(room: StoredRoom, seat: SeatId, memberId: string) {
  if (!SEATS.some((s) => s.id === seat)) throw new GameError('Unknown seat.');
  if (takenSeats(room, memberId).has(seat)) throw new GameError('That seat is taken.');
}

/** The party's tokens that stand for a character. */
function partyTokens(room: StoredRoom) {
  return Object.values(room.tokens).filter((t) => inParty(t) && t.characterId && room.characters[t.characterId]);
}

/** The characters in the party, each once (e.g. to share out gold or experience). */
export function partyCharacterIds(room: StoredRoom, livingOnly = false) {
  return [...new Set(partyTokens(room).filter((t) => !livingOnly || !hasCondition(t, 'dead')).map((t) => t.characterId!))];
}

/** The levels of the characters on the map. */
export function partyLevels(room: StoredRoom) {
  return partyTokens(room).map((t) => room.characters[t.characterId!].level);
}

/** The level treasure is made for: the party's average level (or the place's). */
export function partyLevel(room: StoredRoom) {
  const levels = partyLevels(room);
  return levels.length ? Math.round(levels.reduce((a, b) => a + b, 0) / levels.length) : (room.places[room.placeId]?.context.level ?? 1);
}

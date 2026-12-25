import { dist } from '../../shared/geometry.ts';
import { type Door, type DoorState, isHiddenDoor } from '../../shared/places.ts';
import type { StoredPlace, Token } from '../../shared/protocol.ts';
import { TRAPS, type Trap, type TrapKind } from '../../shared/traps.ts';
import { randomInt } from './dice.ts';
import type { Game } from './game.ts';
import { addCondition, characterOf, checkBonus, damage, rollSave } from './rules.ts';
import type { StoredRoom } from './types.ts';

const SECRET_DOOR_DC = 15;

/** Dungeons get a few traps (just in front of doors, where people walk) and sometimes a secret door. */
export function addSurprises(place: StoredPlace, seed: number) {
  if (place.kind !== 'dungeon' && place.kind !== 'cave') return;
  let state = (seed ^ 0x5bd1e995) >>> 0;
  const rand = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const doors = place.features.filter((f): f is Door => f.t === 'door');
  // Traps that fit the place: falling rock in mines, poison in tombs, snares where people hide out.
  const fitting: Partial<Record<string, TrapKind[]>> = {
    mine: ['roof', 'roof', 'pit'],
    crypt: ['darts', 'needle', 'spiked-pit', 'roof'],
    temple: ['fire', 'darts', 'needle', 'spiked-pit'],
    hideout: ['net', 'net', 'pit', 'spiked-pit'],
    warren: ['net', 'pit', 'spiked-pit'],
    sewer: ['pit', 'net'],
    lava: ['fire', 'roof'],
    ruin: ['roof', 'pit'],
  };
  const kinds: TrapKind[] = fitting[place.context?.underground ?? ''] ?? (place.kind === 'cave' ? ['pit', 'net', 'roof'] : ['pit', 'spiked-pit', 'darts', 'needle', 'net', 'fire', 'roof']);
  const traps: Trap[] = [];
  const spots = place.kind === 'cave' ? (place.encounters ?? []).map((e) => ({ x: e.x + 2, y: e.y })) : doors.map((d) => {
    const side = rand() < 0.5 ? 1 : -1;
    return { x: d.x - Math.sin(d.a) * 1.2 * side, y: d.y + Math.cos(d.a) * 1.2 * side };
  });
  const count = Math.min(spots.length, place.kind === 'cave' ? 1 : 1 + Math.floor(rand() * 3));
  for (let i = 0; i < count; i++) {
    const at = spots.splice(Math.floor(rand() * spots.length), 1)[0];
    const kind = kinds[Math.floor(rand() * kinds.length)];
    traps.push({ id: `t${i}${Math.floor(rand() * 1e6)}`, kind, x: at.x, y: at.y, r: TRAPS[kind].r });
  }
  if (traps.length) place.traps = traps;
  // A secret door: not the first one (usually the way in).
  if (place.kind === 'dungeon' && doors.length > 2 && rand() < 0.5) {
    const d = doors[1 + Math.floor(rand() * (doors.length - 1))];
    d.secret = true;
  }
}

/** A trap goes off on someone: a saving throw, damage and maybe a condition. */
export function springTrap(game: Game, room: StoredRoom, place: StoredPlace, trap: Trap, token: Token) {
  const rules = TRAPS[trap.kind];
  trap.sprung = true;
  trap.found = true;
  const r = rollSave(room, token, rules.save);
  const saved = r.total >= rules.saveDc && !r.autoFail;
  const m = rules.damage.match(/(\d+)d(\d+)\s*(\w+)?/);
  const rolls = m ? Array.from({ length: Number(m[1]) }, () => randomInt(Number(m[2]))) : [];
  const full = rolls.reduce((a, b) => a + b, 0);
  const amount = saved ? (rules.half ? Math.floor(full / 2) : 0) : full;
  const dealt = amount > 0 ? damage(room, token, amount, m?.[3] ?? '', false) : { dealt: 0, note: '', fell: false };
  if (!saved && rules.condition) addCondition(token, rules.condition);
  const roll = game.recordRoll(room, {
    id: crypto.randomUUID(), byId: 'trap', byName: rules.name,
    label: `${rules.name}! ${rules.text} (DC ${rules.saveDc} ${rules.save.toUpperCase()} save)`,
    groups: rolls.length ? [{ sides: Number(m![2]), rolls, kept: rolls, total: full }] : [],
    modifier: 0, total: full, at: Date.now(),
    outcomes: [{ target: token.name, targetId: token.id, ...(dealt.fell ? { fell: true } : {}), result: saved ? 'saved' : 'failed', damage: dealt.dealt, note: [`rolled ${r.total}`, !saved && rules.condition ? rules.condition : '', dealt.note].filter(Boolean).join(', ') }],
  });
  game.struck(room, roll, null, { with: rules.name, how: 'trap', ...(m?.[3] ? { damageType: m[3] } : {}) });
  game.notify(room, `${token.name} set off a trap: ${rules.text}`);
  game.touchPlace(room, place.id, false);
}

/** Passive Perception: walking by, a character may notice a trap or a secret door close by. */
export function notice(game: Game, room: StoredRoom, token: Token) {
  const c = characterOf(room, token);
  const passive = c?.summary.passivePerception ?? 10 + checkBonus(room, token, 'perception', 'wis');
  discover(game, room, token, passive, 2);
}

/** Finds hidden traps and secret doors within `reach` units whose DC the check meets. */
export function discover(game: Game, room: StoredRoom, token: Token, total: number, reach: number): string[] {
  const place = room.places[room.placeId];
  const found: string[] = [];
  for (const trap of place.traps ?? []) {
    if (trap.found || dist(token, trap) > reach + trap.r || total < TRAPS[trap.kind].findDc) continue;
    trap.found = true;
    found.push(`a ${TRAPS[trap.kind].name.toLowerCase()}`);
    game.touchPlace(room, place.id, false);
  }
  for (const door of place.features) {
    if (door.t !== 'door' || !isHiddenDoor(place.doors, door) || dist(token, door) > reach + door.w / 2 || total < SECRET_DOOR_DC) continue;
    setDoor(place, door, { secret: true, found: true });
    found.push('a secret door');
    game.touchPlace(room, place.id); // the players' map changes: the wall has a door in it
  }
  if (found.length) game.notify(room, `${token.name} notices ${found.join(' and ')}.`);
  return found;
}

/** Changes how a door is (open, locked, found…), keeping the rest as it was. */
export function setDoor(place: StoredPlace, door: Door, change: DoorState) {
  place.doors = { ...(place.doors ?? {}), [door.id!]: { ...(place.doors?.[door.id!] ?? {}), ...change } };
}

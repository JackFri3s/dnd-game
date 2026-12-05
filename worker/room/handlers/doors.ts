import { doorStrength, skillName } from '../../../shared/checks.ts';
import { dist } from '../../../shared/geometry.ts';
import { type Door, doorState, isHiddenDoor } from '../../../shared/places.ts';
import type { Requests } from '../../../shared/protocol.ts';
import { TRAPS, TRAP_KINDS, type Trap, type TrapKind, armed } from '../../../shared/traps.ts';
import { cleanTitle, num, requireRole, roundNumbers } from '../clean.ts';
import { diceList } from '../dice.ts';
import { checkBonus, exhaustionPenalty } from '../rules.ts';
import { discover, springTrap } from '../traps.ts';
import { GameError, type Handlers } from '../types.ts';

/** Doors, traps and searching for what's hidden. */
export const doorsRequests = {
  'door:toggle': async (ctx, msg) => {
    const { game, room, me } = ctx;
    if (!me || me.role === 'table') throw new GameError('Not allowed.');
    const place = room.places[room.placeId];
    const door = place.features.find((f): f is Door => f.t === 'door' && f.id === msg.doorId);
    if (!door) throw new GameError('Door not found.');
    const state = doorState(place.doors, door);
    if (state.broken) throw new GameError('The door is broken: it won\'t close any more.');
    if (me.role === 'player' && isHiddenDoor(place.doors, door)) throw new GameError('Door not found.');
    if (me.role === 'player') {
      // A player's character has to be next to the door, and it mustn't be locked.
      const mine = Object.values(room.tokens).filter((t) => t.ownerId === me.id && (!msg.tokenId || t.id === msg.tokenId));
      if (!mine.some((t) => dist(t, door) <= door.w / 2 + 1.3)) throw new GameError('Too far away to reach the door.');
      if (state.locked) {
        game.notifyRole(room, 'dm', `${mine[0]?.name ?? me.name} tried a locked door.`);
        throw new GameError("It's locked.");
      }
      if (state.open && Object.values(room.tokens).some((t) => dist(t, door) < 0.55)) throw new GameError('Someone is standing in the doorway.');
    }
    place.doors = { ...(place.doors ?? {}), [door.id!]: { ...(place.doors?.[door.id!] ?? {}), open: !state.open } };
    game.touchPlace(room, place.id, false);
    await game.commit(room);
    return { open: !state.open } satisfies Requests['door:toggle']['result'];
  },

  'door:force': async (ctx, msg) => {
    const { game, room, me } = ctx;
    // Force a stuck or locked door open (Athletics), or pick its lock (thieves' tools: Sleight of Hand).
    if (!me || me.role === 'table') throw new GameError('Not allowed.');
    const place = room.places[room.placeId];
    const door = place.features.find((f): f is Door => f.t === 'door' && f.id === msg.doorId);
    const token = room.tokens[msg.tokenId];
    if (!door || !token) throw new GameError('Door not found.');
    if (me.role === 'player' && token.ownerId !== me.id) throw new GameError('You can only do this with your own character.');
    if (dist(token, door) > door.w / 2 + 1.3) throw new GameError('Too far away to reach the door.');
    const state = doorState(place.doors, door);
    if (state.broken || state.open) throw new GameError('The door is already open.');
    const pick = msg.how === 'pick';
    if (pick && !state.locked) throw new GameError("It isn't locked.");
    const strength = doorStrength(place.kind);
    const dc = pick ? strength.pickDc : strength.forceDc;
    const skill = pick ? 'sleight-of-hand' : 'athletics';
    const bonus = checkBonus(room, token, skill, pick ? 'dex' : 'str');
    const [[d20]] = await game.askDice(room, token.ownerId ?? me.id, `${token.name}: ${pick ? 'pick the lock' : 'force the door'} (${skillName(skill)})`, [{ sides: 20, count: 1 }]);
    const success = d20 + bonus >= dc;
    if (success) {
      place.doors = {
        ...(place.doors ?? {}),
        [door.id!]: pick ? { ...(place.doors?.[door.id!] ?? {}), locked: false } : { ...(place.doors?.[door.id!] ?? {}), broken: true, open: true, locked: false },
      };
      game.touchPlace(room, place.id, false);
    } else if (!pick) {
      game.notifyRole(room, 'dm', `${token.name} tried to force a door and made a lot of noise.`);
    }
    const roll = game.recordRoll(room, {
      id: crypto.randomUUID(), byId: me.id, byName: token.name,
      label: `${token.name}: ${pick ? 'pick the lock' : 'force the door'} (${skillName(skill)}, DC ${dc})`,
      groups: [{ sides: 20, rolls: [d20], kept: [d20], total: d20 }], modifier: bonus, total: d20 + bonus, at: Date.now(),
      outcomes: [{ target: strength.name, result: success ? 'hit' : 'miss', damage: 0, note: success ? (pick ? 'the lock clicks open' : 'it bursts open') : pick ? 'the lock holds' : "it holds (and that was loud)" }],
    });
    await game.commit(room);
    return { roll, success } satisfies Requests['door:force']['result'];
  },

  'door:smash': async (ctx, msg) => {
    const { game, room, me } = ctx;
    // Attack a door: it has an AC and hit points; at 0 it breaks.
    if (!me || me.role === 'table') throw new GameError('Not allowed.');
    const place = room.places[room.placeId];
    const door = place.features.find((f): f is Door => f.t === 'door' && f.id === msg.doorId);
    const attacker = room.tokens[msg.attackerId];
    if (!door || !attacker) throw new GameError('Door not found.');
    if (me.role === 'player' && attacker.ownerId !== me.id) throw new GameError('You can only attack with your own character.');
    const state = doorState(place.doors, door);
    if (state.broken) throw new GameError('The door is already broken.');
    const strength = doorStrength(place.kind);
    const toHit = Math.round(num(msg.toHit, -10, 40)) - exhaustionPenalty(attacker);
    const [[d20]] = await game.askDice(room, me.id, `${attacker.name}: ${cleanTitle(msg.label) || 'attack'} the door`, [{ sides: 20, count: 1 }]);
    const hit = d20 === 20 || (d20 !== 1 && d20 + toHit >= strength.ac);
    let dealt = 0;
    let note = hit ? '' : 'it glances off';
    if (hit) {
      const type = String(msg.damageType ?? '').toLowerCase();
      const dice = diceList(msg.damage);
      const rolls = dice.length ? (await game.askDice(room, me.id, `${attacker.name}: damage to the door`, dice.map((g) => ({ sides: g.sides, count: g.count * (d20 === 20 ? 2 : 1) })))).flat() : [];
      // Objects aren't hurt by poison or psychic damage.
      dealt = type === 'poison' || type === 'psychic' ? 0 : Math.max(0, rolls.reduce((a, b) => a + b, 0) + Math.round(num(msg.damageBonus, -20, 50)));
      const damage = state.damage + dealt;
      const broken = damage >= strength.hp;
      place.doors = { ...(place.doors ?? {}), [door.id!]: { ...(place.doors?.[door.id!] ?? {}), damage, ...(broken ? { broken: true, open: true, locked: false } : {}) } };
      note = broken ? 'the door breaks!' : dealt ? `${damage} of ${strength.hp} damage: it's splintering` : 'no effect';
      game.touchPlace(room, place.id, false);
    }
    const roll = game.recordRoll(room, {
      id: crypto.randomUUID(), byId: me.id, byName: attacker.name,
      label: `${attacker.name} → ${strength.name}: ${cleanTitle(msg.label) || 'attack'} (AC ${strength.ac})`,
      groups: [{ sides: 20, rolls: [d20], kept: [d20], total: d20 }], modifier: toHit, total: d20 + toHit, at: Date.now(),
      outcomes: [{ target: strength.name, result: hit ? (d20 === 20 ? 'crit' : 'hit') : 'miss', damage: dealt, note }],
    });
    await game.commit(room);
    return { roll } satisfies Requests['door:smash']['result'];
  },

  'explore:search': async (ctx, msg) => {
    const { game, room, me } = ctx;
    // The Search action: a Wisdom (Perception) check to find hidden traps and secret doors within 15 ft.
    if (!me || me.role === 'table') throw new GameError('Not allowed.');
    const token = room.tokens[msg.tokenId];
    if (!token) throw new GameError('Token not found.');
    if (me.role === 'player' && token.ownerId !== me.id) throw new GameError('You can only search with your own character.');
    const combat = room.combat;
    if (combat && combat.round > 0 && combat.order[combat.turn]?.tokenId === token.id) {
      combat.used[token.id] = { ...(combat.used[token.id] ?? {}), action: true };
    }
    const bonus = checkBonus(room, token, 'perception', 'wis');
    const [[d20]] = await game.askDice(room, token.ownerId ?? me.id, `${token.name}: search (Perception)`, [{ sides: 20, count: 1 }]);
    const found = discover(game, room, token, d20 + bonus, 3);
    const roll = game.recordRoll(room, {
      id: crypto.randomUUID(), byId: me.id, byName: token.name,
      label: `${token.name}: search (Perception)`,
      groups: [{ sides: 20, rolls: [d20], kept: [d20], total: d20 }], modifier: bonus, total: d20 + bonus, at: Date.now(),
      outcomes: [{ target: 'Search', result: found.length ? 'hit' : 'miss', damage: 0, note: found.length ? `found ${found.join(', ')}` : 'nothing found nearby' }],
    });
    await game.commit(room);
    return { roll, found } satisfies Requests['explore:search']['result'];
  },

  'trap:disarm': async (ctx, msg) => {
    const { game, room, me } = ctx;
    if (!me || me.role === 'table') throw new GameError('Not allowed.');
    const place = room.places[room.placeId];
    const trap = place.traps?.find((t) => t.id === msg.trapId);
    const token = room.tokens[msg.tokenId];
    if (!trap || !token || (me.role === 'player' && !trap.found)) throw new GameError('Trap not found.');
    if (me.role === 'player' && token.ownerId !== me.id) throw new GameError('You can only do this with your own character.');
    if (!armed(trap)) throw new GameError('It can\'t go off any more.');
    if (dist(token, trap) > trap.r + 1.5) throw new GameError('Get next to it first.');
    const rules = TRAPS[trap.kind];
    const bonus = checkBonus(room, token, 'sleight-of-hand', 'dex');
    const [[d20]] = await game.askDice(room, token.ownerId ?? me.id, `${token.name}: disarm the ${rules.name.toLowerCase()} (thieves' tools)`, [{ sides: 20, count: 1 }]);
    const total = d20 + bonus;
    const success = total >= rules.disarmDc;
    // Failing badly sets it off.
    const oops = total <= rules.disarmDc - 5;
    if (success) trap.disarmed = true;
    const roll = game.recordRoll(room, {
      id: crypto.randomUUID(), byId: me.id, byName: token.name,
      label: `${token.name}: disarm the ${rules.name.toLowerCase()} (DC ${rules.disarmDc})`,
      groups: [{ sides: 20, rolls: [d20], kept: [d20], total: d20 }], modifier: bonus, total, at: Date.now(),
      outcomes: [{ target: rules.name, result: success ? 'hit' : 'miss', damage: 0, note: success ? 'disarmed' : oops ? 'it goes off!' : 'not this time' }],
    });
    if (oops) springTrap(game, room, place, trap, token);
    game.touchPlace(room, place.id, false);
    await game.commit(room);
    return { roll, success } satisfies Requests['trap:disarm']['result'];
  },

  'trap:add': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const place = room.places[room.placeId];
    const kind: TrapKind = TRAP_KINDS.find((k) => k === msg.kind) ?? 'pit';
    if ((place.traps?.length ?? 0) >= 200) throw new GameError('Too many traps here.');
    const trap: Trap = { id: crypto.randomUUID().slice(0, 8), kind, x: num(msg.x, 0, place.size.w), y: num(msg.y, 0, place.size.h), r: TRAPS[kind].r };
    place.traps = [...(place.traps ?? []), roundNumbers(trap)];
    game.touchPlace(room, place.id, false);
    await game.commit(room);
    return { trapId: trap.id } satisfies Requests['trap:add']['result'];
  },

  'trap:update': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const place = room.places[room.placeId];
    const trap = place.traps?.find((t) => t.id === msg.trapId);
    if (!trap) throw new GameError('Trap not found.');
    if (msg.remove) place.traps = place.traps!.filter((t) => t !== trap);
    else {
      if (msg.found !== undefined) trap.found = !!msg.found || undefined;
      // Re-arm: set again, not disarmed.
      if (msg.rearm) {
        delete trap.sprung;
        delete trap.disarmed;
      }
    }
    game.touchPlace(room, place.id, false);
    return game.commit(room);
  },

  'door:secret': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const place = room.places[room.placeId];
    const door = place.features.find((f): f is Door => f.t === 'door' && f.id === msg.doorId);
    if (!door) throw new GameError('Door not found.');
    const prev = place.doors?.[door.id!] ?? {};
    place.doors = { ...(place.doors ?? {}), [door.id!]: msg.secret ? { ...prev, secret: true, found: false, open: false } : { ...prev, secret: false } };
    game.touchPlace(room, place.id);
    return game.commit(room);
  },

  'door:repair': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const place = room.places[room.placeId];
    const door = place.features.find((f): f is Door => f.t === 'door' && f.id === msg.doorId);
    if (!door) throw new GameError('Door not found.');
    place.doors = { ...(place.doors ?? {}), [door.id!]: { open: true } };
    game.touchPlace(room, place.id, false);
    return game.commit(room);
  },

  'door:lock': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const place = room.places[room.placeId];
    const door = place.features.find((f): f is Door => f.t === 'door' && f.id === msg.doorId);
    if (!door) throw new GameError('Door not found.');
    place.doors = { ...(place.doors ?? {}), [door.id!]: { ...(place.doors?.[door.id!] ?? {}), locked: !!msg.locked, ...(msg.locked ? { open: false } : {}) } };
    game.touchPlace(room, place.id, false);
    return game.commit(room);
  },
} satisfies Handlers;

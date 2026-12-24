import { ammoText, toPickUp } from '../../../shared/ammo.ts';
import { addItems } from '../../../shared/treasure.ts';
import type { Character, DiceRoll, Requests } from '../../../shared/protocol.ts';
import { classLevels } from '../../../shared/rules.ts';
import { hitDicePools, hitDieHealing, longRest, restProblem, secondWindHealing, shortRest, spendHitDie, usesLeft } from '../../../shared/rest.ts';
import { requireDmOrOwner, requirePerson, requireRole } from '../clean.ts';
import { characterInFight, hasCondition, heal, planUse, reweigh, sheetOf } from '../rules.ts';
import { ownCharacter } from '../tokens.ts';
import { type Ctx, GameError, type Handlers } from '../types.ts';
import { addLog } from '../world.ts';
import { passTime } from '../time.ts';

/** How long after one Short Rest another still counts as the same rest (real time). */
const SHARED_REST_MS = 10 * 60_000;

/**
 * A Short Rest is an hour: spells and effects that run out end. Characters resting together
 * tap one after another (Short Rest, Hit Dice): what starts within a few minutes shares that hour.
 */
function restHour(game: Ctx['game'], room: Ctx['room']) {
  const now = Date.now();
  if (room.shortRest && now <= room.shortRest.until) return room.shortRest;
  passTime(game, room, 60);
  return (room.shortRest = { until: now + SHARED_REST_MS, by: [] });
}

/** A character by id, checked to be the asker's own (the DM may use any). */
function myCharacter(ctx: Ctx, characterId: unknown): Character {
  const c = ctx.room.characters[String(characterId)];
  if (!c) throw new GameError('Character not found.');
  requireDmOrOwner(ctx.me, c.ownerId, 'You can only do this with your own character.');
  return c;
}

/** The token standing for a character, if it is on the map. */
function tokenOf(ctx: Ctx, c: Character) {
  return Object.values(ctx.room.tokens).find((t) => t.characterId === c.id);
}

/** A roll for the history: one die plus a modifier, healing someone. */
function healingRoll(byId: string, byName: string, label: string, sides: number, rolled: number, modifier: number, healed: number, target: string): DiceRoll {
  return {
    id: crypto.randomUUID(), byId, byName, label,
    groups: [{ sides, rolls: [rolled], kept: [rolled], total: rolled }],
    modifier, total: rolled + modifier, at: Date.now(),
    outcomes: [{ target, result: 'info', damage: 0, healed, detail: `d${sides} ${rolled}${modifier < 0 ? ` − ${-modifier}` : modifier ? ` + ${modifier}` : ''} = ${rolled + modifier}` }],
  };
}

/** Hit Dice, Short and Long Rests (the DM says yes to those), Second Wind, and milestone levels. */
export const restRequests = {
  'rest:hitdie': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requirePerson(me);
    const c = myCharacter(ctx, msg.characterId);
    const token = tokenOf(ctx, c);
    if (token && hasCondition(token, 'dead')) throw new GameError(`${c.name} is dead.`);
    const problem = restProblem(c, characterInFight(room, c));
    if (problem) throw new GameError(problem.replace('rest', 'spend Hit Dice'));
    const sheet = sheetOf(room, c);
    const sides = Math.round(Number(msg.sides));
    const spent = spendHitDie(hitDicePools(sheet.hitDice, c), sides);
    if (typeof spent === 'string') throw new GameError(spent);
    if (c.hp.current >= c.hp.max) throw new GameError(`${c.name} already has all their Hit Points.`);
    const label = `${c.name}: Hit Die (d${sides})`;
    const [[rolled]] = await game.askDice(room, me.id, label, [{ sides, count: 1 }]);
    const con = sheet.mods.con;
    const healed = hitDieHealing(rolled, con);
    const before = c.hp.current;
    c.hp.current = Math.min(c.hp.max, c.hp.current + healed);
    c.hitDiceSpent = spent.hitDiceSpent;
    c.hitDiceSpentBy = spent.hitDiceSpentBy;
    // Hit Dice are spent during a Short Rest, so its hour goes by.
    restHour(game, room);
    const roll = game.recordRoll(room, healingRoll(me.id, c.name, label, sides, rolled, con, c.hp.current - before, c.name));
    await game.commit(room);
    return { roll } satisfies Requests['rest:hitdie']['result'];
  },

  'rest:short': async (ctx, msg) => {
    const { game, room } = ctx;
    const c = myCharacter(ctx, msg.characterId);
    const token = tokenOf(ctx, c);
    if (token && hasCondition(token, 'dead')) throw new GameError(`${c.name} is dead.`);
    const problem = restProblem(c, characterInFight(room, c));
    if (problem) throw new GameError(problem);
    // One Short Rest each: resting again in the same hour gives nothing back.
    if (room.shortRest && Date.now() <= room.shortRest.until && room.shortRest.by.includes(c.id)) throw new GameError(`${c.name} has just had a Short Rest.`);
    const sheet = sheetOf(room, c);
    // Pact Magic slots come back on a Short Rest; with other spellcasting classes they're mixed in with the rest.
    const casters = sheet.levels.filter((x) => x.cls?.spellcasting);
    const onlyWarlock = casters.length > 0 && casters.every((x) => x.classIndex === 'warlock');
    Object.assign(c, shortRest(c, sheet.trackers, onlyWarlock));
    game.notify(room, `${c.name} takes a Short Rest (1 hour).`);
    restHour(game, room).by.push(c.id);
    return game.commit(room);
  },

  'ammo:pickup': async (ctx, msg) => {
    const { game, room } = ctx;
    const c = myCharacter(ctx, msg.characterId);
    if (room.combat) throw new GameError('Wait until the fight is over.');
    if (c.hp.current <= 0) throw new GameError(`${c.name} can't search right now.`);
    const found = toPickUp(c.ammoUsed);
    if (!found.length) throw new GameError('There is no ammunition to pick up.');
    addItems(c.items, found.map(({ kind, qty }) => ({ index: kind.index, name: kind.name, qty })));
    delete c.ammoUsed;
    reweigh(c);
    game.notify(room, `${c.name} picks up ${found.map((x) => ammoText(x.qty, x.kind)).join(', ')}.`);
    // Everyone searches at the same time: one minute goes by, however many tap.
    if (!room.pickedUp) passTime(game, room, 1);
    room.pickedUp = true;
    return game.commit(room);
  },

  'rest:ask': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requirePerson(me);
    const c = myCharacter(ctx, msg.characterId);
    if (me.role === 'dm') throw new GameError('As the DM, give the Long Rest from the Party tab.');
    const problem = restProblem(c, characterInFight(room, c));
    if (problem) throw new GameError(problem);
    const asks = (room.restAsks ??= []);
    if (asks.some((a) => a.characterId === c.id)) throw new GameError('You have already asked: the DM will answer.');
    asks.push({ characterId: c.id, name: c.name, at: Date.now() });
    game.notifyRole(room, 'dm', `${c.name} would like a Long Rest.`);
    return game.commit(room);
  },

  'rest:decline': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const ask = room.restAsks?.find((a) => a.characterId === msg.characterId);
    if (!ask) return null;
    room.restAsks = room.restAsks!.filter((a) => a !== ask);
    const owner = room.characters[ask.characterId]?.ownerId;
    if (owner) game.notifyMember(room, owner, `No Long Rest for ${ask.name} yet: the DM said not now.`);
    return game.commit(room);
  },

  'rest:long': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    if (room.combat && room.combat.round > 0) throw new GameError('End the fight first: nobody can rest during a fight.');
    const ids = [...new Set((Array.isArray(msg.characterIds) ? msg.characterIds : []).map(String))].filter((id) => room.characters[id]).slice(0, 30);
    if (!ids.length) throw new GameError('Choose who rests.');
    const rested: string[] = [];
    const restedIds: string[] = [];
    const notes: string[] = [];
    for (const id of ids) {
      const c = room.characters[id];
      const token = tokenOf(ctx, c);
      if (c.deathSaves.failures >= 3 || (token && hasCondition(token, 'dead'))) {
        notes.push(`${c.name} is dead`);
        continue;
      }
      // A Long Rest needs at least 1 Hit Point at the start; a stable character wakes up with 1 HP on the way.
      if (c.hp.current <= 0) {
        if (token && hasCondition(token, 'stable')) {
          heal(room, token, 1);
          token.conditions = (token.conditions ?? []).filter((x) => x !== 'stable');
          notes.push(`${c.name} woke up with 1 HP but couldn't rest properly`);
        } else notes.push(`${c.name} is dying and can't rest`);
        continue;
      }
      // One Long Rest in 24 hours: the next can start 16 hours after the last one ended.
      const last = room.longRests?.[id];
      if (last !== undefined && (room.clock ?? 0) - last < 16 * 60) {
        notes.push(`${c.name} already had a Long Rest today (let time pass first)`);
        continue;
      }
      Object.assign(c, longRest(c));
      if (token) {
        // A Long Rest lowers Exhaustion by 1; a Rage doesn't last 8 hours.
        token.exhaustion = Math.max(0, (token.exhaustion ?? 0) - 1);
        if (!token.exhaustion) token.conditions = (token.conditions ?? []).filter((x) => x !== 'exhaustion');
        token.raging = false;
      }
      rested.push(c.name);
      restedIds.push(id);
    }
    room.restAsks = (room.restAsks ?? []).filter((a) => !ids.includes(a.characterId));
    // One person or several: whole sentences of their own (translations need both).
    const who = rested.length < 2 ? (rested[0] ?? '') : `${rested.slice(0, -1).join(', ')} and ${rested[rested.length - 1]}`;
    const back = 'all Hit Points, Hit Dice, spell slots and features are back.';
    const done = !rested.length ? '' : rested.length === 1 ? `${who} finished a Long Rest (8 hours): ${back}` : `${who} all finished a Long Rest (8 hours): ${back}`;
    const text = [done, notes.length ? `${notes.join('; ')}.` : '']
      .filter(Boolean)
      .join(' ');
    if (rested.length) addLog(room, `${rested.join(', ')} had a Long Rest.`);
    game.notify(room, text);
    // Eight hours go by: spells and effects that run out end.
    if (rested.length) {
      passTime(game, room, 8 * 60);
      delete room.shortRest;
      room.longRests = { ...room.longRests, ...Object.fromEntries(restedIds.map((id) => [id, room.clock ?? 0])) };
    }
    return game.commit(room);
  },

  'character:grant-level': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const c = room.characters[String(msg.characterId)];
    if (!c) throw new GameError('Character not found.');
    if (msg.on && c.level >= 20) throw new GameError('Level 20 is the highest level.');
    if (msg.on) c.levelGranted = c.level + 1;
    else delete c.levelGranted;
    if (msg.on) game.notify(room, `${c.name} can level up!`);
    return game.commit(room);
  },

  'combat:second-wind': async (ctx, msg) => {
    const { game, room, me } = ctx;
    const { token, c } = ownCharacter(room, me, msg.tokenId);
    const fighter = classLevels(c).find((x) => x.classIndex === 'fighter')?.level ?? 0;
    if (!fighter) throw new GameError('Only Fighters have Second Wind.');
    if (hasCondition(token, 'dead')) throw new GameError(`${c.name} is dead.`);
    const sheet = sheetOf(room, c);
    if (usesLeft(sheet.trackers, c.autoUsed, 'second-wind') <= 0) throw new GameError('No Second Wind left: one use comes back after a Short Rest, all after a Long Rest.');
    // A Bonus Action in a fight, on your own turn (an unconscious character can't).
    const markBonus = planUse(room, me, token, { takes: 'bonus' });
    const label = `${c.name}: Second Wind`;
    const [[rolled]] = await game.askDice(room, me!.id, label, [{ sides: 10, count: 1 }]);
    const before = c.hp.current;
    heal(room, token, secondWindHealing(rolled, fighter));
    c.autoUsed = { ...c.autoUsed, 'second-wind': (c.autoUsed?.['second-wind'] ?? 0) + 1 };
    markBonus();
    const roll = game.recordRoll(room, healingRoll(me!.id, c.name, label, 10, rolled, fighter, c.hp.current - Math.max(0, before), c.name));
    await game.commit(room);
    return { roll } satisfies Requests['combat:second-wind']['result'];
  },
} satisfies Handlers;

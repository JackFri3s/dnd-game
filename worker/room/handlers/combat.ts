import { turnToFoes } from '../turning.ts';
import { skillName } from '../../../shared/checks.ts';
import { inAreaSquares, inRange, squaresOfArea } from '../../../shared/geometry.ts';
import type { Combat, DiceRoll, Requests, RollOutcome, TimedEffect, Token } from '../../../shared/protocol.ts';
import { deathSaveOutcome } from '../../../shared/rest.ts';
import { rechargesOn } from '../../../shared/monster-turn.ts';
import { deathSaveProblem, undoMoveAction, useMoveAction } from '../../../shared/turns.ts';
import { packKind } from '../../../shared/groups.ts';
import { sameSide } from '../../../shared/spells.ts';
import { cleanTitle, num, requireDmOrOwner, requirePerson, requireRole } from '../clean.ts';
import type { Game } from '../game.ts';
import { roundPassesOutside } from '../time.ts';
import { actTogether, addCondition, buffRoll, characterOf, checkBonus, exhaustionPenalty, coverOf, damage, endConcentration, hasCondition, heal, hpOf, isTurnOf, markUsed, monsterOf, marksAtTurnEnd, marksAtTurnStart, monsterXp, planUse, profOf, pushAway, releaseGrapple, rollInitiative, rollSave, saveMode, saveOf, sortOrder, stabilize, tidyTimed } from '../rules.ts';
import { GameError, type Handlers, type StoredRoom } from '../types.ts';
import { addLog } from '../world.ts';
import { rollerOf, ensurePlayerToken } from '../tokens.ts';
import { requireSeen } from './attacks.ts';
import { d20Roll, randomInt } from '../dice.ts';
import { type Ability, classLevels } from '../../../shared/rules.ts';

/** End of a creature's turn: timed conditions count down; "save ends" effects get a new save. */
function endOfTurn(game: Game, room: StoredRoom, t: Token) {
  // Spirit Guardians and the like: ending a turn inside hurts.
  pulseAreas(game, room, t);
  // Guiding Bolt's glow lasts until the end of the caster's next turn.
  for (const o of Object.values(room.tokens)) {
    if (!o.buffs?.some((b) => b.exposed && b.by === t.id)) continue;
    o.buffs = o.buffs.map((b) => (b.exposed && b.by === t.id ? { ...b, exposed: b.exposed - 1 } : b)).filter((b) => b.exposed === undefined || b.exposed > 0);
    if (!o.buffs.length) delete o.buffs;
  }
  // Its concentration runs down (a minute is 10 rounds).
  if (t.concentration?.rounds !== undefined) {
    t.concentration.rounds -= 1;
    if (t.concentration.rounds <= 0) {
      game.notifyMagic(room, t, `${t.name}'s ${t.concentration.spell} ends (its time is up).`);
      endConcentration(room, t);
    }
  }
  marksAtTurnEnd(t);
  // Its lasting areas (Grease) run down; instant ones still showing go.
  room.areas = room.areas
    .map((a) => (a.tokenId === t.id && a.rounds !== undefined ? { ...a, rounds: a.rounds - 1 } : a))
    .filter((a) => !(a.rounds !== undefined && a.rounds <= 0) && !a.done);
  // Potion effects run out.
  if (t.buffs?.some((b) => b.rounds !== undefined)) {
    t.buffs = t.buffs.map((b) => (b.rounds !== undefined ? { ...b, rounds: b.rounds - 1 } : b)).filter((b) => b.rounds === undefined || b.rounds > 0);
    if (!t.buffs.length) delete t.buffs;
  }
  tidyTimed(t);
  if (!t.timed) return;
  const keep: TimedEffect[] = [];
  for (const e of t.timed) {
    let ends = false;
    if (e.save) {
      const r = rollSave(room, t, e.save.ability);
      ends = r.total >= e.save.dc && !r.autoFail;
      game.recordRoll(room, {
        id: crypto.randomUUID(), byId: t.ownerId ?? 'dm', byName: t.name,
        label: `${t.name}: ${e.save.ability.toUpperCase()} save against ${e.label} (end of turn, DC ${e.save.dc})`,
        groups: [], modifier: 0, total: r.total, at: Date.now(),
        outcomes: [{ target: t.name, targetId: t.id, result: ends ? 'saved' : 'failed', damage: 0, note: ends ? `no longer ${e.condition}` : `still ${e.condition}` }],
      }, undefined, t);
    }
    if (!ends && e.rounds !== undefined) {
      e.rounds -= 1;
      ends = e.rounds <= 0;
    }
    if (ends) t.conditions = (t.conditions ?? []).filter((c) => c !== e.condition);
    else if (e.then && e.save) {
      // Sleep: failing the second save turns Incapacitated into Unconscious, for as long as the spell lasts.
      t.conditions = [...new Set([...(t.conditions ?? []).filter((c) => c !== e.condition), e.then])];
      for (const o of Object.values(room.tokens)) {
        const held = o.concentration?.conditions?.find((x) => x.tokenId === t.id && x.condition === e.condition);
        if (held) held.condition = e.then;
      }
      keep.push({ condition: e.then, label: e.label, ...(e.rounds !== undefined ? { rounds: e.rounds } : {}), ...(e.endsOnDamage ? { endsOnDamage: true } : {}) });
    } else keep.push(e);
  }
  t.timed = keep.length ? keep : undefined;
  if (!t.timed) delete t.timed;
}

/**
 * Areas that hurt whoever ends a turn inside them (Spirit Guardians): the creature makes the
 * saving throw and takes the damage (half on a success). The caster's own side is spared.
 */
function pulseAreas(game: Game, room: StoredRoom, t: Token) {
  for (const a of room.areas) {
    const caster = a.tokenId ? room.tokens[a.tokenId] : undefined;
    if (!a.pulse || a.tokenId === t.id || (caster !== undefined && sameSide(caster, t)) || hasCondition(t, 'dead')) continue;
    // Inside: on one of the squares the area covers.
    if (!inAreaSquares(squaresOfArea(a, Object.values(room.tokens)), t)) continue;
    const p = a.pulse;
    const r = rollSave(room, t, p.ability);
    const saved = r.total >= p.dc && !r.autoFail;
    const rolls = p.damage.flatMap((d) => Array.from({ length: d.count }, () => randomInt(d.sides)));
    const total = rolls.reduce((x, y) => x + y, 0);
    const amount = saved ? (p.half ? Math.floor(total / 2) : 0) : total;
    const dealt = amount > 0 ? damage(room, t, amount, p.damageType, false) : { dealt: 0, note: '', fell: false };
    const roll = game.recordRoll(room, {
      id: crypto.randomUUID(), byId: room.tokens[a.tokenId ?? '']?.ownerId ?? 'dm', byName: room.tokens[a.tokenId ?? '']?.name ?? a.label,
      label: `${t.name} ends its turn in ${a.label} (DC ${p.dc} ${p.ability.toUpperCase()})`,
      groups: p.damage.length ? [{ sides: p.damage[0].sides, rolls, kept: rolls, total }] : [], modifier: 0, total, at: Date.now(),
      outcomes: [{ target: t.name, targetId: t.id, result: saved ? 'saved' : 'failed', damage: dealt.dealt, detail: `save ${r.total} vs DC ${p.dc}`, ...(dealt.note ? { note: dealt.note } : {}), ...(dealt.fell ? { fell: true } : {}) }],
    }, undefined, caster);
    game.struck(room, roll, caster ?? null, { with: a.label, how: 'spell', damageType: p.damageType });
  }
}

/** Fights: turns, hit points, conditions and actions other than attacks. */
/** The start of a creature's turn: what it can do comes back, and what lasted until now ends. */
function startOfTurn(room: StoredRoom, combat: Combat, id: string) {
  delete combat.moved[id];
  delete combat.used[id];
  // Legendary actions come back at the start of the monster's turn.
  const t = room.tokens[id];
  if (t?.legendary) t.legendary.actions = 0;
  if (t) delete t.shielded;
  // Its breath may come back: a d6 for each.
  if (t?.spent) t.spent = t.spent.filter((name) => randomInt(6) < (rechargesOn(monsterOf(t), name) ?? 0));
  if (!t?.spent?.length) delete t?.spent;
  // The Sap and Slow it caused wear off.
  marksAtTurnStart(room, id);
  // Help and Ready last until your next turn.
  if (combat.readied) delete combat.readied[id];
  if (combat.helped) for (const [k, v] of Object.entries(combat.helped)) if (v === id) delete combat.helped[k];
}

export const combatRequests = {
  'token:hp': async (ctx, msg) => {
    const { game, room, me } = ctx;
    const token = room.tokens[msg.tokenId];
    if (!token) throw new GameError('Token not found.');
    requireDmOrOwner(me, token.ownerId);
    const change = Math.round(num(msg.change, -9999, 9999));
    if (change < 0) {
      // Damage typed in by hand (traps, real dice) still asks for concentration saves and
      // counts death save failures.
      const { note } = damage(room, token, -change, '', false);
      if (note) {
        // Notes can end in their own punctuation ("down!"): no full stop after those.
        const text = `${token.name}: ${note}${/[.!?]$/.test(note) ? '' : '.'}`;
        // A monster may be out of the players' sight (in the dark, behind a wall): only the DM
        // hears about it. Damage to a player's character is told to everyone.
        if (token.hidden || token.kind !== 'player') game.notifyRole(room, 'dm', text);
        else game.notify(room, text);
      }
    }
    else if (change > 0) heal(room, token, change);
    if (msg.temp !== undefined) {
      const hp = hpOf(room, token);
      if (hp) hp.temp = Math.max(hp.temp, Math.round(num(msg.temp, 0, 999)));
    }
    return game.commit(room);
  },

  'token:conditions': async (ctx, msg) => {
    const { game, room, me } = ctx;
    const token = room.tokens[msg.tokenId];
    if (!token) throw new GameError('Token not found.');
    requireDmOrOwner(me, token.ownerId);
    token.conditions = (Array.isArray(msg.conditions) ? msg.conditions : []).filter((c) => typeof c === 'string').slice(0, 20).map((c) => c.slice(0, 30));
    tidyTimed(token);
    return game.commit(room);
  },

  'monster:legendary': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const token = room.tokens[msg.tokenId];
    if (!token) throw new GameError('Token not found.');
    const prev = token.legendary ?? { actions: 0, resist: 0 };
    token.legendary = {
      actions: msg.actions === undefined ? prev.actions : Math.round(num(msg.actions, 0, 5)),
      resist: msg.resist === undefined ? prev.resist : Math.round(num(msg.resist, 0, 5)),
    };
    return game.commit(room);
  },

  'token:timed': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const token = room.tokens[msg.tokenId];
    if (!token) throw new GameError('Token not found.');
    const condition = String(msg.condition ?? '').slice(0, 30);
    if (!token.conditions?.includes(condition)) throw new GameError('It doesn\'t have that condition.');
    const others = (token.timed ?? []).filter((e) => e.condition !== condition);
    const old = token.timed?.find((e) => e.condition === condition);
    const rounds = msg.rounds ? Math.round(num(msg.rounds, 1, 14400)) : undefined;
    token.timed = rounds || old?.save ? [...others, { condition, label: old?.label ?? condition, ...(rounds ? { rounds } : {}), ...(old?.save ? { save: old.save } : {}) }] : others;
    if (!token.timed.length) delete token.timed;
    return game.commit(room);
  },

  'combat:start': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    // Not a parked token (its player left the game).
    // (nor a newcomer still without a class: they are off the map until it is over)
    const newcomer = (t: Token) => t.kind === 'player' && !t.characterId && !!room.members[t.ownerId ?? '']?.isNew;
    const ids = (Array.isArray(msg.tokenIds) ? msg.tokenIds : []).filter((id) => room.tokens[id] && !room.tokens[id].left && !newcomer(room.tokens[id]));
    if (!ids.length) throw new GameError('Choose who is in the fight.');
    const surprised = (Array.isArray(msg.surprised) ? msg.surprised : []).filter((id) => ids.includes(id));
    for (const t of Object.values(room.tokens)) if (newcomer(t)) delete room.tokens[t.id];
    // From their first fight on, a newcomer's class is theirs.
    for (const m of Object.values(room.members)) if (Object.values(room.characters).some((c) => c.ownerId === m.id)) delete m.isNew;
    // A fight ends any Short Rest under way: resting afterwards is a new rest.
    delete room.shortRest;
    // What's left of the last fight's ammunition is lost: from here on it's this fight's.
    delete room.pickedUp;
    for (const c of Object.values(room.characters)) delete c.ammoUsed;
    room.combat = { round: 0, turn: 0, order: ids.map((tokenId) => ({ tokenId, init: null })), moved: {}, used: {}, ...(surprised.length ? { surprised } : {}) };
    turnToFoes(room, game.partySight(room));
    // Monsters and NPCs roll straight away; players roll on their phones.
    // Monsters of one kind roll once, and act at the same time.
    const shared = new Map<string, number>();
    for (const entry of room.combat.order) {
      const t = room.tokens[entry.tokenId];
      if (t.kind === 'player') continue;
      const kind = t.kind === 'monster' && !t.ownerId && !t.summon && t.stats?.monster ? `${t.stats.monster}/${surprised.includes(t.id)}` : t.id;
      if (shared.has(kind)) entry.init = shared.get(kind)!;
      else {
        game.recordRoll(room, rollInitiative(room, t, me!, undefined, surprised.includes(t.id)), entry, t);
        shared.set(kind, entry.init!);
      }
    }
    return game.commit(room);
  },

  'combat:initiative': async (ctx, msg) => {
    const { game, room, me } = ctx;
    const combat = room.combat;
    const entry = combat?.order.find((e) => e.tokenId === msg.tokenId);
    const token = room.tokens[msg.tokenId];
    if (!combat || !entry || !token) throw new GameError('Not in this fight.');
    requireDmOrOwner(me, token.ownerId);
    if (msg.value !== undefined) entry.init = Math.round(num(msg.value, -10, 50));
    else {
      // Surprised: disadvantage (roll two d20, the lower counts).
      const surprised = !!combat.surprised?.includes(token.id);
      const [d20s] = await game.askDice(room, me!.id, `${token.name}: Initiative${surprised ? ' (surprised: roll two d20, the lower counts)' : ''}`, [{ sides: 20, count: surprised ? 2 : 1 }]);
      game.recordRoll(room, rollInitiative(room, token, me!, d20s, surprised), entry, token);
    }
    if (combat.round > 0) sortOrder(room, combat);
    await game.commit(room);
    return { init: entry.init! } satisfies Requests['combat:initiative']['result'];
  },

  'combat:begin': async (ctx) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const combat = room.combat;
    if (!combat) throw new GameError('No fight to begin.');
    for (const entry of combat.order) {
      if (entry.init === null) game.recordRoll(room, rollInitiative(room, room.tokens[entry.tokenId], me!, undefined, !!combat.surprised?.includes(entry.tokenId)), entry, room.tokens[entry.tokenId]);
    }
    sortOrder(room, combat);
    Object.assign(combat, { round: 1, turn: 0, moved: {}, used: {} });
    actTogether(room, combat);
    return game.commit(room);
  },

  'combat:next': async (ctx, msg) => {
    const { game, room, me } = ctx;
    const combat = room.combat;
    if (!combat || combat.round === 0) throw new GameError('The fight has not begun.');
    const current = room.tokens[combat.order[combat.turn]?.tokenId];
    // (that turn is over already: a player and the DM both ended it, and nobody's turn may be skipped)
    if (msg.of && msg.of !== current?.id) return null;
    requireDmOrOwner(me, current?.ownerId, "It's not your turn.");
    // The end of its turn: effects run down, and it repeats saves against what holds it.
    // (a group that acted together ends it together)
    const run = combat.together ?? [];
    const ending = msg.together && me!.role === 'dm' && run.length ? run : current ? [current.id] : [];
    for (const id of ending) {
      const t = room.tokens[id];
      if (t && (t.id === current?.id || !hasCondition(t, 'unconscious'))) endOfTurn(game, room, t);
    }
    if (ending.length) combat.turn = Math.max(combat.turn, combat.order.findIndex((e) => e.tokenId === ending[ending.length - 1]));
    const { round } = combat;
    // Next in line; defeated monsters and NPCs are skipped (players at 0 HP still roll death saves).
    for (let i = 0; i < combat.order.length; i++) {
      combat.turn += 1;
      if (combat.turn >= combat.order.length) {
        combat.turn = 0;
        combat.round += 1;
        // Those not in the fight: their spells run down by the round too.
        roundPassesOutside(room);
        for (const e of combat.order) { const d = room.tokens[e.tokenId]; if (d?.deadFor !== undefined) d.deadFor += 1; }
      }
      const t = room.tokens[combat.order[combat.turn].tokenId];
      if (t && !(t.kind !== 'player' && (t.conditions ?? []).includes('unconscious'))) break;
    }
    actTogether(room, combat);
    const next = combat.order[combat.turn]?.tokenId;
    // The next of a group, one by one: its turn began with the group's.
    if (next && !(combat.round === round && run.includes(next))) for (const id of combat.together ?? [next]) startOfTurn(room, combat, id);
    return game.commit(room);
  },

  'combat:apart': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const kind = packKind(room.tokens[msg.tokenId]);
    if (!room.combat || !kind) throw new GameError('Not in this fight.');
    const others = (room.combat.apart ?? []).filter((k) => k !== kind);
    room.combat.apart = msg.apart ? [...others, kind] : others;
    return game.commit(room);
  },

  'combat:end': async (ctx) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    // Experience for the monsters beaten, for the DM to share out.
    const beaten = [...(room.combat?.defeated ?? [])];
    for (const o of room.combat?.order ?? []) {
      const t = room.tokens[o.tokenId];
      if (t && t.kind === 'monster' && !t.summon && !t.characterId && (hpOf(room, t)?.current ?? 1) <= 0 && !beaten.some((b) => b.id === t.id)) beaten.push({ id: t.id, name: t.name, xp: monsterXp(t) });
    }
    const total = beaten.reduce((a, b) => a + b.xp, 0);
    if (total > 0) room.xpPending = { total: total + (room.xpPending?.total ?? 0), from: [...(room.xpPending?.from ?? []), ...beaten.map((b) => b.name)].slice(0, 60) };
    if (room.combat) addLog(room, beaten.length ? `A fight in ${room.places[room.placeId].name}: ${beaten.map((b) => b.name).join(', ')} beaten.` : `A fight in ${room.places[room.placeId].name}.`);
    room.combat = null;
    // (newcomers come back)
    for (const m of Object.values(room.members)) if (m.isNew) ensurePlayerToken(room, m);
    for (const t of Object.values(room.tokens)) {
      delete t.shielded;
      delete t.marks;
      delete t.spent;
    }
    return game.commit(room);
  },

  'combat:use': async (ctx, msg) => {
    const { game, room, me } = ctx;
    const combat = room.combat;
    const token = room.tokens[msg.tokenId];
    if (!combat || !token) throw new GameError('Not in a fight.');
    requireDmOrOwner(me, token.ownerId);
    if (!['action', 'bonus', 'reaction', 'dash', 'disengage', 'dodge', 'sneak', 'slot'].includes(msg.what)) throw new GameError('Unknown.');
    // What a turn has left is counted by itself: only the DM marks it by hand (a house rule, a mistake), used or given back.
    if (me.role !== 'dm' && ['action', 'bonus', 'reaction', 'slot'].includes(msg.what)) throw new GameError('Only the DM marks that by hand.');
    const what = msg.what;
    if ((what === 'dash' || what === 'disengage' || what === 'dodge') && msg.value) {
      // Dash, Disengage and Dodge take the Action (Cunning Action: the Bonus Action). The DM may
      // switch them on anyway, to fix things.
      const c = characterOf(room, token);
      const cunningAction = !!c && classLevels(c).some((l) => l.classIndex === 'rogue' && l.level >= 2);
      const next = useMoveAction(combat.used[token.id] ?? {}, what, { myTurn: isTurnOf(combat, token.id), cunningAction });
      if (typeof next === 'string' && me.role !== 'dm') throw new GameError(next);
      combat.used[token.id] = typeof next === 'string' ? { ...(combat.used[token.id] ?? {}), [what]: true } : next;
      return game.commit(room);
    }
    if (what === 'dash' || what === 'disengage' || what === 'dodge') {
      // Switched back off (a mis-tap): what it took this turn comes back.
      combat.used[token.id] = undoMoveAction(combat.used[token.id] ?? {}, what);
      return game.commit(room);
    }
    combat.used[token.id] = { ...(combat.used[token.id] ?? {}), [msg.what]: !!msg.value };
    // Giving the action back (the DM fixing a mistake) gives its attacks back too.
    if (msg.what === 'action' && !msg.value) for (const k of ['attacks', 'extras'] as const) delete combat.used[token.id][k];
    return game.commit(room);
  },

  'combat:act': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requirePerson(me);
    const token = room.tokens[msg.tokenId];
    if (!token) throw new GameError('Token not found.');
    if (me.role === 'player' && token.ownerId !== me.id) throw new GameError('You can only act with your own character.');
    const target = msg.targetId ? room.tokens[msg.targetId] : undefined;
    // (aimed at someone the player's screen doesn't show: nothing about them is given away)
    if (msg.targetId) requireSeen(ctx, target);
    const combat = room.combat;
    const myTurn = isTurnOf(combat, token.id);
    // Grapple and Shove are Unarmed Strikes: they count as attacks of the Attack action.
    // The others take the whole action (a player whose action is gone is told so).
    const strike = msg.what === 'grapple' || msg.what === 'shove';
    const spendStrike = strike ? planUse(room, me, token, {}) : () => {};
    if (!strike && myTurn && me.role === 'player' && msg.what !== 'release' && msg.what !== 'readied' && combat!.used[token.id]?.action) {
      throw new GameError("You've already used your action this turn.");
    }
    const useAction = () => {
      if (strike) spendStrike();
      else if (myTurn) markUsed(combat!, token.id, { action: true });
    };
    const check = async (label: string, skill: string | null, ability: Ability, who: Token = token) => {
      const bonus = checkBonus(room, who, skill, ability);
      const [[d20]] = await game.askDice(room, rollerOf(room, who, me.id), `${who.name}: ${label}`, [{ sides: 20, count: 1 }]);
      return { d20, bonus, total: d20 + bonus };
    };
    const record = (label: string, r: { d20: number; bonus: number; total: number }, outcome: RollOutcome) =>
      game.recordRoll(room, d20Roll(me.id, token.name, label, r.d20, r.bonus, outcome), undefined, token);
    let roll: DiceRoll | null = null;

    switch (msg.what) {
      case 'stabilize': {
        // Wisdom (Medicine) DC 10 on a dying creature within 5 ft.
        const hp = target ? hpOf(room, target) : null;
        if (!target || !hp || hp.current > 0 || hasCondition(target, 'dead', 'stable')) throw new GameError('Choose someone who is dying (at 0 HP).');
        if (!inRange(token, target, 5)) throw new GameError(`${target.name} has to be within 5 ft.`);
        const r = await check('stabilize (Medicine)', 'medicine', 'wis');
        const ok = r.total >= 10;
        if (ok) stabilize(room, target);
        useAction();
        roll = record(`${token.name}: stabilize ${target.name} (Medicine, DC 10)`, r, { target: target.name, result: ok ? 'hit' : 'miss', damage: 0, note: ok ? 'stable' : 'still dying' });
        break;
      }
      case 'help': {
        // The next attack roll by an ally against this enemy has advantage.
        if (!target || target.id === token.id) throw new GameError('Choose the enemy to help against.');
        if (!inRange(token, target, 5)) throw new GameError(`${target.name} has to be within 5 ft of ${token.name}.`);
        if (!combat) throw new GameError('Help counts in a fight (outside one, just roll with advantage).');
        combat.helped = { ...(combat.helped ?? {}), [target.id]: token.id };
        useAction();
        game.notify(room, `${token.name} helps: the next attack on ${target.name} has advantage.`);
        break;
      }
      case 'hide': {
        // Only out of sight: every enemy's view blocked by three-quarters or total cover.
        const enemies = Object.values(room.tokens).filter((t) => t.id !== token.id && (token.kind === 'player' ? t.kind === 'monster' : t.kind === 'player') && !t.hidden && !hasCondition(t, 'unconscious', 'dead', 'blinded'));
        const seer = enemies.find((e) => {
          const c = coverOf(room, e, token, [e.id]);
          return c.level !== 'total' && c.level !== 5;
        });
        if (seer) throw new GameError(`${seer.name} can see you: get behind something solid first.`);
        const r = await check('hide (Stealth)', 'stealth', 'dex');
        const success = r.total >= 15;
        if (success) {
          addCondition(token, 'invisible');
          token.stealth = r.total;
        }
        useAction();
        roll = record(`${token.name}: hide (Stealth, DC 15)`, r, { target: 'Hide', result: success ? 'hit' : 'miss', damage: 0, note: success ? `hidden (found with Perception ${r.total})` : 'not hidden' });
        break;
      }
      case 'grapple':
      case 'shove': {
        // An Unarmed Strike option: the target saves (Strength or Dexterity, its choice) against 8 + Strength + proficiency.
        if (!target || target.id === token.id) throw new GameError('Choose who to grab.');
        if (!inRange(token, target, 5)) throw new GameError(`${target.name} is out of reach (5 ft).`);
        const dc = 8 + checkBonus(room, token, null, 'str') + profOf(room, token);
        const ability = saveOf(room, target, 'str') >= saveOf(room, target, 'dex') ? 'str' : 'dex';
        const { mode, autoFail } = saveMode(room, target, ability);
        const [dice] = autoFail ? [[1]] : await game.askDice(room, rollerOf(room, target, me.id), `${target.name}: ${ability.toUpperCase()} save against ${msg.what === 'grapple' ? 'a grapple' : 'a shove'}`, [{ sides: 20, count: mode ? 2 : 1 }]);
        const r = rollSave(room, target, ability, dice);
        const resisted = r.total >= dc && !r.autoFail;
        let note = resisted ? 'resists' : '';
        if (!resisted && msg.what === 'grapple') {
          addCondition(target, 'grappled');
          target.grappledBy = { id: token.id, dc };
          note = 'grappled';
        } else if (!resisted && msg.shove === 'prone') {
          addCondition(target, 'prone');
          note = 'knocked prone';
        } else if (!resisted) {
          // Pushed 5 ft straight away (not through walls or into someone).
          note = pushAway(room, token, target, 1) || "can't be pushed: something is in the way";
        }
        useAction();
        const d20 = r.autoFail ? 1 : (mode === 'adv' ? Math.max(...dice) : mode === 'dis' ? Math.min(...dice) : dice[0]);
        roll = game.recordRoll(room, {
          id: crypto.randomUUID(), byId: me.id, byName: token.name,
          label: `${token.name} tries to ${msg.what === 'grapple' ? 'grapple' : 'shove'} ${target.name} (DC ${dc} ${ability.toUpperCase()} save)`,
          groups: [{ sides: 20, rolls: dice, kept: [d20], total: d20 }], modifier: r.total - d20, total: r.total, at: Date.now(),
          outcomes: [{ target: target.name, targetId: target.id, result: resisted ? 'saved' : 'failed', damage: 0, note }],
        }, undefined, token);
        break;
      }
      case 'escape': {
        if (!token.grappledBy) throw new GameError(`${token.name} isn't grappled.`);
        const dc = token.grappledBy.dc;
        const athletics = checkBonus(room, token, 'athletics', 'str');
        const acrobatics = checkBonus(room, token, 'acrobatics', 'dex');
        const skill = athletics >= acrobatics ? 'athletics' : 'acrobatics';
        const r = await check(`escape the grapple (${skillName(skill)})`, skill, skill === 'athletics' ? 'str' : 'dex');
        const success = r.total >= dc;
        if (success) releaseGrapple(token);
        useAction();
        roll = record(`${token.name}: escape the grapple (${skillName(skill)}, DC ${dc})`, r, { target: 'Escape', result: success ? 'hit' : 'miss', damage: 0, note: success ? 'breaks free' : 'still held' });
        break;
      }
      case 'release': {
        // Let go of everyone this creature holds.
        for (const t of Object.values(room.tokens)) if (t.grappledBy?.id === token.id) releaseGrapple(t);
        break;
      }
      case 'ready': {
        if (!combat) throw new GameError('Ready is for fights.');
        const text = cleanTitle(msg.text) || 'an action';
        combat.readied = { ...(combat.readied ?? {}), [token.id]: text };
        useAction();
        game.notify(room, `${token.name} readies: ${text}.`);
        break;
      }
      case 'readied': {
        // The trigger happened: the readied action goes off, using the reaction.
        if (!combat?.readied?.[token.id]) throw new GameError('Nothing readied.');
        const text = combat.readied[token.id];
        delete combat.readied[token.id];
        markUsed(combat, token.id, { reaction: true });
        game.notify(room, `${token.name} acts: ${text}.`);
        break;
      }
      default:
        throw new GameError('Unknown action.');
    }
    await game.commit(room);
    return { roll } satisfies Requests['combat:act']['result'];
  },

  'combat:rage': async (ctx, msg) => {
    const { game, room, me } = ctx;
    const token = room.tokens[msg.tokenId];
    if (!token) throw new GameError('Token not found.');
    requireDmOrOwner(me, token.ownerId);
    // Starting it takes the Bonus Action.
    if (msg.on && !token.raging) planUse(room, me, token, { takes: 'bonus' })();
    token.raging = !!msg.on;
    return game.commit(room);
  },

  'token:exhaustion': async (ctx, msg) => {
    const { game, room, me } = ctx;
    const token = room.tokens[msg.tokenId];
    if (!token) throw new GameError('Token not found.');
    requireDmOrOwner(me, token.ownerId);
    token.exhaustion = Math.round(num(msg.level, 0, 6));
    token.conditions = (token.conditions ?? []).filter((c) => c !== 'exhaustion');
    if (token.exhaustion > 0) addCondition(token, 'exhaustion');
    if (token.exhaustion >= 6) addCondition(token, 'dead');
    return game.commit(room);
  },

  'combat:deathsave': async (ctx, msg) => {
    const { game, room, me } = ctx;
    const token = room.tokens[msg.tokenId];
    const c = token?.characterId ? room.characters[token.characterId] : undefined;
    if (!token || !c) throw new GameError('Only characters roll death saves.');
    requireDmOrOwner(me, token.ownerId);
    if (c.hp.current > 0) throw new GameError('Only at 0 hit points.');
    if (hasCondition(token, 'dead', 'stable')) throw new GameError(hasCondition(token, 'dead') ? `${token.name} is dead.` : `${token.name} is stable: no more death saves.`);
    // In a fight: one death save, on your own turn (the DM can roll for anyone).
    const fight = room.combat;
    const inFight = !!fight && fight.round > 0 && fight.order.some((e) => e.tokenId === token.id);
    const onTurn = inFight && fight!.order[fight!.turn]?.tokenId === token.id;
    const problem = deathSaveProblem({ inFight, myTurn: onTurn, use: fight?.used[token.id] ?? {} });
    if (problem && me?.role === 'player') throw new GameError(problem);
    if (onTurn) markUsed(fight!, token.id, { deathSave: true });
    const [[d20]] = await game.askDice(room, me!.id, `${token.name}: Death saving throw`, [{ sides: 20, count: 1 }]);
    // A death saving throw is a saving throw: Bless adds its d4 (Bane takes one off), and
    // Exhaustion takes 2 per level off.
    const buff = buffRoll(token, 'save');
    const out = deathSaveOutcome(d20, buff.total - exhaustionPenalty(token), c.deathSaves);
    c.deathSaves = out.saves;
    let note = out.note + (buff.notes.length ? ` (${buff.notes.join(', ')})` : '');
    if (out.revived) {
      c.hp.current = 1;
      token.conditions = (token.conditions ?? []).filter((x) => x !== 'unconscious' && x !== 'stable');
    }
    if (out.stable) {
      addCondition(token, 'stable');
      note += ' · stable';
    }
    if (out.dead) {
      addLog(room, `${c.name} died.`);
      addCondition(token, 'dead');
      note += ' · dead';
    }
    const roll = game.recordRoll(room, d20Roll(token.ownerId ?? me!.id, token.name, `${token.name}: Death saving throw`, d20, buff.total, { target: token.name, result: out.saved ? 'saved' : 'failed', damage: 0, note: `${note} (${c.deathSaves.successes} saved, ${c.deathSaves.failures} failed)` }));
    await game.commit(room);
    return { roll } satisfies Requests['combat:deathsave']['result'];
  },
} satisfies Handlers;

import { type Cover, coverBonus, coverText } from '../../../shared/cover.ts';
import { REVIVALS, SPELL_EFFECTS, SUMMONINGS } from '../../../shared/effects.ts';
import { type Point, fromCaster, inRange } from '../../../shared/geometry.ts';
import type { Area, Requests, RollOutcome, SpellCast, TimedEffect, Token } from '../../../shared/protocol.ts';
import { castOf, cleanName, cleanTitle, num, requireDmOrOwner, requirePerson, sanitizeStats } from '../clean.ts';
import { diceList } from '../dice.ts';
import { AREA_FLARE_MS, type Game } from '../game.ts';
import { acOf, addCondition, attackAdvantage, buffRoll, characterOf, concentrate, coverOf, damage, deleteToken, endConcentration, exhaustionPenalty, hasCondition, heal, house, hpOf, isTurnOf, markUsed, planUse, profOf, pushAway, rollSave, saveMode, sheetOf, spellDcOf, stabilize, useUpMarks, weaponMasteryOf } from '../rules.ts';
import { addToken, freeSpot, rollerOf } from '../tokens.ts';
import { GameError, type Handlers, type StoredMember, type StoredRoom } from '../types.ts';
import { usesLeft } from '../../../shared/rest.ts';
import { ABILITIES, classLevels } from '../../../shared/rules.ts';
import { critRange, discipleOfLife } from '../../../shared/features.ts';
import { useNick } from '../../../shared/turns.ts';

/**
 * Dragonborn Breath Weapon: it replaces one attack of the Attack action, and can be used
 * Proficiency Bonus times per Long Rest. Returns its DC and damage (worked out from the
 * character), and a function that counts the use once the request has gone through.
 */
function planBreath(room: StoredRoom, me: StoredMember, attacker: Token) {
  const c = characterOf(room, attacker);
  if (!c) throw new GameError('Only characters have a Breath Weapon.');
  const sheet = sheetOf(room, c);
  const b = sheet.attacks.find((a) => a.name === 'Breath Weapon');
  const m = b?.damage.match(/^(\d+)d(\d+)\s*(\w*)/);
  if (!b?.dc || !m) throw new GameError(`${c.name} has no Breath Weapon.`);
  if (usesLeft(sheet.trackers, c.autoUsed, 'breath-weapon') <= 0 && me.role === 'player') throw new GameError('No Breath Weapon uses left: they come back after a Long Rest.');
  const markAttack = planUse(room, me, attacker, {});
  return {
    dc: b.dc,
    dice: [{ count: Number(m[1]), sides: Number(m[2]) }],
    type: m[3] ? m[3][0].toUpperCase() + m[3].slice(1) : '',
    mark() {
      markAttack();
      c.autoUsed = { ...c.autoUsed, 'breath-weapon': (c.autoUsed?.['breath-weapon'] ?? 0) + 1 };
    },
  };
}

/** Shield (a reaction): when a hit would miss against AC + 5, its caster may cast it. */
async function offerShield(game: Game, room: StoredRoom, target: Token, attackTotal: number, ac: number): Promise<boolean> {
  const c = characterOf(room, target);
  if (!c || !target.ownerId || target.shielded || attackTotal >= ac + 5) return false;
  if (!c.spells.includes('shield')) return false;
  if (room.combat?.used[target.id]?.reaction) return false;
  const slots = c.summary.slots ?? [];
  const level = slots.findIndex((n, i) => n > (c.spellSlotsUsed[i] ?? 0));
  if (level < 0) return false;
  const choice = await game.askChoice(target.ownerId, `${target.name} is hit (${attackTotal} against AC ${ac}). Cast Shield? +5 AC until your next turn, so this attack misses. Uses your reaction and a level ${level + 1} spell slot.`, [{ id: 'shield', label: 'Cast Shield' }]);
  if (choice !== 'shield') return false;
  c.spellSlotsUsed[level] = (c.spellSlotsUsed[level] ?? 0) + 1;
  // It lasts until the start of its next turn (outside a fight: just this attack).
  if (room.combat) target.shielded = true;
  if (room.combat) markUsed(room.combat, target.id, { reaction: true });
  return true;
}

/**
 * A weapon's mastery property, after an attack roll: Sap, Slow and Vex leave a mark until the
 * attacker's next turn, Topple asks for a Constitution save, Push moves the target, Cleave
 * allows a second attack, Graze deals damage on a miss. Returns extra damage and a note.
 */
async function masteryEffect(
  game: Game,
  room: StoredRoom,
  myId: string,
  o: { attacker: Token; target: Token; hit: boolean; dealt: number; melee: boolean; myTurn: boolean; mastery: NonNullable<ReturnType<typeof weaponMasteryOf>>; damageType: string; cleaving: boolean },
): Promise<{ damage: number; note: string; cleaveFrom?: string }> {
  const { attacker, target, mastery: m } = o;
  const combat = room.combat;
  const none = { damage: 0, note: '' };
  if (!o.hit) {
    if (m.mastery !== 'graze' || m.mod <= 0 || hasCondition(target, 'dead')) return none;
    const d = damage(room, target, m.mod, o.damageType, false);
    return { damage: d.dealt, note: `Graze: ${d.dealt} damage even on the miss` };
  }
  // Nothing more happens to a creature that just went down.
  if ((hpOf(room, target)?.current ?? 1) <= 0) return none;
  const mark = (t: Token, kind: 'sap' | 'slow' | 'vex', extra: { targetId?: string; ends?: number } = {}) => {
    t.marks = [...(t.marks ?? []).filter((x) => !(x.kind === kind && x.by === attacker.id && x.targetId === extra.targetId)), { kind, by: attacker.id, ...extra }];
  };
  switch (m.mastery) {
    case 'sap':
      if (!combat) return none;
      mark(target, 'sap');
      return { damage: 0, note: `Sap: ${target.name} has disadvantage on its next attack roll` };
    case 'slow':
      if (!combat || o.dealt <= 0) return none;
      mark(target, 'slow');
      return { damage: 0, note: `Slow: ${target.name}'s speed is 10 ft lower until ${attacker.name}'s next turn` };
    case 'vex':
      if (!combat || o.dealt <= 0) return none;
      // Until the end of the attacker's next turn: two turn ends if it's their turn now.
      mark(attacker, 'vex', { targetId: target.id, ends: o.myTurn ? 2 : 1 });
      return { damage: 0, note: `Vex: ${attacker.name} has advantage on the next attack against ${target.name}` };
    case 'topple': {
      const dc = 8 + m.mod + profOf(room, attacker);
      const { mode, autoFail } = saveMode(room, target, 'con');
      const [dice] = autoFail ? [[1]] : await game.askDice(room, rollerOf(room, target, myId), `${target.name}: CON save against Topple (DC ${dc})`, [{ sides: 20, count: mode ? 2 : 1 }]);
      const r = rollSave(room, target, 'con', dice);
      const falls = r.autoFail || r.total < dc;
      if (falls) addCondition(target, 'prone');
      return { damage: 0, note: `Topple: CON save ${r.total} against DC ${dc}, ${falls ? `${target.name} falls prone` : 'stays standing'}` };
    }
    case 'push': {
      const size = target.stats?.size ?? characterOf(room, target)?.summary.load?.size ?? 'Medium';
      if (size === 'Huge' || size === 'Gargantuan') return { damage: 0, note: `Push: ${target.name} is too big to push` };
      const ft = pushAway(room, attacker, target, 2);
      return { damage: 0, note: ft ? `Push: ${target.name} is pushed ${ft} ft away` : `Push: something is in the way, ${target.name} isn't moved` };
    }
    case 'cleave': {
      if (!combat || !o.myTurn || !o.melee || o.cleaving || combat.used[attacker.id]?.cleave) return none;
      combat.used[attacker.id] = { ...(combat.used[attacker.id] ?? {}), cleaveFrom: target.id };
      return { damage: 0, note: `Cleave: ${attacker.name} can attack another creature within 5 ft of ${target.name}`, cleaveFrom: target.id };
    }
    default:
      return none; // Nick works when the attack is made
  }
}

/** An instant area is marked done and taken off the map a few seconds later (after its flare). */
function clearAreaSoon(game: Game, room: StoredRoom, area: Area) {
  area.done = Date.now();
  setTimeout(() => {
    if (game.room !== room || !room.areas.some((a) => a.id === area.id)) return;
    room.areas = room.areas.filter((a) => a.id !== area.id);
    game.commit(room).catch(() => {});
  }, AREA_FLARE_MS);
}

/** The spell a request casts: as the screen sent it, or the request's own spell and slot level. */
function castFrom(msg: { cast?: SpellCast; spell: string; slotLevel?: number }): SpellCast {
  return castOf(msg.cast) ?? { spell: String(msg.spell ?? ''), slotLevel: Math.round(num(msg.slotLevel, 0, 9)) };
}

/** Attacks, saving throws, healing and spells. */
export const attacksRequests = {
  'spell:effect': async (ctx, msg) => {
    const { game, room, me } = ctx;
    // Bless, Bane, Shield of Faith, Hunter's Mark…: they work on every roll until concentration ends.
    requirePerson(me);
    const caster = room.tokens[msg.casterId];
    const key = String(msg.spell ?? '');
    const fx = SPELL_EFFECTS[key];
    if (!caster || !fx) throw new GameError('Unknown spell.');
    if (me.role === 'player' && caster.ownerId !== me.id) throw new GameError('You can only cast with your own character.');
    const name = fx.name;
    const extra = Math.max(0, Math.round(num(msg.slotLevel, 0, 9)) - (key === 'bless' || key === 'bane' || key === 'longstrider' ? 1 : 9));
    const max = fx.targets + (fx.perSlot ?? 0) * extra;
    const targets = (Array.isArray(msg.targetIds) ? msg.targetIds : []).map((id) => room.tokens[id]).filter((t): t is Token => !!t).slice(0, max);
    if (!targets.length) throw new GameError('Choose who it works on.');
    const far = targets.find((t) => t.id !== caster.id && !inRange(caster, t, fx.rangeFt));
    if (far) throw new GameError(`${far.name} is out of range.`);
    planUse(room, me, caster, { cast: castFrom(msg) })();
    // A new casting ends the caster's other concentration (all these spells need it).
    concentrate(room, caster, name);
    const outcomes: RollOutcome[] = [];
    for (const t of targets) {
      let affected = true;
      let note = fx.text;
      if (fx.save) {
        const r = rollSave(room, t, fx.save);
        const dc = spellDcOf(room, caster);
        affected = r.total < dc || r.autoFail;
        note = `${fx.save.toUpperCase()} save ${r.total} against DC ${dc}${affected ? `: ${fx.text}` : ': resists'}`;
      }
      if (affected) {
        if (fx.mark) caster.buffs = [...(caster.buffs ?? []).filter((b) => b.spell !== name), { spell: name, by: caster.id, mark: { targetId: t.id, ...fx.mark } }];
        else t.buffs = [...(t.buffs ?? []).filter((b) => !(b.spell === name && b.by === caster.id)), { spell: name, by: caster.id, ...fx.buff }];
      }
      outcomes.push({ target: t.name, result: fx.save ? (affected ? 'failed' : 'saved') : 'hit', damage: 0, note });
    }
    const roll = game.recordRoll(room, {
      id: crypto.randomUUID(), byId: me.id, byName: caster.name, label: `${caster.name} casts ${name}`,
      groups: [], modifier: 0, total: 0, at: Date.now(), outcomes,
    });
    await game.commit(room);
    return { roll } satisfies Requests['spell:effect']['result'];
  },

  'combat:cast': async (ctx, msg) => {
    const { game, room, me } = ctx;
    // A spell with nothing to roll: it still takes its action, and its slot.
    requirePerson(me);
    const token = room.tokens[msg.tokenId];
    const cast = castOf(msg.cast);
    if (!token || !cast) throw new GameError('Unknown spell.');
    if (me.role === 'player' && token.ownerId !== me.id) throw new GameError('You can only cast with your own character.');
    planUse(room, me, token, { cast })();
    return game.commit(room);
  },

  'combat:concentrate': async (ctx, msg) => {
    const { game, room, me } = ctx;
    const token = room.tokens[msg.tokenId];
    if (!token) throw new GameError('Token not found.');
    requireDmOrOwner(me, token.ownerId);
    const concCast = msg.spell ? castOf(msg.cast) : null;
    if (concCast) planUse(room, me, token, { cast: concCast })();
    const old = token.concentration;
    if (old) endConcentration(room, token);
    if (msg.spell) token.concentration = { spell: cleanTitle(msg.spell), ...(msg.areaId ? { areaId: String(msg.areaId) } : {}) };
    if (old && msg.spell) game.notify(room, `${token.name} stops concentrating on ${old.spell}.`);
    return game.commit(room);
  },

  'spell:summon': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requirePerson(me);
    const caster = room.tokens[msg.casterId];
    const spell = SUMMONINGS[String(msg.spell ?? '')];
    if (!caster || !spell) throw new GameError('Unknown spell.');
    if (me.role === 'player' && caster.ownerId !== me.id) throw new GameError('You can only cast with your own character.');
    const monster = String(msg.monster ?? '');
    if (!spell.options.includes(monster)) throw new GameError('That creature can\'t be summoned with this spell.');
    planUse(room, me, caster, { cast: castFrom(msg) })();
    const count = Math.max(1, Math.min(spell.count(Math.round(num(msg.slotLevel, 0, 9))), Math.round(num(msg.count, 1, 20))));
    // A familiar or steed: a new one replaces the old.
    if (spell.single) {
      for (const t of Object.values(room.tokens)) if (t.summon?.by === caster.id && t.summon.spell === spell.name) {
        deleteToken(room, t.id);
      }
    }
    const name = cleanName(msg.name) || 'Summon';
    const added: Token[] = [];
    for (let i = 0; i < count; i++) {
      const token = addToken(room, { name: count > 1 ? `${name} ${i + 1}` : name, kind: 'npc', color: caster.color, ownerId: caster.ownerId, ...freeSpot(room, caster) });
      token.stats = sanitizeStats(msg.stats);
      token.speedFt = num(msg.speedFt, 0, 300);
      token.summon = { by: caster.id, spell: spell.name };
      if (caster.hidden) token.hidden = true;
      added.push(token);
    }
    // In a fight, they act right after their summoner.
    if (room.combat) {
      const at = room.combat.order.findIndex((e) => e.tokenId === caster.id);
      const init = at >= 0 ? room.combat.order[at].init : null;
      const where = at >= 0 ? at + 1 : room.combat.order.length;
      room.combat.order.splice(where, 0, ...added.map((t) => ({ tokenId: t.id, init })));
      if (where <= room.combat.turn && room.combat.round > 0) room.combat.turn += added.length;
    }
    game.notify(room, `${caster.name} casts ${spell.name}: ${added.map((t) => t.name).join(', ')} appear${added.length === 1 ? 's' : ''}.`);
    return game.commit(room);
  },

  'spell:revive': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requirePerson(me);
    const caster = room.tokens[msg.casterId];
    const target = room.tokens[msg.targetId];
    const spell = REVIVALS[String(msg.spell ?? '')];
    if (!caster || !target || !spell) throw new GameError('Unknown spell.');
    if (me.role === 'player' && caster.ownerId !== me.id) throw new GameError('You can only cast with your own character.');
    if (target.id !== caster.id && !inRange(caster, target, spell.rangeFt)) throw new GameError(`${target.name} is out of range.`);
    const hp = hpOf(room, target);
    const c = characterOf(room, target);
    let note: string;
    if (spell.stabilize) {
      if (!hp || hp.current > 0 || hasCondition(target, 'dead')) throw new GameError(`${spell.name} only works on someone dying (at 0 HP, not dead).`);
      stabilize(room, target);
      planUse(room, me, caster, { cast: castFrom(msg) })();
      note = 'stable';
    } else {
      if (!hasCondition(target, 'dead')) throw new GameError(`${target.name} isn't dead.`);
      planUse(room, me, caster, { cast: castFrom(msg) })();
      target.conditions = (target.conditions ?? []).filter((x) => !['dead', 'unconscious', 'stable'].includes(x));
      if (hp) hp.current = spell.hp === 'max' ? hp.max : 1;
      if (c) c.deathSaves = { successes: 0, failures: 0 };
      note = `back to life with ${hp?.current ?? 1} HP${spell.cost ? ` (uses ${spell.cost})` : ''}`;
    }
    const roll = game.recordRoll(room, {
      id: crypto.randomUUID(), byId: me.id, byName: caster.name, label: `${caster.name} casts ${spell.name} on ${target.name}`,
      groups: [], modifier: 0, total: 0, at: Date.now(), outcomes: [{ target: target.name, result: 'hit', damage: 0, note }],
    });
    await game.commit(room);
    return { roll } satisfies Requests['spell:revive']['result'];
  },

  'combat:heal': async (ctx, msg) => {
    const { game, room, me } = ctx;
    const target = room.tokens[msg.targetId];
    const healer = msg.healerId ? room.tokens[msg.healerId] : null;
    if (!target) throw new GameError('Token not found.');
    requireDmOrOwner(me, healer?.ownerId);
    if (hasCondition(target, 'dead')) throw new GameError(`${target.name} is dead: healing can't help, only magic like Revivify.`);
    const healCast = castOf(msg.cast);
    const spendHeal = healer && healCast ? planUse(room, me, healer, { cast: healCast }) : () => {};
    const dice = diceList(msg.dice);
    const rolls = (await game.askDice(room, me!.id, `${healer?.name ?? me!.name}: ${cleanTitle(msg.label) || 'Healing'}`, dice)).flat();
    // Disciple of Life (Life Domain): a spell cast with a slot heals 2 + the slot's level more.
    const healerChar = healer ? characterOf(room, healer) : undefined;
    const disciple = healerChar && healCast && !healCast.via ? discipleOfLife(classLevels(healerChar), healCast.slotLevel) : 0;
    const total = Math.max(0, rolls.reduce((a, b) => a + b, 0) + Math.round(num(msg.bonus, -10, 50)) + disciple);
    heal(room, target, total);
    spendHeal();
    const roll = game.recordRoll(room, {
      id: crypto.randomUUID(), byId: me!.id, byName: healer?.name ?? me!.name,
      label: `${healer ? `${healer.name} → ` : ''}${target.name}: ${cleanTitle(msg.label) || 'Healing'}`,
      groups: dice.length ? [{ sides: dice[0].sides, rolls, kept: rolls, total }] : [], modifier: 0, total, at: Date.now(),
      outcomes: [{ target: target.name, result: 'hit', damage: 0, note: `healed ${total} HP${disciple ? ` (Disciple of Life +${disciple})` : ''}` }],
    });
    await game.commit(room);
    return { roll } satisfies Requests['combat:heal']['result'];
  },

  'combat:attack': async (ctx, msg) => {
    const { game, room, me } = ctx;
    const attacker = room.tokens[msg.attackerId];
    const target = room.tokens[msg.targetId];
    if (!attacker || !target) throw new GameError('Token not found.');
    requireDmOrOwner(me, attacker.ownerId, 'You can only attack with your own character.');
    const melee = !!msg.melee;
    // Cover from walls, furniture and creatures in the way (the DM can wave it).
    const cover: Cover = msg.ignoreCover && me?.role === 'dm' ? { level: 0, by: [] } : coverOf(room, attacker, target, [attacker.id]);
    if (cover.level === 'total') throw new GameError(`${target.name} is behind ${cover.by[0] ?? 'something solid'} (total cover): you can't aim at it from there.`);
    const attackCast = castOf(msg.cast);
    const combat = room.combat;
    const myTurn = isTurnOf(combat, attacker.id);
    const player = me?.role === 'player';
    // Weapon Mastery: the weapon's property, if the attacker carries it and has mastered it.
    const mastery = attackCast ? null : weaponMasteryOf(room, attacker, msg.weapon);
    const useMastery = !!mastery && msg.mastery !== false;
    let spendAttack: () => void;
    if (msg.cleave) {
      // Cleave: right after a hit with the weapon, a second creature within 5 ft of the first.
      const use = combat?.used[attacker.id] ?? {};
      const first = use.cleaveFrom ? room.tokens[use.cleaveFrom] : undefined;
      if (mastery?.mastery !== 'cleave') throw new GameError('Cleave needs a weapon with the Cleave mastery that you have mastered.');
      if (!combat || !myTurn || !first || use.cleave) throw new GameError('Cleave comes right after a hit with that weapon, once per turn.');
      if (target.id === first.id || target.id === attacker.id) throw new GameError('Cleave: choose another creature.');
      if (!inRange(first, target, 5)) throw new GameError(`${target.name} has to be within 5 ft of ${first.name}.`);
      if (!inRange(attacker, target, mastery.reachFt)) throw new GameError(`${target.name} is out of reach.`);
      spendAttack = () => {
        combat.used[attacker.id] = { ...combat.used[attacker.id], cleave: true };
        delete combat.used[attacker.id].cleaveFrom;
      };
    } else if (msg.nick) {
      // Nick: a Light weapon's extra attack as part of the Attack action.
      if (mastery?.mastery !== 'nick') throw new GameError('Nick needs a weapon with the Nick mastery that you have mastered.');
      const inFight = !!combat && combat.round > 0 && combat.order.some((e) => e.tokenId === attacker.id);
      const next = inFight ? useNick(combat.used[attacker.id] ?? {}, myTurn) : null;
      if (typeof next === 'string' && player) throw new GameError(next);
      spendAttack = () => {
        if (next && typeof next !== 'string') combat!.used[attacker.id] = next;
      };
    } else {
      const spend = planUse(room, me, attacker, attackCast ? { cast: attackCast } : { bonusAction: !!msg.bonusAction });
      // Another attack: the chance to Cleave has passed.
      spendAttack = () => {
        spend();
        if (combat?.used[attacker.id]?.cleaveFrom) delete combat.used[attacker.id].cleaveFrom;
      };
    }
    // Help: an ally distracted the target (used up by this attack).
    const helper = room.combat?.helped?.[target.id];
    const helped = !!helper && helper !== attacker.id;
    if (helped) delete room.combat!.helped![target.id];
    const adv = attackAdvantage(room, attacker, target, melee, msg.advantage ?? null, helped ? [`helped by ${room.tokens[helper!]?.name ?? 'an ally'}`] : []);
    useUpMarks(attacker, target);
    // Attacking gives a hidden creature away (after this attack).
    const wasHidden = attacker.stealth !== undefined;
    spendAttack();
    const toHit = Math.round(num(msg.toHit, -10, 40)) - exhaustionPenalty(attacker);
    const attackLabel = `${attacker.name}: ${cleanTitle(msg.label) || 'Attack'}${adv.mode === 'adv' ? ' (advantage: roll two d20, the higher counts)' : adv.mode === 'dis' ? ' (disadvantage: roll two d20, the lower counts)' : ''}`;
    const [d20s] = await game.askDice(room, me!.id, attackLabel, [{ sides: 20, count: adv.mode ? 2 : 1 }]);
    const d1 = d20s[0];
    const d2 = adv.mode ? d20s[1] : d1;
    const d20 = adv.mode === 'adv' ? Math.max(d1, d2) : adv.mode === 'dis' ? Math.min(d1, d2) : d1;
    // Bless, Bane: dice added to the roll.
    const blessed = buffRoll(attacker, 'attack');
    const rollTotal = d20 + toHit + blessed.total;
    let ac = acOf(room, target) + coverBonus(cover);
    // Improved Critical (Champion): weapon attacks are critical on 19 too.
    const attackerChar = characterOf(room, attacker);
    const critMin = !attackCast && attackerChar ? critRange(classLevels(attackerChar)) : 20;
    let hit = d20 >= critMin || (d20 !== 1 && rollTotal >= ac);
    // Reactions: Shield can turn a hit into a miss.
    let shieldNote = '';
    if (hit && d20 < critMin && (await offerShield(game, room, target, rollTotal, ac))) {
      ac += 5;
      hit = false;
      shieldNote = `${target.name} casts Shield`;
    }
    // Hits on a paralyzed or unconscious creature from within 5 ft are critical.
    const crit = hit && (d20 >= critMin || (melee && hasCondition(target, 'paralyzed', 'unconscious')));
    const outcome: RollOutcome = { target: target.name, result: crit ? 'crit' : hit ? 'hit' : 'miss', damage: 0 };
    const groups = [{ sides: 20, rolls: adv.mode ? [d1, d2] : [d1], kept: [d20], total: d20 }];
    const notes: string[] = adv.reasons.length ? [`${adv.mode === 'adv' ? 'advantage' : adv.mode === 'dis' ? 'disadvantage' : 'cancelled out'}: ${adv.reasons.join(', ')}`] : [];
    if (cover.level) notes.push(`${coverText(cover.level)} from ${cover.by.join(', ')}`);
    if (shieldNote) notes.push(shieldNote);
    notes.push(...blessed.notes);
    if (hit) {
      const sneak = msg.sneakAttack && !(combat?.used[attacker.id]?.sneak) ? diceList([msg.sneakAttack]) : [];
      if (sneak.length && combat) markUsed(combat, attacker.id, { sneak: true });
      const parts = [
        { dice: diceList(msg.damage), bonus: Math.round(num(msg.damageBonus, -20, 50)), type: String(msg.damageType ?? '') },
        ...(Array.isArray(msg.extra) ? msg.extra.slice(0, 4) : []).map((x) => ({ dice: diceList([x]), bonus: 0, type: String(x?.type ?? '') })),
        ...(sneak.length ? [{ dice: sneak, bonus: 0, type: String(msg.damageType ?? '') }] : []),
        // Hunter's Mark, Hex: the caster's hits on the marked creature.
        ...(attacker.buffs ?? []).filter((b) => b.mark?.targetId === target.id).map((b) => ({ dice: diceList([{ count: Number(b.mark!.dice.split('d')[0]), sides: Number(b.mark!.dice.split('d')[1]) }]), bonus: 0, type: b.mark!.type })),
      ];
      if ((attacker.buffs ?? []).some((b) => b.mark?.targetId === target.id)) notes.push((attacker.buffs ?? []).find((b) => b.mark?.targetId === target.id)!.spell);
      if (sneak.length) notes.push('Sneak Attack');
      // All the damage dice at once (doubled on a critical hit; or, as a house rule, the
      // extra dice count as their maximum).
      const critMax = crit && house(room).crits === 'max';
      const asked = await game.askDice(
        room,
        me!.id,
        `${attacker.name}: damage${crit ? (critMax ? ' (critical hit: extra dice at their maximum)' : ' (critical hit: dice doubled)') : ''}`,
        parts.flatMap((p) => p.dice.map((g) => ({ sides: g.sides, count: g.count * (crit && !critMax ? 2 : 1) }))),
      );
      let k = 0;
      for (const p of parts) {
        const rolls = p.dice.flatMap(() => asked[k++] ?? []);
        const maxed = critMax ? p.dice.reduce((a, g) => a + g.count * g.sides, 0) : 0;
        const amount = Math.max(0, rolls.reduce((a, b) => a + b, 0) + p.bonus + maxed);
        const dealt = damage(room, target, amount, p.type, crit);
        outcome.damage += dealt.dealt;
        if (dealt.note) notes.push(dealt.note);
      }
      if (msg.concentration) concentrate(room, attacker, cleanTitle(msg.concentration));
    }
    // Weapon Mastery: what the property does after the roll.
    let cleaveFrom: string | undefined;
    if (useMastery && mastery) {
      const r = await masteryEffect(game, room, me!.id, { attacker, target, hit, dealt: outcome.damage, melee, myTurn, mastery, damageType: String(msg.damageType ?? ''), cleaving: !!msg.cleave });
      outcome.damage += r.damage;
      if (r.note) notes.push(r.note);
      cleaveFrom = r.cleaveFrom;
    }
    if (wasHidden) {
      delete attacker.stealth;
      attacker.conditions = (attacker.conditions ?? []).filter((c) => c !== 'invisible');
      notes.push(`${attacker.name} is no longer hidden`);
    }
    if (notes.length) outcome.note = [...new Set(notes)].join(', ');
    const roll = game.recordRoll(room, {
      id: crypto.randomUUID(), byId: me!.id, byName: attacker.name,
      label: `${attacker.name} → ${target.name}: ${cleanTitle(msg.label) || 'attack'} (AC ${ac})`,
      groups, modifier: toHit + blessed.total, total: rollTotal, at: Date.now(), outcomes: [outcome],
    });
    await game.commit(room);
    return { roll, ...(cleaveFrom ? { cleaveFrom } : {}) } satisfies Requests['combat:attack']['result'];
  },

  'combat:save': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requirePerson(me);
    const attacker = msg.attackerId ? room.tokens[msg.attackerId] : null;
    if (me.role === 'player' && attacker?.ownerId !== me.id) throw new GameError('You can only do this for your own character.');
    // A Breath Weapon's numbers come from the character, not from the device.
    const breath = msg.breath && attacker ? planBreath(room, me, attacker) : null;
    const ability = breath ? 'dex' : (ABILITIES as string[]).includes(msg.ability) ? msg.ability : 'dex';
    const dc = breath ? breath.dc : Math.round(num(msg.dc, 1, 40));
    const saveCast = castOf(msg.cast);
    if (saveCast && attacker) planUse(room, me, attacker, { cast: saveCast })();
    breath?.mark();
    const dice = breath ? breath.dice : diceList(msg.damage);
    const damageType = breath ? breath.type : String(msg.damageType ?? '');
    const half = breath ? true : !!msg.half;
    const damageRolls = dice.length ? (await game.askDice(room, me.id, `${attacker?.name ?? me.name}: ${cleanTitle(msg.label) || 'damage'}`, dice)).flat() : [];
    const total = Math.max(0, damageRolls.reduce((a, b) => a + b, 0) + (breath ? 0 : Math.round(num(msg.damageBonus, -20, 50))));
    const condition = typeof msg.condition === 'string' ? msg.condition.slice(0, 30) : '';
    const applied: { tokenId: string; condition: string }[] = [];
    const outcomes: RollOutcome[] = [];
    const targets = (Array.isArray(msg.targetIds) ? msg.targetIds : []).slice(0, 30).map((id) => room.tokens[id]).filter((x): x is Token => !!x);
    // Everyone rolls their saving throw at the same time (on screen, or with real dice).
    const saveDice = await Promise.all(
      targets.map((target) => {
        const { mode, autoFail } = saveMode(room, target, ability);
        if (autoFail) return Promise.resolve([[1]]);
        const roller = rollerOf(room, target, me.id);
        return game.askDice(room, roller, `${target.name}: ${ability.toUpperCase()} saving throw against ${cleanTitle(msg.label) || 'an effect'}${mode ? ` (${mode === 'adv' ? 'advantage' : 'disadvantage'}: roll two d20)` : ''}`, [{ sides: 20, count: mode ? 2 : 1 }]);
      }),
    );
    // DEX saves get the cover bonus against the effect's point of origin.
    const area = msg.areaId ? room.areas.find((a) => a.id === msg.areaId) : undefined;
    const origin: Point | null = area ? (fromCaster({ shape: area.shape, sizeFt: area.sizeFt }, area.rangeFt) ? area.origin : area.target) : attacker;
    for (const [i, target] of targets.entries()) {
      const r = rollSave(room, target, ability, saveDice[i][0]);
      const cover = ability === 'dex' && origin && !r.autoFail ? coverOf(room, origin, target, attacker ? [attacker.id] : []) : null;
      if (cover?.level && cover.level !== 'total') r.total += cover.level;
      const saved = (r.total >= dc && !r.autoFail) || cover?.level === 'total';
      const amount = saved ? (half ? Math.floor(total / 2) : 0) : total;
      const dealt = amount > 0 ? damage(room, target, amount, damageType, false) : { dealt: 0, note: '' };
      if (!saved && condition) {
        addCondition(target, condition);
        applied.push({ tokenId: target.id, condition });
        // How long it lasts: some rounds, and/or a new save at the end of each of its turns.
        const rounds = msg.lasting?.rounds ? Math.round(num(msg.lasting.rounds, 1, 14400)) : undefined;
        if (rounds || msg.lasting?.repeatSave) {
          const effect: TimedEffect = { condition, label: cleanTitle(msg.label) || condition, ...(rounds ? { rounds } : {}), ...(msg.lasting?.repeatSave ? { save: { ability, dc } } : {}) };
          target.timed = [...(target.timed ?? []).filter((e) => e.condition !== condition), effect];
        }
      }
      outcomes.push({
        target: target.name,
        result: saved ? 'saved' : 'failed',
        damage: dealt.dealt,
        note: [cover?.level === 'total' ? `out of reach behind ${cover.by[0]}` : '', cover?.level && cover.level !== 'total' ? `${coverText(cover.level)} from ${cover.by.join(', ')}` : '', r.autoFail ? 'fails automatically' : `rolled ${r.total}${r.mode ? ` (${r.mode === 'adv' ? 'advantage' : 'disadvantage'})` : ''}`, !saved && condition ? condition : '', dealt.note].filter(Boolean).join(', '),
      });
    }
    if (attacker && msg.concentration) concentrate(room, attacker, cleanTitle(msg.concentration), msg.areaId ? String(msg.areaId) : undefined, applied);
    // An instant area (Burning Hands) has done its work: it flares on the screens, then goes.
    if (area && !msg.concentration && !area.rounds) clearAreaSoon(game, room, area);
    const rollRecord = game.recordRoll(room, {
      id: crypto.randomUUID(), byId: me.id, byName: attacker?.name ?? me.name,
      label: `${attacker ? `${attacker.name}: ` : ''}${cleanTitle(msg.label) || 'Saving throw'} (DC ${dc} ${ability.toUpperCase()})`,
      groups: dice.length ? [{ sides: dice[0].sides, rolls: damageRolls, kept: damageRolls, total }] : [],
      modifier: 0, total, at: Date.now(), outcomes,
    });
    await game.commit(room);
    return { roll: rollRecord } satisfies Requests['combat:save']['result'];
  },
} satisfies Handlers;

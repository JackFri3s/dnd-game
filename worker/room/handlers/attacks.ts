import { type Cover, coverBonus, coverText } from '../../../shared/cover.ts';
import { REVIVALS, SPELL_EFFECTS, SUMMONINGS } from '../../../shared/effects.ts';
import { type Point, MIN_TOKEN_GAP, clampToBoard, dist, fromCaster, inRange, onBoard, toUnits } from '../../../shared/geometry.ts';
import { blockedBy } from '../../../shared/places.ts';
import type { Area, DiceRoll, Requests, RollOutcome, SpellCast, TimedEffect, Token } from '../../../shared/protocol.ts';
import { IGNORES_COVER, LASTING, ONLY_ON, PULSING, PUSHES_FT, REVIVIFY_ROUNDS, SAVE_MEANS, SPIRITUAL_WEAPON, SPIRITUAL_WEAPON_MOVE_FT, TELEPORTS, attackRollsOf, damageLine, missileDarts, rollLine, sameSide, spellRounds, spiritualWeaponDice } from '../../../shared/spells.ts';
import { castOf, cleanName, cleanTitle, num, requireDmOrOwner, requirePerson, sanitizeStats } from '../clean.ts';
import { diceList } from '../dice.ts';
import { AREA_FLARE_MS, type Game } from '../game.ts';
import { acOf, addCondition, attackAdvantage, buffRoll, characterOf, concentrate, coverOf, damage, deleteToken, endConcentration, exhaustionPenalty, hasCondition, heal, house, hpOf, isTurnOf, markUsed, planUse, rollSave, saveMode, spellDcOf, spellInfo, stabilize } from '../rules.ts';
import { addToken, freeSpot, rollerOf } from '../tokens.ts';
import { type Ctx, GameError, type Handlers, type StoredRoom } from '../types.ts';
import { ABILITIES } from '../../../shared/rules.ts';

/** Shield (a reaction): when a hit would miss against AC + 5 (or Magic Missile is aimed at it), its caster may cast it. */
async function offerShield(game: Game, room: StoredRoom, target: Token, question: string): Promise<boolean> {
  const c = characterOf(room, target);
  if (!c || !target.ownerId || target.shielded) return false;
  if (!c.spells.includes('shield')) return false;
  if (room.combat?.used[target.id]?.reaction) return false;
  const slots = c.summary.slots ?? [];
  const level = slots.findIndex((n, i) => n > (c.spellSlotsUsed[i] ?? 0));
  if (level < 0) return false;
  const choice = await game.askChoice(target.ownerId, `${question} ${level + 1} spell slot.`, [{ id: 'shield', label: 'Cast Shield' }]);
  if (choice !== 'shield') return false;
  c.spellSlotsUsed[level] = (c.spellSlotsUsed[level] ?? 0) + 1;
  // It lasts until the start of its next turn (outside a fight: just this attack).
  if (room.combat) target.shielded = true;
  if (room.combat) markUsed(room.combat, target.id, { reaction: true });
  return true;
}

type AttackMsg = Pick<Requests['combat:attack']['args'], 'label' | 'toHit' | 'damage' | 'damageBonus' | 'damageType'> & Partial<Requests['combat:attack']['args']>;

/**
 * One attack roll against a target's AC, and its damage on a hit: advantage from conditions,
 * cover, Bless, Shield, critical hits, Sneak Attack, Hunter's Mark. Records the roll (shown on
 * every screen) and returns it; the caller saves the game. `spend` replaces what the attack
 * normally uses (its action, or the spell's casting); `from` is where it comes from, if not
 * the attacker (a Spiritual Weapon).
 */
async function attackWith(ctx: Ctx, attacker: Token, target: Token, msg: AttackMsg, opts: { spend?: () => void; from?: Token } = {}): Promise<DiceRoll> {
  const { game, room, me } = ctx;
  const melee = !!msg.melee;
  const from = opts.from ?? attacker;
  // Cover from walls, furniture and creatures in the way (the DM can wave it).
  const cover: Cover = msg.ignoreCover && me?.role === 'dm' ? { level: 0, by: [] } : coverOf(room, from, target, [attacker.id, from.id]);
  if (cover.level === 'total') throw new GameError(`${target.name} is behind ${cover.by[0] ?? 'something solid'} (total cover): you can't aim at it from there.`);
  const attackCast = castOf(msg.cast);
  const spendAttack = opts.spend ?? planUse(room, me, attacker, attackCast ? { cast: attackCast } : { bonusAction: !!msg.bonusAction });
  // Help: an ally distracted the target (used up by this attack).
  const helper = room.combat?.helped?.[target.id];
  const helped = !!helper && helper !== attacker.id;
  if (helped) delete room.combat!.helped![target.id];
  const adv = attackAdvantage(room, attacker, target, melee, msg.advantage ?? null, helped ? [`helped by ${room.tokens[helper!]?.name ?? 'an ally'}`] : []);
  // Guiding Bolt's glow helps one attack roll only.
  if (target.buffs?.some((b) => b.exposed)) {
    target.buffs = target.buffs.filter((b) => !b.exposed);
    if (!target.buffs.length) delete target.buffs;
  }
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
  let hit = d20 === 20 || (d20 !== 1 && rollTotal >= ac);
  // Reactions: Shield can turn a hit into a miss.
  let shieldNote = '';
  if (hit && d20 !== 20 && rollTotal < ac + 5 && (await offerShield(game, room, target, `${target.name} is hit (${rollTotal} against AC ${ac}). Cast Shield? +5 AC until your next turn, so this attack misses. Uses your reaction and a level`))) {
    ac += 5;
    hit = false;
    shieldNote = `${target.name} casts Shield`;
  }
  // Hits on a paralyzed or unconscious creature from within 5 ft are critical.
  const crit = hit && (d20 === 20 || (melee && hasCondition(target, 'paralyzed', 'unconscious')));
  const outcome: RollOutcome = { target: target.name, result: crit ? 'crit' : hit ? 'hit' : 'miss', damage: 0 };
  const details = [rollLine({ d20, ...(adv.mode ? { both: [d1, d2] as [number, number] } : {}), bonus: toHit, extras: blessed.notes, total: rollTotal, against: `AC ${ac}` })];
  const groups = [{ sides: 20, rolls: adv.mode ? [d1, d2] : [d1], kept: [d20], total: d20 }];
  const notes: string[] = adv.reasons.length ? [`${adv.mode === 'adv' ? 'advantage' : adv.mode === 'dis' ? 'disadvantage' : 'cancelled out'}: ${adv.reasons.join(', ')}`] : [];
  if (cover.level) notes.push(`${coverText(cover.level)} from ${cover.by.join(', ')}`);
  if (shieldNote) notes.push(shieldNote);
  notes.push(...blessed.notes);
  if (hit) {
    const combat = room.combat;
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
    const allRolls: number[] = [];
    let bonusTotal = 0;
    let rolledTotal = 0;
    for (const p of parts) {
      const rolls = p.dice.flatMap(() => asked[k++] ?? []);
      const maxed = critMax ? p.dice.reduce((a, g) => a + g.count * g.sides, 0) : 0;
      const amount = Math.max(0, rolls.reduce((a, b) => a + b, 0) + p.bonus + maxed);
      allRolls.push(...rolls, ...(maxed ? [maxed] : []));
      bonusTotal += p.bonus;
      rolledTotal += amount;
      const dealt = damage(room, target, amount, p.type, crit);
      outcome.damage += dealt.dealt;
      if (dealt.note) notes.push(dealt.note);
    }
    if (allRolls.length) details.push(`damage ${damageLine(allRolls, bonusTotal, rolledTotal)}`);
    if (msg.concentration) concentrate(room, attacker, cleanTitle(msg.concentration));
    // Guiding Bolt: the next attack roll against it has Advantage, until the end of the caster's next turn.
    if (attackCast?.spell === 'guiding-bolt' && (hpOf(room, target)?.current ?? 1) > 0) {
      target.buffs = [...(target.buffs ?? []).filter((b) => !b.exposed), { spell: 'Guiding Bolt', by: attacker.id, exposed: isTurnOf(room.combat, attacker.id) ? 2 : 1 }];
      notes.push('the next attack roll against it has advantage');
    }
  }
  if (wasHidden) {
    delete attacker.stealth;
    attacker.conditions = (attacker.conditions ?? []).filter((c) => c !== 'invisible');
    notes.push(`${attacker.name} is no longer hidden`);
  }
  if (notes.length) outcome.note = [...new Set(notes)].join(', ');
  outcome.detail = details.join(' · ');
  return game.recordRoll(room, {
    id: crypto.randomUUID(), byId: me!.id, byName: attacker.name,
    label: `${attacker.name} → ${target.name}: ${cleanTitle(msg.label) || 'attack'} (AC ${ac})`,
    groups, modifier: toHit + blessed.total, total: rollTotal, at: Date.now(), outcomes: [outcome],
  });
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
    const info = spellInfo(room, key);
    const slotLevel = Math.round(num(msg.slotLevel, 0, 9));
    const extra = Math.max(0, slotLevel - (info?.level ?? 9));
    const max = fx.targets + (fx.perSlot ?? 0) * extra;
    const targets = (Array.isArray(msg.targetIds) ? msg.targetIds : []).map((id) => room.tokens[id]).filter((t): t is Token => !!t).slice(0, max);
    if (!targets.length) throw new GameError('Choose who it works on.');
    const far = targets.find((t) => t.id !== caster.id && !inRange(caster, t, fx.rangeFt));
    if (far) throw new GameError(`${far.name} is out of range.`);
    // Hunter's Mark: when the marked creature drops to 0 HP, the mark moves to a new one as a
    // Bonus Action, without casting it again.
    const marked = fx.mark && caster.concentration?.spell === name ? caster.buffs?.find((b) => b.spell === name && b.mark)?.mark : undefined;
    const moving = !!marked && (!room.tokens[marked.targetId] || (hpOf(room, room.tokens[marked.targetId])?.current ?? 1) <= 0);
    if (moving) planUse(room, me, caster, { bonusAction: true })();
    else {
      planUse(room, me, caster, { cast: castFrom(msg) })();
      // A new concentration spell ends the caster's old one; Longstrider needs none and simply lasts its hour.
      if (info?.concentration ?? true) concentrate(room, caster, name, undefined, undefined, info ? spellRounds(info, slotLevel) : null);
    }
    const lasts = info && !info.concentration ? spellRounds(info, slotLevel) : null;
    const outcomes: RollOutcome[] = [];
    for (const t of targets) {
      let affected = true;
      let note = fx.text;
      let detail: string | undefined;
      if (fx.save) {
        const r = rollSave(room, t, fx.save);
        const dc = spellDcOf(room, caster);
        affected = r.total < dc || r.autoFail;
        note = affected ? fx.text : 'resists';
        detail = r.autoFail ? 'fails automatically' : rollLine({ d20: r.d20, bonus: r.bonus, extras: r.buffNotes, total: r.total, against: `DC ${dc}` });
      }
      if (affected) {
        if (fx.mark) caster.buffs = [...(caster.buffs ?? []).filter((b) => b.spell !== name), { spell: name, by: caster.id, mark: { targetId: t.id, ...fx.mark } }];
        else t.buffs = [...(t.buffs ?? []).filter((b) => !(b.spell === name && b.by === caster.id)), { spell: name, by: caster.id, ...fx.buff, ...(lasts ? { rounds: lasts } : {}) }];
      }
      outcomes.push({ target: t.name, result: fx.save ? (affected ? 'failed' : 'saved') : 'info', damage: 0, note: moving ? `the mark moves to ${t.name}: ${note}` : note, ...(detail ? { detail } : {}) });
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
    // Misty Step: a teleport to a free spot within range (walls and movement don't matter).
    const reach = TELEPORTS[cast.spell];
    const to = reach && msg.to ? { x: num(msg.to.x, -1e6, 1e6), y: num(msg.to.y, -1e6, 1e6) } : null;
    if (reach && !to) throw new GameError('Choose where to appear.');
    if (to) {
      if (!onBoard(to, room.board)) throw new GameError('That is off the map.');
      if (dist(token, to) > toUnits(reach) + 0.01) throw new GameError(`That is more than ${reach} ft away.`);
      const blocker = Object.values(room.tokens).find((t) => t.id !== token.id && dist(t, to) < MIN_TOKEN_GAP);
      if (blocker) throw new GameError(`${blocker.name} is there.`);
    }
    planUse(room, me, token, { cast })();
    if (to) Object.assign(token, clampToBoard(to, room.board));
    // Shield cast by hand (a reaction): +5 AC until the start of its next turn.
    if (cast.spell === 'shield' && room.combat) token.shielded = true;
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
    // It lasts the spell's duration (rounds, counted down as time passes).
    const info = msg.spell ? spellInfo(room, concCast?.spell ?? cleanTitle(msg.spell)) : undefined;
    if (msg.spell) concentrate(room, token, cleanTitle(msg.spell), msg.areaId ? String(msg.areaId) : undefined, undefined, info ? spellRounds(info, concCast?.slotLevel ?? 0) : null);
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
      if (String(msg.spell) === 'revivify' && target.deadFor !== undefined && target.deadFor > REVIVIFY_ROUNDS) throw new GameError(`Revivify only works within a minute of dying, and ${target.name} died longer ago.`);
      planUse(room, me, caster, { cast: castFrom(msg) })();
      delete target.deadFor;
      target.conditions = (target.conditions ?? []).filter((x) => !['dead', 'unconscious', 'stable'].includes(x));
      if (hp) hp.current = spell.hp === 'max' ? hp.max : 1;
      if (c) c.deathSaves = { successes: 0, failures: 0 };
      note = `back to life with ${hp?.current ?? 1} HP${spell.cost ? ` (uses ${spell.cost})` : ''}`;
    }
    const roll = game.recordRoll(room, {
      id: crypto.randomUUID(), byId: me.id, byName: caster.name, label: `${caster.name} casts ${spell.name} on ${target.name}`,
      groups: [], modifier: 0, total: 0, at: Date.now(), outcomes: [{ target: target.name, result: 'info', damage: 0, note: `${target.name} is ${note}` }],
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
    const bonus = Math.round(num(msg.bonus, -10, 50));
    const total = Math.max(0, rolls.reduce((a, b) => a + b, 0) + bonus);
    const before = hpOf(room, target)?.current ?? 0;
    heal(room, target, total);
    spendHeal();
    // What they really got back (no more than their maximum).
    const regained = Math.max(0, (hpOf(room, target)?.current ?? 0) - Math.max(0, before));
    const detail = `${damageLine(rolls, bonus, total) || total}${regained < total ? ` (back to full: +${regained})` : ''}`;
    const roll = game.recordRoll(room, {
      id: crypto.randomUUID(), byId: me!.id, byName: healer?.name ?? me!.name,
      label: `${healer ? `${healer.name} → ` : ''}${target.name}: ${cleanTitle(msg.label) || 'Healing'}`,
      groups: dice.length ? [{ sides: dice[0].sides, rolls, kept: rolls, total }] : [], modifier: 0, total, at: Date.now(),
      outcomes: [{ target: target.name, result: 'info', damage: 0, healed: regained, detail }],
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
    const cast = castOf(msg.cast);
    // Eldritch Blast's beams and Scorching Ray's rays: one attack roll each, at one target or several.
    const rolls = cast ? attackRollsOf(cast.spell, cast.slotLevel, characterOf(room, attacker)?.level ?? 1) : 1;
    const more = (Array.isArray(msg.moreTargetIds) ? msg.moreTargetIds : []).slice(0, rolls - 1).map((id) => room.tokens[id]);
    if (more.some((t) => !t)) throw new GameError('Token not found.');
    const first = await attackWith(ctx, attacker, target, msg);
    if (!more.length) {
      await game.commit(room);
      return { roll: first } satisfies Requests['combat:attack']['result'];
    }
    // The later ones are part of the same casting (no new action or slot).
    const all = [first];
    for (const t of more) all.push(await attackWith(ctx, attacker, t!, { ...msg, cast: undefined }, { spend: () => {} }));
    await game.commit(room);
    const roll: DiceRoll = { ...first, label: `${attacker.name}: ${cleanTitle(msg.label) || 'attack'} (${all.length} attacks)`, outcomes: all.flatMap((r) => r.outcomes ?? []) };
    return { roll } satisfies Requests['combat:attack']['result'];
  },

  'spell:weapon': async (ctx, msg) => {
    const { game, room, me } = ctx;
    // Spiritual Weapon: a floating weapon of force. Cast (a Bonus Action), it appears next to a
    // creature within 60 ft and strikes it; on later turns it moves 20 ft and strikes again (a
    // Bonus Action, no slot) while the caster concentrates.
    requirePerson(me);
    const caster = room.tokens[msg.casterId];
    const target = room.tokens[msg.targetId];
    if (!caster || !target) throw new GameError('Token not found.');
    if (me.role === 'player' && caster.ownerId !== me.id) throw new GameError('You can only cast with your own character.');
    const cast = castOf(msg.cast);
    let weapon = Object.values(room.tokens).find((t) => t.summon?.by === caster.id && t.summon.spell === SPIRITUAL_WEAPON);
    let spend: () => void;
    if (cast) {
      if (cast.spell !== 'spiritual-weapon') throw new GameError('Unknown spell.');
      if (!inRange(caster, target, 60 + 5)) throw new GameError(`${target.name} is out of range (the weapon appears within 60 ft and strikes within 5 ft of it).`);
      spend = planUse(room, me, caster, { cast });
      weapon = undefined;
    } else {
      if (!weapon || caster.concentration?.spell !== SPIRITUAL_WEAPON) throw new GameError(`${caster.name} has no Spiritual Weapon to strike with.`);
      if (!inRange(weapon, target, SPIRITUAL_WEAPON_MOVE_FT + 5)) throw new GameError(`${target.name} is too far from the weapon (it moves 20 ft, then strikes within 5 ft).`);
      if (me.role === 'player' && room.combat && room.combat.round > 0 && room.combat.order.some((e) => e.tokenId === caster.id) && !isTurnOf(room.combat, caster.id)) throw new GameError('The weapon strikes again on your turn.');
      spend = planUse(room, me, caster, { bonusAction: true });
    }
    const slotLevel = cast ? Math.max(2, cast.slotLevel) : (weapon?.summon?.slotLevel ?? 2);
    if (cast) {
      // A new casting: the old weapon (and whatever else the caster concentrated on) ends.
      concentrate(room, caster, SPIRITUAL_WEAPON);
      weapon = addToken(room, { name: SPIRITUAL_WEAPON, kind: 'npc', color: caster.color, ownerId: null, x: target.x, y: target.y });
      weapon.summon = { by: caster.id, spell: SPIRITUAL_WEAPON, slotLevel };
      weapon.label = '⚔';
      if (caster.hidden) weapon.hidden = true;
    }
    // It moves next to the target, on the side it comes from.
    const from = weapon!.x === target.x && weapon!.y === target.y ? caster : weapon!;
    const d = dist(from, target) || 1;
    const spot = freeSpot(room, { x: target.x + (from.x - target.x) / d, y: target.y + (from.y - target.y) / d }, weapon!.id);
    weapon!.x = spot.x;
    weapon!.y = spot.y;
    const roll = await attackWith(ctx, caster, target, {
      label: SPIRITUAL_WEAPON, toHit: msg.toHit, melee: true, damageType: 'force',
      damage: [{ count: Number(spiritualWeaponDice(slotLevel).split('d')[0]), sides: 8 }], damageBonus: msg.damageBonus,
    }, { spend, from: weapon! });
    await game.commit(room);
    return { roll } satisfies Requests['spell:weapon']['result'];
  },

  'spell:missile': async (ctx, msg) => {
    const { game, room, me } = ctx;
    // Magic Missile: darts of force that always hit, one creature or several (1d4 + 1 each).
    requirePerson(me);
    const caster = room.tokens[msg.casterId];
    const cast = castOf(msg.cast);
    if (!caster || cast?.spell !== 'magic-missile') throw new GameError('Unknown spell.');
    if (me.role === 'player' && caster.ownerId !== me.id) throw new GameError('You can only cast with your own character.');
    const darts = missileDarts(Math.max(1, cast.slotLevel));
    const aimed = (Array.isArray(msg.targetIds) ? msg.targetIds : []).slice(0, darts).map((id) => room.tokens[id]);
    if (!aimed.length || aimed.some((t) => !t)) throw new GameError('Choose who the darts strike.');
    // Darts not aimed go to the last creature chosen.
    const perDart = [...aimed, ...Array(darts - aimed.length).fill(aimed[aimed.length - 1])] as Token[];
    for (const t of new Set(perDart)) {
      if (!inRange(caster, t, 120)) throw new GameError(`${t.name} is out of range.`);
      if (coverOf(room, caster, t, [caster.id]).level === 'total') throw new GameError(`${t.name} is behind total cover: you can't aim at it from there.`);
    }
    planUse(room, me, caster, { cast })();
    // Shield (a reaction) stops the darts aimed at its caster.
    const shielded = new Set<string>();
    for (const t of new Set(perDart)) {
      if (await offerShield(game, room, t, `${t.name} is targeted by Magic Missile. Cast Shield? You take no damage from the darts, and +5 AC until your next turn. Uses your reaction and a level`)) shielded.add(t.id);
    }
    const [rolls] = await game.askDice(room, me.id, `${caster.name}: Magic Missile (${darts} darts, 1d4 + 1 each)`, [{ sides: 4, count: darts }]);
    const outcomes: RollOutcome[] = [];
    let total = 0;
    for (const t of new Set(perDart)) {
      const mine = perDart.map((x, i) => (x === t ? rolls[i] : null)).filter((v): v is number => v !== null);
      const amount = mine.reduce((a, b) => a + b + 1, 0);
      total += amount;
      const parts = mine.map((v) => `${v} + 1`).join(', ');
      if (shielded.has(t.id)) {
        outcomes.push({ target: t.name, result: 'miss', damage: 0, note: `${t.name} casts Shield: the darts vanish`, detail: `${mine.length} dart${mine.length > 1 ? 's' : ''}` });
        continue;
      }
      const dealt = damage(room, t, amount, 'force', false);
      outcomes.push({ target: t.name, result: 'hit', damage: dealt.dealt, detail: `${mine.length} dart${mine.length > 1 ? 's' : ''}: ${parts} = ${amount}`, ...(dealt.note ? { note: dealt.note } : {}) });
    }
    const roll = game.recordRoll(room, {
      id: crypto.randomUUID(), byId: me.id, byName: caster.name, label: `${caster.name} casts Magic Missile`,
      groups: [{ sides: 4, rolls, kept: rolls, total }], modifier: 0, total, at: Date.now(), outcomes,
    });
    await game.commit(room);
    return { roll } satisfies Requests['spell:missile']['result'];
  },

  'combat:save': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requirePerson(me);
    const attacker = msg.attackerId ? room.tokens[msg.attackerId] : null;
    if (me.role === 'player' && attacker?.ownerId !== me.id) throw new GameError('You can only do this for your own character.');
    const ability = (ABILITIES as string[]).includes(msg.ability) ? msg.ability : 'dex';
    const dc = Math.round(num(msg.dc, 1, 40));
    const saveCast = castOf(msg.cast);
    // Which spell this is (from the casting, or the area's name), for what the rules say about it.
    const spell = spellInfo(room, saveCast?.spell ?? cleanTitle(msg.label))?.index ?? '';
    const targets = (Array.isArray(msg.targetIds) ? msg.targetIds : []).slice(0, 30).map((id) => room.tokens[id]).filter((x): x is Token => !!x);
    const only = ONLY_ON[spell];
    if (only) {
      const wrong = targets.find((t) => !characterOf(room, t) && t.stats?.creature && !only.type.test(t.stats.creature));
      if (wrong) throw new GameError(`${only.text} ${wrong.name} isn't one.`);
    }
    if (saveCast && attacker) planUse(room, me, attacker, { cast: saveCast })();
    const dice = diceList(msg.damage);
    const damageRolls = dice.length ? (await game.askDice(room, me.id, `${attacker?.name ?? me.name}: ${cleanTitle(msg.label) || 'damage'}`, dice)).flat() : [];
    const damageBonus = Math.round(num(msg.damageBonus, -20, 50));
    const total = Math.max(0, damageRolls.reduce((a, b) => a + b, 0) + damageBonus);
    const condition = typeof msg.condition === 'string' ? msg.condition.slice(0, 30) : '';
    const applied: { tokenId: string; condition: string }[] = [];
    const outcomes: RollOutcome[] = [];
    // Everyone rolls their saving throw at the same time (on screen, or with real dice).
    const saveDice = await Promise.all(
      targets.map((target) => {
        const { mode, autoFail } = saveMode(room, target, ability);
        if (autoFail) return Promise.resolve([[1]]);
        const roller = rollerOf(room, target, me.id);
        return game.askDice(room, roller, `${target.name}: ${ability.toUpperCase()} saving throw against ${cleanTitle(msg.label) || 'an effect'}${mode ? ` (${mode === 'adv' ? 'advantage' : 'disadvantage'}: roll two d20)` : ''}`, [{ sides: 20, count: mode ? 2 : 1 }]);
      }),
    );
    // DEX saves get the cover bonus against the effect's point of origin (not against Sacred Flame).
    const area = msg.areaId ? room.areas.find((a) => a.id === msg.areaId) : undefined;
    const origin: Point | null = area ? (fromCaster({ shape: area.shape, sizeFt: area.sizeFt }, area.rangeFt) ? area.origin : area.target) : attacker;
    const coverCounts = ability === 'dex' && !IGNORES_COVER.includes(spell);
    const lasting = { ...msg.lasting, ...LASTING[spell] };
    for (const [i, target] of targets.entries()) {
      const r = rollSave(room, target, ability, saveDice[i][0]);
      const cover = coverCounts && origin && !r.autoFail ? coverOf(room, origin, target, attacker ? [attacker.id] : []) : null;
      if (cover?.level && cover.level !== 'total') r.total += cover.level;
      const saved = (r.total >= dc && !r.autoFail) || cover?.level === 'total';
      const amount = saved ? (msg.half ? Math.floor(total / 2) : 0) : total;
      const dealt = amount > 0 ? damage(room, target, amount, String(msg.damageType ?? ''), false) : { dealt: 0, note: '' };
      if (!saved && condition) {
        addCondition(target, condition);
        applied.push({ tokenId: target.id, condition });
        // How long it lasts: some rounds, and/or a new save at the end of each of its turns.
        const rounds = lasting.rounds ? Math.round(num(lasting.rounds, 1, 14400)) : undefined;
        if (rounds || lasting.repeatSave) {
          const effect: TimedEffect = {
            condition, label: cleanTitle(msg.label) || condition, ...(rounds ? { rounds } : {}), ...(lasting.repeatSave ? { save: { ability, dc } } : {}),
            ...('then' in lasting && lasting.then ? { then: lasting.then } : {}), ...('endsOnDamage' in lasting && lasting.endsOnDamage ? { endsOnDamage: true } : {}),
          };
          target.timed = [...(target.timed ?? []).filter((e) => e.condition !== condition), effect];
        }
      }
      // Thunderwave: pushed away from the caster.
      const pushed = !saved && attacker && PUSHES_FT[spell] ? pushAway(room, attacker, target, PUSHES_FT[spell]) : 0;
      const means = SAVE_MEANS[spell]?.[saved ? 'saved' : 'failed'];
      outcomes.push({
        target: target.name,
        result: saved ? 'saved' : 'failed',
        damage: dealt.dealt,
        note: [cover?.level === 'total' ? `out of reach behind ${cover.by[0]}` : '', cover?.level && cover.level !== 'total' ? `${coverText(cover.level)} from ${cover.by.join(', ')}` : '', r.mode ? (r.mode === 'adv' ? 'advantage' : 'disadvantage') : '', !saved && condition ? condition : '', pushed ? `pushed ${pushed} ft` : '', means ?? '', dealt.note].filter(Boolean).join(', '),
        detail: [
          r.autoFail ? 'fails automatically' : rollLine({ d20: r.d20, bonus: r.bonus + (cover?.level && cover.level !== 'total' ? cover.level : 0), extras: r.buffNotes, total: r.total, against: `DC ${dc}` }),
          amount > 0 && damageRolls.length ? `damage ${damageLine(damageRolls, damageBonus, total)}${amount !== total ? `, halved to ${amount}` : ''}` : '',
        ].filter(Boolean).join(' · '),
      });
    }
    if (attacker && msg.concentration) concentrate(room, attacker, cleanTitle(msg.concentration), msg.areaId ? String(msg.areaId) : undefined, applied);
    // Spirit Guardians: the area keeps hurting enemies who end their turn in it, and moves with its caster.
    if (area && attacker && PULSING.includes(spell)) area.pulse = { ability, dc, damage: dice, damageType: String(msg.damageType ?? '').slice(0, 20), half: !!msg.half };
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

/** Pushes a creature straight away from `from`, up to `feet`, stopping at walls and others. Returns the feet it moved. */
function pushAway(room: StoredRoom, from: Point, t: Token, feet: number): number {
  const d = dist(from, t) || 1;
  const place = room.places[room.placeId];
  let moved = 0;
  // Five feet at a time, so a wall or a creature in the way stops it there.
  for (let ft = 5; ft <= feet; ft += 5) {
    const to = clampToBoard({ x: t.x + ((t.x - from.x) / d) * toUnits(5), y: t.y + ((t.y - from.y) / d) * toUnits(5) }, room.board);
    if (blockedBy(place, t, to) || Object.values(room.tokens).some((o) => o.id !== t.id && dist(o, to) < MIN_TOKEN_GAP)) break;
    t.x = to.x;
    t.y = to.y;
    moved = ft;
  }
  return moved;
}


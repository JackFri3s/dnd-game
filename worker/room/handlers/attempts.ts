import { SKILLS, checkLabel, isCheck } from '../../../shared/checks.ts';
import type { Attempt, AttemptEffect, Requests, Token } from '../../../shared/protocol.ts';
import type { Ability } from '../../../shared/rules.ts';
import { cleanText, num, requirePerson, requireRole } from '../clean.ts';
import { d20Roll, randomInt } from '../dice.ts';
import type { Game } from '../game.ts';
import { addCondition, characterOf, checkBonus, damage, exhaustionPenalty, isTurnOf, markUsed, pushAway, rollSave, saveMode, saveOf, sheetOf } from '../rules.ts';
import { rollerOf } from '../tokens.ts';
import { GameError, type Handlers, type StoredRoom } from '../types.ts';
import { requireSeen } from './attacks.ts';

// Something else: a player says in their own words what they try, and the DM answers with a
// check, a yes or a no. The DM can also ask anyone for a roll, in a fight or outside one.

const MAX_WORDS = 200;
/** Finished ones stay in the game a little, so every screen gets to show them. */
const KEPT = 6;

/** Dice that are being rolled right now (real ones take a moment): a second tap can't roll again. */
const rolling = new Set<string>();

const find = (room: StoredRoom, id: string): Attempt => {
  const a = room.attempts?.find((x) => x.id === id);
  if (!a) throw new GameError('That has already been answered.');
  return a;
};

/** What a creature adds to that roll: a skill, a saving throw, an ability or an attack. */
function bonusOf(room: StoredRoom, t: Token, check: string): number {
  if (check === 'attack') {
    const c = characterOf(room, t);
    return (c ? Math.max(...sheetOf(room, c).attacks.map((a) => a.toHit)) : (t.stats?.prof ?? 2)) - exhaustionPenalty(t);
  }
  if (check.startsWith('save-')) return saveOf(room, t, check.slice(5) as Ability) - exhaustionPenalty(t);
  return check in SKILLS ? checkBonus(room, t, check, SKILLS[check]) : checkBonus(room, t, null, check as Ability);
}

/** The dice for it: two for a save with Advantage or Disadvantage, none for one that fails by itself. */
const diceOf = (room: StoredRoom, t: Token, check: string) => {
  const save = check.startsWith('save-') ? saveMode(room, t, check.slice(5) as Ability) : null;
  return { count: save?.mode ? 2 : 1, auto: !!save?.autoFail, mode: save?.mode ?? null };
};

/** What was rolled, added up. `dice`: the d20 (or both of them). */
function addUp(room: StoredRoom, t: Token, check: string, dice: number[]) {
  if (check.startsWith('save-')) {
    const r = rollSave(room, t, check.slice(5) as Ability, dice);
    return { d20: r.d20, bonus: r.total - r.d20, total: r.total, ...(r.autoFail ? { auto: true } : {}) };
  }
  const bonus = bonusOf(room, t, check);
  return { d20: dice[0], bonus, total: dice[0] + bonus };
}

/** Whether that is enough. */
const enough = (r: { total: number; auto?: boolean }, dc: number | null | undefined) => (r.auto ? { ok: false } : dc ? { ok: r.total >= dc } : {});

function cleanEffect(room: StoredRoom, raw: unknown): AttemptEffect | undefined {
  const e = raw as Partial<AttemptEffect> | undefined;
  const kind = (['prone', 'push', 'damage'] as const).find((k) => k === e?.kind);
  return kind && e?.targetId && room.tokens[e.targetId] ? { kind, targetId: e.targetId } : undefined;
}

/** It worked: what the DM said would happen, happens. */
function takeEffect(game: Game, room: StoredRoom, a: Attempt) {
  const target = a.effect && room.tokens[a.effect.targetId];
  if (!a.effect || !target) return;
  const by = room.tokens[a.who[0].tokenId];
  if (a.effect.kind === 'prone') {
    addCondition(target, 'prone');
    a.happened = `${target.name} is Prone`;
  } else if (a.effect.kind === 'push') {
    a.happened = by && pushAway(room, by, target, 1) ? `${target.name} is pushed 5 ft` : `${target.name} can't be pushed there`;
  } else {
    const rolled = randomInt(6);
    const dealt = damage(room, target, rolled, 'bludgeoning', false);
    a.happened = `${target.name} takes ${dealt.dealt} damage`;
    const roll = game.recordRoll(room, {
      id: crypto.randomUUID(), byId: 'dm', byName: by?.name ?? target.name, label: `${by?.name ?? 'It'}: ${a.words.slice(0, 40)}`,
      groups: [{ sides: 6, rolls: [rolled], kept: [rolled], total: rolled }], modifier: 0, total: rolled, at: Date.now(),
      outcomes: [{ target: target.name, targetId: target.id, result: 'hit', damage: dealt.dealt, ...(dealt.fell ? { fell: true } : {}), ...(dealt.note ? { note: dealt.note } : {}) }],
    }, undefined, by);
    a.rollIds = [...(a.rollIds ?? []), roll.id];
    game.struck(room, roll, by ?? null, { with: 'a clever idea', how: 'melee', damageType: 'bludgeoning' });
  }
}

/** Finished: whether it worked (all of them, when several rolled for one thing), and what it did. */
function finish(game: Game, room: StoredRoom, a: Attempt, ok: boolean) {
  a.stage = 'done';
  a.ok = ok;
  a.at = Date.now();
  if (ok) takeEffect(game, room, a);
  const done = room.attempts!.filter((x) => x.stage === 'done');
  const old = new Set(done.slice(0, -KEPT).map((x) => x.id));
  room.attempts = room.attempts!.filter((x) => !old.has(x.id));
}

export const attemptRequests = {
  'try:ask': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requirePerson(me);
    const token = room.tokens[msg.tokenId];
    if (!token || (me.role === 'player' && token.ownerId !== me.id)) throw new GameError('You can only act with your own character.');
    const words = cleanText(msg.words, MAX_WORDS);
    if (!words) throw new GameError('Say what you want to try.');
    if (msg.targetId) requireSeen(ctx, room.tokens[msg.targetId]);
    // (a new idea takes the place of the one still waiting)
    room.attempts = (room.attempts ?? []).filter((a) => a.from === 'dm' || a.stage === 'done' || a.who[0].tokenId !== token.id);
    room.attempts.push({ id: crypto.randomUUID(), at: Date.now(), from: 'player', stage: 'asked', words, who: [{ tokenId: token.id }], ...(msg.targetId ? { targetId: msg.targetId } : {}) });
    return game.commit(room);
  },

  'try:cancel': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requirePerson(me);
    const a = find(room, msg.attemptId);
    if (me.role === 'player' && (a.from !== 'player' || a.stage !== 'asked' || room.tokens[a.who[0].tokenId]?.ownerId !== me.id)) throw new GameError('Only the DM can do that.');
    room.attempts = room.attempts!.filter((x) => x !== a);
    return game.commit(room);
  },

  'try:decide': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const a = find(room, msg.attemptId);
    if (a.stage !== 'asked') throw new GameError('That has already been answered.');
    if (msg.answer === 'no') {
      a.no = true;
      finish(game, room, a, false);
      return game.commit(room);
    }
    if (msg.answer === 'roll' && !isCheck(msg.check)) throw new GameError('Choose what they roll.');
    if (msg.answer === 'roll' && !room.tokens[a.who[0].tokenId]) throw new GameError('Token not found.');
    const effect = cleanEffect(room, msg.effect);
    if (effect) a.effect = effect;
    // On its own turn in a fight it takes the Action, unless the DM says it's free.
    const combat = room.combat;
    if (combat && isTurnOf(combat, a.who[0].tokenId) && !msg.free) markUsed(combat, a.who[0].tokenId, { action: true });
    if (msg.answer === 'yes') {
      finish(game, room, a, true);
      return game.commit(room);
    }
    a.check = msg.check;
    a.dc = msg.dc ? Math.round(num(msg.dc, 1, 40)) : null;
    if (msg.showDc && a.dc) a.showDc = true;
    a.who = a.who.map((w) => ({ ...w, bonus: bonusOf(room, room.tokens[w.tokenId], msg.check!) }));
    a.stage = 'roll';
    return game.commit(room);
  },

  'try:request': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    if (!isCheck(msg.check)) throw new GameError('Choose what they roll.');
    const who = [...new Set(Array.isArray(msg.tokenIds) ? msg.tokenIds : [])].slice(0, 12).filter((id) => room.tokens[id]);
    if (!who.length) throw new GameError('Choose who rolls.');
    const dc = msg.dc ? Math.round(num(msg.dc, 1, 40)) : null;
    if (msg.secret) {
      // Rolled here, for the DM's eyes only: nothing of it is kept or sent to anyone else.
      const results = who.map((id) => {
        const r = addUp(room, room.tokens[id], msg.check, [randomInt(20), randomInt(20)]);
        return { tokenId: id, total: r.total, ...enough(r, dc) };
      });
      return { results } satisfies Requests['try:request']['result'];
    }
    (room.attempts ??= []).push({
      id: crypto.randomUUID(), at: Date.now(), from: 'dm', stage: 'roll', words: cleanText(msg.words, MAX_WORDS), check: msg.check, dc,
      ...(msg.showDc && dc ? { showDc: true } : {}), who: who.map((tokenId) => ({ tokenId, bonus: bonusOf(room, room.tokens[tokenId], msg.check) })),
    });
    await game.commit(room);
    return { results: [] } satisfies Requests['try:request']['result'];
  },

  'try:roll': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requirePerson(me);
    const a = find(room, msg.attemptId);
    const mine = a.who.find((w) => w.tokenId === msg.tokenId);
    const token = room.tokens[msg.tokenId];
    if (!mine || !token || a.stage !== 'roll' || !a.check) throw new GameError('There is nothing to roll here.');
    // (the DM may roll for someone whose phone isn't there)
    if (me.role === 'player' && token.ownerId !== me.id) throw new GameError('You can only roll for your own character.');
    const key = `${a.id}/${token.id}`;
    if (mine.total !== undefined || rolling.has(key)) throw new GameError('You have already rolled.');
    rolling.add(key);
    const { count, auto, mode } = diceOf(room, token, a.check);
    const label = `${token.name}: ${checkLabel(a.check)}${mode && !auto ? (mode === 'adv' ? ' (advantage: roll two d20)' : ' (disadvantage: roll two d20)') : ''}`;
    // (a save that fails by itself needs no dice)
    const [dice] = auto ? [[randomInt(20), randomInt(20)]] : await game.askDice(room, rollerOf(room, token, me.id), label, [{ sides: 20, count }]).finally(() => rolling.delete(key));
    rolling.delete(key);
    if (!room.attempts?.includes(a) || room.tokens[token.id] !== token) throw new GameError('The DM took the question back.');
    const r = addUp(room, token, a.check, dice);
    Object.assign(mine, r, enough(r, a.dc));
    const rolled = d20Roll(me.id, token.name, `${token.name}: ${checkLabel(a.check)}`, r.d20, r.bonus, { target: token.name, result: 'info', damage: 0, note: r.auto ? 'fails automatically' : a.words || checkLabel(a.check) });
    if (count > 1 && !r.auto) rolled.groups = [{ ...rolled.groups[0], rolls: dice }];
    const roll = game.recordRoll(room, rolled, undefined, token);
    a.rollIds = [...(a.rollIds ?? []), roll.id];
    if (a.who.every((w) => w.total !== undefined || !room.tokens[w.tokenId])) finish(game, room, a, a.who.every((w) => w.ok !== false));
    return game.commit(room);
  },
} satisfies Handlers;

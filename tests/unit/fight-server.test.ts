import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Attempt, DiceRoll, ReactionCard, Token } from '../../shared/protocol.ts';
import { Game } from '../../worker/room/game.ts';
import { attacksRequests } from '../../worker/room/handlers/attacks.ts';
import { attemptRequests } from '../../worker/room/handlers/attempts.ts';
import { combatRequests } from '../../worker/room/handlers/combat.ts';
import { mapRequests } from '../../worker/room/handlers/map.ts';
import { sessionRequests } from '../../worker/room/handlers/session.ts';
import { togetherRequests } from '../../worker/room/handlers/together.ts';
import { forPlayers, fullState } from '../../worker/room/players.ts';
import { planUse } from '../../worker/room/rules.ts';
import type { Ctx, StoredRoom } from '../../worker/room/types.ts';
import { restoreUndo, undoEntry, undoSnapshot } from '../../worker/room/undo.ts';
import { applyWorld, emptyWorld, withDefaults } from '../../worker/room/world.ts';

// The fight's rules on the server, with stand-ins for the devices and the storage: Opportunity
// Attacks, Reactions that wait, groups, rolls the DM asks for, and what players get to know.

(globalThis as { WebSocket?: unknown }).WebSocket ??= { OPEN: 1 };
const wait = (ms = 5) => new Promise((r) => setTimeout(r, ms));
type Got = { type: string; [k: string]: any }; // eslint-disable-line @typescript-eslint/no-explicit-any

function setup(tokens: Token[], order: string[] = tokens.map((t) => t.id)) {
  const member = (id: string, role: string) => ({ id, role, name: id, seat: null, color: '' });
  const room = withDefaults({ ...emptyWorld(), code: 'X', tableId: 'tv', createdAt: 0, phase: 'playing', members: { dm: member('dm', 'dm'), ana: member('ana', 'player'), tv: member('tv', 'table') } } as never) as StoredRoom;
  room.settings.fog = false;
  Object.assign(room.places[room.placeId], { walls: [], features: [], traps: [], entrances: [], doors: {} });
  room.tokens = Object.fromEntries(tokens.map((t) => [t.id, t]));
  room.combat = { round: 1, turn: 0, order: order.map((tokenId) => ({ tokenId, init: 10 })), moved: {}, used: {} };
  let puts = 0;
  const device = (id: string) => {
    let att: unknown = { memberId: id };
    return { got: [] as Got[], readyState: 1, send(m: string) { this.got.push(JSON.parse(m)); }, deserializeAttachment: () => att, serializeAttachment: (a: unknown) => (att = a) };
  };
  const dev: Record<string, ReturnType<typeof device>> = { dm: device('dm'), ana: device('ana'), tv: device('tv') };
  const game = new Game({ getWebSockets: (id?: string) => (id ? [dev[id]].filter(Boolean) : Object.values(dev)), storage: { put: async () => void puts++, delete: async () => {}, setAlarm: async () => {}, list: async () => new Map(), get: async () => undefined } } as never, {} as never);
  game.room = room;
  const as = (who: string) => ({ game, room, me: room.members[who], memberId: who, ws: dev[who] }) as unknown as Ctx;
  const got = (who: string, type: string) => dev[who].got.filter((m) => m.type === type);
  const seen = new Set<string>();
  /** Answers every question that comes in while `p` runs; what was asked. */
  const answering = async (p: Promise<unknown>, choice = 'yes', attack: unknown = hit) => {
    let done = false;
    let error: string | null = null;
    p.then(() => (done = true), (e: Error) => ((done = true), (error = e.message)));
    const asked: string[] = [];
    for (let i = 0; i < 60 && !done; i++) {
      await wait();
      for (const who of ['dm', 'ana']) {
        for (const a of got(who, 'dice:ask')) {
          if (seen.has(a.askId) || !a.reaction) continue;
          seen.add(a.askId);
          asked.push(a.reaction.tokenId);
          await sessionRequests['dice:answer'](as(who), { askId: a.askId, choice, attack } as never);
        }
      }
    }
    return { asked, error, done };
  };
  return { room, game, dev, as, got, answering, puts: () => puts };
}
const hp = (n: number) => ({ hp: { current: n, max: n, temp: 0 }, ac: 1, monster: 'goblin-warrior' });
const tok = (id: string, x: number, y: number, o: Partial<Token> = {}): Token => ({ id, name: id, label: id, x, y, kind: 'monster', color: '#555', ownerId: null, speedFt: 30, conditions: [], stats: hp(7), ...o }) as Token;
const ana = (x: number, y: number, o: Partial<Token> = {}) => tok('ana', x, y, { kind: 'player', ownerId: 'ana', stats: hp(500) as Token['stats'], ...o });
const hit = { label: 'Scimitar', toHit: 40, damage: [{ count: 1, sides: 6 }], damageBonus: 0, damageType: 'slashing', melee: true };
const move = (as: Ctx, x: number, y: number) => mapRequests['token:move'](as, { tokenId: 'ana', x, y } as never);

test('an Opportunity Attack is judged from where the creature still stood in reach, and never stops the move by failing', async () => {
  const t = setup([ana(10.5, 5.5, { speedFt: 90 }), tok('g1', 13.5, 9.5)]);
  Object.assign(t.room.places[t.room.placeId], { kind: 'house', walls: [[12, 0, 12, 10]] });
  // Round the end of the wall, past the goblin behind it: out of its sight from where she started.
  const r = await t.answering(move(t.as('ana'), 16.5, 12.5));
  assert.equal(r.error, null);
  assert.deepEqual(r.asked, ['g1']);
  assert.deepEqual([t.room.tokens.ana.x, t.room.tokens.ana.y], [16.5, 12.5]);
  // (hit or not: a natural 1 always misses)
  assert.ok(t.got('ana', 'strikes').some((m) => m.strikes.some((s: Got) => s.by === 'g1' && s.to === 'ana')), 'the goblin struck');
  assert.equal(t.room.combat!.used.g1.reaction, true);
});

test('no Opportunity Attack through a wall', async () => {
  const t = setup([ana(11.5, 5.5), tok('g1', 12.5, 5.5)]);
  Object.assign(t.room.places[t.room.placeId], { kind: 'house', walls: [[12, 0, 12, 10]] });
  const r = await t.answering(move(t.as('ana'), 8.5, 5.5));
  assert.deepEqual([r.asked, r.error, t.room.tokens.ana.x], [[], null, 8.5]);
});

test('an Opportunity Attack that pushes ends the move where it was pushed, and only what was walked is used', async () => {
  const t = setup([ana(10.5, 10.5), tok('g1', 10.5, 9.5)]);
  const going = move(t.as('ana'), 10.5, 14.5);
  await wait();
  const [ask] = t.got('dm', 'dice:ask');
  t.room.tokens.ana.x = 11.5; // (what a push does while the strike is made)
  await sessionRequests['dice:answer'](t.as('dm'), { askId: ask.askId, choice: 'no' } as never);
  await going;
  assert.deepEqual([t.room.tokens.ana.x, t.room.tokens.ana.y], [11.5, 10.5]);
  assert.equal(t.room.combat!.moved.ana, 0);
});

test('in a group every one of them attacks with its Action, not its Reaction', () => {
  const t = setup([tok('g1', 9.5, 10.5), tok('g2', 11.5, 10.5), ana(10.5, 10.5)]);
  t.room.combat!.together = ['g1', 'g2'];
  planUse(t.room, t.room.members.dm, t.room.tokens.g2, { bonusAction: false })();
  assert.deepEqual([t.room.combat!.used.g2.action, t.room.combat!.used.g2.reaction], [true, undefined]);
});

const strike = (t: ReturnType<typeof setup>, who: string, attackerId: string, more = {}) => attacksRequests['combat:attack'](t.as(who), { attackerId, targetId: 'ana', ...hit, ...more } as never);

test('a monster has its attacks and no more, until the DM says so', async () => {
  const boss = { ...hp(20), monster: 'goblin-boss' };
  const t = setup([tok('g1', 9.5, 10.5), tok('boss', 11.5, 10.5, { stats: boss as Token['stats'] }), ana(10.5, 10.5)]);
  await strike(t, 'dm', 'g1');
  await assert.rejects(strike(t, 'dm', 'g1'), /g1: Attacked this turn/);
  await strike(t, 'dm', 'g1', { anyway: true });
  // On somebody else's turn it takes the Reaction, once.
  await strike(t, 'dm', 'boss');
  await assert.rejects(strike(t, 'dm', 'boss'), /Reaction used/);
  // Its own turn: the two of its Multiattack.
  t.room.combat!.turn = 1;
  await strike(t, 'dm', 'boss');
  await strike(t, 'dm', 'boss');
  await assert.rejects(strike(t, 'dm', 'boss'), /Attacked this turn/);
  // Outside a fight nothing is counted.
  t.room.combat = null;
  for (let i = 0; i < 3; i++) await strike(t, 'dm', 'g1');
});

test("a player's summoned creature is held to its attacks too, and a player can't go past it", async () => {
  const t = setup([tok('wolf', 9.5, 10.5, { ownerId: 'ana', summon: { by: 'ana', spell: 'Conjure' } }), ana(10.5, 10.5)]);
  await strike(t, 'ana', 'wolf');
  await assert.rejects(strike(t, 'ana', 'wolf', { anyway: true }), /Attacked this turn/);
});

test('a breath takes the Action, has to come back, and players hear nothing of it', async () => {
  const t = setup([tok('drake', 9.5, 10.5, { stats: { ...hp(100), monster: 'young-red-dragon' } as Token['stats'] }), ana(10.5, 10.5)]);
  const breathe = (more = {}) => attacksRequests['combat:save'](t.as('dm'), { attackerId: 'drake', targetIds: ['ana'], label: 'Fire Breath', ability: 'dex', dc: 17, damage: [{ count: 1, sides: 6 }], damageBonus: 0, damageType: 'fire', half: true, ...more } as never);
  await breathe();
  assert.equal(t.room.combat!.used.drake.action, true);
  assert.deepEqual(t.room.tokens.drake.spent, ['Fire Breath']);
  assert.equal(forPlayers(fullState(t.room), t.room, null).tokens.find((x) => x.id === 'drake')!.spent, undefined);
  t.room.combat!.used = {};
  await assert.rejects(breathe(), /Not back yet/);
  await breathe({ anyway: true });
  await combatRequests['combat:end'](t.as('dm'), {} as never);
  assert.equal(t.room.tokens.drake.spent, undefined);
});

test('a Legendary Action comes after another turn, three a round, and leaves the Reaction alone', async () => {
  const t = setup([ana(10.5, 10.5), tok('drake', 9.5, 10.5, { stats: { ...hp(100), monster: 'adult-red-dragon' } as Token['stats'] })]);
  for (let i = 0; i < 3; i++) await strike(t, 'dm', 'drake', { legendary: true });
  await assert.rejects(strike(t, 'dm', 'drake', { legendary: true }), /No Legendary Actions left/);
  assert.equal(t.room.combat!.used.drake?.reaction, undefined);
});

test('a group moves and attacks with one save, and one picture after the moves and one at the end', async () => {
  const t = setup([tok('g1', 9.5, 10.5), tok('g2', 11.5, 14.5), tok('g3', 10.5, 9.5), ana(10.5, 10.5)]);
  t.room.combat!.together = ['g1', 'g2', 'g3'];
  const r = (await togetherRequests['combat:together'](t.as('dm'), { id: 1, type: 'combat:together', rows: [
    { attackerId: 'g1', targetId: 'ana', attacks: [hit, hit] }, { attackerId: 'g2', targetId: 'ana', moveTo: { x: 11.5, y: 11.5 }, attacks: [hit] }, { attackerId: 'g3', targetId: 'ana', attacks: [hit] },
  ] } as never)) as { rows: { hits: unknown[] }[] };
  // (a goblin has one attack: a second one asked for is not made)
  assert.deepEqual(r.rows.map((x) => x.hits.length), [1, 1, 1]);
  assert.equal(t.puts(), 1);
  assert.equal(t.got('ana', 'room:state').length, 2);
  assert.equal(t.got('ana', 'strikes').at(-1)!.ended, t.got('ana', 'strikes')[0].strikes[0].together);
});

const card: ReactionCard = { kind: 'shield', tokenId: 'ana', title: 'Cast Shield?', text: [], cost: '', yes: '', no: '' };

test('back after losing the connection: the question again, and word when one is over', async () => {
  const t = setup([ana(10.5, 10.5), tok('g1', 9.5, 10.5)]);
  void t.game.askReaction(t.room, t.room.tokens.ana, card);
  t.dev.ana.got.length = t.dev.tv.got.length = 0;
  await sessionRequests.rejoin(t.as('ana'), {} as never);
  await sessionRequests.rejoin(t.as('tv'), {} as never);
  assert.equal(t.got('ana', 'dice:ask').length, 1);
  assert.equal(t.got('tv', 'dice:wait').length, 1);
  await sessionRequests['dice:answer'](t.as('ana'), { askId: 'long gone', choice: 'yes' } as never);
  await sessionRequests['reaction:skip'](t.as('dm'), { askId: 'long gone' } as never);
  assert.equal(t.got('ana', 'dice:done')[0].askId, 'long gone');
  assert.equal(t.got('dm', 'dice:done')[0].askId, 'long gone');
  t.game.skipAsk(t.got('ana', 'dice:ask')[0].askId);
});

test('a question ends soon when nobody who could answer is there any more', async () => {
  const t = setup([ana(10.5, 10.5), tok('g1', 9.5, 10.5)]);
  const answer = t.game.askReaction(t.room, t.room.tokens.ana, card);
  t.dev.ana.readyState = 3;
  t.game.checkAsks(undefined, 10);
  await wait();
  t.dev.ana.readyState = 1; // (back in time)
  await wait(20);
  assert.equal(t.game.held(), true);
  t.dev.ana.readyState = 3;
  t.game.checkAsks(undefined, 10);
  assert.equal(await answer, null);
});

test('real dice: the fight waits until an Opportunity Attack is rolled, and the DM can go on', async () => {
  const t = setup([ana(10.5, 10.5), tok('g1', 10.5, 9.5)], ['g1', 'ana']);
  t.room.members.ana.physicalDice = true;
  const going = mapRequests['token:move'](t.as('dm'), { tokenId: 'g1', x: 10.5, y: 5.5 } as never);
  await wait();
  await sessionRequests['dice:answer'](t.as('ana'), { askId: t.got('ana', 'dice:ask')[0].askId, choice: 'yes', attack: hit } as never);
  await wait();
  assert.equal(t.game.held(), true);
  for (let i = 0; i < 2; i++) {
    const asks = t.got('dm', 'dice:wait');
    await sessionRequests['reaction:skip'](t.as('dm'), { askId: asks[asks.length - 1].askId } as never);
    await wait();
  }
  await going;
  assert.equal(t.game.held(), false);
});

test('the Main Screen never says which monster the fight waits for; nobody is asked about one they cannot see', async () => {
  const t = setup([ana(10.5, 10.5), tok('Assassin', 11.5, 10.5)]);
  t.game.partySight = () => ({ sees: () => false }) as never;
  const r = t.answering(move(t.as('ana'), 6.5, 10.5));
  await r;
  assert.ok(t.got('dm', 'dice:ask').length);
  assert.doesNotMatch(JSON.stringify(t.dev.tv.got.filter((m) => m.type === 'dice:wait')), /Assassin|Opportunity/);
  // The other way round: the unseen one slips away from Ana.
  t.room.combat!.turn = 1;
  t.room.combat!.used = {};
  Object.assign(t.room.tokens.ana, { x: 10.5, y: 10.5 });
  t.dev.ana.got.length = 0;
  await mapRequests['token:move'](t.as('dm'), { tokenId: 'Assassin', x: 16.5, y: 10.5 } as never);
  assert.equal(t.got('ana', 'dice:ask').length, 0);
});

test('Magic Missile does nothing to someone whose Shield is still up', async () => {
  const t = setup([tok('g1', 9.5, 10.5), ana(10.5, 10.5, { shielded: true })]);
  await attacksRequests['spell:missile'](t.as('dm'), { casterId: 'g1', cast: { spell: 'magic-missile', slotLevel: 1 }, targetIds: ['ana'] } as never);
  assert.equal(t.room.tokens.ana.stats!.hp!.current, 500);
});

test('a creature that went down or lost its Reaction while deciding does not strike', async () => {
  const t = setup([ana(10.5, 10.5), tok('g1', 10.5, 9.5)]);
  const going = move(t.as('ana'), 10.5, 14.5);
  await wait();
  t.room.combat!.used.g1 = { reaction: true };
  await sessionRequests['dice:answer'](t.as('dm'), { askId: t.got('dm', 'dice:ask')[0].askId, choice: 'yes', attack: hit } as never);
  await going;
  assert.equal(t.room.tokens.ana.stats!.hp!.current, 500);
  assert.equal(t.room.tokens.ana.y, 14.5);
});

test('a save the DM asks for: failed by itself while Stunned, two dice while Restrained', async () => {
  const t = setup([ana(10.5, 10.5, { conditions: ['stunned'] })]);
  const ask = async () => {
    t.room.attempts = [];
    await attemptRequests['try:request'](t.as('dm'), { tokenIds: ['ana'], check: 'save-dex', dc: 1 } as never);
    await attemptRequests['try:roll'](t.as('ana'), { attemptId: t.room.attempts![0].id, tokenId: 'ana' } as never);
    return t.room.attempts![0].who[0];
  };
  const failed = await ask();
  assert.deepEqual([failed.ok, failed.auto], [false, true]);
  const secret = (await attemptRequests['try:request'](t.as('dm'), { tokenIds: ['ana'], check: 'save-dex', dc: 1, secret: true } as never)) as { results: { ok?: boolean }[] };
  assert.equal(secret.results[0].ok, false);
  t.room.tokens.ana.conditions = ['restrained'];
  await ask();
  assert.equal(t.room.rolls[0].groups[0].rolls.length, 2);
});

test('an idea is undone with its answer, and gone with another campaign', () => {
  const t = setup([ana(10.5, 10.5)]);
  const idea: Attempt = { id: 'a', at: 0, from: 'player', stage: 'asked', words: 'secret plan', who: [{ tokenId: 'ana' }] };
  t.room.attempts = [idea];
  const before = undoSnapshot(t.room, { type: 'try:decide', attemptId: 'a', answer: 'no' } as never);
  Object.assign(t.room.attempts[0], { stage: 'done', no: true });
  restoreUndo(t.room, undoEntry(t.room, before)!);
  assert.equal(t.room.attempts![0].stage, 'asked');
  t.room.restAsks = [{ characterId: 'x' } as never];
  applyWorld(t.room, emptyWorld());
  assert.deepEqual([t.room.attempts ?? [], t.room.restAsks ?? []], [[], []]);
});

test('players learn nothing of a creature they cannot see: what happened to it, its Initiative, its rolls', () => {
  const t = setup([ana(10.5, 10.5), tok('Assassin', 11.5, 10.5, { hidden: true }), tok('g1', 9.5, 10.5)]);
  t.room.attempts = [{ id: 'a', at: 0, from: 'player', stage: 'done', ok: true, words: 'kick', targetId: 'Assassin', effect: { kind: 'prone', targetId: 'Assassin' }, happened: 'Assassin is Prone', who: [{ tokenId: 'ana' }] }];
  const roll = (id: string, by: string, target?: string) => ({ id, byId: 'dm', byName: by, label: `${by}: Initiative`, groups: [], modifier: 0, total: 12, at: 0, ...(target ? { outcomes: [{ target, targetId: target, result: 'hit' as const, damage: 3 }] } : {}) });
  t.game.recordRoll(t.room, roll('r1', 'Assassin'), undefined, t.room.tokens.Assassin);
  t.game.recordRoll(t.room, roll('r2', 'Assassin', 'ana'), undefined, t.room.tokens.Assassin);
  t.game.recordRoll(t.room, roll('r3', 'ana', 'Assassin'), undefined, t.room.tokens.ana);
  t.game.recordRoll(t.room, roll('r4', 'g1', 'ana'), undefined, t.room.tokens.g1);
  // (seen later on, or gone: what was rolled out of sight stays unknown)
  delete t.room.tokens.Assassin.hidden;
  const state = forPlayers(fullState(t.room, []), t.room, null);
  for (const said of [JSON.stringify(state.rolls), JSON.stringify(t.got('ana', 'dice')), JSON.stringify(t.got('tv', 'dice'))]) {
    assert.doesNotMatch(said, /Assassin/);
    assert.match(said, /g1/);
  }
  assert.equal(state.rolls.find((r) => r.id === 'r2')?.outcomes?.[0].damage, 3, 'Ana still sees what hit her');
  t.room.tokens.Assassin.hidden = true;
  assert.doesNotMatch(JSON.stringify(forPlayers(fullState(t.room, []), t.room, null).attempts), /Assassin/);
  assert.match(JSON.stringify(t.got('dm', 'dice')), /Assassin/);
});

test('a shot beyond normal range has Disadvantage, and says why', async () => {
  const t = setup([tok('g1', 10.5, 10.5), ana(30.5, 10.5)]);
  const shot = { ...hit, label: 'Shortbow', melee: false, rangeFt: 80, longFt: 320, attackerId: 'g1', targetId: 'ana' };
  const { roll } = (await attacksRequests['combat:attack'](t.as('dm'), shot as never)) as { roll: { groups: { rolls: number[] }[]; outcomes: { note?: string }[] } };
  assert.equal(roll.groups[0].rolls.length, 2);
  assert.match(roll.outcomes[0].note!, /long range/);
  t.room.tokens.ana.x = 20.5;
  t.room.combat!.used = {};
  const near = (await attacksRequests['combat:attack'](t.as('dm'), shot as never)) as typeof roll extends never ? never : { roll: { groups: { rolls: number[] }[] } };
  assert.equal(near.roll.groups[0].rolls.length, 1);
});

test('a turn both the player and the DM end is ended once: nobody after it is skipped', async () => {
  const t = setup([ana(5.5, 5.5), tok('g1', 13.5, 9.5), tok('b1', 20.5, 9.5, { stats: { ...hp(7), monster: 'bugbear' } as never })]);
  const now = () => t.room.combat!.order[t.room.combat!.turn].tokenId;
  await combatRequests['combat:next'](t.as('ana'), { of: 'ana' } as never);
  assert.equal(now(), 'g1');
  // (the DM pressed at the same moment, on a screen that still showed Ana's turn; and Ana twice)
  await combatRequests['combat:next'](t.as('dm'), { of: 'ana' } as never);
  await combatRequests['combat:next'](t.as('ana'), { of: 'ana' } as never);
  assert.equal(now(), 'g1');
  await combatRequests['combat:next'](t.as('dm'), { of: 'g1' } as never);
  assert.equal(now(), 'b1');
  // Someone else's turn is still not a player's to end.
  await assert.rejects(async () => combatRequests['combat:next'](t.as('ana'), { of: 'b1' } as never), /not your turn/);
});

test('Bane: who resists is told apart, and a quiet spell on itself stays with the DM', async () => {
  const t = setup([ana(10.5, 10.5), tok('g1', 11.5, 10.5), tok('g2', 12.5, 10.5)]);
  const cast = (casterId: string, spell: string, targetIds: string[]) => attacksRequests['spell:effect'](t.as('dm'), { casterId, spell, targetIds, slotLevel: 1 } as never);
  t.room.tokens.ana.stats!.saves = { cha: 99 } as never;
  await cast('g1', 'bane', ['ana', 'g2']);
  const [m] = t.got('ana', 'strikes');
  const outcomes = t.got('ana', 'dice')[0].roll.outcomes as { targetId: string; result: string }[];
  // The picture says the same as the card.
  for (const o of outcomes) assert.equal(m.strikes.find((s: { to: string }) => s.to === o.targetId).result === 'saved', o.result === 'saved', o.targetId);
  // On itself: neither the picture nor the card reaches the players, the DM gets both.
  const before = [t.got('ana', 'strikes').length, t.got('tv', 'dice').length];
  await cast('g1', 'shield-of-faith', ['g1']);
  assert.deepEqual([t.got('ana', 'strikes').length, t.got('tv', 'dice').length], before);
  assert.equal(t.got('dm', 'strikes').length, 2);
  assert.equal(forPlayers(fullState(t.room, []), t.room, null).rolls!.length, 1);
});

test('a hit sends its damage dice to be thrown, a miss none, and nothing from someone unseen', async () => {
  const t = setup([ana(5.5, 5.5), tok('g1', 6.5, 5.5)]);
  const dice = () => t.got('tv', 'dice').at(-1)!.roll.damageDice;
  // (a natural 1 misses whatever the bonus: again until it hits)
  let roll;
  do ({ roll } = (await strike(t, 'dm', 'g1', { anyway: true })) as never as { roll: DiceRoll });
  while (roll.outcomes![0].result === 'miss');
  assert.deepEqual(dice().map((g: Got) => [g.sides, g.rolls.length]), [[6, roll.outcomes![0].result === 'crit' ? 2 : 1]]);
  t.room.tokens.ana.stats!.ac = 40;
  do ({ roll } = (await strike(t, 'dm', 'g1', { anyway: true, toHit: 0 })) as never as { roll: DiceRoll });
  while (roll.outcomes![0].result !== 'miss'); // (a natural 20 hits whatever the AC)
  assert.equal(dice(), undefined);
  t.room.tokens.ana.stats!.ac = 1;
  t.room.tokens.g1.hidden = true;
  await strike(t, 'dm', 'g1', { anyway: true });
  assert.equal(dice(), undefined);
});

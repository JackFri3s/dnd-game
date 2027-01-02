import { SCHOOL_CLASSES, schoolAt } from '../../../shared/schools.ts';
import { turnTo } from '../turning.ts';
import { playersSee } from '../players.ts';
import srd from '../../../client/src/rules/srd-2024.json' with { type: 'json' };
import { SPELL_EFFECTS } from '../../../shared/effects.ts';
import { levelForXp } from '../../../shared/encounters.ts';
import { dist, inRange } from '../../../shared/geometry.ts';
import { DAMAGE_TYPES, checkHomebrew } from '../../../shared/homebrew.ts';
import { MAX_ATTUNED, magicOf, withMagic } from '../../../shared/magic.ts';
import type { Character, DiceRoll, Requests } from '../../../shared/protocol.ts';
import { makeRng } from '../../../shared/random.ts';
import { type CharacterItem, type RulesItem } from '../../../shared/rules.ts';
import { levelUpProblem } from '../../../shared/rest.ts';
import { boughtItems, bundleOf, haggleResult, isOpen, sellPrice, shopAt, stockFor, withDeal } from '../../../shared/shops.ts';
import { type Loot, addItems, canReach, coinsText, containersOf, lootText, rollCarried, rollLoot, roundGp } from '../../../shared/treasure.ts';
import { cleanItem, num, requireCampaign, requireDmOrOwner, requirePerson, requireRole, sanitizeCharacter, sanitizeHomebrew } from '../clean.ts';
import { addCondition, checkBonus, deleteToken, hasCondition, heal, hpOf, isTurnOf, markUsed, planUse, reweigh, shopMoods } from '../rules.ts';
import { claimProblem, sameName } from '../../../shared/party.ts';
import { ownCharacter, partyCharacterIds, partyLevel, syncCharacterToken, takeToken } from '../tokens.ts';
import { type Ctx, GameError, type Handlers, type Msg } from '../types.ts';
import { addLog } from '../world.ts';
import { d20Roll } from '../dice.ts';

/** The rules' items with their prices and weights (for shops, selling and carrying). */
const ITEMS: RulesItem[] = withMagic((srd as unknown as { items: RulesItem[] }).items);

/** Moves `qty` of item `at` from one list to another (stacking); returns what moved. */
function moveItem(from: CharacterItem[], at: number | undefined, qty: number | undefined, to: CharacterItem[], newFirst = false): CharacterItem | null {
  if (at === undefined) return null;
  const item = from[Math.floor(Number(at))];
  if (!item) throw new GameError('Item not found.');
  const n = Math.min(item.qty, Math.max(1, Math.floor(Number(qty) || 1)));
  const moved: CharacterItem = { ...item, qty: n };
  delete moved.equipped;
  delete moved.attuned;
  item.qty -= n;
  if (item.qty <= 0) from.splice(from.indexOf(item), 1);
  addItems(to, [moved], newFirst);
  return moved;
}

async function trade(ctx: Ctx, msg: Msg<'shop:buy' | 'shop:sell' | 'shop:haggle'>) {
  const { game, room, me } = ctx;
  const { token, c } = ownCharacter(room, me, msg.tokenId);
  const place = room.places[room.placeId];
  const shop = shopAt(place, token);
  if (!shop) throw new GameError('Go into a shop first.');
  if (!isOpen(shop.kind, room.settings.time)) throw new GameError(`${shop.name} is closed for the night.`);
  // The shopkeeper, if one stands there, turns to the customer (and they to the shopkeeper).
  const sight = game.partySight(room);
  const keeper = Object.values(room.tokens).filter((t) => t.kind === 'npc' && !t.summon && !t.left && dist(t, token) < 5 && playersSee(sight, t)).sort((a, b) => dist(a, token) - dist(b, token))[0];
  if (keeper) {
    turnTo(sight, keeper, token);
    turnTo(sight, token, keeper);
  }
  const here = { deals: { ...(place.shops?.[shop.key]?.deals ?? {}) }, sold: { ...(place.shops?.[shop.key]?.sold ?? {}) } };
  const deal = (here.deals[c.id] ?? 0) + (shopMoods(room)[shop.key]?.[c.id] ?? 0);
  const save = () => {
    place.shops = { ...(place.shops ?? {}), [shop.key]: here };
    game.touchPlace(room, place.id, false);
  };
  if (msg.type === 'shop:buy') {
    const line = stockFor(shop.kind, ITEMS, partyLevel(room), here.sold).find((l) => l.index === msg.index);
    if (!line) throw new GameError('They don’t sell that here.');
    const qty = Math.min(100, Math.max(1, Math.floor(Number(msg.qty) || 1)));
    if (line.left !== null && qty > line.left) throw new GameError(line.left ? `They only have ${line.left} left.` : 'They’ve sold out.');
    const paid = roundGp(withDeal(line.price, deal) * qty);
    if (c.gold + 1e-9 < paid) throw new GameError(`That costs ${coinsText(paid)}, and ${c.name} has ${coinsText(c.gold)}.`);
    c.gold = roundGp(c.gold - paid);
    // Bundles come as single pieces (40 arrows for 2 × Arrows) and packs unpacked.
    addItems(c.items, boughtItems(ITEMS.find((i) => i.index === line.index)!, qty));
    if (line.left !== null) here.sold[line.index] = (here.sold[line.index] ?? 0) + qty;
    reweigh(c);
    save();
    const what = line.bundle > 1 ? `${qty * line.bundle} ${line.name}` : `${qty > 1 ? `${qty} × ` : ''}${line.name}`;
    game.notifyRole(room, 'dm', `${c.name} bought ${what} at ${shop.name} for ${coinsText(paid)}.`);
    await game.commit(room);
    return { paid } satisfies Requests['shop:buy']['result'];
  }
  if (msg.type === 'shop:sell') {
    const item = c.items[Math.floor(Number(msg.item))];
    if (!item) throw new GameError('Item not found.');
    if (item.attuned) throw new GameError(`You’re attuned to the ${item.name}: end that first.`);
    if (item.equipped) throw new GameError(`Take off the ${item.name} first.`);
    // The price is for a whole bundle (20 arrows); `qty` counts bundles, and a last, smaller
    // bundle sells for its share.
    const each = sellPrice(item, ITEMS, deal);
    if (!each) throw new GameError(`Nobody here wants to buy the ${item.name}.`);
    const bundle = bundleOf(item, ITEMS);
    const qty = Math.min(item.qty, Math.max(1, Math.floor(Number(msg.qty) || 1)) * bundle);
    const got = roundGp((each * qty) / bundle);
    if (got <= 0) throw new GameError(`That's too little of the ${item.name} to be worth a copper.`);
    item.qty -= qty;
    if (item.qty <= 0) c.items.splice(c.items.indexOf(item), 1);
    c.gold = roundGp(c.gold + got);
    reweigh(c);
    save();
    game.notifyRole(room, 'dm', `${c.name} sold ${qty > 1 ? `${qty} × ` : ''}${item.name} at ${shop.name} for ${coinsText(got)}.`);
    await game.commit(room);
    return { got } satisfies Requests['shop:sell']['result'];
  }
  // Haggling: a Charisma (Persuasion) check, once per shop.
  if (here.deals[c.id] !== undefined) throw new GameError(`${c.name} has already haggled here.`);
  const bonus = checkBonus(room, token, 'persuasion', 'cha');
  const [[d20]] = await game.askDice(room, token.ownerId ?? me!.id, `${c.name}: haggle at ${shop.name} (Persuasion)`, [{ sides: 20, count: 1 }]);
  const total = d20 + bonus;
  const result = haggleResult(total);
  here.deals[c.id] = result.deal;
  save();
  const roll = game.recordRoll(room, d20Roll(me!.id, c.name, `${c.name}: haggle at ${shop.name} (Persuasion)`, d20, bonus, { target: shop.name, result: 'info', damage: 0, note: result.text }));
  await game.commit(room);
  return { roll } satisfies Requests['shop:haggle']['result'];
}

async function moveToFromParty(ctx: Ctx, msg: Msg<'party:put' | 'party:take'>) {
  const { game, room, me } = ctx;
  const c = room.characters[msg.characterId];
  if (!c) throw new GameError('Character not found.');
  requireDmOrOwner(me, c.ownerId, 'You can only do this with your own character.');
  const party = (room.party ??= { gold: 0, items: [] });
  const [from, to] = msg.type === 'party:put' ? [c, party] : [party, c];
  if (msg.gold) {
    const gold = roundGp(Math.min(from.gold, Math.max(0, Number(msg.gold) || 0)));
    if (gold <= 0) throw new GameError('There is no gold to move.');
    from.gold = roundGp(from.gold - gold);
    to.gold = roundGp(to.gold + gold);
  }
  moveItem(from.items, msg.item, msg.qty, to.items, true);
  reweigh(c);
  return game.commit(room);
}

/**
 * What a player can't change on their own sheet once the game is on: experience and the DM's
 * go-ahead for a level (they come from the DM), and Hit Dice (spent and got back through rests).
 * A new level needs the XP for it or the DM's say-so (milestone levelling).
 */
function keepServerNumbers(incoming: Character, existing: Character, playing: boolean) {
  if (existing.levelGranted) incoming.levelGranted = existing.levelGranted;
  else delete incoming.levelGranted;
  if (!playing) return;
  incoming.xp = existing.xp;
  incoming.hitDiceSpent = existing.hitDiceSpent;
  if (existing.hitDiceSpentBy) incoming.hitDiceSpentBy = existing.hitDiceSpentBy;
  else delete incoming.hitDiceSpentBy;
  const allowed = Math.max(existing.level, levelForXp(existing.xp), existing.levelGranted ?? 0);
  if (incoming.level > allowed) throw new GameError(levelUpProblem(existing, true) ?? 'You can’t level up yet.');
}

/** Characters, their things, the party's pot, experience, shops, loot and homebrew. */
export const charactersRequests = {
  'loot:search': async (ctx, msg) => {
    const { game, room, me } = ctx;
    // Searching a chest, a desk, a fallen foe…: an Intelligence (Investigation) check;
    // what's in plain sight is always found, a good search (15+) finds what's tucked away.
    const { token, c } = ownCharacter(room, me, msg.tokenId);
    if ((hpOf(room, token)?.current ?? 1) <= 0) throw new GameError(`${c.name} can't search right now.`);
    const place = room.places[room.placeId];
    const rng = makeRng((Math.random() * 2 ** 32) >>> 0);
    let loot: Loot;
    let what: string;
    if (msg.bodyId) {
      const body = room.tokens[msg.bodyId];
      if (!body || body.kind === 'player' || (body.hidden && me!.role !== 'dm')) throw new GameError('Not found.');
      if ((hpOf(room, body)?.current ?? 1) > 0) throw new GameError(`${body.name} isn't down.`);
      if (!inRange(token, body, 5)) throw new GameError(`Get next to ${body.name} first.`);
      if (body.looted) throw new GameError(`${body.name} has already been searched.`);
      body.looted = true;
      loot = rollCarried(rng, body.stats?.cr ?? 0.5, body.stats?.creature);
      what = body.name;
    } else {
      const box = containersOf(place).find((k) => k.key === msg.key);
      if (!box) throw new GameError('There is nothing to search there.');
      if (!canReach(box, token)) throw new GameError(`Get next to the ${box.name} first.`);
      const have = place.loot?.[box.key];
      if (have?.searchedBy) throw new GameError(`The ${box.name} has already been searched${have.searchedBy ? ` by ${have.searchedBy}` : ''}.`);
      loot = have ?? rollLoot(rng, box.kind, partyLevel(room));
      // Taken now, so two people can't empty it at once.
      place.loot = { ...(place.loot ?? {}), [box.key]: { gold: 0, items: [], searchedBy: c.name } };
      game.touchPlace(room, place.id, false);
      what = `the ${box.name}`;
    }
    const combat = room.combat;
    if (isTurnOf(combat, token.id)) markUsed(combat, token.id, { action: true });
    const bonus = checkBonus(room, token, 'investigation', 'int');
    const [[d20]] = await game.askDice(room, token.ownerId ?? me!.id, `${c.name}: search ${what} (Investigation)`, [{ sides: 20, count: 1 }]);
    const total = d20 + bonus;
    const found = { gold: loot.gold, items: loot.items.map((i) => ({ ...i })) };
    const tucked = loot.hidden && (loot.hidden.gold > 0 || loot.hidden.items.length) ? loot.hidden : null;
    if (tucked && total >= 15) {
      found.gold = roundGp(found.gold + tucked.gold);
      found.items.push(...tucked.items.map((i) => ({ ...i })));
    }
    c.gold = roundGp(c.gold + found.gold);
    addItems(c.items, found.items, true);
    reweigh(c);
    const roll = game.recordRoll(room, d20Roll(me!.id, c.name, `${c.name}: search ${what} (Investigation)`, d20, bonus, { target: what, result: 'info', damage: 0, note: `found ${lootText(found)}${tucked && total >= 15 ? ' (some of it well hidden)' : ''}` }));
    if (found.gold || found.items.length) addLog(room, `${c.name} found ${lootText(found)} (${what}).`);
    if (tucked && total < 15) game.notifyRole(room, 'dm', `${c.name} missed something hidden in ${what}: ${lootText(tucked)}.`);
    await game.commit(room);
    return { roll, found } satisfies Requests['loot:search']['result'];
  },

  'loot:set': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const place = room.places[room.placeId];
    if (!containersOf(place).some((k) => k.key === msg.key)) throw new GameError('There is nothing to fill there.');
    const loot = { ...(place.loot ?? {}) };
    if (msg.clear) delete loot[msg.key];
    else loot[msg.key] = { gold: Math.min(1_000_000, Math.max(0, roundGp(Number(msg.gold) || 0))), items: (Array.isArray(msg.items) ? msg.items : []).slice(0, 30).map(cleanItem).filter((i) => i.qty > 0), set: true };
    place.loot = loot;
    game.touchPlace(room, place.id, false);
    return game.commit(room);
  },

  'shop:buy': trade,

  'shop:sell': trade,

  'shop:haggle': trade,

  'party:put': moveToFromParty,

  'party:take': moveToFromParty,

  'party:add': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const party = (room.party ??= { gold: 0, items: [] });
    const gold = Math.min(1_000_000, Math.max(0, roundGp(Number(msg.gold) || 0)));
    const items = (Array.isArray(msg.items) ? msg.items : []).slice(0, 30).map(cleanItem).filter((i) => i.qty > 0);
    if (!gold && !items.length) throw new GameError('Nothing to add.');
    party.gold = roundGp(party.gold + gold);
    addItems(party.items, items, true);
    game.notify(room, `The party gets ${lootText({ gold, items })}.`);
    return game.commit(room);
  },

  'party:split': async (ctx) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const party = (room.party ??= { gold: 0, items: [] });
    const takers = partyCharacterIds(room, true);
    if (!takers.length || party.gold <= 0) throw new GameError('Nothing to share out.');
    const each = Math.floor((party.gold * 100) / takers.length) / 100;
    for (const id of takers) {
      room.characters[id].gold = roundGp(room.characters[id].gold + each);
      reweigh(room.characters[id]);
    }
    party.gold = roundGp(party.gold - each * takers.length);
    game.notify(room, `The party's gold is shared out: ${coinsText(each)} each.`);
    return game.commit(room);
  },

  'item:give': async (ctx, msg) => {
    const { game, room, me } = ctx;
    const from = room.characters[msg.fromId];
    const to = room.characters[msg.toId];
    if (!from || !to || from === to) throw new GameError('Character not found.');
    requireDmOrOwner(me, from.ownerId, 'You can only give your own things.');
    let what = '';
    if (msg.gold) {
      const gold = roundGp(Math.min(from.gold, Math.max(0, Number(msg.gold) || 0)));
      if (gold <= 0) throw new GameError('There is no gold to give.');
      from.gold = roundGp(from.gold - gold);
      to.gold = roundGp(to.gold + gold);
      what = coinsText(gold);
    }
    const moved = moveItem(from.items, msg.item, msg.qty, to.items);
    if (moved) what = [what, moved.qty > 1 ? `${moved.qty} × ${moved.name}` : moved.name].filter(Boolean).join(' and ');
    if (!what) throw new GameError('Nothing to give.');
    reweigh(from);
    reweigh(to);
    game.notify(room, `${from.name} gives ${to.name} ${what}.`);
    return game.commit(room);
  },

  'xp:award': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const amount = Math.min(1_000_000, Math.max(0, Math.floor(Number(msg.amount) || 0)));
    const ids = (Array.isArray(msg.characterIds) ? msg.characterIds : []).filter((id) => room.characters[id]);
    if (!ids.length) throw new GameError('Choose who gets the experience.');
    const ready: string[] = [];
    for (const id of ids) {
      const c = room.characters[id];
      c.xp = Math.min(10_000_000, c.xp + amount);
      if (levelForXp(c.xp) > c.level) ready.push(c.name);
    }
    room.xpPending = null;
    // "Ana", "Ana and Ben", "Ana, Ben and Cy": one name or several are whole sentences of their own (translations need both).
    const who = ready.length < 2 ? (ready[0] ?? '') : `${ready.slice(0, -1).join(', ')} and ${ready[ready.length - 1]}`;
    if (ready.length) addLog(room, `${who} reached a new level.`);
    const each = `${amount} XP each for ${ids.map((id) => room.characters[id].name).join(', ')}.`;
    game.notify(room, !ready.length ? each : ready.length === 1 ? `${each} ${who} can level up!` : `${each} ${who} can all level up!`);
    return game.commit(room);
  },

  'xp:dismiss': async (ctx) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    room.xpPending = null;
    return game.commit(room);
  },

  'character:save': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requirePerson(me);
    const incoming = sanitizeCharacter(msg.character);
    const existing = incoming.id ? room.characters[incoming.id] : undefined;
    if (me.role === 'player') {
      if (existing && existing.ownerId !== me.id) throw new GameError('You can only change your own character.');
      incoming.ownerId = me.id;
      if (existing) keepServerNumbers(incoming, existing, room.phase === 'playing');
    } else {
      // The DM keeps the current player, or makes an unplayed (pre-made) character.
      incoming.ownerId = existing ? existing.ownerId : null;
    }
    // What was fired in the last fight is counted here, not on anyone's screen.
    if (existing?.ammoUsed) incoming.ammoUsed = existing.ammoUsed;
    // At most three attuned items.
    let attuned = 0;
    for (const i of incoming.items) if (i.attuned && ++attuned > MAX_ATTUNED) delete i.attuned;
    if (!existing) incoming.id = `c${crypto.randomUUID().slice(0, 8)}`;
    incoming.updatedAt = Date.now();
    room.characters[incoming.id] = incoming;
    syncCharacterToken(room, incoming);
    await game.commit(room);
    return { id: incoming.id } satisfies Requests['character:save']['result'];
  },

  'character:delete': async (ctx, msg) => {
    const { game, room, me } = ctx;
    const c = room.characters[String(msg.characterId)];
    if (!c) throw new GameError('Character not found.');
    requireDmOrOwner(me, c.ownerId);
    delete room.characters[c.id];
    // A player token stands for a character: without it, it goes (others just forget it).
    for (const t of Object.values(room.tokens)) {
      if (t.characterId !== c.id) continue;
      if (t.kind === 'player') {
        deleteToken(room, t.id);
      } else delete t.characterId;
    }
    return game.commit(room);
  },

  'character:assign': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const c = room.characters[String(msg.characterId)];
    if (!c) throw new GameError('Character not found.');
    const target = msg.memberId ? room.members[msg.memberId] : null;
    if (msg.memberId && target?.role !== 'player') throw new GameError('Player not found.');
    // A player plays one character: hand any other one back.
    if (target) for (const other of Object.values(room.characters)) if (other.ownerId === target.id && other.id !== c.id) other.ownerId = null;
    // The same player back on another phone: the old one's place at the table is freed, and what it
    // still controlled (summoned creatures) comes along.
    const before = c.ownerId ? room.members[c.ownerId] : undefined;
    if (target && before?.role === 'player' && before.id !== target.id && sameName(before.name, target.name) && !game.isConnected(before.id)) {
      for (const t of Object.values(room.tokens)) if (t.ownerId === before.id && t.characterId !== c.id) Object.assign(t, { ownerId: target.id, color: target.color });
      delete room.members[before.id];
    }
    c.ownerId = target?.id ?? null;
    const token = Object.values(room.tokens).find((t) => t.characterId === c.id);
    // E.g. a player back on another phone: they get the character's own token back, no second one.
    if (token && target) takeToken(room, token, target);
    else if (token) token.ownerId = null;
    else if (target && room.phase === 'playing') syncCharacterToken(room, c);
    return game.commit(room);
  },

  'character:claim': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'player');
    const c = room.characters[String(msg.characterId)];
    if (!c) throw new GameError('Character not found.');
    const alreadyPlaying = Object.values(room.characters).some((x) => x.ownerId === me!.id);
    const problem = claimProblem(c, me!.id, !!c.ownerId && !!room.members[c.ownerId] && game.isConnected(c.ownerId), alreadyPlaying);
    if (problem) throw new GameError(problem);
    game.notifyRole(room, 'dm', `${me!.name} asks to play ${c.name}. If that's right, give it to them in the Characters list.`);
    return { claimed: false } satisfies Requests['character:claim']['result'];
  },

  'school:learn': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'player');
    if (room.phase !== 'playing' || room.combat) throw new GameError('Not now.');
    const mine = Object.values(room.characters).find((c) => c.ownerId === me!.id);
    // (a class is changed only by a newcomer, before their first fight)
    if (!me!.isNew) throw new GameError('You already have a class.');
    const token = Object.values(room.tokens).find((t) => t.ownerId === me!.id && t.kind === 'player' && !t.left);
    const school = token && schoolAt(room.places[room.placeId], token);
    const c = sanitizeCharacter(msg.character);
    if (!school || !SCHOOL_CLASSES[school].includes(c.classIndex)) throw new GameError('Walk up to the place that teaches it first.');
    // A fresh first-level character, whatever the screen sent.
    Object.assign(c, { id: `c${crypto.randomUUID().slice(0, 8)}`, ownerId: me!.id, level: 1, xp: 0, updatedAt: Date.now() });
    delete c.multiclass;
    delete c.levelGranted;
    if (mine) {
      delete room.characters[mine.id];
      delete token!.characterId;
    }
    room.characters[c.id] = c;
    syncCharacterToken(room, c);
    game.notifyRole(room, 'dm', `${me!.name} learned a class: ${c.name}.`);
    return game.commit(room);
  },

  'character:retire': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requirePerson(me);
    const c = room.characters[String(msg.characterId)];
    if (!c) throw new GameError('Character not found.');
    if (me.role === 'player' && c.ownerId !== me.id) throw new GameError('You can only retire your own character.');
    // The character (and its body on the map) stays, for the DM; the player can make another.
    c.ownerId = null;
    for (const t of Object.values(room.tokens)) if (t.characterId === c.id) t.ownerId = null;
    game.notify(room, `${c.name} leaves the party.`);
    return game.commit(room);
  },

  'item:use': async (ctx, msg) => {
    const { game, room, me } = ctx;
    // Potions: drink one, or give it to someone within 5 ft (a Bonus Action in a fight).
    requirePerson(me);
    const token = room.tokens[msg.tokenId];
    const c = token?.characterId ? room.characters[token.characterId] : undefined;
    if (!token || !c) throw new GameError('Only characters carry items.');
    if (me.role === 'player' && token.ownerId !== me.id) throw new GameError('You can only use your own things.');
    const at = Math.round(num(msg.item, 0, 199));
    const item = c.items[at];
    const p = magicOf(item?.index)?.potion;
    if (!item || item.qty < 1 || !p) throw new GameError('That isn\'t a potion.');
    const target = msg.targetId ? room.tokens[msg.targetId] : token;
    if (!target) throw new GameError('Token not found.');
    if (target.id !== token.id && !inRange(token, target, 5)) throw new GameError(`${target.name} is too far away: get within 5 feet to give it.`);
    // In a fight it takes your Bonus Action, on your own turn (2024 rules).
    const markBonus = planUse(room, me, token, { takes: 'bonus' });
    const notes: string[] = [];
    let total = 0;
    let modifier = 0;
    let healed: number | undefined;
    const groups: DiceRoll['groups'] = [];
    if (p.heal && hasCondition(target, 'dead')) throw new GameError(`${target.name} is dead: a potion can't help.`);
    if (p.heal) {
      const m = p.heal.match(/^(\d+)d(\d+)([+-]\d+)?$/)!;
      const dice = [{ count: Number(m[1]), sides: Number(m[2]) }];
      const rolls = (await game.askDice(room, me.id, `${token.name}: ${item.name}`, dice)).flat();
      modifier = Number(m[3] ?? 0);
      const sum = rolls.reduce((a, b) => a + b, 0);
      total = sum + modifier;
      // Say what was really regained: nothing at full health, less than the roll when nearly there.
      healed = heal(room, target, total);
      groups.push({ sides: dice[0].sides, rolls, kept: rolls, total: sum });
    }
    const rounds = p.rounds;
    if (p.temp) {
      const hp = hpOf(room, target);
      if (hp) hp.temp = Math.max(hp.temp ?? 0, p.temp);
      notes.push(`${p.temp} temporary HP`);
    }
    if (p.spell && SPELL_EFFECTS[p.spell]) {
      const fx = SPELL_EFFECTS[p.spell];
      target.buffs = [...(target.buffs ?? []).filter((b) => b.spell !== fx.name || b.by !== target.id), { spell: fx.name, by: target.id, ...fx.buff, ...(rounds ? { rounds } : {}) }];
      notes.push(fx.text);
    }
    if (p.condition) {
      addCondition(target, p.condition);
      target.timed = [...(target.timed ?? []).filter((e) => e.condition !== p.condition), { condition: p.condition, label: item.name, ...(rounds ? { rounds } : {}) }];
      notes.push(p.condition);
    }
    if (p.resist) {
      const type = DAMAGE_TYPES.find((d) => d.toLowerCase() === String(msg.resist ?? '').toLowerCase());
      if (!type) throw new GameError('Choose the damage type it protects from.');
      target.buffs = [...(target.buffs ?? []).filter((b) => b.spell !== item.name), { spell: item.name, by: target.id, resist: type, ...(rounds ? { rounds } : {}) }];
      notes.push(`resistance to ${type.toLowerCase()} damage`);
    }
    if (!notes.length && healed === undefined) notes.push(magicOf(item.index)?.text ?? 'it works');
    item.qty -= 1;
    if (item.qty <= 0) c.items.splice(at, 1);
    markBonus();
    const roll = game.recordRoll(room, {
      id: crypto.randomUUID(), byId: me.id, byName: token.name,
      label: target.id === token.id ? `${token.name} drinks a ${item.name}` : `${token.name} gives ${target.name} a ${item.name}`,
      groups, modifier, total, at: Date.now(),
      // Healing reads "Ana regains 7 HP" (or "is already at full HP"), with the dice under it.
      outcomes: [
        healed !== undefined
          ? { target: target.name, targetId: target.id, result: 'info', damage: 0, healed, detail: `${rolledText(groups[0].rolls, modifier)} = ${total}${healed < total ? ' (no more than the maximum)' : ''}`, ...(notes.length ? { note: notes.join(', ') } : {}) }
          : { target: target.name, result: 'info', damage: 0, note: notes.join(', ') },
      ],
    });
    if (healed !== undefined) game.struck(room, roll, token, { with: item.name, how: 'heal' });
    await game.commit(room);
    return { roll } satisfies Requests['item:use']['result'];
  },

  'homebrew:save': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requirePerson(me);
    requireCampaign(room);
    const kind = msg.kind;
    if (!['species', 'classes', 'spells', 'items'].includes(kind)) throw new GameError('Unknown kind of content.');
    const list = room.homebrew[kind] as { id: string; byId: string }[];
    const existing = list.find((x) => x.id === msg.entry?.id);
    if (existing && me.role !== 'dm' && existing.byId !== me.id) throw new GameError('Only the Dungeon Master or its maker can change this.');
    const entry = sanitizeHomebrew(kind, msg.entry);
    const problem = checkHomebrew(kind, entry);
    if (problem) throw new GameError(problem);
    entry.id = existing?.id ?? crypto.randomUUID().slice(0, 8);
    entry.by = existing ? (existing as unknown as { by: string }).by : me.name;
    entry.byId = existing?.byId ?? me.id;
    (room.homebrew[kind] as unknown[]) = existing ? list.map((x) => (x.id === existing.id ? entry : x)) : [...list, entry].slice(-100);
    await game.commit(room);
    return { entryId: entry.id as string } satisfies Requests['homebrew:save']['result'];
  },

  'homebrew:delete': async (ctx, msg) => {
    const { game, room, me } = ctx;
    const list = (room.homebrew[msg.kind] ?? []) as { id: string; byId: string }[];
    const entry = list.find((x) => x.id === msg.entryId);
    if (!entry) return null;
    if (me?.role !== 'dm' && entry.byId !== me?.id) throw new GameError('Only the Dungeon Master or its maker can delete this.');
    (room.homebrew[msg.kind] as unknown[]) = list.filter((x) => x.id !== entry.id);
    return game.commit(room);
  },
} satisfies Handlers;

/** Dice and a bonus as a sum: "3 + 4 + 2". */
function rolledText(rolls: number[], bonus: number) {
  return rolls.join(' + ') + (bonus > 0 ? ` + ${bonus}` : bonus < 0 ? ` − ${-bonus}` : '');
}

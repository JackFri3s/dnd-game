import { CLOSE_KICKED, PLAYER_COLORS, type Requests, SEATS } from '../../../shared/protocol.ts';
import { cleanName, cleanTitle, num, requirePerson, requireRole } from '../clean.ts';
import { DICE, rollDice } from '../dice.ts';
import { type Game, send } from '../game.ts';
import { assertSeatFree, ensurePlayerToken, firstFreeSeat, parkTokensOf, seatParty } from '../tokens.ts';
import { type Attachment, GameError, type Handlers, type StoredMember, type StoredRoom } from '../types.ts';
import { addLog, worldOf } from '../world.ts';

async function join(game: Game, room: StoredRoom, clientId: string, req: Requests['join']['args']): Promise<StoredMember> {
  if (req.role !== 'player' && req.role !== 'dm') throw new GameError('Invalid role.');
  const name = cleanName(req.name);
  if (!name) throw new GameError('Please enter a name.');
  // Removed and kept out by the DM: only the DM can let them back in.
  if (room.keptOut?.some((k) => k.id === clientId)) throw new GameError('The Dungeon Master removed you from this game. Ask them to let you back in.');

  const existing = room.members[clientId];
  if (existing && existing.role !== req.role) {
    throw new GameError(`This device is already in the game as ${existing.role === 'table' ? 'the Main Screen' : existing.role}.`);
  }
  const others = Object.values(room.members).filter((m) => m.id !== clientId);

  if (req.role === 'dm') {
    const otherDm = others.find((m) => m.role === 'dm' && !m.coDm);
    if (!otherDm) return (room.members[clientId] = { id: clientId, role: 'dm', name, seat: null, color: '' });
    // A co-DM: they need this campaign's key (or already have the campaign on their device).
    const key = room.campaign?.key;
    if (!key) throw new GameError(`${otherDm.name} is already the Dungeon Master. They need to open a campaign before a co-DM can join.`);
    const given = typeof req.coDmKey === 'string' ? req.coDmKey.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
    const allowed = existing?.role === 'dm' || given === key || (await game.dmIndex(clientId).list()).includes(key);
    if (!allowed) {
      throw new GameError(
        given ? 'That is not the key of the campaign in this game.' : `${otherDm.name} is already the Dungeon Master. To help as co-DM, enter the campaign key (${otherDm.name} finds it in the Campaign tab, under “More”).`,
      );
    }
    await game.dmIndex(clientId).add(key); // shared: the campaign is now on the co-DM's device too
    return (room.members[clientId] = { id: clientId, role: 'dm', name, seat: null, color: '', coDm: true });
  }

  const players = others.filter((m) => m.role === 'player');
  if (!existing && players.length >= SEATS.length) throw new GameError('This game is full.');
  const seat = req.seat ?? existing?.seat ?? firstFreeSeat(room, clientId);
  if (seat) assertSeatFree(room, seat, clientId);
  const autoSeat = !req.seat && (existing ? !!existing.autoSeat || !existing.seat : true);
  const used = new Set(players.map((p) => p.color));
  const color = existing?.color ?? PLAYER_COLORS.find((c) => !used.has(c)) ?? PLAYER_COLORS[0];
  const member: StoredMember = { id: clientId, role: 'player', name, seat, color, ...(autoSeat && seat ? { autoSeat: true } : {}) };
  room.members[clientId] = member;
  // Their character's token (if any) keeps the character's name; it comes back if it was parked.
  if (room.phase === 'playing') ensurePlayerToken(room, member);
  return member;
}

/** Joining, leaving and seats; physical dice; the DM's undo. */
export const sessionRequests = {
  'rejoin': async (ctx) => {
    const { game, room, me, clientId, ws } = ctx;
    if (!me) throw new GameError('You are no longer in this game.');
    ws.serializeAttachment({ clientId } satisfies Attachment);
    game.broadcast(room);
    game.resendAsks(me);
    await game.scheduleCleanup();
    return { member: game.toMember(me) } satisfies Requests['rejoin']['result'];
  },

  'join': async (ctx, msg) => {
    const { game, room, clientId, ws } = ctx;
    const member = await join(game, room, clientId, msg);
    ws.serializeAttachment({ clientId } satisfies Attachment);
    await game.commit(room);
    game.resendAsks(member);
    return { member: game.toMember(member) } satisfies Requests['join']['result'];
  },

  'leave': async (ctx) => {
    const { game, room, me, clientId, ws } = ctx;
    // The Main Screen stays a member so it can come back; others are removed.
    // Their character's token is parked out of sight (it belongs to the campaign); they get it back when they rejoin.
    if (me && me.role !== 'table') {
      delete room.members[clientId];
      parkTokensOf(room, clientId);
    }
    await game.commit(room, ws);
    return null;
  },

  'seat:change': async (ctx, msg) => {
    const { game, room, me, clientId } = ctx;
    if (me?.role !== 'player') throw new GameError('Only players have seats.');
    assertSeatFree(room, msg.seat, clientId);
    me.seat = msg.seat;
    delete me.autoSeat;
    await game.save();
    game.broadcast(room);
    return null;
  },

  'dm:kick': async (ctx, msg) => {
    const { game, room, me } = ctx;
    if (me?.role !== 'dm') throw new GameError('Only the Dungeon Master can do that.');
    const target = room.members[msg.memberId];
    // Players, and a co-DM (by the main DM).
    if (!target || !(target.role === 'player' || (target.role === 'dm' && target.coDm && !me.coDm))) throw new GameError('Player not found.');
    delete room.members[target.id];
    parkTokensOf(room, target.id);
    // Kept out: joining again from that device is refused until the DM lets them back in.
    // (Removing without it lets them come straight back, like before.)
    if (msg.keepOut === true) room.keptOut = [...(room.keptOut ?? []).filter((k) => k.id !== target.id), { id: target.id, name: target.name }].slice(-50);
    for (const s of game.sockets(target.id)) {
      send(s, { type: 'room:kicked' });
      s.close(CLOSE_KICKED, 'Removed by the Dungeon Master.');
    }
    // The parked token is part of the campaign: save it there too.
    return game.commit(room);
  },

  'dm:letBackIn': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    if (!room.keptOut?.some((k) => k.id === msg.memberId)) throw new GameError('Player not found.');
    room.keptOut = room.keptOut.filter((k) => k.id !== msg.memberId);
    await game.save();
    game.broadcast(room);
    return null;
  },

  'game:phase': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    if (msg.phase !== 'lobby' && msg.phase !== 'playing') throw new GameError('Unknown phase.');
    if (msg.phase === 'playing' && !room.campaign) throw new GameError('Choose or create a campaign first.');
    const starting = msg.phase === 'playing' && room.phase !== 'playing';
    room.phase = msg.phase;
    if (starting) addLog(room, `Session ${(room.log ?? []).filter((l) => l.session).length + 1}`, true);
    if (msg.phase === 'playing') {
      seatParty(room);
    }
    await game.commit(room);
    if (starting) {
      const date = new Date().toISOString().slice(0, 10);
      await game.campaignStub(room.campaign!.key).snapshot(`Session started ${date}`, worldOf(room), true);
    }
    return null;
  },

  'member:carry': async (ctx) => {
    const { game, room, me } = ctx;
    // Only for players: a DM has campaign keys and an account.
    requireRole(me, 'player');
    return { code: room.code + (await game.newCarry(ctx.clientId)) } satisfies Requests['member:carry']['result'];
  },

  'member:dice': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requirePerson(me);
    me.physicalDice = !!msg.physical || undefined;
    await game.save();
    game.broadcast(room);
    return null;
  },

  'dice:answer': async (ctx, msg) => {
    const { game, clientId, ws } = ctx;
    const ask = game.asks.get(String(msg.askId));
    if (!ask || !ask.members.includes(clientId)) {
      // (over already: that card can go)
      send(ws, { type: 'dice:done', askId: String(msg.askId) });
      return null;
    }
    const values = typeof msg.choice === 'string' ? [msg.choice] : Array.isArray(msg.values) ? msg.values : null;
    ask.resolve({ by: clientId, values, ...(msg.attack && typeof msg.attack === 'object' ? { attack: msg.attack } : {}) });
    return null;
  },

  'reaction:skip': async (ctx, msg) => {
    requireRole(ctx.me, 'dm');
    if (!ctx.game.skipAsk(String(msg.askId))) send(ctx.ws, { type: 'dice:done', askId: String(msg.askId) });
    return null;
  },

  'dice:roll': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requirePerson(me);
    const groups = Array.isArray(msg.groups) ? msg.groups.slice(0, 10) : [];
    const asked = await game.askDice(room, me.id, cleanTitle(msg.label) || 'Roll', groups.map((g) => ({ sides: Number(g?.sides), count: Math.round(num(g?.count, 1, 20)) })).filter((g) => DICE.has(g.sides)));
    const roll = rollDice(msg, me, asked);
    game.recordRoll(room, roll);
    await game.save();
    game.broadcast(room);
    return { roll } satisfies Requests['dice:roll']['result'];
  },

  'dm:undo': async (ctx) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const label = await game.applyUndo(room);
    return { label } satisfies Requests['dm:undo']['result'];
  },
} satisfies Handlers;

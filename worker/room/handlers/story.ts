import { dist } from '../../../shared/geometry.ts';
import { inParty } from '../../../shared/party.ts';
import type { Npc } from '../../../shared/places.ts';
import type { DiceRoll, Recap, Requests, StoredPlace, Token } from '../../../shared/protocol.ts';
import { type Quest, makeQuest } from '../../../shared/quests.ts';
import { makeRng } from '../../../shared/random.ts';
import { ATTITUDES, type Attitude, type Conversation, SOCIAL_DC, TALK_OPTIONS, type TalkFacts, type TalkKind, afterCheck, factsFor, npcReply, playerLine } from '../../../shared/talk.ts';
import { coinsText, roundGp } from '../../../shared/treasure.ts';
import { cleanQuest, cleanText, requireRole } from '../clean.ts';
import { checkBonus } from '../rules.ts';
import { ownCharacter } from '../tokens.ts';
import { GameError, type Handlers, type StoredRoom } from '../types.ts';
import { addLog } from '../world.ts';

const MAX_MESSAGES = 400;

const MAX_HANDOUTS = 100;

/** A picture as a data: URL, made small by the device: at most this long (WebSocket messages stop at 1 MiB). */
const MAX_IMAGE_LENGTH = 700_000;

/** "Last time on…": what happened in the previous session. */
function makeRecap(room: StoredRoom): Recap {
  const log = room.log ?? [];
  const marks = log.map((l, i) => (l.session ? i : -1)).filter((i) => i >= 0);
  // The session now playing started at the last mark; the one before it is "last time".
  const end = marks.length ? marks[marks.length - 1] : log.length;
  const start = marks.length > 1 ? marks[marks.length - 2] + 1 : 0;
  let lines = log.slice(start, end).filter((l) => !l.session).map((l) => l.text);
  if (!lines.length) lines = log.slice(marks.length ? marks[marks.length - 1] + 1 : 0).filter((l) => !l.session).map((l) => l.text);
  const title = `Last time${room.campaign ? ` in ${room.campaign.name}` : ''}…`;
  return { title, lines: lines.length ? lines.slice(-14) : ['The story is only beginning.'] };
}

/** The NPC card a token stands for (or a plain one made from the token). */
function npcFor(place: StoredPlace, t: Token): Npc {
  return place.npcs.find((n) => n.id === t.npcId) ?? { id: `t:${t.id}`, name: t.name, role: t.kind === 'monster' ? 'creature' : 'local', personality: '', look: '', secret: 'has nothing to hide' };
}

/** How someone feels about strangers at first. */
function startingAttitude(personality: string): Attitude {
  return /suspicious|short-tempered/.test(personality) ? 'hostile' : /cheerful|kind|bored/.test(personality) ? 'friendly' : 'indifferent';
}

/** The conversation with a person (started if new). */
function conversation(room: StoredRoom, t: Token, npc: Npc): Conversation {
  const talks = (room.talks ??= {});
  const key = npc.id;
  const conv = (talks[key] ??= { key, name: npc.name, placeId: room.placeId, tokenId: t.id, lines: [], attitude: {}, updatedAt: Date.now() });
  conv.placeId = room.placeId;
  conv.tokenId = t.id;
  return conv;
}

/** What a person knows (see shared/talk.ts). */
function talkFacts(room: StoredRoom, t: Token, npc: Npc): TalkFacts {
  return factsFor(room.places[room.placeId], room.settings.time, room.quests ?? [], npc, t);
}

/** Quests, conversations, the log and recap, handouts and private messages. */
export const storyRequests = {
  'quest:save': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const q = msg.quest ?? ({} as Quest);
    const quests = (room.quests ??= []);
    const old = q.id ? quests.find((x) => x.id === q.id) : undefined;
    if (!old && quests.length >= 200) throw new GameError('Too many quests.');
    const clean = cleanQuest({ ...(old ?? {}), ...q, id: old?.id ?? crypto.randomUUID().slice(0, 8), createdAt: old?.createdAt ?? Date.now() } as Quest, room);
    if (old) Object.assign(old, clean);
    else {
      quests.push(clean);
      if (clean.status !== 'secret') addLog(room, `New quest: ${clean.title} (from ${clean.giver}).`);
    }
    await game.commit(room);
    return { questId: clean.id } satisfies Requests['quest:save']['result'];
  },

  'quest:make': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const place = room.places[room.placeId];
    const giver = msg.giverId ? place.npcs.find((n) => n.id === msg.giverId) : undefined;
    const made = makeQuest(makeRng((Math.random() * 2 ** 32) >>> 0), place, giver);
    const quest = cleanQuest({ ...made, status: 'secret', id: crypto.randomUUID().slice(0, 8), createdAt: Date.now(), placeId: place.id }, room);
    (room.quests ??= []).push(quest);
    await game.commit(room);
    return { questId: quest.id } satisfies Requests['quest:make']['result'];
  },

  'quest:delete': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    room.quests = (room.quests ?? []).filter((q) => q.id !== msg.questId);
    return game.commit(room);
  },

  'quest:update': async (ctx, msg) => {
    const { game, room, me } = ctx;
    if (!me || me.role === 'table') throw new GameError('Not allowed.');
    const q = (room.quests ?? []).find((x) => x.id === msg.questId);
    if (!q || (me.role === 'player' && q.status === 'secret')) throw new GameError('Quest not found.');
    if (msg.step !== undefined) {
      const step = q.steps[Math.floor(Number(msg.step))];
      if (!step) throw new GameError('Step not found.');
      if (me.role === 'player' && q.status !== 'active') throw new GameError('Take on the quest first.');
      step.done = !step.done;
    }
    if (msg.status) {
      const to = (['secret', 'offered', 'active', 'done', 'failed'] as const).find((x) => x === msg.status);
      if (!to) throw new GameError('Unknown.');
      // Players can only take on a quest they've been offered.
      if (me.role === 'player' && !(q.status === 'offered' && to === 'active')) throw new GameError('Only the Dungeon Master can do that.');
      if (to !== q.status) {
        const was = q.status;
        q.status = to;
        if (to === 'active') addLog(room, `The party took on a quest: ${q.title}.`);
        if (to === 'offered' && was === 'secret') addLog(room, `${q.giver} asked for help: ${q.title}.`);
        if (to === 'failed') addLog(room, `Quest failed: ${q.title}.`);
        if (to === 'done') {
          addLog(room, `Quest done: ${q.title}.`);
          for (const s of q.steps) s.done = true;
          // The reward: gold into the party's pot, XP for whoever is playing.
          if (!q.paid) {
            q.paid = true;
            if (q.gold) {
              room.party ??= { gold: 0, items: [] };
              room.party.gold = roundGp(room.party.gold + q.gold);
            }
            const players = [...new Set(Object.values(room.tokens).filter((t) => inParty(t) && t.characterId && room.characters[t.characterId]).map((t) => t.characterId!))];
            if (q.xp && players.length) for (const id of players) room.characters[id].xp += q.xp;
            game.notify(room, `Quest done: ${q.title}!${q.gold ? ` ${coinsText(q.gold)} for the party's pot.` : ''}${q.xp && players.length ? ` ${q.xp} XP each.` : ''}`);
          }
        }
      }
    }
    return game.commit(room);
  },

  'talk:say': async (ctx, msg) => {
    const { game, room, me } = ctx;
    const { token, c } = ownCharacter(room, me, msg.tokenId);
    const npcToken = room.tokens[msg.npcTokenId];
    if (!npcToken || npcToken.kind === 'player' || npcToken.summon || (npcToken.hidden && me!.role !== 'dm')) throw new GameError('There is nobody there to talk to.');
    if (dist(token, npcToken) > 8) throw new GameError(`Get closer to ${npcToken.name} to talk (within 40 ft).`);
    const option = TALK_OPTIONS.find((o) => o.kind === msg.kind) ?? (msg.kind === 'say' ? { kind: 'say' as TalkKind, label: 'Say' } : null);
    if (!option) throw new GameError('Unknown.');
    const text = typeof msg.text === 'string' ? msg.text.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
    if (option.kind === 'say' && !text) throw new GameError('Say something first.');
    const place = room.places[room.placeId];
    const npc = npcFor(place, npcToken);
    const conv = conversation(room, npcToken, npc);
    const attitude = conv.attitude[c.id] ?? startingAttitude(npc.personality);
    conv.lines.push({ from: 'player', who: c.name, text: playerLine(option.kind, text), at: Date.now(), characterId: c.id });
    // A social check: rolled by the server against the person's attitude.
    let roll: DiceRoll | null = null;
    let success: boolean | undefined;
    if ('check' in option && option.check) {
      const { skill, ability } = option.check;
      const dc = option.kind === 'insight' ? (/terrible liar/.test(npc.personality) ? 8 : 13) : SOCIAL_DC[attitude];
      const bonus = checkBonus(room, token, skill, ability);
      const label = `${c.name}: ${option.label.replace(/ \(.*\)$/, '')} ${npc.name.split(' ')[0]} (${skill[0].toUpperCase() + skill.slice(1)})`;
      const [[d20]] = await game.askDice(room, token.ownerId ?? me!.id, label, [{ sides: 20, count: 1 }]);
      const total = d20 + bonus;
      success = total >= dc;
      const after = afterCheck(option.kind, attitude, success);
      conv.attitude[c.id] = after;
      conv.lines[conv.lines.length - 1].check = { label: option.label, total, success };
      roll = game.recordRoll(room, {
        id: crypto.randomUUID(), byId: me!.id, byName: c.name, label,
        groups: [{ sides: 20, rolls: [d20], kept: [d20], total: d20 }], modifier: bonus, total, at: Date.now(),
        outcomes: [{ target: npc.name.split(' ')[0], result: 'info', damage: 0, note: success ? 'it works' : 'it doesn’t work' }],
      });
      if (after !== attitude) addLog(room, `${c.name} ${option.kind === 'persuade' ? 'won over' : option.kind === 'intimidate' ? 'frightened' : 'upset'} ${npc.name} (${place.name}).`);
    } else conv.attitude[c.id] = attitude;
    const auto = room.settings.voices === 'auto' && !conv.dmTook;
    if (auto) {
      const facts = talkFacts(room, npcToken, npc);
      const reply = npcReply(npc, option.kind, conv.attitude[c.id], facts, makeRng((Math.random() * 2 ** 32) >>> 0), success === undefined ? undefined : { success }, c.name);
      conv.lines.push({ from: 'npc', who: npc.name, text: reply, at: Date.now() });
      // Asking about work: the quest they have is now offered.
      if (option.kind === 'work' && conv.attitude[c.id] !== 'hostile') {
        const q = (room.quests ?? []).find((x) => x.giverId === npc.id && (x.status === 'secret' || x.status === 'offered'));
        if (q && q.status === 'secret') {
          q.status = 'offered';
          addLog(room, `${npc.name} asked for help: ${q.title}.`);
        }
      }
      conv.waiting = false;
    } else {
      conv.waiting = true;
      game.notifyRole(room, 'dm', `${c.name} is talking to ${npc.name}.`);
    }
    conv.lines = conv.lines.slice(-80);
    conv.updatedAt = Date.now();
    await game.commit(room);
    return { roll } satisfies Requests['talk:say']['result'];
  },

  'talk:reply': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const conv = room.talks?.[msg.key];
    if (!conv) throw new GameError('Conversation not found.');
    const text = typeof msg.text === 'string' ? msg.text.replace(/\s+/g, ' ').trim().slice(0, 500) : '';
    if (!text) throw new GameError('Write something first.');
    conv.lines = [...conv.lines, { from: 'npc' as const, who: conv.name, text, at: Date.now() }].slice(-80);
    conv.waiting = false;
    conv.updatedAt = Date.now();
    return game.commit(room);
  },

  'talk:take': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const conv = room.talks?.[msg.key];
    if (!conv) throw new GameError('Conversation not found.');
    conv.dmTook = !!msg.on || undefined;
    return game.commit(room);
  },

  'talk:attitude': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const conv = room.talks?.[msg.key];
    if (!conv || !room.characters[msg.characterId]) throw new GameError('Conversation not found.');
    conv.attitude[msg.characterId] = ATTITUDES.find((a) => a === msg.attitude) ?? 'indifferent';
    return game.commit(room);
  },

  'recap:show': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    room.recap = msg.on ? makeRecap(room) : null;
    return game.commit(room);
  },

  'log:add': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const text = typeof msg.text === 'string' ? msg.text.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
    if (!text) throw new GameError('Write something first.');
    addLog(room, text);
    return game.commit(room);
  },

  'handout:save': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    if (!room.campaign) throw new GameError('Open a campaign first.');
    const title = cleanText(msg.handout?.title, 80);
    const text = typeof msg.handout?.text === 'string' ? msg.handout.text.replace(/\r/g, '').slice(0, 4000).trim() : '';
    const handouts = (room.handouts ??= []);
    let h = handouts.find((x) => x.id === msg.handout?.id);
    if (!h) {
      if (handouts.length >= MAX_HANDOUTS) throw new GameError(`There are already ${MAX_HANDOUTS} handouts. Delete some first.`);
      h = { id: crypto.randomUUID(), title: '', text: '', given: {}, createdAt: Date.now() };
      handouts.push(h);
    }
    if (!title && !text && !msg.image && !h.image) throw new GameError('Give it a title, some words or a picture.');
    h.title = title || 'A note';
    h.text = text;
    if (msg.image !== undefined) {
      const old = h.image;
      if (msg.image === null) delete h.image;
      else {
        if (typeof msg.image !== 'string' || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(msg.image)) throw new GameError('That picture can\'t be used. Try a JPEG or PNG.');
        if (msg.image.length > MAX_IMAGE_LENGTH) throw new GameError('That picture is too big.');
        h.image = crypto.randomUUID();
        await game.campaignStub(room.campaign.key).putImage(h.image, msg.image);
      }
      if (old) await game.campaignStub(room.campaign.key).deleteImage(old);
    }
    game.commit(room);
    return { id: h.id };
  },

  'handout:delete': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const h = room.handouts?.find((x) => x.id === msg.handoutId);
    if (!h) throw new GameError('Handout not found.');
    room.handouts = room.handouts!.filter((x) => x !== h);
    if (room.showing === h.id) room.showing = null;
    if (h.image && room.campaign) await game.campaignStub(room.campaign.key).deleteImage(h.image);
    return game.commit(room);
  },

  'handout:give': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const h = room.handouts?.find((x) => x.id === msg.handoutId);
    if (!h) throw new GameError('Handout not found.');
    const now = Date.now();
    const playing = Object.values(room.characters).filter((c) => c.ownerId && room.members[c.ownerId]?.role === 'player');
    if (msg.to === 'table') {
      // On the Main Screen everyone has seen it: it goes in their handouts too (without popping up).
      room.showing = h.id;
      for (const c of playing) h.given[c.id] ??= now;
      addLog(room, `The party saw "${h.title}".`);
    } else if (msg.to === 'everyone') {
      if (!playing.length) throw new GameError('Nobody is playing a character yet.');
      for (const c of playing) h.given[c.id] = now;
      addLog(room, `The party was given "${h.title}".`);
    } else {
      const c = room.characters[msg.to];
      if (!c) throw new GameError('Character not found.');
      h.given[c.id] = now;
      addLog(room, `${c.name} was given "${h.title}".`);
    }
    return game.commit(room);
  },

  'handout:hide': async (ctx) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    room.showing = null;
    return game.commit(room);
  },

  'msg:send': async (ctx, msg) => {
    const { game, room, me } = ctx;
    if (!me || me.role === 'table') throw new GameError('Not allowed.');
    const c = room.characters[msg.characterId];
    if (!c) throw new GameError('Character not found.');
    if (me.role === 'player' && c.ownerId !== me.id) throw new GameError('You can only write as your own character.');
    const text = typeof msg.text === 'string' ? msg.text.replace(/\s+/g, ' ').trim().slice(0, 1000) : '';
    if (!text) throw new GameError('Write something first.');
    const messages = (room.messages ??= []);
    messages.push({ id: crypto.randomUUID(), characterId: c.id, fromDm: me.role === 'dm', text, at: Date.now() });
    if (messages.length > MAX_MESSAGES) messages.splice(0, messages.length - MAX_MESSAGES);
    if (me.role === 'player') game.notifyRole(room, 'dm', `${c.name} sent you a message.`);
    else if (c.ownerId) game.notifyMember(room, c.ownerId, 'A private message from the DM.');
    return game.commit(room);
  },
} satisfies Handlers;

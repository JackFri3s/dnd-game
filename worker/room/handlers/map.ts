import { npcGroup } from '../../../shared/art.ts';
import { SPIRITUAL_WEAPON } from '../../../shared/spells.ts';
import { crowds, dist, inRange, onBoard } from '../../../shared/geometry.ts';
import { type Step, putAt, snapToSquare, spanOf, spanOfSize } from '../../../shared/grid.ts';
import { planMove } from '../../../shared/movement.ts';
import { tableBy } from '../../../shared/stand.ts';
import { wayTo } from '../../../shared/walk.ts';
import { blockedBy } from '../../../shared/places.ts';
import { inRampart } from '../../../shared/rampart.ts';
import type { Aiming, Area, Requests, Token } from '../../../shared/protocol.ts';
import { type Trap, armed, crossesTrap } from '../../../shared/traps.ts';
import { CELL, REGION } from '../../../shared/vision.ts';
import { AREA_SHAPES, castOf, cleanName, cleanTitle, num, requirePerson, requireRole, sanitizeStats } from '../clean.ts';
import { endConcentration, hasCondition, hpOf, isTurnOf, needsSave, planUse, releaseGrapple, removeFromCombat, speedOf, spellInfo } from '../rules.ts';
import { addToken, freeSpot, gangSpot, roomySpot, takeToken, uniqueName } from '../tokens.ts';
import { playersSee } from '../players.ts';
import { reachLeft } from '../reactions.ts';
import { makeRoom, turnAlong, turnToParty } from '../turning.ts';
import { offerStrike } from './attacks.ts';
import { notice, springTrap } from '../traps.ts';
import { GameError, type Handlers } from '../types.ts';

/** Tokens on the map, highlights, fog, open land and spell areas. */
export const mapRequests = {
  'token:hidden': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const token = room.tokens[msg.tokenId];
    if (!token) throw new GameError('Token not found.');
    token.hidden = !!msg.hidden || undefined;
    return game.commit(room);
  },

  'token:reveal-all': async (ctx) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    for (const t of Object.values(room.tokens)) delete t.hidden;
    return game.commit(room);
  },

  'token:move': async (ctx, msg) => {
    const { game, room, me } = ctx;
    const token = room.tokens[msg.tokenId];
    if (!token) throw new GameError('Token not found.');
    if (!me) throw new GameError('You are not in this game.');
    if (me.role === 'player' && token.ownerId !== me.id) throw new GameError('You can only move your own token.');
    // At 0 hit points a character is unconscious: it can't move (others can carry it: the DM moves it).
    if (me.role === 'player' && (hpOf(room, token)?.current ?? 1) <= 0 && token.characterId) throw new GameError(`${token.name} is at 0 hit points and can't move.`);
    const to = { x: num(msg.x, -1e6, 1e6), y: num(msg.y, -1e6, 1e6) };
    if (!onBoard(to, room.board)) throw new GameError('That is off the map.');
    // In a fight the cheapest way over the squares, and where it ends, lined up with them;
    // otherwise a free walk to where the body fits. (Walls and closed doors stop players; the
    // DM can put tokens anywhere.)
    const place = room.places[room.placeId];
    // (walking about, a player neither bumps into nor walks round someone they can't see: that would give them away)
    // (and one in their way in a fight isn't named)
    const sight = me.role === 'player' ? game.partySight(room) : null;
    const around = Object.values(room.tokens).filter((t) => me.role !== 'player' || !!room.combat || t.id === token.id || playersSee(sight, t));
    const plan = wayTo({ board: room.board, place, areas: room.areas, tokens: around, ...(sight ? { unseen: (t: Token) => !playersSee(sight, t) } : {}) }, token, to, { dm: me.role !== 'player', fight: !!room.combat });
    if ('error' in plan) throw new GameError(plan.error);
    const { route } = plan;
    const spot = plan.to;
    // In combat, movement is counted per turn; players may only move on their own turn.
    const combat = room.combat;
    let movedBefore = 0;
    if (combat && combat.round > 0) {
      const current = combat.order[combat.turn]?.tokenId;
      if (me.role === 'player' && current !== token.id) throw new GameError("It's not your turn.");
      if (isTurnOf(combat, token.id)) {
        if (me.role === 'player' && hasCondition(token, 'grappled', 'restrained', 'paralyzed', 'stunned', 'unconscious', 'petrified', 'dead')) {
          throw new GameError(`${token.name} can't move right now (${(token.conditions ?? []).join(', ')}).`);
        }
        // Standing up from Prone costs half your speed.
        const prone = hasCondition(token, 'prone');
        const before = (combat.moved[token.id] ?? 0) + (prone ? Math.floor(speedOf(room, token) / 2) : 0);
        // 5 ft a square, diagonals too; difficult terrain (and Spirit Guardians) cost double.
        // Dragging someone you grapple costs double too.
        const dragging = Object.values(room.tokens).some((t) => t.grappledBy?.id === token.id);
        const moved = before + route.squares * 5 * (dragging ? 2 : 1);
        const limit = Math.max(0, speedOf(room, token) - 5 * (token.exhaustion ?? 0)) * (combat.used[token.id]?.dash ? 2 : 1);
        if (me.role === 'player' && moved > limit + 0.5) {
          const rough = route.squares > route.steps.length - 1;
          throw new GameError(`Only ${Math.max(0, Math.floor(limit - before))} ft of movement left this turn${rough ? ' (difficult terrain costs double)' : ''}.`);
        }
        if (prone) token.conditions = (token.conditions ?? []).filter((c) => c !== 'prone');
        combat.moved[token.id] = moved;
        movedBefore = before;
      }
    }
    // Walking into a trap sets it off (a pit stops you in it): the first one on the way.
    let trap: Trap | undefined;
    let steps = route.steps;
    if (token.kind === 'player') {
      for (let i = 1; i < steps.length && !trap; i++) {
        if (steps[i - 1].up || steps[i].up) continue; // (over it, on the wall)
        trap = (place.traps ?? []).filter((t) => armed(t) && crossesTrap(t, steps[i - 1], steps[i])).sort((a, b) => dist(steps[i - 1], a) - dist(steps[i - 1], b))[0];
        if (trap && (trap.kind === 'pit' || trap.kind === 'spiked-pit')) steps = steps.slice(0, i + 1);
      }
    }
    const pit = trap && (trap.kind === 'pit' || trap.kind === 'spiked-pit');
    const end = pit ? freeSpot(room, { x: trap!.x, y: trap!.y }, token.id, spanOf(token) || 1) : spot;
    // Leaving an enemy's reach on its own turn without Disengaging: they may strike first, from
    // where it still stood next to them. Brought down or pushed, it gets no further, and has
    // only used the movement up to there.
    if (isTurnOf(combat, token.id) && !combat.used[token.id]?.disengage) {
      const from = { x: token.x, y: token.y, up: token.up };
      const world = { board: room.board, place, areas: room.areas, tokens: Object.values(room.tokens) };
      for (const { by, at } of reachLeft(room, token, [...steps.slice(0, -1), end], game.partySight(room))) {
        const there = planMove(world, { ...token, ...from }, at, true);
        const used = 'route' in there ? there.route.squares * 5 : 0;
        putAt(token, at);
        await offerStrike(ctx, by, token);
        if (room.tokens[token.id] !== token || room.placeId !== place.id) return game.commit(room);
        const down = (hpOf(room, token)?.current ?? 1) <= 0 || hasCondition(token, 'unconscious', 'dead');
        if (!down && token.x === at.x && token.y === at.y) continue;
        if (down) putAt(token, freeSpot(room, at, token.id, spanOf(token) || 1));
        if (room.combat === combat) combat.moved[token.id] = Math.min(combat.moved[token.id] ?? 0, movedBefore + used);
        return game.commit(room);
      }
      putAt(token, from);
    }
    // (the square it came from last: whoever is dragged up or down the wall ends there)
    const behind = steps[steps.length - 2];
    // A grappler drags whoever it holds along; anyone else moving apart breaks the hold.
    for (const held of Object.values(room.tokens)) {
      if (held.grappledBy?.id !== token.id) continue;
      const span = spanOf(held) || 1;
      const wall = !!behind && !!(token.up || held.up || end.up);
      const beside = { x: held.x + end.x - token.x, y: held.y + end.y - token.y };
      const to: Step = wall ? behind : room.combat ? snapToSquare(beside, span, room.board) : beside;
      const others = Object.values(room.tokens).filter((t) => t.id !== held.id && t.id !== token.id && !t.left && t.summon?.spell !== SPIRITUAL_WEAPON);
      if ((wall || (!blockedBy(place, held, to) && !inRampart(place.features, to))) && !crowds(to, span, [...others, { ...token, ...end }])) {
        putAt(held, to);
      } else releaseGrapple(held);
    }
    turnAlong(token, steps[steps.length - 2] ?? token, end);
    putAt(token, end);
    if (room.combat) makeRoom(game, room, token);
    else if (token.kind === 'player') turnToParty(room, [token]);
    // (a guest who walked up to a table looks at it, not on at the wall behind)
    else if (token.kind === 'npc' && tableBy(place?.features, token)) delete token.face;
    // An emanation (Spirit Guardians) goes wherever its caster goes.
    room.areas = room.areas.map((a) => (a.tokenId === token.id && a.shape === 'emanation' && !a.done ? { ...a, origin: { x: end.x, y: end.y }, target: { x: end.x, y: end.y } } : a));
    if (token.grappledBy && (!room.tokens[token.grappledBy.id] || !inRange(room.tokens[token.grappledBy.id], token, 5))) releaseGrapple(token);
    if (trap) springTrap(game, room, place, trap, token);
    if (token.kind === 'player') notice(game, room, token);
    return game.commit(room);
  },

  'token:light': async (ctx, msg) => {
    const { game, room, me } = ctx;
    const token = room.tokens[msg.tokenId];
    if (!token) throw new GameError('Token not found.');
    if (!me || me.role === 'table' || (me.role === 'player' && token.ownerId !== me.id)) throw new GameError('You can only light your own token.');
    const light = Math.round(num(msg.light, 0, 120));
    if (light) token.light = light;
    else delete token.light;
    return game.commit(room);
  },

  'fog:reset': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const place = room.places[room.placeId];
    if (msg.reveal) {
      // Everything on the map counts as explored.
      const explored: Record<string, string> = {};
      const full = '/'.repeat(Math.ceil((REGION * REGION) / 24) * 4);
      for (let y = 0; y < place.size.h; y += CELL * REGION) for (let x = 0; x < place.size.w; x += CELL * REGION) explored[`${x / (CELL * REGION)},${y / (CELL * REGION)}`] = full;
      place.explored = explored;
    } else place.explored = {};
    game.lastSight = '';
    room.exploredRev = (room.exploredRev ?? 0) + 1;
    game.touchPlace(room, place.id, false);
    return game.commit(room);
  },

  'token:add': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const kind = msg.kind === 'npc' || msg.kind === 'monster' ? msg.kind : 'monster';
    const npc = typeof msg.npcId === 'string' ? room.places[room.placeId].npcs.find((n) => n.id === msg.npcId) : undefined;
    // (a person whose first name is taken gets their full name)
    const name = uniqueName(room, cleanName(msg.name) || (kind === 'npc' ? 'NPC' : 'Monster'), kind === 'npc' && npc ? cleanName(npc.name) : undefined);
    const wanted = msg.x !== undefined && msg.y !== undefined ? { x: num(msg.x, 0, room.board.w), y: num(msg.y, 0, room.board.h) } : room.view;
    // Put by the party (no spot given), or an NPC: a little apart from the party. A spot the DM chose: as close to it as fits.
    // Its size decides how many squares it takes (a Large ogre: 2 × 2).
    const stats = msg.stats ? sanitizeStats(msg.stats) : undefined;
    const span = spanOfSize(stats?.size);
    const hex = kind === 'monster' ? gangSpot(room, wanted, span, msg.x !== undefined) : roomySpot(room, wanted, span);
    const token = addToken(room, {
      name,
      kind,
      color: typeof msg.color === 'string' && /^#[0-9a-f]{6}$/i.test(msg.color) ? msg.color : '#555555',
      ownerId: null,
      ...hex,
    });
    if (stats) token.stats = stats;
    if (msg.speedFt !== undefined) token.speedFt = num(msg.speedFt, 0, 300);
    if (npc) {
      token.npcId = npc.id;
      // Their job's look (an innkeeper, a guard…) for their picture; the job itself is no secret.
      token.look = npcGroup(npc.role);
    }
    // While preparing, what the DM puts down stays hidden until revealed.
    if (room.table.prep) token.hidden = true;
    await game.commit(room);
    return { tokenId: token.id };
  },

  'token:remove': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const token = room.tokens[msg.tokenId];
    if (!token) throw new GameError('Token not found.');
    if (token.concentration) endConcentration(room, token);
    delete room.tokens[token.id];
    if (room.highlight?.tokenId === token.id) room.highlight = null;
    if (room.combat) removeFromCombat(room.combat, token.id);
    return game.commit(room);
  },

  'highlight:set': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requirePerson(me);
    const h = msg.highlight;
    if (h === null) {
      const current = room.highlight && room.tokens[room.highlight.tokenId];
      if (me.role === 'player' && current && current.ownerId !== me.id) throw new GameError('Not your highlight.');
      room.highlight = null;
    } else {
      const token = room.tokens[h?.tokenId];
      if (!token) throw new GameError('Token not found.');
      if (me.role === 'player' && token.ownerId !== me.id) throw new GameError('You can only do that for your own token.');
      room.highlight = {
        tokenId: token.id,
        kind: h.kind === 'range' || h.kind === 'spell' ? h.kind : 'move',
        feet: num(h.feet, 0, 6000),
        ...(h.longFeet ? { longFeet: num(h.longFeet, 0, 6000) } : {}),
        ...(h.label ? { label: cleanTitle(h.label) } : {}),
      };
    }
    return game.commit(room);
  },

  'aim:show': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requirePerson(me);
    let aim: Aiming | null = null;
    const a = msg.aim;
    const tokenId = a?.kind === 'area' ? a.area?.tokenId : a?.tokenId;
    const token = tokenId ? room.tokens[tokenId] : undefined;
    const spot = (p?: { x: number; y: number }) => ({ x: num(p?.x, -1e4, 1e4), y: num(p?.y, -1e4, 1e4) });
    if (a && token && (me.role === 'dm' || token.ownerId === me.id)) {
      if (a.kind === 'move') aim = room.combat ? { kind: 'move', tokenId: token.id, to: spot(a.to) } : null;
      else if (AREA_SHAPES.includes(a.area.shape)) {
        const { label, shape, sizeFt, widthFt, rangeFt, target, damage } = a.area;
        aim = {
          kind: 'area',
          area: {
            tokenId: token.id, label: cleanTitle(label), shape, sizeFt: num(sizeFt, 5, 500), ...(widthFt ? { widthFt: num(widthFt, 5, 100) } : {}), rangeFt: rangeFt === null ? null : num(rangeFt, 0, 30000),
            origin: { x: token.x, y: token.y }, target: spot(target), ...(damage ? { damage: cleanTitle(damage) } : {}),
          },
        };
      }
    }
    game.showAim(room, me, aim, token);
    return null;
  },

  'token:assign': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const token = room.tokens[msg.tokenId];
    if (!token || token.kind !== 'player') throw new GameError('Player token not found.');
    const target = msg.memberId ? room.members[msg.memberId] : null;
    if (msg.memberId && target?.role !== 'player') throw new GameError('Player not found.');
    if (target) {
      // They take over this one (their other player token is put away).
      takeToken(room, token, target);
    } else {
      token.ownerId = null;
    }
    return game.commit(room);
  },

  'area:add': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requirePerson(me);
    const a = msg.area;
    const token = a?.tokenId ? room.tokens[a.tokenId] : undefined;
    if (me.role === 'player' && token?.ownerId !== me.id) throw new GameError('You can only cast from your own token.');
    if (!AREA_SHAPES.includes(a?.shape)) throw new GameError('Unknown area shape.');
    const areaCast = castOf(msg.cast);
    if (areaCast && token) planUse(room, me, token, { cast: areaCast })();
    const area: Area = {
      id: `a${crypto.randomUUID().slice(0, 8)}`,
      tokenId: token?.id ?? null,
      placedBy: me.id,
      label: cleanTitle(a.label) || 'Area',
      shape: a.shape,
      sizeFt: num(a.sizeFt, 5, 500),
      ...(a.widthFt ? { widthFt: num(a.widthFt, 5, 100) } : {}),
      rangeFt: a.rangeFt === null ? null : num(a.rangeFt, 0, 30000),
      origin: { x: num(a.origin?.x, -1e4, 1e4), y: num(a.origin?.y, -1e4, 1e4) },
      target: { x: num(a.target?.x, -1e4, 1e4), y: num(a.target?.y, -1e4, 1e4) },
      at: Date.now(),
      ...(a.rounds ? { rounds: Math.round(num(a.rounds, 1, 14400)) } : {}),
    };
    room.areas = [...room.areas, area].slice(-30);
    // (one that calls for a saving throw bursts with it: see game.struck)
    const spell = areaCast && spellInfo(room, areaCast.spell);
    // (told after the area is there, so every screen knows where it bursts)
    await game.commit(room);
    if (token && spell && !needsSave(spell.index)) game.cast(room, token, { with: area.label, spell: spell.index, areaId: area.id });
    return { id: area.id } satisfies Requests['area:add']['result'];
  },

  'area:remove': async (ctx, msg) => {
    const { game, room, me } = ctx;
    const area = room.areas.find((x) => x.id === msg.areaId);
    if (!area) return null;
    if (me?.role !== 'dm' && area.placedBy !== me?.id) throw new GameError('Only the Dungeon Master or the caster can remove this.');
    room.areas = room.areas.filter((x) => x.id !== area.id);
    for (const t of Object.values(room.tokens)) if (t.concentration?.areaId === area.id) endConcentration(room, t);
    return game.commit(room);
  },
} satisfies Handlers;

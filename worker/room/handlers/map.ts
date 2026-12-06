import { npcGroup } from '../../../shared/art.ts';
import { SPIRITUAL_WEAPON, sameSide } from '../../../shared/spells.ts';
import { MIN_TOKEN_GAP, type Point, clampToBoard, dist, onBoard } from '../../../shared/geometry.ts';
import { blockedBy } from '../../../shared/places.ts';
import type { Area, Requests, Token } from '../../../shared/protocol.ts';
import { moveCostFt } from '../../../shared/terrain.ts';
import { armed, crossesTrap } from '../../../shared/traps.ts';
import { CELL, REGION } from '../../../shared/vision.ts';
import { AREA_SHAPES, castOf, cleanName, cleanTitle, num, requirePerson, requireRole, sanitizeStats } from '../clean.ts';
import type { Game } from '../game.ts';
import { growLandNear } from '../places.ts';
import { endConcentration, hasCondition, hpOf, planUse, releaseGrapple, removeFromCombat, speedOf } from '../rules.ts';
import { addToken, freeSpot, roomySpot, takeToken } from '../tokens.ts';
import { notice, springTrap } from '../traps.ts';
import { GameError, type Handlers, type StoredRoom } from '../types.ts';

/** Someone left an enemy's reach without Disengaging: tell whoever controls the enemy. */
function opportunityAlerts(game: Game, room: StoredRoom, mover: Token, to: Point) {
  const reachUnits = 1 + 0.9; // 5 ft reach, edge to edge
  for (const other of Object.values(room.tokens)) {
    if (other.id === mover.id || other.left || hasCondition(other, 'unconscious', 'dead', 'incapacitated', 'paralyzed', 'stunned')) continue;
    const enemies = (mover.kind === 'player') !== (other.kind === 'player') && other.kind !== 'npc' && mover.kind !== 'npc';
    if (!enemies || room.combat?.used[other.id]?.reaction) continue;
    if (dist(other, mover) <= reachUnits && dist(other, to) > reachUnits) {
      const text = `${mover.name} left ${other.name}'s reach: ${other.name} can make an opportunity attack (uses its reaction).`;
      const controllers = other.ownerId ? [other.ownerId] : Object.values(room.members).filter((m) => m.role === 'dm').map((m) => m.id);
      game.sendTo(room, (m) => controllers.includes(m.id), { type: 'notice', text });
    }
  }
}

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
    const spot = clampToBoard(to, room.board);
    // A Spiritual Weapon is a floating force, not a creature: it doesn't block the way.
    const blocker = Object.values(room.tokens).find((t) => t.id !== token.id && t.summon?.spell !== SPIRITUAL_WEAPON && dist(t, spot) < MIN_TOKEN_GAP);
    if (blocker) throw new GameError(`${blocker.name} is in the way.`);
    // Walls block players (the DM can put tokens anywhere).
    const blocked = me.role === 'player' ? blockedBy(room.places[room.placeId], token, spot) : null;
    if (blocked) throw new GameError(blocked === 'door' ? 'A closed door is in the way.' : 'A wall is in the way.');
    // In combat, movement is counted per turn; players may only move on their own turn.
    const combat = room.combat;
    if (combat && combat.round > 0) {
      const current = combat.order[combat.turn]?.tokenId;
      if (me.role === 'player' && current !== token.id) throw new GameError("It's not your turn.");
      if (current === token.id) {
        if (me.role === 'player' && hasCondition(token, 'grappled', 'restrained', 'paralyzed', 'stunned', 'unconscious', 'petrified', 'dead')) {
          throw new GameError(`${token.name} can't move right now (${(token.conditions ?? []).join(', ')}).`);
        }
        // Standing up from Prone costs half your speed.
        if (hasCondition(token, 'prone')) {
          combat.moved[token.id] = (combat.moved[token.id] ?? 0) + Math.floor(speedOf(room, token) / 2);
          token.conditions = (token.conditions ?? []).filter((c) => c !== 'prone');
        }
        // Difficult terrain (rubble, mud, a river, Web…) costs double.
        // Spirit Guardians halve an enemy's Speed inside: like difficult ground, moving there costs double.
        const slowing = room.areas.map((a) => (a.pulse && a.tokenId && room.tokens[a.tokenId] && !sameSide(room.tokens[a.tokenId], token) && a.tokenId !== token.id ? { ...a, label: 'difficult' } : a));
        const cost = moveCostFt(room.places[room.placeId], slowing, token, spot);
        // Dragging someone you grapple costs double too.
        const dragging = Object.values(room.tokens).some((t) => t.grappledBy?.id === token.id);
        const moved = (combat.moved[token.id] ?? 0) + cost.feet * (dragging ? 2 : 1);
        const limit = Math.max(0, speedOf(room, token) - 5 * (token.exhaustion ?? 0)) * (combat.used[token.id]?.dash ? 2 : 1);
        if (me.role === 'player' && moved > limit + 0.5) {
          throw new GameError(`Only ${Math.max(0, Math.floor(limit - (combat.moved[token.id] ?? 0)))} ft of movement left this turn${cost.difficult ? ' (difficult terrain costs double)' : ''}.`);
        }
        combat.moved[token.id] = moved;
      }
    }
    if (combat && combat.round > 0 && !combat.used[token.id]?.disengage) opportunityAlerts(game, room, token, spot);
    // A grappler drags whoever it holds along; anyone else moving apart breaks the hold.
    for (const held of Object.values(room.tokens)) {
      if (held.grappledBy?.id !== token.id) continue;
      const to = clampToBoard({ x: held.x + spot.x - token.x, y: held.y + spot.y - token.y }, room.board);
      if (!blockedBy(room.places[room.placeId], held, to) && !Object.values(room.tokens).some((t) => t.id !== held.id && t.id !== token.id && dist(t, to) < MIN_TOKEN_GAP)) {
        held.x = to.x;
        held.y = to.y;
      } else releaseGrapple(held);
    }
    // Walking into a trap sets it off (a pit stops you where it is).
    const place = room.places[room.placeId];
    const trap = token.kind === 'player' ? (place.traps ?? []).filter((t) => armed(t) && crossesTrap(t, token, spot)).sort((a, b) => dist(token, a) - dist(token, b))[0] : undefined;
    const end = trap && (trap.kind === 'pit' || trap.kind === 'spiked-pit') ? { x: trap.x, y: trap.y } : spot;
    token.x = end.x;
    token.y = end.y;
    // An emanation (Spirit Guardians) goes wherever its caster goes.
    room.areas = room.areas.map((a) => (a.tokenId === token.id && a.shape === 'emanation' && !a.done ? { ...a, origin: { x: end.x, y: end.y }, target: { x: end.x, y: end.y } } : a));
    if (token.grappledBy && (!room.tokens[token.grappledBy.id] || dist(token, room.tokens[token.grappledBy.id]) > 1.7)) releaseGrapple(token);
    if (trap) springTrap(game, room, place, trap, token);
    if (token.kind === 'player') {
      notice(game, room, token);
      growLandNear(game, room, [end]);
    }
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

  'land:explore': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const x = num(msg.x, 0, 1e6);
    const y = num(msg.y, 0, 1e6);
    growLandNear(game, room, [{ x, y }]);
    return game.commit(room);
  },

  'token:add': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const kind = msg.kind === 'npc' || msg.kind === 'monster' ? msg.kind : 'monster';
    let name = cleanName(msg.name) || (kind === 'npc' ? 'NPC' : 'Monster');
    // Two tokens with one name can't be told apart: a person gets their full name, others a number.
    const names = new Set(Object.values(room.tokens).map((t) => t.name));
    if (names.has(name)) {
      const npc = kind === 'npc' && typeof msg.npcId === 'string' ? room.places[room.placeId].npcs.find((n) => n.id === msg.npcId) : undefined;
      const full = npc && cleanName(npc.name);
      if (full && !names.has(full)) name = full;
      else {
        let n = 2;
        while (names.has(`${name} ${n}`)) n++;
        name = `${name} ${n}`;
      }
    }
    const wanted = msg.x !== undefined && msg.y !== undefined ? { x: num(msg.x, 0, room.board.w), y: num(msg.y, 0, room.board.h) } : room.view;
    // Put by the party (no spot given), or an NPC: a little apart from the party. A spot the DM chose: as close to it as fits.
    const hex = kind === 'npc' || msg.x === undefined || msg.y === undefined ? roomySpot(room, wanted) : freeSpot(room, wanted);
    const token = addToken(room, {
      name,
      kind,
      color: typeof msg.color === 'string' && /^#[0-9a-f]{6}$/i.test(msg.color) ? msg.color : '#555555',
      ownerId: null,
      ...hex,
    });
    if (msg.stats) token.stats = sanitizeStats(msg.stats);
    if (msg.speedFt !== undefined) token.speedFt = num(msg.speedFt, 0, 300);
    const person = typeof msg.npcId === 'string' ? room.places[room.placeId].npcs.find((n) => n.id === msg.npcId) : undefined;
    if (person) {
      token.npcId = person.id;
      // Their job's look (an innkeeper, a guard…) for their picture; the job itself is no secret.
      token.look = npcGroup(person.role);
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
    await game.commit(room);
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

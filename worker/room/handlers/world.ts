import { npcGroup } from '../../../shared/art.ts';
import { NEAR } from '../../../shared/errands.ts';
import { COMMONER_STATS, MAX_NPCS, folkAt, wakeFolk } from '../../../shared/folk.ts';
import { clampToBoard, dist } from '../../../shared/geometry.ts';
import { generateFor, generatePlace } from '../../../shared/generate.ts';
import { type Feature, type GenerateKind, PLACE_KINDS, ensureDoorIds, inBuilding, insideDoor } from '../../../shared/places.ts';
import type { PendingTrip, Requests, StoredPlace } from '../../../shared/protocol.ts';
import { REGION as TRAVEL_REGION } from '../../../shared/travel.ts';
import { BUILDING_KINDS, clampTo, cleanTitle, num, requirePerson, requireRole, roundNumbers, sanitizeContext, sanitizeFeatures, sanitizeNpcs } from '../clean.ts';
import { MAX_PLACES, goTo, newPlaceId, regionSeed, rootOf, travel } from '../places.ts';
import { setDown } from '../../../shared/arrive.ts';
import { addToken, freeSpot, uniqueName } from '../tokens.ts';
import { addSurprises } from '../traps.ts';
import { turnToParty } from '../turning.ts';
import { GameError, type Handlers } from '../types.ts';

/** Places (making, entering, editing) and travel on the regional map. */
export const worldRequests = {
  'travel:pin': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    if (!room.places[msg.placeId]) throw new GameError('Place not found.');
    room.region = regionSeed(room);
    room.pins = { ...(room.pins ?? {}), [msg.placeId]: { x: Math.round(num(msg.x, 0, TRAVEL_REGION.w) * 10) / 10, y: Math.round(num(msg.y, 0, TRAVEL_REGION.h) * 10) / 10 } };
    return game.commit(room);
  },

  'travel:map': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    room.region = Math.floor(num(msg.seed, 0, 2 ** 31 - 1));
    return game.commit(room);
  },

  'travel:show': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    room.regionShown = msg.on === true;
    return game.commit(room);
  },

  'travel:known': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const place = room.places[msg.placeId];
    if (!place || place.parentId || place.roadside) throw new GameError('Place not found.');
    room.known = { ...(room.known ?? {}), [place.id]: msg.known === true };
    return game.commit(room);
  },

  'travel:go': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const dest = room.places[msg.placeId];
    if (!dest) throw new GameError('Place not found.');
    const from = rootOf(room, room.placeId);
    if (from === msg.placeId) throw new GameError('The party is already there.');
    const trip: PendingTrip = {
      to: msg.placeId,
      from,
      pace: (['slow', 'normal', 'fast'] as const).find((p) => p === msg.pace) ?? 'normal',
      ground: msg.ground === 'rough' ? 'rough' : 'road',
      seed: Math.floor(num(msg.seed, 0, 2 ** 31)),
      encounters: msg.encounters !== false,
      after: -1,
    };
    travel(game, room, trip, msg.stopAt === undefined ? undefined : Math.floor(num(msg.stopAt, 0, 100)));
    return game.commit(room);
  },

  'travel:resume': async (ctx) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    if (!room.trip || !room.places[room.trip.to]) throw new GameError('No trip to carry on.');
    travel(game, room, room.trip);
    return game.commit(room);
  },

  'travel:cancel': async (ctx) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    room.trip = null;
    return game.commit(room);
  },

  'place:generate': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    if (Object.keys(room.places).length >= MAX_PLACES) throw new GameError(`A campaign can have up to ${MAX_PLACES} places. Delete some first.`);
    const context = sanitizeContext(msg.context);
    const seed = Math.floor(num(msg.seed, 0, 2 ** 31));
    const name = cleanTitle(msg.name);
    const id = newPlaceId(room);
    let place: StoredPlace;
    if (msg.entranceId) {
      const here = room.places[room.placeId];
      const entrance = here.entrances.find((e) => e.id === msg.entranceId);
      if (!entrance) throw new GameError('Entrance not found.');
      if (entrance.kind === 'exit') throw new GameError('That is the way back out.');
      if (entrance.embedded) throw new GameError('That building is already on this map: walk in.');
      if (entrance.targetId && room.places[entrance.targetId]) throw new GameError('That place has been made already.');
      const made = generateFor(entrance, here, seed, context);
      place = { ...made, ...(name ? { name } : {}), id, parentId: here.id, parentEntranceId: entrance.id };
      for (const e of place.entrances) if (e.kind === 'exit') e.targetId = here.id;
      // The people who live or work there are found inside.
      if (entrance.kind === 'building') {
        place.npcs = here.npcs.filter((n) => n.entranceId === entrance.id).map(({ entranceId: _, ...n }) => n);
        here.npcs = here.npcs.filter((n) => n.entranceId !== entrance.id);
      }
      entrance.targetId = id;
      game.touchPlace(room, here.id);
    } else {
      const kind: GenerateKind = PLACE_KINDS.map((p) => p.kind).find((k) => k === msg.kind) ?? 'blank';
      const building = BUILDING_KINDS.find((b) => b === msg.building) ?? 'house';
      place = { ...generatePlace(kind, seed, context, name || undefined, building), id, parentId: null, parentEntranceId: null };
    }
    ensureDoorIds(place.features);
    addSurprises(place, seed);
    room.places[id] = roundNumbers(place);
    game.touchPlace(room, id);
    if (msg.go) goTo(game, room, id);
    await game.commit(room);
    return { placeId: id } satisfies Requests['place:generate']['result'];
  },

  'place:go': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    if (!room.places[msg.placeId]) throw new GameError('Place not found.');
    goTo(game, room, msg.placeId);
    return game.commit(room);
  },

  'place:enter': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requirePerson(me);
    const here = room.places[room.placeId];
    const entrance = here.entrances.find((e) => e.id === msg.entranceId && (me.role === 'dm' || !e.hidden));
    if (!entrance) throw new GameError('Entrance not found.');
    if (me.role === 'player') {
      const who = Object.values(room.characters).find((c) => c.ownerId === me.id)?.name || me.name;
      const text = entrance.kind === 'exit' ? `${who} wants to leave (${entrance.name}).` : `${who} wants to go into ${entrance.name}.`;
      game.notifyRole(room, 'dm', text);
      return null;
    }
    if (entrance.embedded) {
      // A building on this map: the party walks in through the front door.
      // Each on a square of their own inside, clear of the furniture and the walls.
      const inside = insideDoor(here, entrance);
      const building = here.features.find((f): f is Extract<Feature, { t: 'building' }> => f.t === 'building' && !!entrance.bid && f.id === entrance.bid);
      const party = Object.values(room.tokens).filter((t) => t.kind === 'player');
      // (If a cramped cottage has no room for everyone, the rest wait just outside its door.)
      setDown(here, [{ at: inside, within: building ? (p) => inBuilding(building, p) : undefined }, { at: entrance }], party, Object.values(room.tokens), room.board);
      turnToParty(room, party);
      // The table looks at where the party now is: what the DM adds next lands there too.
      room.view = clampToBoard(inside, room.board);
      return game.commit(room);
    }
    const target = entrance.kind === 'exit' ? (entrance.targetId ?? here.parentId) : entrance.targetId;
    if (!target || !room.places[target]) throw new GameError(entrance.kind === 'exit' ? 'This place has nothing outside it yet.' : 'Nothing has been made behind this yet.');
    goTo(game, room, target);
    return game.commit(room);
  },

  'folk:wake': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const place = room.places[msg.placeId];
    if (!place) throw new GameError('Place not found.');
    // (their token goes on the map the party is on)
    if (place.id !== room.placeId) throw new GameError('The party is somewhere else.');
    const i = folkAt(place.features, { x: num(msg.x, -1e6, 1e6), y: num(msg.y, -1e6, 1e6) });
    const figure = place.features[i];
    if (figure?.t !== 'furniture') throw new GameError('There is nobody standing there.');
    if (place.npcs.length >= MAX_NPCS) throw new GameError('This place has as many people as it can keep.');
    const npc = wakeFolk(place, figure);
    place.npcs.push(npc);
    // The figure in the scenery goes: the person is a token now (never both).
    place.features.splice(i, 1);
    // (tapped while out on an errand: they stand where they were tapped, if that is anywhere near)
    const to = msg.to && { x: num(msg.to.x, 0, room.board.w), y: num(msg.to.y, 0, room.board.h) };
    const from = to && dist(to, figure) <= NEAR + 2 ? to : figure;
    const token = addToken(room, { name: uniqueName(room, npc.name.split(' ')[0], npc.name), kind: 'npc', color: '#808080', ownerId: null, ...freeSpot(room, from) });
    token.npcId = npc.id;
    token.stood = { x: token.x, y: token.y };
    // (looking the way the figure did: those pictures look down when they aren't turned)
    token.face = (Math.round((figure.a * 180) / Math.PI) + 450) % 360;
    game.touchWoken(room, place.id, { x: figure.x, y: figure.y, npc, tokenId: token.id });
    // Their job's look (an innkeeper, a guard…) for their picture; ordinary people's numbers for a fight.
    token.look = npcGroup(npc.role);
    token.stats = structuredClone(COMMONER_STATS);
    await game.commit(room);
    return { tokenId: token.id, npcId: npc.id } satisfies Requests['folk:wake']['result'];
  },

  'place:update': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const place = room.places[msg.placeId];
    if (!place) throw new GameError('Place not found.');
    if (msg.name !== undefined) {
      const name = cleanTitle(msg.name);
      if (name) {
        // the entrance that leads here takes the new name too
        const parent = place.parentId ? room.places[place.parentId] : undefined;
        const door = parent?.entrances.find((e) => e.id === place.parentEntranceId);
        if (parent && door) {
          for (const f of parent.features) if (f.t === 'building' && f.label === door.name) f.label = name;
          door.name = name;
          game.touchPlace(room, parent.id);
        }
        place.name = name;
      }
    }
    if (msg.description !== undefined) place.context.description = String(msg.description).slice(0, 500);
    if (msg.npcs !== undefined) place.npcs = sanitizeNpcs(msg.npcs);
    if (msg.encounters !== undefined) {
      place.encounters = (Array.isArray(msg.encounters) ? msg.encounters : []).slice(0, 30).flatMap((e) =>
        typeof e?.monster === 'string' && /^[a-z0-9-]{1,60}$/.test(e.monster)
          ? [{ monster: e.monster, count: Math.round(num(e.count, 1, 20)), x: num(e.x, 0, place.size.w), y: num(e.y, 0, place.size.h) }]
          : [],
      );
    }
    if (msg.entrance) {
      const e = place.entrances.find((x) => x.id === msg.entrance!.entranceId);
      if (!e) throw new GameError('Entrance not found.');
      if (msg.entrance.name !== undefined) e.name = cleanTitle(msg.entrance.name) || e.name;
      if (msg.entrance.hidden !== undefined) e.hidden = !!msg.entrance.hidden || undefined;
    }
    game.touchPlace(room, place.id);
    return game.commit(room);
  },

  'place:map': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const place = room.places[msg.placeId];
    if (!place) throw new GameError('Place not found.');
    // (a copy from before the villagers moved would bring them back twice, or lose them)
    if (msg.slot !== place.slot) throw new GameError('The villagers have moved on. Make that change again.');
    const bound = { w: place.size.w, h: place.size.h };
    place.features = sanitizeFeatures(msg.features, bound);
    ensureDoorIds(place.features);
    place.walls = (Array.isArray(msg.walls) ? msg.walls : []).slice(0, 40000).flatMap((w) =>
      Array.isArray(w) && w.length === 4 && w.every((n) => Number.isFinite(n)) ? [w.map((n, i) => Math.round(clampTo(n, i % 2 ? bound.h : bound.w) * 100) / 100)] : [],
    );
    // Entrances keep where they lead to; new ones lead nowhere yet.
    const before = new Map(place.entrances.map((e) => [e.id, e]));
    const seen = new Set<string>();
    place.entrances = (Array.isArray(msg.entrances) ? msg.entrances : []).slice(0, 2000).flatMap((e) => {
      if (!e || typeof e.id !== 'string' || seen.has(e.id) || !['building', 'cave', 'deeper', 'up', 'exit'].includes(e.kind)) return [];
      seen.add(e.id);
      const old = before.get(e.id);
      return [
        {
          id: e.id.slice(0, 40),
          name: cleanTitle(e.name) || 'Door',
          kind: e.kind,
          ...(e.kind === 'building' ? { building: BUILDING_KINDS.find((b) => b === e.building) ?? 'house' } : {}),
          x: clampTo(num(e.x, -1e6, 1e6), bound.w),
          y: clampTo(num(e.y, -1e6, 1e6), bound.h),
          targetId: old?.targetId ?? (e.kind === 'exit' ? place.parentId : null),
          ...(e.hidden ? { hidden: true } : {}),
          ...(e.embedded && e.kind === 'building' ? { embedded: true } : {}),
          ...(typeof e.bid === 'string' ? { bid: e.bid.slice(0, 20) } : {}),
        },
      ];
    });
    game.touchPlace(room, place.id);
    return game.commit(room);
  },

  'place:delete': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    if (!room.places[msg.placeId]) throw new GameError('Place not found.');
    // The place and everything inside it (its buildings, cellars, deeper caves...).
    const doomed = new Set([msg.placeId]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const p of Object.values(room.places)) {
        if (p.parentId && doomed.has(p.parentId) && !doomed.has(p.id)) {
          doomed.add(p.id);
          grew = true;
        }
      }
    }
    if (doomed.has(room.placeId)) throw new GameError('The party is there right now. Take them somewhere else first.');
    for (const id of doomed) game.forgetPlace(room, id);
    for (const p of Object.values(room.places)) {
      let changed = false;
      for (const e of p.entrances) {
        if (e.targetId && doomed.has(e.targetId)) {
          e.targetId = null;
          changed = true;
        }
      }
      if (changed) game.touchPlace(room, p.id);
    }
    return game.commit(room);
  },
} satisfies Handlers;

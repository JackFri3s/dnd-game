// Bringing a townsperson to life sends only that change to screens that have the map, the
// whole map to the others, and never the person's card (their secret) to the players.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlace } from '../../shared/generate.ts';
import type { ServerMessage } from '../../shared/protocol.ts';
import { Game } from '../../worker/room/game.ts';
import type { Attachment, StoredRoom } from '../../worker/room/types.ts';

test('only the change goes out, to those who have the map; the card only to the DM', () => {
  const place = { ...generatePlace('village', 7, { description: '', mood: '', size: 'small', level: 1 }), id: 'p1', parentId: null, parentEntranceId: null };
  const member = (id: string, role: string) => ({ id, role, name: id });
  const room = {
    places: { p1: place }, placeId: 'p1', placeRev: 4, exploredRev: 1, board: place.size, tokens: {}, characters: {}, combat: null, areas: [], rolls: [],
    settings: { fog: false }, table: {}, members: { dm: member('dm', 'dm'), ana: member('ana', 'player'), late: member('late', 'player') },
  } as unknown as StoredRoom;
  const device = (clientId: string, placeRev: number) => {
    let att: Attachment = { clientId, placeRev, exploredRev: 1 };
    const got: string[] = [];
    return { got, send: (m: string) => got.push(m), deserializeAttachment: () => att, serializeAttachment: (a: Attachment) => (att = a) };
  };
  const devices = { dm: device('dm', 4), ana: device('ana', 4), late: device('late', 2) };
  const game = new Game({ getWebSockets: () => Object.values(devices) } as never, {} as never);
  const last = (d: keyof typeof devices) => {
    const msg = JSON.parse(devices[d].got.at(-1)!) as ServerMessage;
    if (msg.type !== 'room:state') throw new Error(msg.type);
    return msg.state;
  };
  const npc = { id: 'n1', name: 'Mira Holt', role: 'washer', personality: '', look: '', secret: 'owes the thieves money' };
  game.touchWoken(room, 'p1', { x: 3, y: 4, npc });
  game.broadcast(room);
  assert.deepEqual(last('dm').woken, { x: 3, y: 4, npc });
  assert.equal(last('dm').place, undefined);
  assert.deepEqual(last('ana').woken, { x: 3, y: 4 });
  assert.ok(!devices.ana.got.join().includes('thieves'), 'no secrets to the players');
  assert.ok(last('late').place && !last('late').woken, 'a screen that is further behind gets the whole map');
  // Nothing twice; and another change to the map goes out whole.
  game.broadcast(room);
  assert.ok(!last('dm').woken && !last('dm').place);
  game.touchWoken(room, 'p1', { x: 5, y: 6, npc });
  game.touchPlace(room, 'p1');
  game.broadcast(room);
  for (const d of ['dm', 'ana', 'late'] as const) assert.ok(last(d).place && !last(d).woken);
});

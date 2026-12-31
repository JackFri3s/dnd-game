// What's marked as the DM's in shared/audience.ts never reaches a player's screen.
import assert from 'node:assert/strict';
import test from 'node:test';
import { roomState, strip } from '../../shared/audience.ts';

test('what is the DM’s is left out, emptied lists stay, and what has no mark is dropped', () => {
  const sent = strip(
    {
      code: 'ABCD',
      log: [{ at: 1, text: 'secret' }],
      loot: { chest: { gold: 5 } },
      places: [{ id: 'p2' }],
      tokens: [{ id: 't', faceDm: 1, spent: 1, notListed: 'secret', stats: { ac: 12 } }],
      combat: { round: 1, together: true, used: { t: { action: true, notListed: 1 } } },
      talks: [{ key: 'k', attitude: { mira: 'hostile' } }],
      doors: { d1: { open: false, locked: true, secret: true } },
      place: { features: [{ t: 'door', x: 1, locked: true }] },
    },
    roomState,
  );
  assert.deepEqual(sent, {
    code: 'ABCD',
    places: [],
    tokens: [{ id: 't', stats: { ac: 12 } }],
    combat: { round: 1, used: { t: { action: true } } },
    talks: [{ key: 'k', attitude: {} }],
    doors: { d1: { open: false } },
    place: { features: [{ t: 'door', x: 1 }] },
  });
});

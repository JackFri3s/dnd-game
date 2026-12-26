import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { lastGame, saidNotNow, sayNotNow, stillHere, wasAway } from '../../client/src/lastGame.ts';
import { loadSession, saveSession } from '../../client/src/socket.ts';

function storage() {
  const kept = new Map<string, string>();
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
}
beforeEach(() => Object.assign(globalThis, { localStorage: storage(), sessionStorage: storage() }));

test('just in the game is not away; ten minutes later, or without a known time, it is', () => {
  saveSession({ code: 'ABCD' }, 'player');
  const last = lastGame()!;
  assert.equal(wasAway(last), false);
  assert.equal(wasAway(last, last.at! + 9 * 60_000), false);
  assert.equal(wasAway(last, last.at! + 11 * 60_000), true);
  assert.equal(wasAway({ role: 'player', code: 'ABCD' }), true);
});

test('the Main Screen is never asked, and a page of an older game changes nothing about the newer one', () => {
  saveSession({ code: 'TTTT' }, 'table');
  assert.equal(lastGame(), null);
  saveSession({ code: 'NEWW' }, 'dm');
  stillHere('dm', 'OLDD', 'The old one');
  assert.equal(loadSession('dm')!.name, undefined);
  stillHere('dm', 'NEWW', 'The new one');
  assert.deepEqual({ ...lastGame(), at: 0 }, { role: 'dm', code: 'NEWW', name: 'The new one', at: 0 });
});

test('"Not now" is about that one game', () => {
  sayNotNow('ABCD');
  assert.equal(saidNotNow({ role: 'player', code: 'ABCD' }), true);
  assert.equal(saidNotNow({ role: 'player', code: 'EFGH' }), false);
  sayNotNow(null);
  assert.equal(saidNotNow({ role: 'player', code: 'ABCD' }), false);
});

import { useEffect, useRef } from 'react';
import type { GameSnapshot, GameStore } from '../game.ts';
import { testSeat } from '../testSeat.ts';
import { combatInfo } from '../components/fight.ts';

// A frame of the test table takes its place by itself: the DM joins and makes a campaign, a test
// player joins and gets a ready character. Everything goes through the same requests as by hand.

const NAMES = { dm: 'DM', p1: 'Ana', p2: 'Ben', p3: 'Cleo', p4: 'Dov' } as const;
const CLASSES = { p1: 'fighter', p2: 'wizard', p3: 'cleric', p4: 'rogue' } as const;
/** The standard array, in place of rolled scores. */
const SCORES = [15, 14, 13, 12, 10, 8];

/** Whether the game waits for something from this player: dice, a Reaction, initiative, a roll the DM asked for, or their turn. */
function waitsFor({ state, me, asks }: GameSnapshot): boolean {
  if (asks.length) return true;
  if (!state || me?.role !== 'player') return false;
  const mine = new Set(state.tokens.filter((t) => t.ownerId === me.id).map((t) => t.id));
  const { combat, current } = combatInfo(state);
  if (combat && (combat.round === 0 ? combat.order.some((e) => mine.has(e.tokenId) && e.init === null) : !!current && mine.has(current.id))) return true;
  return !!state.attempts?.some((a) => a.stage === 'roll' && a.who.some((w) => mine.has(w.tokenId) && w.total === undefined));
}

export function useTestSeat(store: GameStore, game: GameSnapshot, linkCode: string | null) {
  const done = useRef({ joined: false, campaign: false, character: false });
  const { state, me, status } = game;

  // (after the page's own "back into the last game", which has opened the connection by now)
  useEffect(() => {
    if (!testSeat || testSeat === 'table' || !linkCode || done.current.joined || store.getSnapshot().code) return;
    done.current.joined = true;
    store.join(linkCode, { role: testSeat === 'dm' ? 'dm' : 'player', name: NAMES[testSeat], seat: null }).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (testSeat !== 'dm' || status !== 'open' || !me || !state || state.campaign || done.current.campaign) return;
    done.current.campaign = true;
    store.request('campaign:create', { name: 'Test campaign' }).catch(() => {});
  }, [status, !!me, !!state?.campaign]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const seat = testSeat;
    if (!seat || seat === 'dm' || seat === 'table' || status !== 'open' || !me || !state?.campaign || done.current.character) return;
    if (state.characters.some((c) => c.ownerId === me.id)) return;
    done.current.character = true;
    void Promise.all([import('../rules/index.ts'), import('../characters/assemble.ts')]).then(async ([{ loadRules }, { quickCharacter }]) => {
      const character = quickCharacter(await loadRules(), { classIndex: CLASSES[seat], speciesIndex: 'human' }, SCORES);
      await store.request('character:save', { character }).catch(() => {});
    });
  }, [status, !!me, !!state?.campaign]); // eslint-disable-line react-hooks/exhaustive-deps

  // The test table marks a player's button while something waits for them.
  const waiting = !!testSeat && waitsFor(game);
  useEffect(() => {
    if (testSeat) window.parent.postMessage({ testSeat, waiting }, location.origin);
  }, [waiting]);
}

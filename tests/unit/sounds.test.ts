// Which sounds play when (client/src/sounds.ts), and the shuffled piles.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blowSounds, CUES, songTitle, fightEnd, LITTLE, LITTLE_EVERY, littleSound, MOMENTS, MUSIC, MUSICS, AMBIENCES, Pile, PLACES, soundScene, spotOf } from '../../client/src/sounds.ts';
import { generatePlace } from '../../shared/generate.ts';
import type { RoomState } from '../../shared/protocol.ts';
import { cleanPlaying, cleanSound } from '../../worker/room/clean.ts';
import { forPlayers } from '../../worker/room/players.ts';
import type { StoredRoom } from '../../worker/room/types.ts';

const ctx = { description: '', mood: 'peaceful', size: 'medium' as const, level: 1 };
const state = (kind: 'village' | 'town' | 'wild' | 'cave' | 'building', more: Record<string, unknown> = {}, building: 'inn' | 'house' = 'house') =>
  ({ place: { ...generatePlace(kind, 7, ctx, undefined, building), id: 'p1' }, tokens: [], members: [], characters: [], combat: null, settings: { time: 'day', weather: 'clear' }, ...more }) as unknown as RoomState;
const hero = (x: number, y: number, conditions: string[] = []) => ({ id: 'a', kind: 'player', ownerId: 'm1', x, y, conditions });
const members = [{ id: 'm1', role: 'player', connected: true }];

test('a pile plays everything once before anything again, and never the same twice in a row', () => {
  const all = ['a', 'b', 'c', 'd'];
  const pile = new Pile(all);
  let last = '';
  for (let round = 0; round < 50; round++) {
    const heard = all.map(() => pile.next()!);
    assert.deepEqual([...heard].sort(), all);
    for (const f of heard) {
      assert.notEqual(f, last);
      last = f;
    }
  }
  assert.equal(new Pile([]).next(), undefined);
  const one = new Pile(['x']);
  assert.deepEqual([one.next(), one.next()], ['x', 'x']);
});

test('every place and every kind of music has something to play, and the server knows them all', () => {
  for (const { id } of AMBIENCES) {
    if (id !== 'none') assert.ok(PLACES[id]!.length >= 2, `${id} has at least two recordings`);
    assert.equal(cleanSound({ ambience: id }).ambience, id);
  }
  for (const { id } of MUSICS) {
    if (id !== 'off') assert.ok(MUSIC[id].length >= 3, `${id} has at least three pieces`);
    assert.equal(cleanSound({ music: id }).music, id);
  }
  const files = [PLACES, LITTLE, MUSIC, MOMENTS].flatMap((o) => Object.values(o).flat());
  for (const f of files) assert.match(f, /^snd-[a-z0-9-]{1,60}\.mp3$/);
});

test('the sound follows where the party is, the weather and the hour', () => {
  assert.equal(spotOf(state('village')).ambience, 'village');
  assert.equal(spotOf(state('wild')).ambience, 'forest');
  assert.equal(spotOf(state('cave')).ambience, 'cave');
  assert.equal(spotOf(state('building', {}, 'inn')).ambience, 'tavern');
  assert.equal(spotOf(state('building')).ambience, 'home');
  assert.equal(spotOf(state('village', { settings: { time: 'night', weather: 'clear' } })).ambience, 'night');
  assert.equal(spotOf(state('village', { settings: { time: 'night', weather: 'rain' } })).ambience, 'rain');
  assert.equal(spotOf(state('cave', { settings: { time: 'night', weather: 'rain' } })).ambience, 'cave');
});

test('inside the inn of a village it sounds like the inn, even in the rain', () => {
  const s = state('village', { members, settings: { time: 'day', weather: 'rain' } });
  const inn = s.place!.features.find((f) => f.t === 'building' && f.type === 'inn');
  assert.ok(inn?.t === 'building');
  const { x, y } = { x: inn.poly.reduce((a, p) => a + p.x, 0) / inn.poly.length, y: inn.poly.reduce((a, p) => a + p.y, 0) / inn.poly.length };
  const outside = spotOf(s);
  const inside = spotOf({ ...s, tokens: [hero(x, y)] } as unknown as RoomState);
  assert.equal(outside.ambience, 'rain');
  assert.equal(inside.ambience, 'tavern');
  assert.notEqual(inside.visit, outside.visit);
  assert.equal(soundScene({ ...s, tokens: [hero(x, y)] } as unknown as RoomState).music, 'inn');
});

test('by the market stalls it sounds like a market', () => {
  const s = state('town', { members });
  const stall = s.place!.features.find((f) => f.t === 'furniture' && f.kind === 'market stall');
  assert.ok(stall?.t === 'furniture', 'a town has a market');
  assert.equal(spotOf({ ...s, tokens: [hero(stall.x, stall.y)] } as unknown as RoomState).ambience, 'market');
});

test('music: a fight comes first, the DM’s choice before anything, and old choices go back to automatic', () => {
  const combat = { round: 1, turn: 0, order: [], moved: {}, used: {} };
  assert.equal(soundScene(state('village')).music, 'town');
  assert.equal(soundScene(state('village', { combat })).music, 'battle');
  assert.equal(soundScene(state('village', { combat, settings: { sound: { music: 'sad' } } })).music, 'sad');
  assert.equal(soundScene(state('village', { settings: { sound: { music: 'calm' } } })).music, 'town');
});

test('the end of a fight: victory, defeat, or neither', () => {
  const foe = (conditions: string[]) => ({ id: 'm', kind: 'monster', x: 0, y: 0, conditions });
  const combat = { round: 2, turn: 0, order: [{ tokenId: 'a', init: 9 }, { tokenId: 'm', init: 5 }], moved: {}, used: {}, defeated: [{ id: 'm', name: 'Goblin', xp: 50 }] };
  const s = (tokens: unknown[], c: unknown) => state('wild', { tokens, combat: c, members });
  const won = [hero(0, 0), foe(['unconscious'])];
  assert.equal(fightEnd(s(won, combat), s(won, null)), 'victory');
  assert.equal(fightEnd(s(won, combat), s(won, combat)), null);
  const fled = [hero(0, 0), foe([])];
  assert.equal(fightEnd(s(fled, combat), s(fled, null)), null);
  const lost = [hero(0, 0, ['unconscious']), foe([])];
  assert.equal(fightEnd(s(lost, combat), s(lost, null)), 'defeat');
});

test('small sounds go by the clock: the same on every device, all of them heard, never twice in a row', () => {
  for (const [a, files] of Object.entries(LITTLE)) {
    let last = '';
    const heard = new Set<string>();
    for (let stretch = 90_000_000; stretch < 90_000_000 + files.length * 20; stretch++) {
      const s = littleSound(a as keyof typeof LITTLE, stretch)!;
      assert.deepEqual(littleSound(a as keyof typeof LITTLE, stretch), s);
      assert.notEqual(s.file, last, `${a}: not the same twice in a row`);
      assert.ok(s.after >= 0 && s.after < LITTLE_EVERY && s.volume <= 0.8 && Math.abs(s.pan) <= 0.7);
      heard.add((last = s.file));
    }
    assert.equal(heard.size, new Set(files).size, `${a}: all of them`);
  }
  assert.equal(littleSound('none', 5), null);
});

test('what the Main Screen says it plays is checked, and only the DM gets it', () => {
  const music = MUSIC.town[0];
  assert.deepEqual({ ...cleanPlaying({ music, place: '../secret.mp3', extra: 7, more: 'x' }) }, { place: undefined, extra: undefined, music });
  assert.equal(cleanPlaying(null), null);
  assert.equal(cleanPlaying('snd-a.mp3'), null);
  const full = state('village', { quests: [], talks: [], doors: {}, playing: { music } });
  assert.ok(!('playing' in forPlayers(full, { tokens: {} } as unknown as StoredRoom, null)));
});

test('old sound settings still load as before, and what the DM asks for is checked', () => {
  const old = { ambience: 'forest' as const, music: 'auto' as const, volume: 0.5, dice: false };
  assert.deepEqual(cleanSound(old), old);
  const scene = soundScene(state('village', { settings: { time: 'day', weather: 'clear', sound: old } }));
  assert.deepEqual([scene.gap, scene.paused, scene.musicVolume, scene.diceVolume, scene.dice], ['short', false, 1, 1, false]);
  const song = { file: CUES[0].file, n: 5 };
  assert.deepEqual(cleanSound({ song, cue: song, gap: 'long', paused: true, musicVolume: 3, skip: 2 }), { song, cue: song, gap: 'long', paused: true, musicVolume: 1, skip: 2 });
  assert.deepEqual(cleanSound({ song: { file: '../secret', n: 1 }, cue: { file: CUES[0].file, n: -1 }, gap: 'huge' as 'long', skip: 1.5 }), {});
});

test('chatter drops in a tavern only while there is a fight', () => {
  const inn = state('building', {}, 'inn');
  assert.equal(soundScene(inn).hush, false);
  assert.equal(soundScene({ ...inn, combat: { round: 1, order: [] } } as unknown as RoomState).hush, true);
});

test('each weapon and spell has its sound, and a miss a whoosh', () => {
  const heard = (move: Record<string, unknown>, result = 'hit') =>
    blowSounds({ move, on: [{ to: 'b', hit: 0, strike: { result, damage: 5 } }], start: 0, lands: 900 } as never).map((s) => s.file.replace(/^snd-|-[0-9a-f]{8}\.mp3$/g, ''));
  assert.deepEqual(heard({ act: 'swing', tool: 'longsword' }), ['sword-hit']);
  assert.deepEqual(heard({ act: 'swing', tool: 'mace', blunt: true }), ['wood-thud']);
  assert.deepEqual(heard({ act: 'swing', tool: 'greataxe' }), ['axe-chop']);
  assert.deepEqual(heard({ act: 'shoot', shot: 'arrow', draw: 0.4 }), ['bow-shot', 'arrow-hit']);
  assert.deepEqual(heard({ act: 'shoot', shot: 'arrow', draw: 0.4 }, 'miss'), ['bow-shot']);
  assert.deepEqual(heard({ act: 'bite' }, 'miss'), ['swing-miss']);
  assert.deepEqual(heard({ act: 'spell', form: 'ray', power: 'cold' }), ['ice-spell']);
  assert.deepEqual(heard({ act: 'spell', form: 'bolt', power: 'acid' }), ['spell-cast']);
});

test('a song has a readable name', () => {
  assert.equal(songTitle('snd-market-day-a0b643cf.mp3'), 'Market Day');
  assert.equal(songTitle('snd-curse-of-the-scarab-bd1b79f0.mp3'), 'Curse of the Scarab');
  assert.equal(songTitle('snd-the-bards-tale-a858b8f4.mp3'), 'The Bard’s Tale');
});

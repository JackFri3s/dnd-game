import { useEffect, useMemo, useRef, useState } from 'react';
import type { Playing, RoomState } from '../../../shared/protocol.ts';
import { sound } from '../sound.ts';
import { fightEnd, soundScene, spotOf } from '../sounds.ts';
import { useAway } from '../testSeat.ts';

/** How long the party stays somewhere before its sounds change (ms): not at every step over a doorstep. */
const SETTLE = 2500;
/** Trying again to tell the game what plays (ms). */
const REPORT_AGAIN = 5000;
/** What counts as a tap for the browser's sound rule: a finger only when it lifts, a mouse at once. */
const TAPS = ['pointerdown', 'pointerup', 'click', 'keydown'] as const;

/**
 * Plays the game's sound on this device (the Main Screen, a player at home, or the DM's
 * if they want) while `wanted`. Browsers only allow sound after a tap or a key: the first one
 * anywhere starts it, so the Main Screen needs no button for it.
 *
 * `volume`: how loud on this device, times the game's volume. `report` (Main Screen): tells the
 * game which recordings play. `along` (the DM's device): those recordings, to play the same ones;
 * null while the Main Screen plays nothing, then this device picks its own. `thrown`: this screen
 * throws the dice itself, with their sound (DiceThrows.tsx). `hint`: says so while the browser
 * keeps the sound back.
 */
export function TableSound({ state, wanted = true, volume = 1, along = null, thrown, hint, report }: { state: RoomState; wanted?: boolean; volume?: number; along?: Playing | null; thrown?: boolean; hint?: boolean; report?: (playing: Playing | null) => Promise<unknown> }) {
  const away = useAway();
  const audible = wanted && !away;
  const [running, setRunning] = useState(sound.running);
  const [playing, setPlaying] = useState<Playing>({});
  useEffect(() => {
    sound.onChange = () => setPlaying(sound.playing);
    return () => {
      sound.onChange = null;
      sound.stop();
    };
  }, []);

  // Where the party is, once they've been there a moment (another place on the map: at once).
  const now = useMemo(() => spotOf(state), [state.place, state.tokens, state.members, state.settings]); // eslint-disable-line react-hooks/exhaustive-deps
  const [spot, setSpot] = useState(now);
  const placeId = state.place?.id;
  const heardIn = useRef(placeId);
  useEffect(() => {
    const t = setTimeout(() => setSpot(now), heardIn.current === placeId ? SETTLE : 0);
    heardIn.current = placeId;
    return () => clearTimeout(t);
  }, [now.ambience, now.visit]); // eslint-disable-line react-hooks/exhaustive-deps
  const scene = soundScene(state, spot);

  useEffect(() => {
    if (!audible) {
      sound.stop();
      setRunning(false);
      return;
    }
    if (running) {
      // A phone that was locked, or in another app, may have stopped the sound: start it again.
      const back = () => !document.hidden && !sound.running && setRunning(false);
      document.addEventListener('visibilitychange', back);
      return () => document.removeEventListener('visibilitychange', back);
    }
    // (until it runs: the browser may turn the first tries down)
    const go = () => void sound.start().then(() => sound.running && setRunning(true));
    go(); // works if the browser already allows it
    for (const t of TAPS) window.addEventListener(t, go);
    return () => {
      for (const t of TAPS) window.removeEventListener(t, go);
    };
  }, [audible, running]);

  useEffect(() => {
    if (audible && running) sound.set({ ...scene, volume: scene.volume * volume }, along);
  }, [audible, running, along, volume, JSON.stringify(scene)]); // eslint-disable-line react-hooks/exhaustive-deps

  // A fight that ends well, or badly, gets its own piece (after the scene is set: it plays over that music).
  const last = useRef(state);
  useEffect(() => {
    const end = fightEnd(last.current, state);
    last.current = state;
    if (end && !away) sound.moment(end);
  }, [state]);

  // Dice clatter for each new roll (not for those from before this screen appeared).
  const heard = useRef(new Set(state.rolls.map((r) => r.id)));
  useEffect(() => {
    for (const r of state.rolls) {
      if (heard.current.has(r.id)) continue;
      heard.current.add(r.id);
      // (nor a roll only the DM knows of: the others at the table would hear it from the DM's device)
      if (!away && !thrown && !r.unseen?.by) sound.dice(r.groups.reduce((n, g) => n + g.rolls.length, 0));
    }
  }, [state.rolls]); // eslint-disable-line react-hooks/exhaustive-deps

  // (a browser that allows it needs a moment to start)
  const [waits, setWaits] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setWaits(wanted && !running), wanted && !running ? 2500 : 0);
    return () => clearTimeout(t);
  }, [wanted, running]);

  // The Main Screen says what it plays (again a little later, if the game couldn't be reached).
  const on = wanted && running;
  useEffect(() => {
    if (!report) return;
    let timer: ReturnType<typeof setTimeout>;
    const tell = () => void report(on ? playing : null).catch(() => (timer = setTimeout(tell, REPORT_AGAIN)));
    timer = setTimeout(tell, 50);
    return () => clearTimeout(timer);
  }, [on, playing.place, playing.extra, playing.music]); // eslint-disable-line react-hooks/exhaustive-deps

  if (hint && waits && wanted && !running && scene.volume > 0) return <span className="sound-hint" data-testid="sound-hint">No sound yet: press any key, or tap this screen</span>;
  // (a mark for the browser tests: sound has started, and what plays)
  return on ? <span hidden data-testid="sound-playing" data-sound={`${scene.ambience} ${scene.music}`} data-files={`${playing.place ?? ''} ${playing.extra ?? ''} ${playing.music ?? ''}`} /> : null;
}

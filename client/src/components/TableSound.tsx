import { useEffect, useRef, useState } from 'react';
import type { RoomState } from '../../../shared/protocol.ts';
import { useSettings } from '../settings.ts';
import { sound } from '../sound.ts';
import { fightEnd, soundScene, spotOf } from '../sounds.ts';

/** How long the party stays somewhere before its sounds change (ms): not at every step over a doorstep. */
const SETTLE = 2500;
/** What counts as a tap for the browser's sound rule: a finger only when it lifts, a mouse at once. */
const TAPS = ['pointerdown', 'pointerup', 'click', 'keydown'] as const;

/**
 * Plays the game's sound on this device (the Main Screen, or a player at home), unless it is
 * turned off in Settings. Browsers only allow sound after a tap or a key: the first one
 * anywhere starts it, so the Main Screen needs no button for it.
 */
export function TableSound({ state }: { state: RoomState }) {
  const wanted = useSettings().sound !== 'off';
  const [running, setRunning] = useState(sound.running);

  // Where the party is, once they've been there a moment (another place on the map: at once).
  const now = spotOf(state);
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
    if (!wanted) {
      sound.stop();
      setRunning(false);
      return;
    }
    if (running) return;
    // (until it runs: the browser may turn the first tries down)
    const go = () => void sound.start().then(() => sound.running && setRunning(true));
    go(); // works if the browser already allows it
    for (const t of TAPS) window.addEventListener(t, go);
    return () => {
      for (const t of TAPS) window.removeEventListener(t, go);
    };
  }, [wanted, running]);

  useEffect(() => {
    if (wanted && running) sound.set(scene);
  }, [wanted, running, scene.ambience, scene.visit, scene.music, scene.volume, scene.dice]); // eslint-disable-line react-hooks/exhaustive-deps

  // A fight that ends well, or badly, gets its own piece (after the scene is set: it plays over that music).
  const last = useRef(state);
  useEffect(() => {
    const end = fightEnd(last.current, state);
    last.current = state;
    if (end) sound.moment(end);
  }, [state]);

  // (a mark for the browser tests: sound has started)
  return running ? <span hidden data-testid="sound-playing" data-sound={`${scene.ambience} ${scene.music}`} /> : null;
}

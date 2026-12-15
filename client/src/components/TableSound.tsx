import { useEffect, useState } from 'react';
import type { RoomState } from '../../../shared/protocol.ts';
import { useSettings } from '../settings.ts';
import { sound, soundScene } from '../sound.ts';

/**
 * Plays the game's sound on this device (the Main Screen, or a player at home), unless it is
 * turned off in Settings. Browsers only allow sound after a tap or a key: the first one
 * anywhere starts it, so the Main Screen needs no button for it.
 */
export function TableSound({ state }: { state: RoomState }) {
  const wanted = useSettings().sound !== 'off';
  const [running, setRunning] = useState(sound.running);
  const scene = soundScene(state);

  useEffect(() => {
    if (!wanted) {
      sound.stop();
      setRunning(false);
      return;
    }
    if (running) return;
    const go = () => sound.start().then(() => setRunning(sound.running));
    void go(); // works if the browser already allows it
    window.addEventListener('pointerdown', go, { once: true });
    window.addEventListener('keydown', go, { once: true });
    return () => {
      window.removeEventListener('pointerdown', go);
      window.removeEventListener('keydown', go);
    };
  }, [wanted, running]);

  useEffect(() => {
    if (wanted && running) sound.set(scene);
  }, [wanted, running, scene.ambience, scene.music, scene.volume, scene.dice]); // eslint-disable-line react-hooks/exhaustive-deps

  // (a mark for the browser tests: sound has started)
  return running ? <span hidden data-testid="sound-playing" /> : null;
}

import { useEffect, useState } from 'react';
import type { RoomState } from '../../../shared/protocol.ts';
import { read, write } from '../socket.ts';
import { sound, soundScene } from '../sound.ts';
import { Icon } from './Icon.tsx';

const KEY = 'dnd.sound';

/**
 * Turns sound on or off on this device (the Main Screen, or a player at home), and keeps
 * what plays in step with the game. Browsers only allow sound after a tap: once it was
 * turned on, the next tap anywhere starts it again.
 */
export function SoundButton({ state, className = 'icon-btn sound-toggle', withText }: { state: RoomState; className?: string; withText?: boolean }) {
  const [wanted, setWanted] = useState(() => read(KEY) === 'on');
  const [running, setRunning] = useState(sound.running);
  const scene = soundScene(state);

  useEffect(() => {
    if (!wanted || running) return;
    const go = () => sound.start().then(() => setRunning(sound.running));
    void go(); // works if the browser already allows it
    window.addEventListener('pointerdown', go, { once: true });
    return () => window.removeEventListener('pointerdown', go);
  }, [wanted, running]);

  useEffect(() => {
    if (wanted && running) sound.set(scene);
  }, [wanted, running, scene.ambience, scene.music, scene.volume, scene.dice]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = () => {
    if (wanted) {
      sound.stop();
      setRunning(false);
      setWanted(false);
      write(KEY, 'off');
    } else {
      setWanted(true);
      write(KEY, 'on');
      void sound.start().then(() => setRunning(sound.running));
    }
  };
  return (
    <button className={className} onClick={toggle} aria-pressed={wanted} aria-label={wanted ? 'Sound off' : 'Sound on'} title={wanted ? 'Sound off' : 'Sound on'} data-testid="sound-toggle">
      <Icon name={wanted ? 'speakerOn' : 'speaker'} size={18} />
      {withText && (wanted ? ' Sound: on' : ' Sound: off')}
    </button>
  );
}

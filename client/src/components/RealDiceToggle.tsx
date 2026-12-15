import type { GameStore } from '../game.ts';
import { updateSettings, useSettings } from '../settings.ts';
import { Icon } from './Icon.tsx';

/** Switch between rolling on screen and rolling real dice (for this device). */
export function RealDiceToggle({ store }: { store: GameStore }) {
  const { dice } = useSettings();
  const real = dice === 'real';
  return (
    <button
      className={`button ${real ? 'on' : ''}`}
      aria-pressed={real}
      onClick={() => {
        updateSettings({ dice: real ? 'screen' : 'real' });
        store.syncDice();
      }}
      data-testid="real-dice-toggle"
    >
      <Icon name="dice" size={18} />
      {real ? 'Rolling real dice' : 'Roll real dice'}
    </button>
  );
}

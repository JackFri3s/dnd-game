import { useState } from 'react';
import type { DiceRoll, Token } from '../../../shared/protocol.ts';
import type { GameStore } from '../game.ts';
import { TRAPS, armed, type Trap } from '../../../shared/traps.ts';
import { Icon } from './Icon.tsx';

/** A player found a locked door: force it open, pick the lock, or break it with a weapon. */
export function StuckDoorBar({
  store,
  token,
  doorId,
  onClose,
  onResult,
}: {
  store: GameStore;
  token: Token;
  doorId: string;
  onClose: () => void;
  onResult: (roll: DiceRoll) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function attempt(how: 'force' | 'pick') {
    setBusy(true);
    try {
      const { roll, success } = await store.request('door:force', { doorId, tokenId: token.id, how });
      onResult(roll);
      setError(null);
      if (success) onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="stack-sm" data-testid="stuck-door">
      <div className="entrance-bar">
        <div className="grow">
          <strong>A locked door</strong>
          <div className="hint">Force it with Strength (Athletics), or pick the lock with thieves' tools (Dexterity). Or choose a weapon attack and tap the door to break it down.</div>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Close">
          <Icon name="close" size={18} />
        </button>
      </div>
      <div className="button-row">
        <button className="button primary" disabled={busy} onClick={() => attempt('force')} data-testid="door-force">
          Force it open
        </button>
        <button className="button" disabled={busy} onClick={() => attempt('pick')} data-testid="door-pick">
          Pick the lock
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/** A trap the party found: try to disarm it with thieves' tools. */
export function TrapBar({
  store,
  token,
  trap,
  onClose,
  onResult,
}: {
  store: GameStore;
  token: Token;
  trap: Trap;
  onClose: () => void;
  onResult: (roll: DiceRoll) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const r = TRAPS[trap.kind];
  async function disarm() {
    setBusy(true);
    try {
      const { roll, success } = await store.request('trap:disarm', { trapId: trap.id, tokenId: token.id });
      onResult(roll);
      setError(null);
      if (success) onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="stack-sm" data-testid="trap-bar">
      <div className="entrance-bar">
        <div className="grow">
          <strong>{r.name}</strong>
          <div className="hint">
            {trap.disarmed ? 'Disarmed: safe to cross.' : trap.sprung ? 'It already went off.' : "Disarm it with thieves' tools (Dexterity). Fail badly and it goes off."}
          </div>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Close">
          <Icon name="close" size={18} />
        </button>
      </div>
      {armed(trap) && (
        <button className="button primary" disabled={busy} onClick={disarm} data-testid="trap-disarm">
          Disarm it
        </button>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

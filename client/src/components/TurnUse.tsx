import { useState } from 'react';
import { combatInfo, moveLeft } from './fight.ts';
import type { RoomState, Token } from '../../../shared/protocol.ts';
import { type RulesMonster } from '../../../shared/rules.ts';
import { attacksLeft } from '../../../shared/monster-turn.ts';
import type { GameStore } from '../game.ts';
import { formatDistance, useSettings } from '../settings.ts';
import { USES, USE_NAMES } from './CombatBar.tsx';

/** Damage or healing for the creature whose turn it is (conditions and the rest: tap its name). */
export function HpChange({ store, token, onMore }: { store: GameStore; token: Token; onMore: () => void }) {
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const change = (sign: number) => {
    const n = Math.abs(parseInt(amount, 10));
    if (!n) return;
    store.request('token:hp', { tokenId: token.id, change: sign * n }).then(() => setError(null), (e: Error) => setError(e.message));
    setAmount('');
  };
  return (
    <>
      <div className="row hp-change">
        <input className="qty" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} placeholder="0" aria-label={`Hit points for ${token.name}`} />
        <button className="button small" disabled={!Number(amount)} onClick={() => change(-1)}>Damage</button>
        <button className="button small" disabled={!Number(amount)} onClick={() => change(1)}>Heal</button>
        <span className="grow" />
        <button className="text-button" onClick={onMore} data-testid="fight-conditions">Conditions</button>
      </div>
      {error && <p className="error">{error}</p>}
    </>
  );
}

/** What a creature has left this turn: movement, its action, bonus action and reaction. Marked by hand only on purpose: for a house rule, or something done at the table. */
export function TurnLeft({ store, state, token, monster }: { store: GameStore; state: RoomState; token: Token; monster?: RulesMonster }) {
  const { unit } = useSettings();
  const { used } = combatInfo(state);
  const u = used(token);
  const { left } = moveLeft(state, token);
  const more = monster && u.attacks ? attacksLeft(u, monster) : 0;
  const [byHand, setByHand] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mark = (what: (typeof USES)[number]) =>
    store.request('combat:use', { tokenId: token.id, what, value: !u[what] }).then(() => setError(null), (e: Error) => setError(e.message));
  return (
    <>
      <div className="turn-use" data-testid="turn-use" data-i18n="turn">
        <span className="turn-use-box">
          <b>{formatDistance(left, unit)}</b>
          <small>Movement</small>
        </span>
        {USES.map((w) => (
          <span key={w} className={`turn-use-box ${u[w] ? 'used' : ''}`} data-testid={`left-${w}`}>
            <b>{u[w] ? 'Used' : 'Ready'}</b>
            <small>{w === 'action' && more ? `${more} attack${more > 1 ? 's' : ''} left` : USE_NAMES[w]}</small>
          </span>
        ))}
      </div>
      <button className="text-button" onClick={() => setByHand(!byHand)} aria-expanded={byHand} data-testid="mark-by-hand">Mark by hand</button>
      {byHand && (
        <div className="stack-sm">
          <p className="hint">For a house rule, or something done at the table.</p>
          <div className="button-row">
            {USES.map((w) => (
              <button key={w} className="button small" onClick={() => mark(w)} data-testid={`mark-${w}`}>
                {u[w] ? { action: 'Give the Action back', bonus: 'Give the Bonus Action back', reaction: 'Give the Reaction back' }[w] : { action: 'Mark the Action used', bonus: 'Mark the Bonus Action used', reaction: 'Mark the Reaction used' }[w]}
              </button>
            ))}
          </div>
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </>
  );
}

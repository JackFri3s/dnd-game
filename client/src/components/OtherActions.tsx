import { useState } from 'react';
import type { DiceRoll, RoomState, Token } from '../../../shared/protocol.ts';
import type { GameStore } from '../game.ts';
import type { useTargeting } from './targeting.ts';
import { HelpButton, openRulesHelp } from './RulesHelp.tsx';
import { Icon } from './Icon.tsx';

/** Things anyone can do besides attacking and casting: Search, Help, Hide, Grapple, Shove, Ready. */
export function OtherActions({
  store,
  state,
  token,
  targeting,
  onRoll,
}: {
  store: GameStore;
  state: RoomState;
  token: Token;
  targeting?: ReturnType<typeof useTargeting>;
  onRoll?: (roll: DiceRoll) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [readying, setReadying] = useState(false);
  const [trigger, setTrigger] = useState('');
  const combat = state.combat;
  const readied = combat?.readied?.[token.id];
  const holding = state.tokens.filter((t) => t.grappledBy?.id === token.id);

  async function act(p: Promise<{ roll: DiceRoll | null }>) {
    setBusy(true);
    try {
      const r = await p;
      if (r.roll) onRoll?.(r.roll);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const simple = (what: 'hide' | 'escape' | 'release' | 'ready' | 'readied', text?: string) => act(store.request('combat:act', { what, tokenId: token.id, ...(text ? { text } : {}) }));
  const aim = (what: 'help' | 'grapple' | 'shove' | 'stabilize', label: string, shove?: 'push' | 'prone') =>
    targeting?.start({ kind: 'act', what, attackerId: token.id, label, rangeFt: 5, ...(shove ? { shove } : {}) });

  return (
    <>
      <h4 className="section-label">Other actions</h4>
      {token.grappledBy && (
        <div className="row concentration-row">
          <span className="grow">
            Grappled (escape DC {token.grappledBy.dc}) <HelpButton term="grapple" />
          </span>
          <button className="button small primary" disabled={busy} onClick={() => simple('escape')} data-testid="action-escape">
            Try to escape
          </button>
        </div>
      )}
      {holding.length > 0 && (
        <div className="row concentration-row">
          <span className="grow">Holding {holding.map((t) => t.name).join(', ')}</span>
          <button className="button small" disabled={busy} onClick={() => simple('release')} data-testid="action-release">
            Let go
          </button>
        </div>
      )}
      {readied && (
        <div className="row concentration-row">
          <span className="grow">
            Ready: <strong>{readied}</strong>
          </span>
          <button className="button small primary" disabled={busy} onClick={() => simple('readied')} data-testid="action-readied">
            It happens: act!
          </button>
        </div>
      )}
      <div className="card-grid">
        <button className="action-card" disabled={busy} onClick={() => act(store.request('explore:search', { tokenId: token.id }))} data-testid="action-search">
          <strong>Search</strong>
          <span>Perception</span>
          <span className="hint">traps, secret doors (15 ft)</span>
        </button>
        <button className="action-card" disabled={busy} onClick={() => simple('hide')} data-testid="action-hide">
          <strong>Hide</strong>
          <span>Stealth DC 15</span>
          <span className="hint">out of sight first</span>
        </button>
        {targeting && (
          <>
            <button className="action-card range" onClick={() => aim('help', 'Help')} data-testid="action-help">
              <strong>Help</strong>
              <span>an ally's next attack</span>
              <span className="hint">enemy within 5 ft</span>
            </button>
            <button className="action-card range" onClick={() => aim('grapple', 'Grapple')} data-testid="action-grapple">
              <strong>Grapple</strong>
              <span>STR/DEX save</span>
              <span className="hint">within 5 ft</span>
            </button>
            <button className="action-card range" onClick={() => aim('shove', 'Shove: push', 'push')} data-testid="action-shove">
              <strong>Shove</strong>
              <span>push 5 ft</span>
              <span className="hint">within 5 ft</span>
            </button>
            <button className="action-card range" onClick={() => aim('shove', 'Shove: knock prone', 'prone')} data-testid="action-trip">
              <strong>Knock prone</strong>
              <span>shove</span>
              <span className="hint">within 5 ft</span>
            </button>
            {state.tokens.some((t) => t.conditions?.includes('unconscious') && !t.conditions.includes('dead') && !t.conditions.includes('stable')) && (
              <button className="action-card range" onClick={() => aim('stabilize', 'Stabilize')} data-testid="action-stabilize">
                <strong>Stabilize</strong>
                <span>Medicine DC 10</span>
                <span className="hint">someone dying, within 5 ft</span>
              </button>
            )}
          </>
        )}
        {combat && (
          <button className={`action-card ${readying ? 'on' : ''}`} onClick={() => setReadying(!readying)} data-testid="action-ready">
            <strong>Ready</strong>
            <span>wait for a moment</span>
            <span className="hint">uses your reaction</span>
          </button>
        )}
      </div>
      {readying && (
        <div className="row">
          <input className="grow" value={trigger} onChange={(e) => setTrigger(e.target.value)} placeholder="When the goblin opens the door, I attack" aria-label="What you're waiting for" />
          <button
            className="button primary"
            disabled={busy}
            onClick={() => {
              setReadying(false);
              simple('ready', trigger || 'an action');
              setTrigger('');
            }}
            data-testid="ready-confirm"
          >
            Ready
          </button>
        </div>
      )}
      <p className="hint small">Walking by, characters notice hidden things with their passive Perception.</p>
      {/* One button for all the actions' explanations (six small help buttons in a row were hard to tap). */}
      <button className="text-button" onClick={() => openRulesHelp('group:Actions')} data-testid="actions-help">
        <Icon name="info" size={18} />
        What these actions do
      </button>
      {error && <p className="error">{error}</p>}
    </>
  );
}

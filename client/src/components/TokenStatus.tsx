import { useState } from 'react';
import { hpOfToken } from './fight.ts';
import { openRulesHelp } from './RulesHelp.tsx';
import type { RoomState, Token } from '../../../shared/protocol.ts';
import { type RulesData } from '../../../shared/rules.ts';
import type { GameStore } from '../game.ts';
import { roundsText, spellsOn } from '../../../shared/spells.ts';
import { SpellPills } from './Vitals.tsx';
import { Icon } from './Icon.tsx';

/** HP and conditions of a token (DM: any; player: their own). */
export function TokenStatus({ store, state, token, rules, dm }: { store: GameStore; state: RoomState; token: Token; rules: RulesData | null; dm?: boolean }) {
  const hp = hpOfToken(state, token);
  /** "(3 rds)" or "(save ends)" after a timed condition. */
  const timing = (c: string) => {
    const t = token.timed?.find((e) => e.condition === c);
    if (!t) return null;
    return <small> ({[t.rounds ? `${t.rounds} rd${t.rounds > 1 ? 's' : ''}` : '', t.save ? 'save ends' : ''].filter(Boolean).join(', ')})</small>;
  };
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: Error) => setError(e.message));
  const conditions = token.conditions ?? [];
  // A character at 0 HP who is still rolling death saves.
  const character = token.characterId ? state.characters.find((c) => c.id === token.characterId) : undefined;
  const dying = character && character.hp.current <= 0 && !conditions.includes('dead') && !conditions.includes('stable') ? character.deathSaves : null;
  const change = (sign: number) => {
    const n = Math.abs(parseInt(amount, 10));
    if (!n) return;
    run(store.request('token:hp', { tokenId: token.id, change: sign * n }));
    setAmount('');
  };
  return (
    <div className="token-status">
      {hp && (
        <div className="row">
          <span className="grow">
            <strong data-testid="token-hp">{hp.current}</strong> / {hp.max} HP{hp.temp ? ` (+${hp.temp})` : ''}
          </span>
          <input className="qty" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} placeholder="0" aria-label="HP amount" />
          <button className="button small" disabled={!Number(amount)} onClick={() => change(-1)}>Damage</button>
          <button className="button small" disabled={!Number(amount)} onClick={() => change(1)}>Heal</button>
        </div>
      )}
      {spellsOn(token, state.tokens).length > 0 && <SpellPills spells={spellsOn(token, state.tokens)} />}
      {token.concentration && (
        <p className="hint small" data-testid="token-concentration">
          Concentrating on <span translate="no">{token.concentration.spell}</span>{token.concentration.rounds ? ` (${roundsText(token.concentration.rounds)} left)` : ''}
        </p>
      )}
      {dm && dying && (
        <div className="row" data-testid="dm-dying">
          <span className="grow">
            <strong>Dying</strong> · {`${dying.successes} saved, ${dying.failures} failed`}
          </span>
          {/* The DM can roll for anyone, in a fight or not (e.g. a player who isn't at the table). */}
          <button className="button small primary" onClick={() => run(store.request('combat:deathsave', { tokenId: token.id }))} data-testid="dm-death-save">
            Roll a death save
          </button>
        </div>
      )}
      <div className="row exhaustion">
        <span className="grow">Exhaustion {token.exhaustion ? <strong>level {token.exhaustion}</strong> : <span className="hint">none</span>}</span>
        <button className="button small" disabled={!token.exhaustion} onClick={() => run(store.request('token:exhaustion', { tokenId: token.id, level: (token.exhaustion ?? 0) - 1 }))} aria-label="Less exhaustion">−</button>
        <button className="button small" disabled={(token.exhaustion ?? 0) >= 6} onClick={() => run(store.request('token:exhaustion', { tokenId: token.id, level: (token.exhaustion ?? 0) + 1 }))} aria-label="More exhaustion">+</button>
      </div>
      <div className="row">
        <span className="hint grow">Conditions</span>
        <button type="button" className="text-button" onClick={() => openRulesHelp('group:Conditions')}>
          <Icon name="info" size={18} />
          What do they do?
        </button>
      </div>
      <div className="pill-grid conditions">
        {(rules?.conditions ?? []).filter((c) => c.index !== 'exhaustion').map((c) => {
          const on = conditions.includes(c.index);
          return (
            <button
              key={c.index}
              className={`pill ${on ? 'prof on condition-on' : ''}`}
              title={c.description.replace(/\*\*/g, '')}
              onClick={() => run(store.request('token:conditions', { tokenId: token.id, conditions: on ? conditions.filter((x) => x !== c.index) : [...conditions, c.index] }))}
            >
              {c.name}
              {timing(c.index)}
            </button>
          );
        })}
      </div>
      {dm && conditions.filter((c) => c !== 'exhaustion' && c !== 'dead' && c !== 'unconscious').length > 0 && (
        <div className="stack-sm" data-testid="condition-durations">
          {conditions
            .filter((c) => c !== 'exhaustion' && c !== 'dead' && c !== 'unconscious')
            .map((c) => {
              const t = token.timed?.find((e) => e.condition === c);
              return (
                <label key={c} className="row small">
                  <span className="grow">
                    {c}
                    {t?.save ? ` · ${t.save.ability.toUpperCase()} save DC ${t.save.dc} at the end of each turn` : ''}
                  </span>
                  <select
                    value={String(t?.rounds ?? '')}
                    aria-label={`How long ${c} lasts`}
                    onChange={(e) => run(store.request('token:timed', { tokenId: token.id, condition: c, rounds: e.target.value ? Number(e.target.value) : null }))}
                  >
                    <option value="">until removed</option>
                    {t?.rounds && ![1, 2, 3, 10, 100].includes(t.rounds) && <option value={t.rounds}>{t.rounds} rounds left</option>}
                    <option value="1">1 round</option>
                    <option value="2">2 rounds</option>
                    <option value="3">3 rounds</option>
                    <option value="10">1 minute (10 rounds)</option>
                    <option value="100">10 minutes</option>
                  </select>
                </label>
              );
            })}
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

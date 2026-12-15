import { useEffect, useRef, useState } from 'react';
import type { DiceRoll, RoomState, Token } from '../../../shared/protocol.ts';
import type { Character } from '../../../shared/rules.ts';
import type { GameStore } from '../game.ts';
import { HelpButton } from './RulesHelp.tsx';
import { combatInfo } from './Combat.tsx';
import { roundsText, spellsOn } from '../../../shared/spells.ts';

/** A character at 0 hit points: dying (rolling death saves), stable, or dead. */
export function isDown(character: Character | null, token: Token | null) {
  return !!character && !!token && character.hp.current <= 0;
}

/**
 * The player's own numbers during play: hit points, AC and conditions, always in view.
 * Taking damage or being healed shows a notice for a few seconds. At 0 hit points it shows
 * the death saves instead (with the button, when a save may be rolled).
 */
export function Vitals({ store, state, token, character, onRoll }: { store: GameStore; state: RoomState; token: Token; character: Character; onRoll?: (r: DiceRoll) => void }) {
  const hp = character.hp;
  const [notice, setNotice] = useState<{ text: string; kind: 'hurt' | 'healed' } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const before = useRef<number | null>(null);

  // Compare with the last hit points seen (temporary ones count: they soak damage first).
  const total = hp.current + hp.temp;
  useEffect(() => {
    const last = before.current;
    before.current = total;
    if (last === null || last === total) return;
    setNotice(total < last ? { text: `You took ${last - total} damage`, kind: 'hurt' } : { text: `You were healed: +${total - last} HP`, kind: 'healed' });
  }, [total]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  const conditions = (token.conditions ?? []).filter((c) => c !== 'exhaustion');
  // The same spell twice (two Shields of Faith) counts once.
  const ac = character.summary.ac + (token.shielded ? 5 : 0) + (token.buffs ?? []).filter((b, i, all) => all.findIndex((x) => x.spell === b.spell) === i).reduce((a, b) => a + (b.ac ?? 0), 0);
  const spells = spellsOn(token, state.tokens);
  const pct = hp.max > 0 ? Math.max(0, Math.min(100, (hp.current / hp.max) * 100)) : 0;
  const dead = conditions.includes('dead');
  const stable = conditions.includes('stable');

  // A death save: in a fight, once on your own turn; outside a fight, whenever (no turns to wait for).
  const { combat, current, used } = combatInfo(state);
  const inFight = !!combat && combat.round > 0 && combat.order.some((e) => e.tokenId === token.id);
  const canSave = hp.current <= 0 && !dead && !stable && (!inFight || (current?.id === token.id && !used(token).deathSave));
  const saves = character.deathSaves;

  return (
    <div className="vitals" data-testid="vitals">
      <div className="vitals-row">
        <div className={`vitals-hp ${pct <= 25 ? 'low' : ''}`} data-testid="my-hp" aria-label={`Hit points ${hp.current} of ${hp.max}`}>
          <span className="vitals-bar" style={{ width: `${pct}%` }} />
          <span className="vitals-hp-text">
            {hp.current}/{hp.max}
            {hp.temp > 0 ? ` +${hp.temp}` : ''} HP
          </span>
        </div>
        <span className="seal" title="Armor Class" data-testid="my-ac">
          <b>{ac}</b>
          <small>AC</small>
        </span>
      </div>
      {(conditions.length > 0 || (token.exhaustion ?? 0) > 0) && (
        <div className="vitals-conditions" data-testid="my-conditions">
          {conditions.map((c) => (
            <span key={c} className="pill small">{c}</span>
          ))}
          {(token.exhaustion ?? 0) > 0 && <span className="pill small">{`exhaustion ${token.exhaustion}`}</span>}
        </div>
      )}
      {spells.length > 0 && <SpellPills spells={spells} />}
      {notice && (
        <div className={`hp-notice ${notice.kind}`} role="status" data-testid="hp-notice" onClick={() => setNotice(null)}>
          {notice.text}
        </div>
      )}
      {hp.current <= 0 && (
        <div className="death-state" data-testid="death-state">
          {dead ? (
            <strong>{character.name} has died.</strong>
          ) : stable ? (
            <span>
              <strong>Stable</strong>: unconscious at 0 HP, but no longer dying. Healing wakes you up.
            </span>
          ) : (
            <>
              <div className="row">
                <span className="grow">
                  <strong>Dying</strong> at 0 HP <HelpButton term="death-saves" label="death saving throws" />
                </span>
                <span className="death-marks" aria-label={`${saves.successes} successes, ${saves.failures} failures`}>
                  {[0, 1, 2].map((i) => <span key={`s${i}`} className={`diamond successes ${i < saves.successes ? 'on' : ''}`} />)}
                  {[0, 1, 2].map((i) => <span key={`f${i}`} className={`diamond failures ${i < saves.failures ? 'on' : ''}`} />)}
                </span>
              </div>
              {canSave ? (
                <button
                  className="button primary block"
                  onClick={() => store.request('combat:deathsave', { tokenId: token.id }).then(({ roll }) => (setError(null), onRoll?.(roll)), (e: Error) => setError(e.message))}
                  data-testid="death-save"
                >
                  Roll a death saving throw
                </button>
              ) : (
                <p className="hint">{inFight && current?.id === token.id ? 'Death save rolled for this turn: end your turn.' : 'You roll a death save at the start of each of your turns.'}</p>
              )}
            </>
          )}
          {error && <p className="error">{error}</p>}
        </div>
      )}
    </div>
  );
}

/** The spells working on a creature, each once: tap one to see who cast it and how long it has left. */
export function SpellPills({ spells }: { spells: ReturnType<typeof spellsOn> }) {
  const [open, setOpen] = useState<string | null>(null);
  const shown = spells.find((x) => x.spell === open);
  return (
    <div className="vitals-conditions" data-testid="spells-on">
      {spells.map((x) => (
        <button key={x.spell} type="button" className={`pill small spell-pill ${open === x.spell ? 'on' : ''}`} onClick={() => setOpen(open === x.spell ? null : x.spell)}>
          {x.spell}
        </button>
      ))}
      {shown && (
        <span className="hint small" data-testid="spell-detail">
          {[shown.by ? `from ${shown.by}` : '', shown.rounds ? `${roundsText(shown.rounds)} left` : ''].filter(Boolean).join(' · ') || 'until it ends'}
        </span>
      )}
    </div>
  );
}

import { useRef } from 'react';
import { HelpButton } from './RulesHelp.tsx';
import { useReveal } from './reveal.ts';
import type { Advantage } from '../../../shared/protocol.ts';
import { signed } from '../../../shared/rules.ts';
import { MASTERY_TEXT } from '../../../shared/mastery.ts';
import { useTargeting } from './targeting.ts';

/** While choosing a target: what's being done, advantage, and Cancel. */
export function TargetBar({ targeting }: { targeting: ReturnType<typeof useTargeting> }) {
  const { pending, error } = targeting;
  const barRef = useRef<HTMLDivElement>(null);
  useReveal(barRef, pending ? `${pending.kind}:${pending.label}` : null);
  if (!pending) return null;
  return (
    <div ref={barRef} className={`action-bar ${pending.kind === 'attack' ? 'range' : 'spell'}`} data-testid="target-bar">
      <div className="action-bar-title">
        <strong>{pending.label}</strong>
        <span className="hint">
          {pending.kind === 'attack'
            ? `${signed(pending.toHit)} to hit · ${pending.damage}${pending.sequence ? ` · ${pending.sequence.length} attacks` : ''}`
            : pending.kind === 'save'
              ? `DC ${pending.dc} ${pending.ability.toUpperCase()} save · ${pending.damage || pending.condition || 'no damage'}`
              : pending.kind === 'buff'
                ? `${pending.text} · up to ${pending.max}`
                : pending.kind === 'missile'
                ? `${pending.darts} darts of 1d4 + 1 force · they always hit`
                : pending.kind === 'weapon'
                ? `${signed(pending.toHit)} to hit · ${pending.dice}${signed(pending.damageBonus)} force${pending.again ? ' · moves 20 ft, then strikes (a Bonus Action)' : ''}`
                : pending.kind === 'teleport'
                ? `teleport up to ${pending.rangeFt} ft`
                : pending.kind === 'potion'
                ? 'give it to someone within 5 ft (a Bonus Action)'
                : pending.kind === 'revive'
                ? pending.text
                : pending.kind === 'act'
                ? { stabilize: 'Wisdom (Medicine) DC 10: they stop dying', help: 'the next attack on that enemy has advantage', grapple: 'it saves (STR or DEX) or is grappled', shove: `it saves (STR or DEX) or is ${pending.shove === 'prone' ? 'knocked prone' : 'pushed 5 ft'}` }[pending.what]
                : `heals ${pending.dice}${pending.bonus ? ` + ${pending.bonus}` : ''}`}
        </span>
      </div>
      <p className="hint">
        {pending.kind === 'buff'
          ? `Tap who it works on (${targeting.picked.length} of ${pending.max} chosen).`
          : pending.kind === 'missile'
            ? `Tap a creature for each dart (${targeting.picked.length} of ${pending.darts} aimed; darts left over go to the last one).`
            : pending.kind === 'attack' && (pending.rays ?? 1) > 1
              ? `Tap a creature for each attack (${targeting.picked.length} of ${pending.rays} aimed; you can tap the same one again).`
              : pending.kind === 'teleport'
                ? 'Tap the spot where you appear.'
                : `Tap the target on the map${pending.kind === 'attack' ? ' (or a door, to break it down)' : ''}.`}
        {AIMED.includes(pending.kind) && <> <HelpButton term="cover" label="cover" /></>}
      </p>
      {(pending.kind === 'missile' || (pending.kind === 'attack' && (pending.rays ?? 1) > 1)) && (
        <button className="button primary block" disabled={!targeting.picked.length} onClick={targeting.fireMany} data-testid="fire-many">
          {pending.kind === 'missile' ? 'Fire the darts' : 'Make the attacks'} ({targeting.picked.length})
        </button>
      )}
      {pending.kind === 'buff' && (
        <button className="button primary block" disabled={!targeting.picked.length} onClick={targeting.castBuff} data-testid="cast-buff">
          Cast on {targeting.picked.length || '…'}
        </button>
      )}
      {pending.kind === 'attack' && (
        <div className="segmented small" role="radiogroup" aria-label="Advantage">
          {([null, 'adv', 'dis'] as Advantage[]).map((a) => (
            <button key={String(a)} role="radio" aria-checked={targeting.advantage === a} className={targeting.advantage === a ? 'on' : ''} onClick={() => targeting.setAdvantage(a)}>
              {a === 'adv' ? 'Advantage' : a === 'dis' ? 'Disadvantage' : 'Normal'}
            </button>
          ))}
        </div>
      )}
      {pending.kind === 'attack' && pending.cleave && <p className="hint" data-testid="cleave-hint">Cleave: tap a second creature within 5 ft of the first one (or Cancel).</p>}
      {pending.kind === 'attack' && pending.mastery && !pending.cleave && FIGHT_ONLY.includes(pending.mastery) && !targeting.inFight && (
        <p className="hint" data-testid="mastery-fight-only">{`Weapon Mastery: ${MASTERY_TEXT[pending.mastery].name} (only in a fight)`}</p>
      )}
      {pending.kind === 'attack' && pending.mastery && !pending.cleave && pending.mastery !== 'nick' && (targeting.inFight || !FIGHT_ONLY.includes(pending.mastery)) && (
        <label className="check" title={MASTERY_TEXT[pending.mastery].text}>
          <input type="checkbox" checked={targeting.useMastery} onChange={(e) => targeting.setUseMastery(e.target.checked)} data-testid="use-mastery" /> {`Weapon Mastery: ${MASTERY_TEXT[pending.mastery].name}`} ({MASTERY_TEXT[pending.mastery].text})
        </label>
      )}
      {pending.kind === 'attack' && pending.sneak && (
        <label className="check">
          <input type="checkbox" checked={targeting.sneak} onChange={(e) => targeting.setSneak(e.target.checked)} /> {`Add Sneak Attack (${pending.sneak}, once per turn)`}
        </label>
      )}
      {error && <p className="error">{error}</p>}
      <div className="button-row">
        <button className="button" onClick={targeting.cancel}>Cancel</button>
      </div>
    </div>
  );
}

/** What cover matters for. */
const AIMED: string[] = ['attack', 'save', 'weapon'];

/** Weapon masteries that only matter in a fight (turns, a second target nearby, the next attack). */
const FIGHT_ONLY: string[] = ['cleave', 'vex', 'sap', 'slow'];

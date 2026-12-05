import { useState } from 'react';
import { SUMMONINGS } from '../../../shared/effects.ts';
import type { SpellCast, Token } from '../../../shared/protocol.ts';
import type { GameStore } from '../game.ts';
import { monsterStats, useMonsters } from './Combat.tsx';

/** Find Familiar, Animate Dead…: choose the creature, and it appears next to the caster. */
export function SummonPicker({
  store,
  token,
  spell,
  slotLevel,
  concentration,
  cast,
  onCast,
  onDone,
}: {
  store: GameStore;
  token: Token;
  spell: string;
  slotLevel: number;
  /** The spell's name, when it needs concentration (the creatures vanish when it ends). */
  concentration?: string;
  /** The action and slot it uses (checked and spent by the server). */
  cast: SpellCast;
  onCast: () => Promise<void>;
  onDone: () => void;
}) {
  const monsters = useMonsters();
  const s = SUMMONINGS[spell];
  const [pick, setPick] = useState(s.options[0]);
  const [error, setError] = useState<string | null>(null);
  const count = s.count(slotLevel);
  const m = monsters?.find((x) => x.index === pick);

  async function summon() {
    if (!m) return;
    try {
      await store.request('spell:summon', { casterId: token.id, spell, slotLevel, monster: m.index, name: m.name, stats: monsterStats(m), speedFt: m.speed.walk ?? 30, count, cast });
      if (concentration) await store.request('combat:concentrate', { tokenId: token.id, spell: concentration });
      await onCast();
      onDone();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="stack-sm summon-picker">
      <p className="hint">{s.text}</p>
      <label className="inline-label">
        {count > 1 ? `${count} ×` : 'Creature'}
        <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Creature to summon" data-testid="summon-pick">
          {s.options.map((o) => (
            <option key={o} value={o}>
              {monsters?.find((x) => x.index === o)?.name ?? o}
            </option>
          ))}
        </select>
      </label>
      {m && <p className="hint">AC {m.ac} · {m.hp} HP · speed {m.speed.walk ?? 30} ft{m.actions.length ? ` · ${m.actions.map((a) => a.name).join(', ')}` : ''}</p>}
      {error && <p className="error">{error}</p>}
      <button className="button primary important" disabled={!m} onClick={summon} data-testid="summon">
        Summon {count > 1 ? `${count} ` : ''}{m?.name ?? '…'}
      </button>
    </div>
  );
}

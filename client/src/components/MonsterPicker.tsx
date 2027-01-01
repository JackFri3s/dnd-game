import { useMemo, useState } from 'react';
import { type RulesMonster } from '../../../shared/rules.ts';
import type { GameStore } from '../game.ts';
import { useMonsters, monsterStats } from './monsters.ts';

/** Find a monster from the rules and put it on the map. */
export function MonsterPicker({ store, onAdded }: { store: GameStore; onAdded: (id: string) => void }) {
  const monsters = useMonsters();
  const [query, setQuery] = useState('');
  const [count, setCount] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const matches = useMemo(
    () => (monsters && query.length >= 2 ? monsters.filter((m) => m.name.toLowerCase().includes(query.toLowerCase())).slice(0, 8) : []),
    [monsters, query],
  );

  async function add(m: RulesMonster) {
    try {
      let last = '';
      for (let i = 1; i <= count; i++) {
        const { tokenId } = await store.request('token:add', {
          name: count > 1 ? `${m.name} ${i}` : m.name,
          kind: 'monster',
          color: '#4d4d4d',
          stats: monsterStats(m),
          speedFt: m.speed.walk ?? 30,
        });
        last = tokenId;
      }
      onAdded(last);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="stack-sm">
      <div className="inline-form">
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={monsters ? 'Search 341 monsters, e.g. goblin' : 'Loading monsters…'} aria-label="Search monsters" />
        <input className="qty" type="number" min={1} max={12} value={count} onChange={(e) => setCount(Math.max(1, Math.min(12, Number(e.target.value) || 1)))} aria-label="How many" />
      </div>
      <ul className="list compact">
        {matches.map((m) => (
          <li key={m.index}>
            <span className="grow">
              <strong>{m.name}</strong> <span className="hint">CR {m.cr} · AC {m.ac} · {m.hp} HP</span>
            </span>
            <button className="button small" onClick={() => add(m)}>Add{count > 1 ? ` ${count}` : ''}</button>
          </li>
        ))}
      </ul>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

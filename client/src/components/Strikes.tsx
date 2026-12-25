import { useEffect, useState } from 'react';
import { several } from '../../../shared/groups.ts';
import type { RoomState, Token } from '../../../shared/protocol.ts';
import { useGame, type GameStore } from '../game.ts';

// What just happened in a fight, on every screen: a number at the creature itself, and one line
// in words. Everything comes from the server's strikes (see Strike in shared/protocol.ts).

/** How long a number stays at the creature, and the line on the screen (ms). */
const NUMBER_MS = 2600;
const LINE_MS = 9000;

export type SeenStrike = ReturnType<typeof useStrikes>[number];

/** The strikes still worth showing, oldest first. `going`: its group is still attacking. */
export function useStrikes(store: GameStore) {
  const { strikes, struckAll } = useGame(store);
  const [now, setNow] = useState(Date.now());
  const recent = (s: { at: number }) => Date.now() - s.at < LINE_MS;
  // (a group's attacks stay until its last one: a Reaction in between can take a while)
  const live = new Set(strikes.filter(recent).map((s) => s.together));
  const lastGroup = strikes.filter((s) => s.together).pop()?.together;
  const fresh = strikes
    .filter((s) => recent(s) || (!!s.together && live.has(s.together)))
    .map((s) => (s.together && s.together === lastGroup && s.together !== struckAll ? { ...s, going: true } : { ...s, going: false }));
  useEffect(() => {
    // (drawn again only when something goes: the numbers, later the line. Redrawing the page
    // on a clock would make taps wait on a slow device)
    const next = Math.min(...fresh.flatMap((s) => [s.at + NUMBER_MS, s.at + LINE_MS]).filter((at) => at > Date.now()));
    if (next === Infinity) return;
    const t = setTimeout(() => setNow(Date.now()), next - Date.now() + 20);
    return () => clearTimeout(t);
  }, [now, strikes]); // eslint-disable-line react-hooks/exhaustive-deps
  return fresh;
}

/** "9", "+7", "Miss": the shortest way to say it. */
function numberOf(s: SeenStrike): { text: string; look: string } {
  if (s.healed !== undefined) return { text: `+${s.healed}`, look: 'heal' };
  if (s.damage > 0) return { text: String(s.damage), look: s.result === 'crit' ? 'crit' : 'hurt' };
  return { text: s.result === 'miss' ? 'Miss' : s.result === 'saved' ? 'Resists' : 'No damage', look: 'none' };
}

/** Numbers in one pile at a creature, before the next one starts beside it. */
const PILE = 2;

/**
 * The numbers at the creatures, inside the map's layer that moves with the camera. `at`: where a
 * token shows on this screen. Several at one creature stand on top of each other, the newest
 * highest; each keeps its place until the last of them is gone, so none jumps or covers another.
 */
export function StrikeNumbers({ strikes, tokens, at, unit }: { strikes: SeenStrike[]; tokens: Token[]; at: (t: Token) => { x: number; y: number }; unit: number }) {
  const fresh = (s: SeenStrike) => Date.now() - s.at < NUMBER_MS;
  return tokens.map((t) => {
    // Those that came so soon after each other that they show together.
    const run: SeenStrike[] = [];
    for (const s of strikes) {
      if (s.to !== t.id) continue;
      if (run.length && s.at - run[run.length - 1].at >= NUMBER_MS) run.length = 0;
      run.push(s);
    }
    if (!run.some(fresh)) return null;
    const p = at(t);
    const piles = Array.from({ length: Math.ceil(run.length / PILE) }, (_, i) => run.slice(i * PILE, (i + 1) * PILE));
    return (
      <div key={t.id} className="strike-piles" style={{ left: p.x * unit, top: (p.y - 0.35) * unit }}>
        {piles.map((pile, i) => (
          <div key={i}>
            {pile.map((s, n) => {
              const { text, look } = numberOf(s);
              return (
                <div key={n} className={`strike-number ${look} ${fresh(s) ? '' : 'gone'}`} data-testid={fresh(s) ? `strike-${t.name}` : undefined}>
                  {look === 'crit' && <small>Critical Hit</small>}
                  {text}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    );
  });
}

/** One line saying what happened last: "Mira hits the Goblin Boss with Longsword: 9 damage". */
export function StrikeLine({ state, strikes }: { state: RoomState; strikes: SeenStrike[] }) {
  const last = strikes[strikes.length - 1];
  if (!last) return null;
  const all = strikes.filter((s) => (last.together ? s.together === last.together : s.id === last.id));
  const name = (id?: string) => state.tokens.find((t) => t.id === id)?.name ?? 'Someone';
  if (last.together && (last.going || new Set(all.map((s) => s.id)).size > 1)) return <GroupLine name={name} strikes={all} />;
  const who = last.by ? name(last.by) : null;
  const roll = state.rolls.find((r) => r.id === last.id);
  const d20 = roll?.groups.length === 1 && roll.groups[0].sides === 20 ? roll.total : null;
  const down = all.filter((s) => s.fell).map((s) => name(s.to));
  const one = all.length === 1 ? all[0] : null;
  return (
    <div className="strike-line" role="status" data-testid="strike-line">
      {one ? (
        <strong>{sentence(one, who, name(one.to))}</strong>
      ) : (
        <>
          <strong>{last.how === 'trap' || !who ? last.with : `${who} casts ${last.with}`}</strong>
          {all.slice(0, 5).map((s, i) => (
            <span key={i} className={`strike-who ${numberOf(s).look}`}>
              <span translate="no">{name(s.to)}</span> <b>{numberOf(s).text}</b>
            </span>
          ))}
          {all.length > 5 && <span>{`and ${all.length - 5} more`}</span>}
        </>
      )}
      {d20 !== null && <em>{`rolled ${d20}`}</em>}
      {down.length > 0 && <strong className="strike-fell">{down.length === 1 ? `${down[0]} goes down!` : `${down.join(', ')} go down!`}</strong>}
    </div>
  );
}

/** Monsters of one kind that attacked together: what each one they went for took. */
function GroupLine({ name, strikes }: { name: (id?: string) => string; strikes: SeenStrike[] }) {
  const targets = [...new Set(strikes.map((s) => s.to))];
  const down = strikes.filter((s) => s.fell).map((s) => name(s.to));
  const by = strikes.find((s) => s.by)?.by;
  const { going } = strikes[strikes.length - 1];
  return (
    <div className="strike-line" role="status" data-testid="strike-line">
      {/* (while they are at it only that: the numbers stand at the creatures, and it is added up once, at the end) */}
      <strong>{going ? (by ? `The ${several(name(by))} attack` : 'They attack') : by ? `${several(name(by))}: ${strikes.length} attacks` : `${strikes.length} attacks`}</strong>
      {!going && targets.map((id) => {
        const damage = strikes.filter((s) => s.to === id).reduce((sum, s) => sum + s.damage, 0);
        return (
          <span key={id} className={`strike-who ${damage ? 'hurt' : 'none'}`}>
            <span translate="no">{name(id)}</span> <b>{damage || 'unhurt'}</b>
          </span>
        );
      })}
      {!going && down.length > 0 && <strong className="strike-fell">{down.length === 1 ? `${down[0]} goes down!` : `${down.join(', ')} go down!`}</strong>}
    </div>
  );
}

function sentence(s: SeenStrike, who: string | null, to: string): string {
  const by = who ?? 'Someone';
  if (s.healed !== undefined) return who && s.by !== s.to ? `${by} heals ${to}: ${s.healed} HP` : `${to} regains ${s.healed} HP`;
  if (s.how === 'trap') return s.damage > 0 ? `${s.with}: ${to} takes ${s.damage} damage` : `${s.with}: ${to} gets away unhurt`;
  if (s.result === 'miss') return `${by} misses ${to} with ${s.with}`;
  if (s.result === 'saved' && !s.damage) return `${to} resists ${s.with}`;
  if (s.result === 'failed' && !s.damage) return `${s.with} works on ${to}`;
  if (s.result === 'saved' || s.result === 'failed') return `${s.with}: ${to} takes ${s.damage} damage`;
  return `${s.result === 'crit' ? 'Critical Hit! ' : ''}${by} hits ${to} with ${s.with}: ${s.damage} damage`;
}

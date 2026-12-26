import { useState, type ReactNode } from 'react';
import { dist, inRange, type Point } from '../../../shared/geometry.ts';
import { type Step, squaresBetween } from '../../../shared/grid.ts';
import { reachable } from '../../../shared/movement.ts';
import { heightAt } from '../../../shared/rampart.ts';
import type { DiceRoll, RoomState, Token } from '../../../shared/protocol.ts';
import type { RulesMonster } from '../../../shared/rules.ts';
import type { GameStore } from '../game.ts';
import { attacksOf } from '../../../shared/monster-turn.ts';
import { combatInfo, hpOfToken, multiattackLeft, parseDamageText, strikeStep, whyNotNow } from './Combat.tsx';

// The monster helper: on a monster's turn, suggests whom to go for and how,
// and does it in one tap (move into reach, then attack). The DM can always do it by hand.

export interface Plan {
  target: Token;
  attack: { label: string; toHit: number; damage: string; extra?: { count: number; sides: number; type: string }[]; rangeFt: number; longFt?: number; melee: boolean }[];
  name: string;
  /** Where to move first (null: stay). */
  moveTo: Point | null;
  moveFt: number;
  /** The attack can't reach this turn. */
  short: boolean;
  blocked: boolean;
}

const OUT_OF_PLAY = ['dead', 'invisible'];

/** Whom a monster may go for: those still standing first, then the closest. */
export function targetsFor(state: RoomState, me: Token): Token[] {
  const enemies = state.tokens.filter((t) => t.kind === 'player' && !t.hidden && !t.left && !(t.conditions ?? []).some((c) => OUT_OF_PLAY.includes(c)));
  const alive = enemies.filter((t) => (hpOfToken(state, t)?.current ?? 1) > 0);
  return (alive.length ? alive : enemies).sort((a, b) => dist(me, a) - dist(me, b));
}

/** What a monster does this turn: against `want`, or else the closest it can get to. */
export function planFor(state: RoomState, me: Token, monster: RulesMonster, want?: Token): Plan | null {
  const pool = want ? [want] : targetsFor(state, me).slice(0, 3);
  if (!pool.length) return null;

  const sequence = (prefer?: string) => multiattackLeft(state, me, monster, prefer);
  const first = sequence();
  const melee = attacksOf(monster).filter((a) => a.reach && !a.range).map(strikeStep);
  const ranged = attacksOf(monster).filter((a) => a.range).map(strikeStep);
  if (!melee.length && !ranged.length) return null;

  const { movedFt } = combatInfo(state);
  const left = Math.max(0, me.speedFt - movedFt(me));
  const place = state.place ? { ...state.place, doors: state.doors } : undefined;
  const at = (p: Step) => ({ ...me, x: p.x, y: p.y, up: p.up });
  // Square by square around walls and creatures, worked out once and only when it has to move.
  let walk: ReturnType<typeof reachable> | null = null;
  const spots = () =>
    (walk ??= reachable({ board: state.board, place: place ?? null, areas: state.areas, tokens: state.tokens }, me, left).filter((r) => r.squares > 0)
      // (the bridge over a gate only from up there: a move to that square from the ground stays on the ground)
      .filter((r) => !!r.at.up === !!heightAt(place?.features, r.at, !!me.up)));

  const against = (target: Token): Plan => {
    const inReach = (s: { rangeFt: number }, from: Point) => inRange(from, target, s.rangeFt);
    const several = (list: Plan['attack']) => (list.length > 1 ? { list, name: 'Multiattack' } : null);
    const best = (from: Point) => {
      if (first.length && first.every((s) => inReach(s, from))) return several(first) ?? { list: first, name: first[0].label };
      const s = melee.find((x) => inReach(x, from)) ?? ranged.find((x) => inReach(x, from));
      if (!s) return null;
      // (a Multiattack that may choose is made with whatever reaches: every shot from afar)
      const same = sequence(s.label);
      return (same.every((x) => x.label === s.label) ? several(same) : null) ?? { list: [s], name: s.label };
    };
    // In range already with something?
    const here = best(me);
    if (here) return { target, attack: here.list, name: here.name, moveTo: null, moveFt: 0, short: false, blocked: false };
    // Close in: the cheapest square from which it can attack, otherwise the square nearest its target.
    const ready = spots().filter((r) => best(at(r.at))).sort((a, b) => a.squares - b.squares || dist(a.at, target) - dist(b.at, target))[0];
    const now = squaresBetween(me, target);
    const closer = spots()
      .filter((r) => squaresBetween(at(r.at), target) < now)
      .sort((a, b) => squaresBetween(at(a.at), target) - squaresBetween(at(b.at), target) || a.squares - b.squares)[0];
    const go = ready ?? closer;
    const after = go ? best(at(go.at)) : null;
    const plan = after ?? several(first) ?? { list: [melee[0] ?? ranged[0]], name: (melee[0] ?? ranged[0]).label };
    return {
      target,
      attack: plan.list,
      name: plan.name,
      moveTo: go ? go.at : null,
      moveFt: go ? go.squares * 5 : 0,
      short: !after,
      // Nowhere nearer to go: walls (or others) are in the way.
      blocked: !go && left >= 5,
    };
  };
  const nearest = against(pool[0]);
  if (!nearest.short) return nearest;
  for (const t of pool.slice(1)) {
    const p = against(t);
    if (!p.short) return p;
  }
  return nearest;
}

/** One of a plan's attacks, as the server wants it. */
export function strikeOf(s: Plan['attack'][number]) {
  const d = parseDamageText(s.damage);
  return { label: s.label, toHit: s.toHit, damage: d.dice, damageBonus: d.bonus, damageType: d.type, melee: s.melee, rangeFt: s.rangeFt, longFt: s.longFt, ...(s.extra?.length ? { extra: s.extra } : {}) };
}

/** `calm`: on a phone the suggestion is one line with its button at the bottom, beside `end`; the monster's other attacks (`children`) in between. */
export function MonsterHelper({ store, state, token, monster, onRoll, calm, children }: { store: GameStore; state: RoomState; token: Token; monster: RulesMonster; onRoll: (r: DiceRoll) => void; calm?: { done: boolean; end: (next: boolean) => ReactNode }; children?: ReactNode }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // (it has attacked: nothing more to suggest, its attacks below say so)
  const plan = whyNotNow(state, token, monster) ? null : planFor(state, token, monster);
  if (!plan && !calm) return null;

  async function run(move: boolean, attack: boolean) {
    if (!plan) return;
    setBusy(true);
    try {
      if (move && plan.moveTo) await store.request('token:move', { tokenId: token.id, x: plan.moveTo.x, y: plan.moveTo.y });
      if (attack && !plan.short) {
        let last: DiceRoll | null = null;
        const outcomes = [];
        for (const s of plan.attack) {
          ({ roll: last } = await store.request('combat:attack', { attackerId: token.id, targetId: plan.target.id, ...strikeOf(s) }));
          outcomes.push(...(last.outcomes ?? []).map((o) => ({ ...o, target: `${s.label}: ${o.target}` })));
        }
        if (last) onRoll(plan.attack.length > 1 ? { ...last, label: `${token.name}: ${plan.name}`, outcomes } : last);
      }
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const words = plan && (
    <>
      {plan.moveTo ? `move ${plan.moveFt} ft toward ${plan.target.name}, then ` : ''}
      {plan.short ? `it can't reach ${plan.target.name} this turn (Dash?)` : `${plan.name} on ${plan.target.name}`}
      {plan.blocked ? ' · a wall is in the way: move it by hand' : ''}
    </>
  );
  const attack = plan && !plan.short && (
    <button className="button primary" disabled={busy} onClick={() => run(true, true)} data-testid="helper-do">
      {plan.moveTo ? 'Move and attack' : `Attack ${plan.target.name}`}
    </button>
  );
  if (calm) {
    const go = !calm.done && plan && (attack || plan.moveTo) ? plan : null;
    return (
      <>
        {go && (
          <div className="row calm-idea" data-testid="monster-helper">
            <span className="grow"><span className="hint">Suggestion:</span> {words}</span>
            {go.moveTo && !go.short && (
              <button className="text-button" disabled={busy} onClick={() => run(true, false)} data-testid="helper-move">Just move</button>
            )}
          </div>
        )}
        {children}
        {error && <p className="error">{error}</p>}
        <div className="fight-foot button-row">
          {go && (attack || <button className="button primary" disabled={busy} onClick={() => run(true, false)} data-testid="helper-move">Move closer</button>)}
          {calm.end(!go)}
        </div>
      </>
    );
  }
  return (
    <div className="card stack-sm monster-helper" data-testid="monster-helper">
      <div>
        <strong>Suggestion:</strong> {words}
      </div>
      <div className="button-row">
        {attack}
        {plan!.moveTo && (
          <button className="button" disabled={busy} onClick={() => run(true, false)} data-testid="helper-move">
            Just move
          </button>
        )}
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

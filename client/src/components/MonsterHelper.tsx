import { useState } from 'react';
import { dist, inRange, type Point } from '../../../shared/geometry.ts';
import { type Step, squaresBetween } from '../../../shared/grid.ts';
import { reachable } from '../../../shared/movement.ts';
import { heightAt } from '../../../shared/rampart.ts';
import type { DiceRoll, RoomState, Token } from '../../../shared/protocol.ts';
import type { RulesMonster } from '../../../shared/rules.ts';
import type { GameStore } from '../game.ts';
import { combatInfo, hpOfToken, multiattackSequence, parseDamageText } from './Combat.tsx';

// The monster helper: on a monster's turn, suggests whom to go for and how,
// and does it in one tap (move into reach, then attack). The DM can always do it by hand.

interface Plan {
  target: Token;
  attack: { label: string; toHit: number; damage: string; extra?: { count: number; sides: number; type: string }[]; rangeFt: number; melee: boolean }[];
  name: string;
  /** Where to move first (null: stay). */
  moveTo: Point | null;
  moveFt: number;
  /** The attack can't reach this turn. */
  short: boolean;
  blocked: boolean;
}

function planFor(state: RoomState, me: Token, monster: RulesMonster): Plan | null {
  const enemies = state.tokens.filter((t) => t.kind === 'player' && !t.hidden && !(t.conditions ?? []).some((c) => c === 'dead' || c === 'invisible'));
  // Conscious enemies first, then the closest.
  const alive = enemies.filter((t) => (hpOfToken(state, t)?.current ?? 1) > 0);
  const pool = (alive.length ? alive : enemies).sort((a, b) => dist(me, a) - dist(me, b));
  const target = pool[0];
  if (!target) return null;

  const attacks = monster.actions.filter((a) => a.attack !== undefined && a.damage?.length);
  const step = (a: (typeof attacks)[number]) => ({
    label: a.name,
    toHit: a.attack!,
    damage: `${a.damage![0].dice} ${a.damage![0].type}`,
    extra: a.damage!.slice(1).filter((x) => !x.conditional).map((x) => ({ ...parseDamageText(x.dice).dice[0], type: x.type })).filter((x) => x.count),
    rangeFt: a.range?.normal ?? a.reach ?? 5,
    melee: !!a.reach && !a.range,
  });
  const multi = monster.actions.find((a) => a.name === 'Multiattack');
  const sequence = multi ? multiattackSequence(multi.desc, attacks) : [];
  const melee = attacks.filter((a) => a.reach && !a.range).map(step);
  const ranged = attacks.filter((a) => a.range).map(step);
  if (!melee.length && !ranged.length) return null;

  const { movedFt } = combatInfo(state);
  const left = Math.max(0, me.speedFt - movedFt(me));
  const place = state.place ? { ...state.place, doors: state.doors } : undefined;

  // In range already with something?
  const inReach = (s: { rangeFt: number }, from: Point) => inRange(from, target, s.rangeFt);
  const best = (from: Point) =>
    sequence.length > 1 && sequence.every((s) => inReach(s, from)) ? { list: sequence, name: 'Multiattack' } : (() => {
      const m = melee.find((s) => inReach(s, from));
      if (m) return { list: [m], name: m.label };
      const r = ranged.find((s) => inReach(s, from));
      return r ? { list: [r], name: r.label } : null;
    })();
  const here = best(me);
  if (here) return { target, attack: here.list, name: here.name, moveTo: null, moveFt: 0, short: false, blocked: false };

  // Close in, square by square around walls and creatures: the cheapest square from which it
  // can attack, otherwise the square nearest its target.
  const world = { board: state.board, place: place ?? null, areas: state.areas, tokens: state.tokens };
  const spots = reachable(world, me, left).filter((r) => r.squares > 0)
    // (the bridge over a gate only from up there: a move to that square from the ground stays on the ground)
    .filter((r) => !!r.at.up === !!heightAt(place?.features, r.at, !!me.up));
  const at = (p: Step) => ({ ...me, x: p.x, y: p.y, up: p.up });
  const ready = spots.filter((r) => best(at(r.at))).sort((a, b) => a.squares - b.squares || dist(a.at, target) - dist(b.at, target))[0];
  const now = squaresBetween(me, target);
  const closer = spots
    .filter((r) => squaresBetween(at(r.at), target) < now)
    .sort((a, b) => squaresBetween(at(a.at), target) - squaresBetween(at(b.at), target) || a.squares - b.squares)[0];
  const go = ready ?? closer;
  const after = go ? best(at(go.at)) : null;
  const plan = after ?? { list: melee.length ? (sequence.length > 1 ? sequence : [melee[0]]) : [ranged[0]], name: melee.length ? (sequence.length > 1 ? 'Multiattack' : melee[0].label) : ranged[0].label };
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
}

export function MonsterHelper({ store, state, token, monster, onRoll }: { store: GameStore; state: RoomState; token: Token; monster: RulesMonster; onRoll: (r: DiceRoll) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const plan = planFor(state, token, monster);
  if (!plan) return null;

  async function run(move: boolean, attack: boolean) {
    if (!plan) return;
    setBusy(true);
    try {
      if (move && plan.moveTo) await store.request('token:move', { tokenId: token.id, x: plan.moveTo.x, y: plan.moveTo.y });
      if (attack && !plan.short) {
        let last: DiceRoll | null = null;
        const outcomes = [];
        for (const s of plan.attack) {
          const d = parseDamageText(s.damage);
          ({ roll: last } = await store.request('combat:attack', {
            attackerId: token.id,
            targetId: plan.target.id,
            label: s.label,
            toHit: s.toHit,
            damage: d.dice,
            damageBonus: d.bonus,
            damageType: d.type,
            melee: s.melee,
            ...(s.extra?.length ? { extra: s.extra } : {}),
          }));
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

  return (
    <div className="card stack-sm monster-helper" data-testid="monster-helper">
      <div>
        <strong>Suggestion:</strong> {plan.moveTo ? `move ${plan.moveFt} ft toward ${plan.target.name}, then ` : ''}
        {plan.short ? `it can't reach ${plan.target.name} this turn (Dash?)` : `${plan.name} on ${plan.target.name}`}
        {plan.blocked ? ' · a wall is in the way: move it by hand' : ''}
      </div>
      <div className="button-row">
        {!plan.short && (
          <button className="button primary" disabled={busy} onClick={() => run(true, true)} data-testid="helper-do">
            {plan.moveTo ? 'Move and attack' : `Attack ${plan.target.name}`}
          </button>
        )}
        {plan.moveTo && (
          <button className="button" disabled={busy} onClick={() => run(true, false)} data-testid="helper-move">
            Just move
          </button>
        )}
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

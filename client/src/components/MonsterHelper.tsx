import { useState } from 'react';
import { MIN_TOKEN_GAP, dist, freeSpotNear, inRange, toUnits, type Point } from '../../../shared/geometry.ts';
import { crossesWall } from '../../../shared/places.ts';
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

  // Close in: melee if it can get there, otherwise as close as it can.
  const reachFt = Math.max(5, ...(melee.length ? melee : ranged).map((s) => s.rangeFt));
  const d = dist(me, target);
  const stopAt = melee.length ? toUnits(Math.min(reachFt, 5)) * 0.95 + 0.05 : toUnits(reachFt) * 0.9;
  const need = Math.max(0, d - stopAt);
  const go = Math.min(need, toUnits(left));
  const dir = { x: (target.x - me.x) / d, y: (target.y - me.y) / d };
  const raw = { x: me.x + dir.x * go, y: me.y + dir.y * go };
  const taken = state.tokens.filter((t) => t.id !== me.id).map((t) => ({ x: t.x, y: t.y }));
  const spot = state.place ? freeSpotNear(raw, taken, state.place.size, (p) => !!place && crossesWall(place, me, p)) : raw;
  const blocked = !!place && crossesWall(place, me, raw);
  const after = best(spot);
  const plan = after ?? { list: melee.length ? (sequence.length > 1 ? sequence : [melee[0]]) : [ranged[0]], name: melee.length ? (sequence.length > 1 ? 'Multiattack' : melee[0].label) : ranged[0].label };
  return {
    target,
    attack: plan.list,
    name: plan.name,
    moveTo: dist(spot, me) > 0.2 && dist(spot, target) >= MIN_TOKEN_GAP ? spot : null,
    moveFt: Math.round((dist(spot, me) * 5) / 5) * 5,
    short: !after,
    blocked,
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
          outcomes.push(...(last.outcomes ?? []).map((o) => ({ ...o, target: `${s.label} → ${o.target}` })));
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
          <button className="button primary important-red" disabled={busy} onClick={() => run(true, true)} data-testid="helper-do">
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

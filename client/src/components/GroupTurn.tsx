import { useEffect, useRef, useState } from 'react';
import { several } from '../../../shared/groups.ts';
import { attacksLeft } from '../../../shared/monster-turn.ts';
import type { Requests, RoomState, Token } from '../../../shared/protocol.ts';
import type { RulesMonster } from '../../../shared/rules.ts';
import { useGame, type GameStore } from '../game.ts';
import { hpOfToken } from './Combat.tsx';
import { planFor, strikeOf, targetsFor, type Plan } from './MonsterHelper.tsx';
import { TokenFace } from './TokenFace.tsx';

// Several monsters of one kind take their turn together: who goes for whom is suggested, a row
// can be changed (its list, or the map), and one button moves them all and rolls every attack.

type Result = Requests['combat:together']['result'];

/** What the group's panel and the DM's map share: who aims at whom, and a tap that answers a row. */
export interface GroupOnMap {
  aims: { from: string; to: string; lit?: boolean }[];
  setAims: (a: GroupOnMap['aims']) => void;
  /** Set while a row waits for whom it attacks: true when the tap was the answer. */
  pick: { current: ((t: Token) => boolean) | null };
  /** What the group just did, kept while the DM looks at something else. */
  done: { turn: string; result: Result } | null;
  setDone: (d: GroupOnMap['done']) => void;
}

export function useGroupOnMap(): GroupOnMap {
  const [aims, setAims] = useState<GroupOnMap['aims']>([]);
  const [done, setDone] = useState<GroupOnMap['done']>(null);
  const pick = useRef<((t: Token) => boolean) | null>(null);
  return { aims, setAims, pick, done, setDone };
}

const CANT_ACT = ['unconscious', 'dead', 'paralyzed', 'petrified', 'stunned', 'incapacitated'];

/** Each one's plan, one after another: the later ones know where the earlier ones will stand. */
function plansFor(state: RoomState, monsters: Token[], monster: RulesMonster, wanted: Record<string, string>): Record<string, Plan | null> {
  let tokens = state.tokens;
  const plans: Record<string, Plan | null> = {};
  for (const m of monsters) {
    const plan = planFor({ ...state, tokens }, m, monster, tokens.find((t) => t.id === wanted[m.id]));
    plans[m.id] = plan;
    if (plan?.moveTo) tokens = tokens.map((t) => (t.id === m.id ? { ...t, ...plan.moveTo } : t));
  }
  return plans;
}

export function GroupTurn({ store, state, monster, group, calm, onAlone }: { store: GameStore; state: RoomState; monster: RulesMonster; group: GroupOnMap; /** On a phone: who goes for whom two to a line, with the tags they have on the map. */ calm?: boolean; onAlone: () => void }) {
  const { undo } = useGame(store);
  const combat = state.combat!;
  const [wanted, setWanted] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [plans, setPlans] = useState<Record<string, Plan | null> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { setAims, pick, setDone } = group;

  const turn = `${combat.round}/${combat.together![0]}`;
  const done = group.done?.turn === turn ? group.done.result : null;
  const all = combat.together!.map((id) => state.tokens.find((t) => t.id === id)).filter((t): t is Token => !!t);
  const able = all.filter((t) => (hpOfToken(state, t)?.current ?? 1) > 0 && !(t.conditions ?? []).some((c) => CANT_ACT.includes(c)));
  const ready = able.filter((t) => attacksLeft(combat.used[t.id] ?? {}, monster) > 0);
  const readyIds = ready.map((t) => t.id).join();
  const foes = able[0] ? targetsFor(state, able[0]) : [];
  const nameOf = (id: string) => state.tokens.find((t) => t.id === id)?.name ?? 'Someone';

  // Working out the ways takes a moment on a slow device: after the screen has answered the tap.
  useEffect(() => {
    if (done) return;
    const t = setTimeout(() => setPlans(plansFor(state, ready, monster, wanted)), 30);
    return () => clearTimeout(t);
  }, [state.tokens, state.characters, state.doors, readyIds, wanted, !!done]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setAims(done || !plans ? [] : ready.flatMap((t) => (plans[t.id] ? [{ from: t.id, to: plans[t.id]!.target.id, lit: open === t.id }] : [])));
    return () => setAims([]);
  }, [plans, readyIds, open, !!done]); // eslint-disable-line react-hooks/exhaustive-deps

  const aimAt = (who: string[], target: string) => {
    setWanted((w) => ({ ...w, ...Object.fromEntries(who.map((id) => [id, target])) }));
    setOpen(null);
  };
  useEffect(() => {
    pick.current = open
      ? (t) => {
          if (combat.together!.includes(t.id)) return false;
          aimAt([open], t.id);
          return true;
        }
      : null;
    return () => {
      pick.current = null;
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const request = (p: Promise<unknown>) => {
    setBusy(true);
    return p.then(() => setError(null), (e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  const attack = () => {
    const rows = ready.flatMap((t) => {
      const p = plans?.[t.id];
      return p && (!p.short || p.moveTo) ? [{ attackerId: t.id, targetId: p.target.id, ...(p.moveTo ? { moveTo: { x: p.moveTo.x, y: p.moveTo.y } } : {}), attacks: p.short ? [] : p.attack.map(strikeOf) }] : [];
    });
    setOpen(null);
    void request(store.request('combat:together', { rows }).then((result) => setDone({ turn, result })));
  };
  const attacking = ready.filter((t) => plans?.[t.id] && !plans[t.id]!.short).length;
  const moving = ready.some((t) => plans?.[t.id]?.moveTo);
  const hits = done?.rows.flatMap((r) => r.hits).filter((h) => h.result !== 'miss').length ?? 0;

  // (less often wanted: beside the button that ends their turn, on a phone up in the head)
  const quiet = calm ? 'text-button' : 'button';
  const other = done
    ? undo[0]?.label === 'attacks together' && <button className={quiet} disabled={busy} onClick={() => void request(store.request('dm:undo', {}).then(() => setDone(null)))} data-testid="group-undo">Take it all back</button>
    : <button className={quiet} disabled={busy} onClick={onAlone} data-testid="group-alone">One by one</button>;
  const nameHere = (t?: Token) => (calm && t?.label ? t.label : t?.name ?? 'Someone');
  const go = !done && ready.length > 0 && (
    <button className={`button primary ${calm ? '' : 'block'}`} disabled={busy || !plans || !(attacking || moving)} onClick={attack} data-testid="group-attack">
      {attacking ? (moving ? `Move and attack with ${attacking}` : `Attack with ${attacking}`) : 'Move closer'}
    </button>
  );
  const end = <button className={`button ${done || !ready.length ? 'primary' : ''}`} disabled={busy} onClick={() => void request(store.request('combat:next', { of: combat.order[combat.turn]?.tokenId, together: true }))} data-testid="group-end">{calm ? 'End turn' : 'End their turn'}</button>;

  return (
    <div className="stack-sm group-turn" data-testid="group-turn">
      {!calm && <hr className="rule" />}
      <div className="group-head">
        <h2 className="fight-now-name" data-testid="fight-now" translate="no">{several(all[0].name)}</h2>
        <p className="hint">{done ? (hits === 1 ? '1 hit' : `${hits} hits`) : !calm && `${able.length} of them act together`}</p>
        {calm && other}
      </div>
      {done ? (
        <>
          <ul className="group-rows">
            {done.rows.map((r) => (
              <li key={r.attackerId} className="group-row" data-testid="group-result">
                <span className="grow">
                  <strong translate="no">{nameHere(state.tokens.find((t) => t.id === r.attackerId))}</strong>
                  <span className="hint" translate="no">{nameOf(r.targetId)}</span>
                </span>
                <span className="group-hits">
                  {r.hits.map((h, i) => (
                    <span key={i} className={h.result === 'miss' ? 'miss' : 'hit'}>{h.result === 'miss' ? `${h.total}, misses` : h.result === 'crit' ? `Critical Hit: ${h.damage}` : `${h.total}, hits: ${h.damage}`}</span>
                  ))}
                  {!r.hits.length && !r.note && <span className="miss">moves closer</span>}
                  {r.note && <span className="miss">{r.note}</span>}
                </span>
              </li>
            ))}
          </ul>
          {done.targets.filter((t) => t.before !== null && t.after !== t.before).map((t) => (
            <p key={t.id} data-testid="group-target"><strong translate="no">{nameOf(t.id)}</strong> <span>{`had ${t.before} HP, now ${t.after}`}</span></p>
          ))}
        </>
      ) : (
        <>
          <ul className="group-rows">
            {ready.map((t) => {
              const p = plans?.[t.id];
              return (
                <li key={t.id} className={open === t.id ? 'open' : ''}>
                  <button className={`group-row ${open === t.id ? 'on' : ''}`} onClick={() => setOpen(open === t.id ? null : t.id)} aria-expanded={open === t.id} data-testid={`group-${t.name}`}>
                    <TokenFace token={t} state={state} size={36} />
                    <span className="grow">
                      <strong translate="no">{nameHere(t)}</strong>
                      <span className="hint">
                        {calm && p ? (p.short ? "can't reach" : p.moveTo ? `moves ${p.moveFt} ft` : p.name) : !p ? (plans ? 'nobody to attack' : 'thinking…') : [p.moveTo ? `moves ${p.moveFt} ft` : '', p.short ? "can't reach this turn" : p.name].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    {p && <TokenFace token={p.target} state={state} size={30} />}
                    {p && !calm && <span className="group-target" translate="no">{p.target.name}</span>}
                  </button>
                  {open === t.id && (
                    <div className="pill-grid group-foes">
                      {foes.map((f) => (
                        <button key={f.id} className={`pill ${p?.target.id === f.id ? 'on' : ''}`} onClick={() => aimAt([t.id], f.id)} translate="no" data-testid={`aim-${f.name}`}>{f.name}</button>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {!ready.length && <p className="hint">They have all used their Action.</p>}
          {ready.length > 0 && foes.length > 1 && (!calm || open) && (
            <div className="pill-grid" role="group" aria-label="All on one">
              {foes.slice(0, 6).map((f) => (
                <button key={f.id} className="pill" onClick={() => aimAt(ready.map((t) => t.id), f.id)} data-testid={`all-on-${f.name}`}>{`All on ${f.name}`}</button>
              ))}
            </div>
          )}
          {ready.length > 0 && !calm && <p className="hint">Tap a row, then someone on the map, to change who it attacks. Drag one to move it first.</p>}
        </>
      )}
      {error && <p className="error">{error}</p>}
      {calm ? (
        <div className="fight-foot button-row">{go}{end}</div>
      ) : (
        <div className="fight-foot">
          {go}
          <div className="button-row">{end}{other}</div>
        </div>
      )}
    </div>
  );
}

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { geometryOfArea } from '../../../shared/geometry.ts';
import { several } from '../../../shared/groups.ts';
import type { RoomState, Token } from '../../../shared/protocol.ts';
import { Timetable } from '../board/fx/when.ts';
import { READABLE, rollsFor } from '../dice/when.ts';
import { useGame, type GameStore } from '../game.ts';
import { sound } from '../sound.ts';
import { blowSounds } from '../sounds.ts';

// What just happened in a fight, on every screen: a number at the creature itself, and one line
// in words. Everything comes from the server's strikes (see Strike in shared/protocol.ts). The
// scene comes first: a number appears as the blow lands, the line once there was something to see.

/** How long a number stays at the creature, and the line on the screen (ms). */
const NUMBER_MS = 2600;
const LINE_MS = 3400;
/** More of it for each one more that is in it, up to this much. */
const LINE_MORE = { each: 450, most: 2400 };
/** How long the scene has the screen to itself: after a blow, after a whole area (ms). */
const SCENE_MS = { blow: 350, area: 1500 };
/** Until when the line about a strike stays. */
const lineEnds = (s: { hit: number; together?: string; scene: { area?: unknown; on: unknown[] } }) =>
  s.hit + (s.scene.area ? SCENE_MS.area : SCENE_MS.blow) + LINE_MS + (s.together ? LINE_MORE.most : Math.min(LINE_MORE.most, LINE_MORE.each * Math.max(0, s.scene.on.length - 1)));

export type SeenStrike = ReturnType<typeof useStrikes>[number];

/**
 * The strikes still worth showing, oldest first, each with its scene and when it lands. `going`: its group is still attacking.
 * `dice`: this screen throws the dice (DiceThrows.tsx), so a blow lands as its die comes to rest.
 */
export function useStrikes(store: GameStore, dice = false) {
  const { strikes, struckAll, state, thrown } = useGame(store);
  const [now, setNow] = useState(Date.now());
  const times = useRef(new Timetable());
  const steps = useRef(new Map<string, { x: number; y: number; until: number }>());
  // (who walks up to somebody and strikes is seen to arrive first)
  for (const t of state?.tokens ?? []) {
    const was = steps.current.get(t.id);
    if (was?.x === t.x && was.y === t.y) continue;
    const far = was ? Math.hypot(was.x - t.x, was.y - t.y) : 0;
    steps.current.set(t.id, { x: t.x, y: t.y, until: far && far < 60 ? Date.now() + Math.min(1500, 220 + 170 * far) : 0 });
  }
  const timed = times.current.plan(strikes, {
    spot: (id) => state?.tokens.find((t) => t.id === id) ?? null,
    area: (id) => {
      const area = state?.areas.find((a) => a.id === id);
      return area ? { ...area, g: geometryOfArea(area, state!.tokens) } : null;
    },
    walks: (id) => steps.current.get(id)?.until ?? 0,
    dice: (id) => {
      const t = dice ? thrown.find((o) => o.roll.id === id) : undefined;
      const ms = t ? rollsFor(t.roll, t.fight) : 0;
      return ms ? t!.at + ms - READABLE : 0;
    },
  });
  const recent = (s: (typeof timed)[number]) => Date.now() < Math.max(lineEnds(s), s.scene.ends);
  // (a group's attacks stay until its last one: a Reaction in between can take a while)
  const live = new Set(timed.filter(recent).map((s) => s.together));
  const lastGroup = timed.filter((s) => s.together).pop()?.together;
  const fresh = timed
    .filter((s) => recent(s) || (!!s.together && live.has(s.together)))
    .map((s) => (s.together && s.together === lastGroup && s.together !== struckAll ? { ...s, going: true } : { ...s, going: false }));
  useEffect(() => {
    // (drawn again only when something goes: the numbers, later the line. Redrawing the page
    // on a clock would make taps wait on a slow device)
    const next = Math.min(...fresh.flatMap((s) => [s.hit + NUMBER_MS, lineEnds(s), s.scene.ends]).filter((at) => at > Date.now()));
    if (next === Infinity) return;
    const t = setTimeout(() => setNow(Date.now()), next - Date.now() + 20);
    return () => clearTimeout(t);
  }, [now, strikes]); // eslint-disable-line react-hooks/exhaustive-deps
  return fresh;
}

/** Whom a blow that is still on its way is about to fell: until it lands they stand, here as on the map. */
export function useComing(strikes: SeenStrike[]): Set<string> {
  const [, again] = useState(0);
  const coming = strikes.filter((s) => s.fell && s.hit > Date.now());
  const next = Math.min(...coming.map((s) => s.hit));
  useEffect(() => {
    if (next === Infinity) return;
    const t = setTimeout(() => again((n) => n + 1), Math.max(0, next - Date.now()) + 20);
    return () => clearTimeout(t);
  }, [next]);
  return new Set(coming.map((s) => s.to));
}

/** The rolls these strikes have told already: no card for them (magic that does nothing to anyone has only its card). */
export const toldRolls = (strikes: SeenStrike[]) => strikes.filter((s) => s.how !== 'cast').map((s) => s.id);

/** The Main Screen's sounds of a fight, each at the moment it lands. */
export function useBlowSounds(strikes: SeenStrike[]) {
  const heard = useRef(new Set<string>());
  useEffect(() => {
    for (const { scene } of strikes) {
      if (heard.current.has(scene.key)) continue;
      heard.current.add(scene.key);
      for (const { file, volume, at } of blowSounds(scene)) {
        const wait = at - Date.now();
        if (wait > -200) setTimeout(() => sound.blow(file, volume), wait);
      }
    }
  }, [strikes]);
}

/** Shows its content from a moment on (worked out once, so drawing the page again doesn't start it over). */
function From({ at, className, testId, line, children }: { at: number; className: string; testId?: string; line?: boolean; children: ReactNode }) {
  const [delay] = useState(() => Math.max(0, at - Date.now()));
  return (
    <div className={className} style={{ animationDelay: `${Math.round(delay)}ms` }} data-testid={testId} {...(line ? { role: 'status' } : {})}>
      {children}
    </div>
  );
}

/** "9", "+7", "Miss": the shortest way to say it. */
function numberOf(s: SeenStrike): { text: string; look: string } {
  if (s.healed !== undefined) return { text: `+${s.healed}`, look: 'heal' };
  if (s.damage > 0) return { text: String(s.damage), look: s.result === 'crit' ? 'crit' : 'hurt' };
  if (s.condition && s.result === 'failed') return { text: s.condition[0].toUpperCase() + s.condition.slice(1), look: 'none' };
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
  const fresh = (s: SeenStrike) => Date.now() - s.hit < NUMBER_MS;
  return tokens.map((t) => {
    // Those that came so soon after each other that they show together.
    const run: SeenStrike[] = [];
    for (const s of strikes) {
      if (s.to !== t.id || s.how === 'cast') continue;
      if (run.length && s.hit - run[run.length - 1].hit >= NUMBER_MS) run.length = 0;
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
                <From key={`${s.id}${s.at}${n}`} at={s.hit} className={`strike-number ${look} ${fresh(s) ? '' : 'gone'}`} testId={fresh(s) ? `strike-${t.name}` : undefined}>
                  {look === 'crit' && <small>Critical Hit!</small>}
                  {text}
                </From>
              );
            })}
          </div>
        ))}
      </div>
    );
  });
}

/** One line saying what happened last: "Mira hits the Goblin Boss with Longsword: 9 damage". */
export function StrikeLine({ state, strikes: every }: { state: RoomState; strikes: SeenStrike[] }) {
  // (magic that harms nobody is only seen; and what is told goes, though its fire still burns)
  const strikes = every.filter((s) => s.how !== 'cast' && (s.going || Date.now() < lineEnds(s)));
  const last = strikes[strikes.length - 1];
  if (!last) return null;
  const all = every.filter((s) => s.how !== 'cast').filter((s) => (last.together ? s.together === last.together : s.id === last.id));
  const name = (id?: string) => state.tokens.find((t) => t.id === id)?.name ?? 'Someone';
  if (last.together && (last.going || new Set(all.map((s) => s.id)).size > 1)) return <GroupLine name={name} strikes={all} />;
  const who = last.by ? name(last.by) : null;
  const roll = state.rolls.find((r) => r.id === last.id);
  const d20 = roll?.groups.length === 1 && roll.groups[0].sides === 20 ? roll.total : null;
  const down = all.filter((s) => s.fell).map((s) => name(s.to));
  const one = all.length === 1 ? all[0] : null;
  const hurt = all.filter((s) => s.damage > 0).length;
  return (
    <From key={`${last.id}${last.at}`} at={last.hit + (last.scene.area ? SCENE_MS.area : SCENE_MS.blow)} className="strike-line" testId="strike-line" line>
      {one ? (
        <strong>{sentence(one, who, name(one.to))}</strong>
      ) : (
        <>
          <strong>{last.how === 'trap' || !who ? last.with : `${who} casts ${last.with}`}</strong>
          {/* (more than three: how many; what each of them took stands at the creatures) */}
          {all.length <= 3
            ? all.map((s, i) => (
                <span key={i} className={`strike-who ${numberOf(s).look}`}>
                  <span translate="no">{name(s.to)}</span> <b>{numberOf(s).text}</b>
                </span>
              ))
            : <span className="strike-who hurt">{hurt ? `${hurt} hurt` : `${all.length} caught in it`}</span>}
        </>
      )}
      {d20 !== null && <em>{`rolled ${d20}`}</em>}
      {down.length > 0 && <strong className="strike-fell">{fell(down)}</strong>}
    </From>
  );
}

/** "Gnoll goes down!", "Gnoll, Wolf go down!", "4 go down!" */
const fell = (names: string[]) => (names.length === 1 ? `${names[0]} goes down!` : names.length <= 3 ? `${names.join(', ')} go down!` : `${names.length} go down!`);

/** Monsters of one kind that attacked together: what each one they went for took. */
function GroupLine({ name, strikes }: { name: (id?: string) => string; strikes: SeenStrike[] }) {
  const targets = [...new Set(strikes.map((s) => s.to))];
  const down = strikes.filter((s) => s.fell).map((s) => name(s.to));
  const by = strikes.find((s) => s.by)?.by;
  const { going, hit, together } = strikes[strikes.length - 1];
  return (
    <From key={`${together}${going}`} at={going ? 0 : hit + SCENE_MS.blow} className="strike-line" testId="strike-line" line>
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
      {!going && down.length > 0 && <strong className="strike-fell">{fell(down)}</strong>}
    </From>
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

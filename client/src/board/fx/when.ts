// When everything happens: the strikes of a fight as scenes that play one after another, quickly.
// The pictures (effects.ts), the numbers at the creatures, the line in words and the sounds all
// go by the same times, so a number stands there the moment the axe lands.

import type { AreaGeometry, AreaLike, Point } from '../../../../shared/geometry.ts';
import type { Strike } from '../../../../shared/protocol.ts';
import { landsAt, lingers, moveOf, UNIT, type Move } from './table.ts';

type Area = AreaLike & { id: string; g: AreaGeometry };

/** One attack or spell, with everyone it is aimed at. Times by this device's clock (ms). */
export interface Scene {
  key: string;
  move: Move;
  by?: string;
  /** Where the one who does it stood, when it is somebody this screen sees. */
  from?: Point;
  crit: boolean;
  start: number;
  /** When it lands (an area: when it bursts), and when only its marks are left. */
  lands: number;
  ends: number;
  /** The area it fills. */
  area?: Area;
  /** The area has burst already: only what it does to these. */
  late?: boolean;
  on: { to: string; strike: Strike; hit: number }[];
}
type Seen = Strike & { at: number };
export type Timed<T extends Seen = Seen> = T & { scene: Scene; /** When it lands on this one. */ hit: number };

/** The most a scene waits for those before it: after that they overlap (ms). */
const MOST_WAIT = 3200;

export interface Around {
  /** Where a creature stands (null: this screen doesn't show it). */
  spot: (id: string) => Point | null;
  area: (id: string) => Area | null;
  /** Until when it is still walking (ms; 0: it stands). */
  walks?: (id: string) => number;
  /** When the dice of a roll can be read on this screen (ms; 0: none roll): nothing lands before that. */
  dice?: (roll: string) => number;
}

/** Keeps the scenes of the strikes seen so far; each strike gets its time once, when it comes in. */
export class Timetable {
  private known = new Map<Seen, Timed>();
  private last: Scene | null = null;
  private bursts = new Map<string, number>();

  /** The strikes with their times. `strikes`: the same objects each time (new ones at the end). */
  plan<T extends Seen>(strikes: T[], around: Around): Timed<T>[] {
    const fresh = strikes.filter((s) => !this.known.has(s));
    for (const old of this.known.keys()) if (!strikes.includes(old as T)) this.known.delete(old);
    // (those of one roll that came together are one scene)
    const scenes = new Map<string, T[]>();
    for (const s of fresh) {
      const key = `${s.id}@${s.at}`;
      scenes.set(key, [...(scenes.get(key) ?? []), s]);
    }
    for (const [key, all] of scenes) this.add(key, all, around);
    return strikes.map((s) => this.known.get(s) as Timed<T>);
  }

  private add(key: string, all: Seen[], around: Around) {
    // (an area's own word comes first, then those it caught)
    const lead = all[0];
    const crit = all.some((s) => s.result === 'crit');
    const move = moveOf(lead);
    const from = (lead.by && around.spot(lead.by)) || undefined;
    const area = (lead.areaId && around.area(lead.areaId)) || undefined;
    const on = all.filter((s) => !(area && s.how === 'cast'));
    const far = (p: Point | null | undefined, q: Point | null | undefined) => (p && q ? Math.hypot(p.x - q.x, p.y - q.y) * UNIT : 0);
    const late = !!area && lead.at - (this.bursts.get(area.id) ?? -Infinity) < 60_000;
    const lands = late ? 0.1 : landsAt(move, crit, far(from, around.spot(on[0]?.to ?? '')));
    // Those of a group, and what follows on its heels, start as the one before has landed.
    const before = this.last;
    let start = Math.max(lead.at, lead.by ? (around.walks?.(lead.by) ?? 0) : 0);
    if (before) {
      const quick = !!lead.together && before.on[0]?.strike.together === lead.together;
      const same = before.by === lead.by;
      start = Math.min(start + MOST_WAIT, Math.max(start, before.lands + (quick ? 60 : same ? 340 : 220)));
    }
    // (the blow is on its way while the die comes to rest)
    start = Math.max(start, (around.dice?.(lead.id) ?? 0) - lands * 1000);
    const burst = start + lands * 1000;
    const centre = area ? area.target : null;
    const scene: Scene = {
      key, move, by: lead.by, from, crit, start, lands: burst, ends: burst + lingers(move) * 1000, area, ...(late ? { late } : {}),
      on: on.map((strike, i) => ({
        to: strike.to,
        strike,
        // (an area reaches those further out a little later; darts and rays go to several one by one)
        hit: burst + (area ? 50 + far(centre, around.spot(strike.to)) / 0.9 : i * 90),
      })),
    };
    if (area && !late) this.bursts.set(area.id, lead.at);
    this.last = scene;
    let i = 0;
    for (const s of all) this.known.set(s, { ...s, scene, hit: on.includes(s) ? scene.on[i++].hit : burst });
  }
}

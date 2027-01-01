// Asks routeWorker.ts for the ways of those about to set off.

import type { Point } from '../../../../shared/geometry.ts';
import type { Place } from '../../../../shared/places.ts';
import type { Ask } from './routeWorker.ts';
import type { Route, Walk } from './walks.ts';

let worker: Worker | null = null;
let asked = 0;
const waiting = new Map<number, Walk[]>();
const errands = new Map<number, (walks: Walk[]) => void>();
/** No way to be had: they fade across. */
const NONE: Route = { way: null, jump: true };

export function planWalks(place: Place, walks: Walk[], players: Point[]) {
  const todo = walks.filter((w) => !w.route && !w.asked);
  if (!todo.length) return;
  waiting.set(++asked, todo);
  for (const w of todo) w.asked = true;
  ready().postMessage({ id: asked, place, players, walks: todo.map((w) => ({ from: w.from, to: w.to })) } satisfies Ask);
}

/** The errands of one minute, handed to `then` once their ways are worked out. */
export function planErrands(place: Place, minute: number, players: Point[], then: (walks: Walk[]) => void) {
  errands.set(++asked, then);
  ready().postMessage({ id: asked, place, players, walks: [], minute } satisfies Ask);
}

function ready(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./routeWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<{ id: number; routes?: Route[]; errands?: Walk[] }>) => {
      waiting.get(data.id)?.forEach((w, i) => (w.route = data.routes![i]));
      waiting.delete(data.id);
      errands.get(data.id)?.(data.errands!);
      errands.delete(data.id);
    };
    worker.onerror = () => {
      for (const list of waiting.values()) for (const w of list) w.route = NONE;
      waiting.clear();
      errands.clear();
      worker = null;
    };
  }
  return worker;
}

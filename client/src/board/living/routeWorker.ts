// Works out the villagers' ways off the page's own thread, so no frame waits for one.

import type { Point } from '../../../../shared/geometry.ts';
import type { Place } from '../../../../shared/places.ts';
import { errandWalks, routeFor } from './walks.ts';

export interface Ask {
  id: number;
  place: Place;
  players: Point[];
  walks: { from: Point; to: Point }[];
  /** Instead: the errands of this minute. */
  minute?: number;
}

self.onmessage = ({ data }: MessageEvent<Ask>) => {
  if (data.minute !== undefined) return self.postMessage({ id: data.id, errands: errandWalks(data.place, data.minute, data.players) });
  self.postMessage({ id: data.id, routes: data.walks.map((w) => routeFor(data.place, w.from, w.to, data.players)) });
};

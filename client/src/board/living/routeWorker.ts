// Works out the villagers' ways off the page's own thread, so no frame waits for one.

import type { Point } from '../../../../shared/geometry.ts';
import type { Place } from '../../../../shared/places.ts';
import { routeFor } from './walks.ts';

export interface Ask {
  id: number;
  place: Place;
  players: Point[];
  walks: { from: Point; to: Point }[];
}

self.onmessage = ({ data }: MessageEvent<Ask>) => {
  self.postMessage({ id: data.id, routes: data.walks.map((w) => routeFor(data.place, w.from, w.to, data.players)) });
};

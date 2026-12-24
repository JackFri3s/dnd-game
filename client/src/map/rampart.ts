// The wall round a village, a town or a city, in clear, plain shapes: the body of the wall, the
// walk on top, the battlements (or the sharpened logs) along the outside, the bridge over each
// gate with the way through under it, and the stairs and ladders up. What it is made of is in
// shared/places.ts ('rampart'); shared/rampart.ts works its shapes out, for the rules and for here.

import { battlements, gatePoint, parapetOf, rampartSolids, strip, type Rampart } from '../../../shared/rampart.ts';
import { rect } from '../../../shared/shapes.ts';
import type { Layer } from './art.ts';
import { lineD, polyD } from './svg.ts';

export function rampartLayers(walls: Rampart[]): Layer[] {
  return walls.flatMap((f) => {
    const kind = f.kind;
    const p = parapetOf(f);
    const top = kind === 'stone' ? 'floor:flag' : 'floor:planks';
    let body = '';
    for (const poly of rampartSolids(f)) body += polyD(poly);
    // The walk on top, between the battlements and the inner edge.
    let walk = '';
    if (f.walk) for (const l of f.lines) for (const poly of strip(l, -f.thick / 2 + p, f.thick / 2 - 0.12)) walk += polyD(poly);
    // The towers over it (their battlements and the wall's drawn apart, so none runs across the other).
    const crenels = (g: Rampart) => battlements(g).map(([x1, y1, x2, y2]) => lineD({ x: x1, y: y1 }, { x: x2, y: y2 })).join('');
    const tops = f.towers.map((t) => polyD(rect(t.x, t.y, t.w, t.d, t.a))).join('');
    const floors = f.towers.map((t) => polyD(rect(t.x, t.y, t.w - p * 2, t.d - p * 2, t.a))).join('');
    // The bridge over a gate: a little see-through, so the road under it shows.
    let bridge = '';
    let mouths = '';
    for (const g of f.gates) {
      if (g.top) bridge += polyD(rect(g.x, g.y, g.len, g.d, g.a));
      if (g.top) for (const side of [-1, 1]) mouths += lineD(gatePoint(g, -g.w / 2, (side * g.d) / 2), gatePoint(g, g.w / 2, (side * g.d) / 2));
    }
    // Stairs: a line at every step. Ladders: two rails and their rungs.
    let steps = '';
    let rails = '';
    for (const u of f.ups) {
      const along = (t: number, o: number) => ({ x: u.x + Math.cos(u.a) * t - Math.sin(u.a) * o, y: u.y + Math.sin(u.a) * t + Math.cos(u.a) * o });
      if (u.kind === 'stairs') for (let t = -u.w / 2 + 0.4; t < u.w / 2; t += 0.4) steps += lineD(along(t, -u.d / 2), along(t, u.d / 2));
      else {
        for (const o of [-0.28, 0.28]) rails += lineD(along(-0.7, o), along(0.7, o));
        for (let t = -0.55; t < 0.7; t += 0.27) rails += lineD(along(t, -0.28), along(t, 0.28));
      }
    }
    return [
      { d: body, className: `v-rampart v-rampart-${kind}` },
      { d: walk, className: `v-rampart-walk v-rampart-${kind}`, tex: top },
      { d: crenels({ ...f, towers: [], gates: [] }), className: `v-rampart-crenel v-rampart-${kind}` },
      { d: tops, className: `v-rampart v-rampart-${kind}` },
      { d: floors, className: `v-rampart-walk v-rampart-${kind}`, tex: top },
      { d: bridge, className: `v-rampart-bridge v-rampart-${kind}` },
      { d: mouths, className: 'v-rampart-mouth' },
      { d: steps, className: 'v-rampart-steps' },
      { d: rails, className: 'v-rampart-ladder' },
      { d: crenels({ ...f, lines: [] }), className: `v-rampart-crenel v-rampart-${kind}` },
    ].filter((l) => l.d);
  });
}

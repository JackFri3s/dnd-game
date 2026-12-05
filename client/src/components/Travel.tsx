import { useMemo, useRef, useState } from 'react';
import type { RoomState } from '../../../shared/protocol.ts';
import type { Point } from '../../../shared/geometry.ts';
import { newSeed } from '../../../shared/random.ts';
import { inParty } from '../../../shared/party.ts';
import { GROUNDS, PACES, REGION, defaultPin, milesBetween, planTrip, tripText, type Ground, type Pace } from '../../../shared/travel.ts';
import type { GameStore } from '../game.ts';

/**
 * The regional map (in miles): every top-level place is a pin the DM can drag. Pick where
 * to go, how fast and over what ground; the trip is worked out (days, camps, encounters on
 * the way) and the party arrives, or stops on the road for a fight first.
 */
export function TravelPanel({ store, state, run, busy }: { store: GameStore; state: RoomState; run: (p: Promise<unknown>) => Promise<boolean>; busy: boolean }) {
  const tops = state.places.filter((p) => !p.parentId && !p.roadside);
  const pins = state.travel?.pins ?? {};
  const pinOf = (id: string): Point => pins[id] ?? defaultPin(Math.max(0, tops.findIndex((p) => p.id === id)));
  const rootOf = (id: string) => {
    let p = state.places.find((x) => x.id === id);
    for (let n = 0; p?.parentId && n < 50; n++) p = state.places.find((x) => x.id === p!.parentId) ?? p;
    return p?.id ?? id;
  };
  const trip = state.travel?.trip ?? null;
  const here = trip ? trip.from : rootOf(state.placeId);
  const [to, setTo] = useState<string>('');
  const [pace, setPace] = useState<Pace>('normal');
  const [ground, setGround] = useState<Ground>('road');
  const [encounters, setEncounters] = useState(true);
  const [seed, setSeed] = useState(newSeed);
  const [drag, setDrag] = useState<{ id: string; at: Point; moved: boolean } | null>(null);
  const svg = useRef<SVGSVGElement>(null);

  const levels = state.tokens.flatMap((t) => {
    const c = inParty(t) && t.characterId ? state.characters.find((x) => x.id === t.characterId) : undefined;
    return c ? [c.level] : [];
  });
  const dest = tops.find((p) => p.id === to && p.id !== here);
  const plan = useMemo(
    () => (dest ? planTrip(seed, milesBetween(pinOf(here), pinOf(dest.id)), pace, ground, levels, encounters) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dest?.id, here, seed, pace, ground, encounters, JSON.stringify(pins), levels.join()],
  );

  const toMap = (e: React.PointerEvent): Point => {
    const m = svg.current!.getScreenCTM()!.inverse();
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
    return { x: Math.min(REGION.w, Math.max(0, p.x)), y: Math.min(REGION.h, Math.max(0, p.y)) };
  };
  const go = async (stopAt?: number) => {
    if (!dest) return;
    if (await run(store.request('travel:go', { placeId: dest.id, pace, ground, seed, encounters, ...(stopAt === undefined ? {} : { stopAt }) }))) {
      setSeed(newSeed());
      if (stopAt === undefined) setTo('');
    }
  };

  if (trip) {
    const target = state.places.find((p) => p.id === trip.to);
    return (
      <div className="card stack-sm" data-testid="travel-paused">
        <h3>On the road to {target?.name ?? 'somewhere'}</h3>
        <p className="hint">When the fight is over, carry on: the rest of the way is travelled and the party arrives.</p>
        <div className="row">
          <button className="button primary" disabled={busy || !!state.combat} onClick={() => run(store.request('travel:resume', {}))} data-testid="travel-resume">
            Carry on to {target?.name}
          </button>
          <button className="button" disabled={busy} onClick={() => run(store.request('travel:cancel', {}))}>
            Stop here
          </button>
        </div>
      </div>
    );
  }

  const a = pinOf(here);
  const b = dest ? pinOf(dest.id) : null;
  return (
    <div className="stack-sm" data-testid="travel">
      <svg
        ref={svg}
        className="travel-map"
        viewBox={`0 0 ${REGION.w} ${REGION.h}`}
        onPointerMove={(e) => drag && setDrag({ ...drag, at: toMap(e), moved: true })}
        onPointerUp={() => {
          if (!drag) return;
          if (drag.moved) void run(store.request('travel:pin', { placeId: drag.id, x: drag.at.x, y: drag.at.y }));
          else if (drag.id !== here) setTo(drag.id);
          setDrag(null);
        }}
        onPointerLeave={() => setDrag(null)}
        role="img"
        aria-label="Map of the region"
      >
        <rect x={0} y={0} width={REGION.w} height={REGION.h} className="travel-land" />
        {Array.from({ length: REGION.w / 10 - 1 }, (_, i) => (
          <line key={`x${i}`} x1={(i + 1) * 10} x2={(i + 1) * 10} y1={0} y2={REGION.h} className="travel-grid" />
        ))}
        {Array.from({ length: REGION.h / 10 - 1 }, (_, i) => (
          <line key={`y${i}`} y1={(i + 1) * 10} y2={(i + 1) * 10} x1={0} x2={REGION.w} className="travel-grid" />
        ))}
        <g className="travel-scale">
          <line x1={4} x2={14} y1={REGION.h - 4} y2={REGION.h - 4} />
          <text x={9} y={REGION.h - 5.5}>10 miles</text>
        </g>
        {b && (
          <>
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="travel-route" />
            <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 1.5} className="travel-miles">
              {plan?.miles} mi
            </text>
          </>
        )}
        {tops.map((p) => {
          const at = drag?.id === p.id ? drag.at : pinOf(p.id);
          const cls = `travel-pin${p.id === here ? ' here' : ''}${p.id === to ? ' to' : ''}`;
          return (
            <g
              key={p.id}
              className={cls}
              transform={`translate(${at.x} ${at.y})`}
              onPointerDown={(e) => {
                (e.currentTarget.ownerSVGElement as SVGSVGElement).setPointerCapture?.(e.pointerId);
                setDrag({ id: p.id, at: pinOf(p.id), moved: false });
              }}
              data-testid={`pin-${p.name}`}
            >
              <circle r={p.id === here ? 2.2 : 1.6} />
              {p.id === here && <text className="travel-party" dy="0.7">★</text>}
              <text className="travel-name" y={-3}>
                {p.name}
              </text>
            </g>
          );
        })}
      </svg>
      <p className="hint">Drag places to where they lie. Tap one to plan a trip there.</p>

      <div className="card stack-sm">
        <label className="inline-label">
          Travel to
          <select value={to} onChange={(e) => setTo(e.target.value)} data-testid="travel-to">
            <option value="">Choose a place…</option>
            {tops.filter((p) => p.id !== here).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <div className="segmented">
          {(Object.keys(PACES) as Pace[]).map((k) => (
            <button key={k} type="button" className={pace === k ? 'on' : ''} onClick={() => setPace(k)} data-testid={`travel-pace-${k}`}>
              {PACES[k].label}
            </button>
          ))}
        </div>
        <p className="hint">
          {PACES[pace].mph} miles an hour, up to {PACES[pace].perDay * GROUNDS[ground].factor} miles a day. {PACES[pace].effect}
        </p>
        <select value={ground} onChange={(e) => setGround(e.target.value as Ground)} aria-label="Ground">
          {(Object.keys(GROUNDS) as Ground[]).map((g) => (
            <option key={g} value={g}>
              {GROUNDS[g].label}
            </option>
          ))}
        </select>
        <label className="check-row">
          <input type="checkbox" checked={encounters} onChange={() => setEncounters(!encounters)} data-testid="travel-encounters" />
          Random encounters on the way
        </label>

        {plan && dest && (
          <div className="stack-sm" data-testid="travel-plan">
            <p>
              <strong>{dest.name}</strong>: {tripText(plan)}
            </p>
            {plan.encounters.length > 0 ? (
              <ul className="list compact">
                {plan.encounters.map((e, i) => (
                  <li key={i}>
                    <span className="grow">
                      Day {e.day}, {e.when === 'night' ? 'at night' : `in the ${e.when}`}: {e.text}
                    </span>
                    <button className="button small" disabled={busy} onClick={() => go(i)} data-testid={`travel-fight-${i}`}>
                      Play it
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              encounters && <p className="hint">Nothing happens on the way.</p>
            )}
            <div className="row">
              <button className="button primary" disabled={busy || !!state.combat} onClick={() => go()} data-testid="travel-go">
                {plan.encounters.length ? 'Travel, skipping the encounters' : 'Travel there'}
              </button>
              <button className="text-button" onClick={() => setSeed(newSeed())}>
                Roll the way again
              </button>
            </div>
          </div>
        )}
        {tops.length < 2 && <p className="hint">Make another place (New place) to travel between them.</p>}
      </div>
    </div>
  );
}

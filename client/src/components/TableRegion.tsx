import type { RoomState } from '../../../shared/protocol.ts';
import { REGION } from '../../../shared/travel.ts';
import { PlaceMark, RegionArt, RegionBanner, RegionFrame, RegionRoads, useRegion } from './RegionMap.tsx';

/**
 * The regional map on the Main Screen, while the DM shows it or the party is on the road.
 * The server sends only the places the party knows (see worker/room/region.ts).
 */
export function TableRegion({ state }: { state: RoomState }) {
  const shown = state.region ?? null;
  const region = useRegion(shown?.seed);
  if (!shown) return null;
  const pins = shown.places.map((p) => ({ x: p.x, y: p.y }));
  const road = shown.road;
  const from = road && shown.places.find((p) => p.id === road.from);
  const to = road && shown.places.find((p) => p.id === road.to);
  return (
    <div className="region-overlay" data-testid="table-region">
      <svg className="region-table-map" viewBox={`0 0 ${REGION.w} ${REGION.h}`} role="img" aria-label="Map of the region">
        <rect x={0} y={0} width={REGION.w} height={REGION.h} className="travel-land" />
        {region && <RegionArt region={region} />}
        {region && <RegionRoads region={region} pins={pins} />}
        <RegionFrame />
        {region && <RegionBanner name={region.name} pins={pins} />}
        {road && from && to && (
          <g pointerEvents="none">
            <line x1={from.x} y1={from.y} x2={road.x} y2={road.y} className="travel-route done" />
            <line x1={road.x} y1={road.y} x2={to.x} y2={to.y} className="travel-route" />
          </g>
        )}
        {shown.places.map((p) => (
          <g key={p.id} className={`travel-pin${p.id === shown.here ? ' here' : ''}${p.id === road?.to ? ' to' : ''}`} transform={`translate(${p.x} ${p.y})`} data-testid={`region-place-${p.name}`}>
            {p.id === shown.here && <circle r={2.7} className="travel-here-ring" />}
            {p.id === road?.to && <circle r={2.7} className="travel-to-ring" />}
            <PlaceMark kind={p.town ? 'town' : p.kind} />
            {p.id === shown.here && (
              <g transform="translate(1.9 -1.9)">
                <circle r={1.15} className="travel-party-badge" />
                <text className="travel-party" dy="0.55">
                  ★
                </text>
              </g>
            )}
            <text className="travel-name" y={-2.6}>
              {p.name}
            </text>
          </g>
        ))}
        {road && (
          <g transform={`translate(${road.x} ${road.y})`} className="travel-pin here" data-testid="region-party">
            <circle r={2.7} className="travel-here-ring" />
            <circle r={1.3} className="travel-party-badge" />
            <text className="travel-party" dy="0.6">
              ★
            </text>
          </g>
        )}
      </svg>
    </div>
  );
}

import { memo, useMemo, type CSSProperties } from 'react';
import type { Feature, Place } from '../../../shared/places.ts';
import type { Weather } from '../../../shared/vision.ts';

type Building = Extract<Feature, { t: 'building' }>;

/** A building's pieces as SVG shapes (filled black: "no weather here"). */
function buildingSvg(b: Building): string {
  if (!b.parts?.length) return `<polygon points="${b.poly.map((p) => `${p.x},${p.y}`).join(' ')}"/>`;
  return b.parts
    .map((p) =>
      p.round
        ? `<circle cx="${p.x}" cy="${p.y}" r="${p.w / 2 + 0.2}"/>`
        : `<rect x="${p.x - p.w / 2 - 0.2}" y="${p.y - p.h / 2 - 0.2}" width="${p.w + 0.4}" height="${p.h + 0.4}" transform="rotate(${(p.a * 180) / Math.PI} ${p.x} ${p.y})"/>`,
    )
    .join('');
}

/**
 * The open buildings (someone from the party is inside) cut out of a box, as a mask
 * picture: opaque where weather is drawn, see-through over those buildings. A picture
 * rather than an SVG mask, because the weather is an animated HTML layer.
 */
export function weatherMask(buildings: Building[], width: number, height: number, transform: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(width)}" height="${Math.round(height)}">` +
    `<mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="${Math.round(width)}" height="${Math.round(height)}">` +
    `<rect width="100%" height="100%" fill="#fff"/><g transform="${transform}" fill="#000">${buildings.map(buildingSvg).join('')}</g></mask>` +
    `<rect width="100%" height="100%" fill="#000" mask="url(#m)"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/**
 * Rain, snow or fog over an outdoor map, but not over the insides of the buildings the
 * party is in (their roofs are off: it doesn't rain indoors). It sits in the moving map
 * layer, so the cut-outs stay on their buildings while the map is panned.
 */
export const WeatherLayer = memo(function WeatherLayer({
  weather,
  place,
  openRoofs,
  transform,
  layer,
  screen,
}: {
  weather: Exclude<Weather, 'clear'>;
  place: Place;
  openRoofs: string;
  /** The map's transform in the layer (map units to pixels). */
  transform: string;
  /** The layer's size (bigger than the screen, so panning shows no edges). */
  layer: { width: number; height: number };
  /** Where the screen is in the layer. */
  screen: { left: number; top: number; width: number; height: number };
}) {
  // Fog is a haze around the edges of the screen; rain and snow fill the whole layer.
  const box = weather === 'fog' ? screen : { left: 0, top: 0, ...layer };
  const style = useMemo<CSSProperties>(() => {
    const ids = new Set(openRoofs.split(',').filter(Boolean));
    const open = place.features.filter((f): f is Building => f.t === 'building' && !!f.id && ids.has(f.id));
    const base: CSSProperties = { left: box.left, top: box.top, width: box.width, height: box.height };
    if (!open.length) return base;
    const mask = weatherMask(open, box.width, box.height, `translate(${-box.left} ${-box.top}) ${transform}`);
    return { ...base, maskImage: mask, WebkitMaskImage: mask, maskSize: '100% 100%', WebkitMaskSize: '100% 100%' };
  }, [place, openRoofs, transform, box.left, box.top, box.width, box.height]);
  return <div className={`weather weather-${weather}`} style={style} data-testid="weather" />;
});

import { useEffect, useRef, useState } from 'react';
import { mapText } from '../../i18n.ts';
import { bakeShadows, type Baked } from '../../board/shadows.ts';
import { hourOf } from '../../board/light.ts';
import type { LoadedArt } from '../../art.ts';
import type { RoomState, Token } from '../../../../shared/protocol.ts';
import { folkGone } from '../FogLayer.tsx';

/** Why it can't go there, in few words. (The map isn't translated with the page: it is here.) */
export const dragText = (why: string) => mapText(/closed door/.test(why) ? 'Open the door first (tap it)' : why.startsWith('A ') || why.startsWith('There') ? 'No way through' : 'Someone is there');

/** Speech bubbles over the people who just spoke (map units; wrapped by hand). */
export function speechBubbles(tokens: Token[], bubbles: Record<string, string>) {
  return Object.entries(bubbles).flatMap(([id, text]) => {
    const t = tokens.find((x) => x.id === id);
    if (!t) return [];
    const words = (text.length > 140 ? text.slice(0, 137) + '…' : text).split(' ');
    const lines: string[] = [];
    for (const w of words) {
      if (lines.length && (lines[lines.length - 1] + ' ' + w).length <= 28) lines[lines.length - 1] += ' ' + w;
      else lines.push(w);
    }
    const fs = 0.3;
    const w = Math.max(...lines.map((l) => l.length)) * fs * 0.52 + 0.4;
    const h = lines.length * fs * 1.25 + 0.3;
    // Above the speaker, unless that hides someone standing there: then below.
    const hidden = (top: number) => tokens.filter((o) => o.id !== t.id && Math.abs(o.x - t.x) < w / 2 + 0.4 && o.y > top - 0.4 && o.y < top + h + 0.4).length;
    const below = hidden(t.y - 0.6 - h) > hidden(t.y + 0.6);
    return [{ id, x: t.x, y: below ? t.y + 0.6 : t.y - 0.6, lines, below, w, h, fs }];
  });
}

export function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v));
}

/** A value, one frame after it changed: for heavy work that can wait until what matters is on screen. */
export function useAfterFrame<T>(value: T): T {
  const [late, setLate] = useState(value);
  useEffect(() => {
    if (late === value) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => (timer = setTimeout(() => setLate(value))));
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return late;
}

type DrawnPlace = NonNullable<RoomState['place']>;

/**
 * The place to draw: the one drawn before when the only change is people in the scenery who
 * became tokens (their figures taken out of the features) or the place's people (npcs), so
 * waking someone doesn't draw the whole village, its shadows and its tiles again. `gone` lists
 * the figures to leave out ("x,y;x,y").
 */
export function useDrawn(place: DrawnPlace | undefined): { place: DrawnPlace | undefined; gone: string } {
  const last = useRef<{ real: DrawnPlace | undefined; out: { place: DrawnPlace | undefined; gone: string } } | null>(null);
  const l = last.current;
  if (l && l.real === place) return l.out;
  const away = l?.real && place ? folkGone(l.real, place) : null;
  const out = away && l ? (away.length ? { place: l.out.place, gone: [l.out.gone, ...away].filter(Boolean).join(';') } : l.out) : { place, gone: '' };
  last.current = { real: place, out };
  return out;
}

/** Baked shadows, kept for the last few maps and hours (each a picture address). */
const baked: { place: unknown; hour: string; art: unknown; living: boolean; url: Promise<Baked | null> }[] = [];
export function shadowsOf(place: NonNullable<RoomState['place']>, hour: ReturnType<typeof hourOf>, art: LoadedArt | null, living: boolean): Promise<Baked | null> {
  const have = baked.find((b) => b.place === place && b.hour === hour.name && b.art === art && b.living === living);
  if (have) return have.url;
  const url = bakeShadows(place, hour, art, living).catch(() => null);
  baked.push({ place, hour: hour.name, art, living, url });
  // (the pictures stay: the map's painter may still read them)
  while (baked.length > 4) baked.shift();
  return url;
}

/** The hit layer's pixels a map unit before the camera's zoom (its children are laid out in these). */
export const U = 100;

/** Where something on the map lies in the hit layer. */
export const box = (x: number, y: number, w: number, h: number, extra?: React.CSSProperties): React.CSSProperties => ({ left: x * U, top: y * U, width: w * U, height: h * U, ...extra });

/** Squares looked at for a way while a creature is dragged: a blocked spot in a town would take half a second. */
export const DRAG_SEARCH = 2500;

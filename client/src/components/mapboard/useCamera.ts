// Where the map is looking: the live camera (the map is drawn from it each frame while panning or
// zooming), the glide to a new view, and from a point on the screen to a point on the map.

import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { MapEngine } from '../../board/engine.ts';
import type { Point } from '../../../../shared/geometry.ts';
import { U } from './helpers.ts';
import type { Camera, Props } from './types.ts';

export function useCamera({
  camera,
  onCameraChange,
  inset,
  size,
  placeId,
  engineRef,
  boxRef,
  hitsRef,
  pointers,
}: Pick<Props, 'camera' | 'onCameraChange' | 'inset'> & {
  size: { w: number; h: number };
  placeId: Props['state']['placeId'];
  engineRef: RefObject<MapEngine | null>;
  boxRef: RefObject<HTMLDivElement | null>;
  hitsRef: RefObject<HTMLDivElement | null>;
  /** The fingers on the map: none means a wheel's gesture gives way to a new camera. */
  pointers: RefObject<Map<number, Point>>;
}) {
  // While panning or zooming, the camera lives here: the map is drawn from it each frame, and
  // the rest of the page hears of the new camera when the gesture ends.
  const live = useRef<Camera>(camera);
  const gesturing = useRef(false);
  const wheelTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Where the camera's centre is on the board: the middle of what isn't covered.
  const mid = {
    x: Math.max(0, size.w + (inset?.left ?? 0) - (inset?.right ?? 0)) / 2,
    y: Math.max(0, size.h + (inset?.top ?? 0) - (inset?.bottom ?? 0)) / 2,
  };

  /** Puts the map where the live camera is (the canvas and the layer of things to tap). */
  function placeLayers() {
    const c = live.current;
    engineRef.current?.view(c, mid, gesturing.current || !!glide.current);
    const el = hitsRef.current;
    if (el) {
      el.style.transform = `translate(${mid.x - c.x * c.scale}px, ${mid.y - c.y * c.scale}px) scale(${c.scale / U})`;
      el.style.setProperty('--inv', String(U / c.scale));
    }
    // (where the map is, for the browser tests: centre, pixels a square, and the centre on the board)
    boxRef.current?.setAttribute('data-camera', `${c.x},${c.y},${c.scale},${mid.x},${mid.y}`);
  }
  // A new camera from outside glides there (a short, smooth move); the end of a gesture is already there.
  const glide = useRef<{ to: Camera; frame: number } | null>(null);
  const gliding = useRef(placeId);
  const asked = useRef(camera);
  useLayoutEffect(() => {
    // Another place: cut straight there (gliding across a map the party isn't on looks odd).
    const newPlace = gliding.current !== placeId;
    gliding.current = placeId;
    const same = (a: Camera, b: Camera) => a.x === b.x && a.y === b.y && a.scale === b.scale;
    // (asked to look somewhere right after a turn of the wheel: that counts, not where the wheel had got
    // to, also when it is the very view asked for last time)
    if (asked.current !== camera && gesturing.current && !pointers.current.size) {
      clearTimeout(wheelTimer.current);
      gesturing.current = false;
    }
    asked.current = camera;
    if (!gesturing.current && !same(live.current, camera) && !(glide.current && same(glide.current.to, camera))) {
      if (glide.current) cancelAnimationFrame(glide.current.frame);
      glide.current = null;
      const from = live.current;
      const far = Math.hypot(from.x - camera.x, from.y - camera.y) > 80;
      if (far || newPlace || !size.w) {
        live.current = camera;
      } else {
        const to = camera;
        const start = performance.now();
        const step = (now: number) => {
          const t = Math.min(1, (now - start) / 380);
          const e = 1 - (1 - t) ** 3;
          live.current = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, scale: from.scale * (to.scale / from.scale) ** e };
          placeLayers();
          if (t < 1 && glide.current) glide.current.frame = requestAnimationFrame(step);
          else glide.current = null;
        };
        glide.current = { to, frame: requestAnimationFrame(step) };
      }
    }
    placeLayers();
  });

  function moveCamera(next: Camera) {
    live.current = next;
    placeLayers();
  }
  /** The hand takes over from a glide still under way. */
  function stopGlide() {
    if (glide.current) cancelAnimationFrame(glide.current.frame);
    glide.current = null;
  }
  function endGesture() {
    gesturing.current = false;
    placeLayers();
    const c = live.current;
    if (c.x !== camera.x || c.y !== camera.y || c.scale !== camera.scale) onCameraChange?.(c);
  }
  const toMap = (clientX: number, clientY: number): Point => {
    const rect = boxRef.current!.getBoundingClientRect();
    const c = live.current;
    return {
      x: (clientX - rect.left - mid.x) / c.scale + c.x,
      y: (clientY - rect.top - mid.y) / c.scale + c.y,
    };
  };

  return { live, gesturing, wheelTimer, mid, moveCamera, stopGlide, endGesture, toMap };
}

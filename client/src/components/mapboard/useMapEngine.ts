// The life of the map's canvas: made when this device can draw it, kept to the board's size, and told when the look changes.

import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import type { MapEngine } from '../../board/engine.ts';
import type { FogPicture } from '../../board/fog.ts';
import type { SvgWalker } from '../../board/walk.ts';
import { artLost } from '../../art.ts';
import type { Props } from './types.ts';

export function useMapEngine({
  boxRef,
  hostRef,
  engineRef,
  walker,
  fogPicture,
  onEngine,
}: {
  boxRef: RefObject<HTMLDivElement | null>;
  hostRef: RefObject<HTMLDivElement | null>;
  engineRef: RefObject<MapEngine | null>;
  walker: SvgWalker;
  fogPicture: RefObject<FogPicture | null>;
  onEngine: Props['onEngine'];
}) {
  const [engineState, setEngineState] = useState<'loading' | 'ready' | 'no-webgl' | 'failed'>('loading');
  const [styleTick, setStyleTick] = useState(0);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The map's canvas, once this device can draw it (PixiJS is downloaded with the first map).
  useEffect(() => {
    let dead = false;
    const host = hostRef.current;
    if (!host) return;
    import('../../board/engine.ts').then(
      async ({ MapEngine, hasWebGL }) => {
        if (dead) return;
        if (!hasWebGL()) return setEngineState('no-webgl');
        try {
          const e = await MapEngine.create(host, host.clientWidth, host.clientHeight);
          if (dead) return e.destroy();
          e.tiles.onLost = (pictures) => void artLost(pictures);
          engineRef.current = e;
          setEngineState('ready');
        } catch {
          if (!dead) setEngineState('no-webgl');
        }
      },
      () => !dead && setEngineState('failed'),
    );
    return () => {
      dead = true;
      walker.stop();
      fogPicture.current = null;
      engineRef.current?.destroy();
      engineRef.current = null;
    };
  }, []);
  useEffect(() => {
    onEngine?.(engineState === 'ready' ? engineRef.current : null);
  }, [engineState]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    engineRef.current?.resize(size.w, size.h);
  }, [size.w, size.h, engineState]);

  // A new theme or look: the map's colours are read again.
  useEffect(() => {
    const again = () => {
      walker.forget();
      engineRef.current?.css.forget();
      engineRef.current?.overlay.restyle();
      setStyleTick((n) => n + 1);
    };
    const mo = new MutationObserver(again);
    mo.observe(document.documentElement, { attributes: true });
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    mq?.addEventListener?.('change', again);
    return () => {
      mo.disconnect();
      mq?.removeEventListener?.('change', again);
    };
  }, [walker]);

  return { engineState, styleTick, size };
}

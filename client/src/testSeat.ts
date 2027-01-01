import { useSyncExternalStore } from 'react';

// The test table (pages/TestTable.tsx) runs the Main Screen, the DM and test players as frames on
// one device. A frame knows itself by its name, which it keeps from page to page, and only counts
// inside that page: it keeps its own storage (storage.ts), so each is somebody else and the real
// game on this device is never touched.

export type Seat = 'table' | 'dm' | 'p1' | 'p2' | 'p3' | 'p4';

/** The name a test frame is given. */
export const frameName = (seat: Seat) => `dnd-test-${seat}`;

function ownSeat(): Seat | null {
  try {
    const m = /^dnd-test-(table|dm|p[1-4])$/.exec(window.name);
    if (!m || window.parent === window || window.parent.location.pathname.replace(/\/+$/, '') !== '/test') return null;
    return m[1] as Seat;
  } catch {
    return null; // (no window, or framed by another site)
  }
}

/** Which test seat this page is (null: a real device, as always). */
export const testSeat = ownSeat();

const frame = testSeat ? window.frameElement : null;

/** Whether this frame is out of sight: then it neither draws the map nor plays sound (it stays connected). */
export const isAway = () => !!frame?.hasAttribute('data-away');

export function watchAway(fn: () => void): () => void {
  if (!frame) return () => {};
  const watcher = new MutationObserver(fn);
  watcher.observe(frame, { attributeFilter: ['data-away'] });
  return () => watcher.disconnect();
}

export const useAway = () => useSyncExternalStore(watchAway, isAway);

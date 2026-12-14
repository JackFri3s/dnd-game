// The scripted camera path of the speed test: the same finger gestures on both maps (pan, pinch
// out, pan, pinch in, pan), sent as pointer events to the map so each map's own gesture code
// runs, as with a real finger. Moves are sent once per frame, so a slow device gets fewer of
// them, like a real touch screen.

/** One gesture: a one-finger drag, or a two-finger pinch around the middle of the screen. */
type Gesture =
  /** `path(f)`: how far the finger has moved at f (0..1), as shares of the screen's width and height. */
  | { kind: 'pan'; from: [number, number]; path: (f: number) => [number, number] }
  /** The distance between the two fingers, as shares of the screen's shorter side. */
  | { kind: 'pinch'; from: number; to: number };

// Pinching from 0.5 to 0.1 of the screen zooms out five times (from 40 to the map's limit of 8
// pixels a square) and back in again.
const GESTURES: Gesture[] = [
  { kind: 'pan', from: [0.5, 0.35], path: (f) => [Math.sin(f * Math.PI * 2) * 0.3, (1 - Math.cos(f * Math.PI * 2)) * 0.15] },
  { kind: 'pinch', from: 0.5, to: 0.1 },
  { kind: 'pan', from: [0.8, 0.8], path: (f) => [-f * 0.6, -f * 0.6] },
  { kind: 'pinch', from: 0.1, to: 0.5 },
  { kind: 'pan', from: [0.5, 0.4], path: (f) => [f * 0.3 * Math.cos(f * 6), f * 0.2] },
];

/** How long each part takes: about 20 s a round, or 2 s for a quick run (?quick=1, for tests). */
export const timing = (quick: boolean) => (quick ? { gestureMs: 280, settleMs: 140 } : { gestureMs: 3400, settleMs: 800 });

export interface PathResult {
  /** The time between frames while the map moved (ms). */
  gaps: number[];
  /** The longest frame after each gesture ended (ms). */
  freezes: number[];
}

const frame = () => new Promise<number>((r) => requestAnimationFrame(r));

/** Sends the gestures to `target` (the element that takes the map's pointer events). */
export async function runPath(target: Element, quick: boolean, stopped: () => boolean = () => false): Promise<PathResult> {
  const { gestureMs, settleMs } = timing(quick);
  const gaps: number[] = [];
  const freezes: number[] = [];
  // Maps grab the pointer they are dragged with; the browser refuses for made-up pointers, so
  // grabbing does nothing while the test runs (restored afterwards).
  const proto = Element.prototype;
  const capture = proto.setPointerCapture;
  const release = proto.releasePointerCapture;
  proto.setPointerCapture = function (id: number) {
    try {
      capture.call(this, id);
    } catch {
      // a made-up pointer: nothing to grab
    }
  };
  proto.releasePointerCapture = function (id: number) {
    try {
      release.call(this, id);
    } catch {
      // as above
    }
  };
  try {
    for (const g of GESTURES) {
      if (stopped()) break;
      const box = target.getBoundingClientRect();
      const send = (type: string, id: number, x: number, y: number) =>
        target.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            composed: true,
            pointerId: id,
            pointerType: 'touch',
            isPrimary: id === 1,
            buttons: type === 'pointerup' ? 0 : 1,
            clientX: box.left + x,
            clientY: box.top + y,
          }),
        );
      // Where the fingers are at f (0..1): [pointer id, x, y] each.
      const fingers = (f: number): [number, number, number][] => {
        if (g.kind === 'pan') {
          const [dx, dy] = g.path(f);
          return [[1, (g.from[0] + dx) * box.width, (g.from[1] + dy) * box.height]];
        }
        const d = ((g.from + (g.to - g.from) * f) * Math.min(box.width, box.height)) / 2;
        return [
          [1, box.width / 2 - d, box.height / 2],
          [2, box.width / 2 + d, box.height / 2],
        ];
      };
      for (const [id, x, y] of fingers(0)) send('pointerdown', id, x, y);
      let last = await frame();
      const start = last;
      for (;;) {
        const now = await frame();
        gaps.push(now - last);
        last = now;
        const f = Math.min(1, (now - start) / gestureMs);
        for (const [id, x, y] of fingers(f)) send('pointermove', id, x, y);
        if (f >= 1 || stopped()) break;
      }
      for (const [id, x, y] of fingers(1)) send('pointerup', id, x, y);
      // The map lets go: today's map draws itself again here. The longest frame in this
      // moment is the pause people feel after lifting their finger.
      const ended = last;
      let worst = 0;
      for (;;) {
        const now = await frame();
        worst = Math.max(worst, now - last);
        last = now;
        if (now - ended >= settleMs) break;
      }
      freezes.push(worst);
    }
  } finally {
    proto.setPointerCapture = capture;
    proto.releasePointerCapture = release;
  }
  return { gaps, freezes };
}

/** Waits until the browser has painted what is on the page now. */
export async function painted() {
  await frame();
  await frame();
}

/** JavaScript memory in use (MB), where the browser tells (Chrome). */
export function heapMb(): number | null {
  const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  return memory ? memory.usedJSHeapSize / 1048576 : null;
}

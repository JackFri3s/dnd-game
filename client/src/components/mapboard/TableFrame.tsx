// The Main Screen's frame on the DM's map: where the Main Screen is looking, and a handle to move it.

import { useRef, useState } from 'react';
import type { Point } from '../../../../shared/geometry.ts';
import { shownView } from '../../camera.ts';
import { U } from './helpers.ts';
import type { Camera, Props } from './types.ts';

/** Screen pixels at the top of the DM's map under the toolbar: the Main Screen frame's label stays below them. */
const FRAME_TOP_PX = 64;
export function useTableFrame(state: Props['state'], tableFrame: Props['tableFrame']) {
  const [frameDrag, setFrameDrag] = useState<{ start: Point; offset: Point } | null>(null);
  const frameGrab = useRef<Point | null>(null);
  const tableArea = (() => {
    const t = state.table;
    if (!tableFrame || !t.viewport) return null;
    // What the Main Screen really shows (it reports it), else what it was told to show.
    const shown = shownView(state);
    const unitPx = shown.scale;
    const center = frameDrag ? { x: frameDrag.start.x + frameDrag.offset.x, y: frameDrag.start.y + frameDrag.offset.y } : shown;
    return { w: t.viewport.w / unitPx, h: t.viewport.h / unitPx, center };
  })();
  return { tableArea, frameDrag, setFrameDrag, frameGrab };
}

type Frame = ReturnType<typeof useTableFrame>;

export function TableFrame({
  frame: { frameDrag, setFrameDrag, frameGrab },
  tableArea,
  tableFrame,
  state,
  camera,
  mid,
  px,
  toMap,
}: {
  frame: Frame;
  tableArea: NonNullable<Frame['tableArea']>;
  tableFrame: NonNullable<Props['tableFrame']>;
  state: Props['state'];
  camera: Camera;
  mid: Point;
  px: number;
  toMap: (clientX: number, clientY: number) => Point;
}) {
  return (
    <div
      className="table-frame"
      style={(() => {
        // The handle sits at the frame's top-left corner, but kept on screen: a frame bigger
        // than the DM's view would push its label off the map's edge (and under the toolbar,
        // which covers the top FRAME_TOP_PX pixels).
        const left = tableArea.center.x - tableArea.w / 2;
        const top = tableArea.center.y - tableArea.h / 2;
        const seenLeft = camera.x - mid.x / camera.scale + 8 / camera.scale;
        const seenTop = camera.y - mid.y / camera.scale + FRAME_TOP_PX / camera.scale;
        const x = Math.max(left, Math.min(seenLeft, left + tableArea.w - 200 / camera.scale));
        const y = Math.max(top, Math.min(seenTop, top + tableArea.h - 30 / camera.scale));
        return { left: x * U, top: y * U };
      })()}
    >
      <div
        className="handle"
        data-testid="table-frame-handle"
        onPointerDown={(e) => {
          e.stopPropagation();
          (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
          frameGrab.current = toMap(e.clientX, e.clientY);
          // Where the frame was when grabbed: while following, the Main Screen keeps reporting
          // new views, and the frame must not jump under the finger.
          setFrameDrag({ start: { x: tableArea.center.x, y: tableArea.center.y }, offset: { x: 0, y: 0 } });
        }}
        onPointerMove={(e) => {
          if (!frameGrab.current) return;
          const now = toMap(e.clientX, e.clientY);
          const offset = { x: now.x - frameGrab.current.x, y: now.y - frameGrab.current.y };
          setFrameDrag((d) => (d ? { ...d, offset } : d));
        }}
        onPointerUp={() => {
          // Only a real drag points the Main Screen somewhere. A tap on the frame (easy to do
          // while it sits on the party) must not quietly stop it following the party.
          const dragged = frameDrag && Math.hypot(frameDrag.offset.x, frameDrag.offset.y) / px > 6;
          if (frameGrab.current && dragged) tableFrame.onMove(tableArea.center);
          frameGrab.current = null;
          setFrameDrag(null);
        }}
        onPointerCancel={() => {
          frameGrab.current = null;
          setFrameDrag(null);
        }}
      >
        <span data-testid="table-frame-label">
          {/* In a fight it follows whoever's turn it is, not the party. */}
          {tableFrame.following ? (state.combat && state.combat.round > 0 ? 'Following the fight' : 'Following the party') : 'Main Screen: you choose'}
        </span>
      </div>
      {/* Not following: one tap to follow the party again, right on the frame. */}
      {!tableFrame.following && tableFrame.onFollow && (
        <button
          className="frame-follow"
          aria-label="Follow the party"
          data-testid="frame-follow"
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            tableFrame.onFollow!();
          }}
        >
          Follow the party
        </button>
      )}
    </div>
  );
}

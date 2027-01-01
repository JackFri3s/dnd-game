// The things on the map that can be tapped, see-through: chests and the like, doors, traps, townsfolk and ways in.

import type { Door, Entrance } from '../../../../shared/places.ts';
import { doorState } from '../../../../shared/places.ts';
import type { Point } from '../../../../shared/geometry.ts';
import type { RoomState } from '../../../../shared/protocol.ts';
import type { Trap } from '../../../../shared/traps.ts';
import type { Container } from '../../../../shared/treasure.ts';
import { box } from './helpers.ts';
import type { Props } from './types.ts';

type Taken = 'state' | 'selectedContainerKey' | 'selectedDoorId' | 'showLocks' | 'selectedTrapId' | 'waking' | 'selectedEntranceId';

export function MapThings({
  state,
  place,
  containers,
  tapContainer,
  selectedContainerKey,
  doorList,
  tapDoor,
  selectedDoorId,
  showLocks,
  tapTrap,
  selectedTrapId,
  folk,
  tapFolk,
  waking,
  entranceR,
  tapEntrance,
  selectedEntranceId,
}: Pick<Props, Taken> & {
  place: RoomState['place'];
  containers: Container[];
  tapContainer?: (box: Container) => void;
  doorList: Door[];
  tapDoor?: (door: Door) => void;
  tapTrap?: (trap: Trap) => void;
  folk: Point[];
  tapFolk?: (at: Point) => void;
  entranceR: number;
  tapEntrance?: (entrance: Entrance) => void;
}) {
  return (
    <>
      {/* Chests and the like first: doors, traps, townsfolk and tokens over them win the tap. */}
      {tapContainer &&
        containers.map((c) => {
          const r = Math.min(Math.max(c.r, 0.4), 0.9);
          return (
            <div
              key={c.key}
              className={`container-hit ${selectedContainerKey === c.key ? 'selected' : ''}`}
              style={box(c.x - r, c.y - r, 2 * r, 2 * r)}
              title="What’s inside"
              onPointerDown={(e) => {
                e.stopPropagation();
                tapContainer(c);
              }}
              data-testid={`container-${c.kind}`}
            />
          );
        })}
      {place &&
        doorList.map((d) => {
          const { open, locked, broken, secret, found } = doorState(state.doors ?? {}, d);
          return (
            <div
              key={d.id ?? `${d.x},${d.y}`}
              className={`door ${broken ? 'broken' : open ? 'open' : 'closed'} ${showLocks && locked ? 'locked' : ''} ${showLocks && secret && !found ? 'secret' : ''} ${selectedDoorId === d.id ? 'selected' : ''} ${tapDoor ? 'tappable' : ''}`}
              style={box(d.x - d.w / 2, d.y - 0.4, d.w, 0.8, { transform: `rotate(${(d.a * 180) / Math.PI}deg)` })}
              onPointerDown={(e) => {
                if (!tapDoor) return;
                e.stopPropagation();
                tapDoor(d);
              }}
              data-testid={`door-${d.id}`}
            />
          );
        })}
      {place &&
        (state.traps ?? []).map((t) => {
          const r = Math.max(t.r, 0.45);
          return (
            <div
              key={t.id}
              className={`trap ${t.found ? 'found' : 'unfound'} ${t.sprung ? 'sprung' : ''} ${t.disarmed ? 'disarmed' : ''} ${selectedTrapId === t.id ? 'selected' : ''} ${tapTrap ? 'tappable' : ''}`}
              style={box(t.x - r, t.y - r, 2 * r, 2 * r)}
              onPointerDown={(e) => {
                if (!tapTrap) return;
                e.stopPropagation();
                tapTrap(t);
              }}
              data-testid={`trap-${t.kind}`}
            />
          );
        })}
      {tapFolk &&
        folk.map((f) => (
          <div
            key={`${f.x},${f.y}`}
            className={`folk ${waking?.some((w) => w.x === f.x && w.y === f.y) ? 'waking' : ''}`}
            style={box(f.x - 0.45, f.y - 0.45, 0.9, 0.9)}
            title="Bring to life"
            onPointerDown={(e) => {
              e.stopPropagation();
              tapFolk({ x: f.x, y: f.y });
            }}
            data-testid="folk"
          />
        ))}
      {place && (
        <div className="entrances">
          {place.entrances
            .filter((e) => !e.embedded)
            .map((e) => (
              <div
                key={e.id}
                className={`entrance ${e.kind} ${e.hidden ? 'hidden' : ''} ${e.targetId ? 'made' : ''} ${selectedEntranceId === e.id ? 'selected' : ''} ${tapEntrance ? 'tappable' : ''}`}
                style={box(e.x - entranceR, e.y - entranceR, 2 * entranceR, 2 * entranceR)}
                onPointerDown={(ev) => {
                  if (!tapEntrance) return;
                  ev.stopPropagation();
                  tapEntrance(e);
                }}
                data-testid={`entrance-${e.name}`}
              />
            ))}
        </div>
      )}
    </>
  );
}

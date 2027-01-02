import { useEffect, useState } from 'react';
import type { Requests, RoomState } from '../../../shared/protocol.ts';
import type { Point } from '../../../shared/geometry.ts';
import { doorStrength } from '../../../shared/checks.ts';
import { TRAPS, TRAP_KINDS, type TrapKind } from '../../../shared/traps.ts';
import { doorState, insideDoor, isTown, BUILDING_TYPES, MOODS, PLACE_KINDS, SCHOOL_KINDS, type BuildingType, type Entrance, type Npc, type Place, type PlaceContext, type PlaceKind, type PlaceSummary, type GenerateKind } from '../../../shared/places.ts';
import { NPC_ROLES, generateFor, generatePlace, randomNpc } from '../../../shared/generate.ts';
import { BIOMES, type Biome } from '../../../shared/biomes.ts';
import { newSeed } from '../../../shared/random.ts';
import { UNDERGROUND_KINDS, type UndergroundKind } from '../../../shared/underground.ts';
import type { GameStore } from '../game.ts';
import { monsterStats, useMonsters } from './monsters.ts';
import { TravelPanel } from './Travel.tsx';
import { Icon } from './Icon.tsx';

/** A place made on the DM's device only, shown on their map until they use it (or roll another). */
export interface PlacePreview {
  args: Requests['place:generate']['args'];
  place: Place;
}

const KIND_LABEL: Record<PlaceKind, string> = { wild: 'Open land', village: 'Village', building: 'Building', cave: 'Cave', dungeon: 'Dungeon', blank: 'Empty map' };
/** What a place is called in lists and captions. */
const kindLabel = (kind: PlaceKind, town = false) => (town ? 'Town' : KIND_LABEL[kind]);
const ENTRANCE_LABEL: Record<Entrance['kind'], string> = { building: 'Door', cave: 'Cave', deeper: 'Stairs down', up: 'Stairs up', exit: 'Way out' };

/**
 * The rows of the list of ways in and out: a building's stairs up and cellar go just under its
 * front door (`under`), rather than as rows of their own that read almost the same.
 */
function wayRows(all: Entrance[], shown: Entrance[]): { e: Entrance; under?: Entrance }[] {
  const doorOf = (bid: string) => all.find((d) => d.kind === 'building' && d.bid === bid);
  const rows: { e: Entrance; under?: Entrance }[] = [];
  for (const e of shown) {
    if (e.kind !== 'building' && e.bid && doorOf(e.bid)) continue; // listed with its building
    rows.push({ e });
    if (e.kind === 'building' && e.bid) for (const x of all) if (x.bid === e.bid && x.kind !== 'building') rows.push({ e: x, under: e });
  }
  return rows;
}

/** "The Wet Dog: upstairs" under The Wet Dog: just "Upstairs". */
function partName(e: Entrance, door: Entrance) {
  const rest = e.name.startsWith(`${door.name}: `) ? e.name.slice(door.name.length + 2) : e.name;
  return rest[0].toUpperCase() + rest.slice(1);
}

/** Makes a preview: exactly what the server will make from the same arguments. */
function makePreview(args: Requests['place:generate']['args'], here: Place | undefined): PlacePreview {
  const entrance = args.entranceId ? here?.entrances.find((e) => e.id === args.entranceId) : undefined;
  const made = entrance && here ? generateFor(entrance, here, args.seed, args.context) : generatePlace(args.kind, args.seed, args.context, args.name || undefined, args.building);
  return { args, place: { ...made, ...(args.name && entrance ? { name: args.name } : {}), id: 'preview', parentId: here && entrance ? here.id : null, parentEntranceId: entrance?.id ?? null } };
}

/** The DM's World tab: the place the party is in, its doors and people, and making new places. */
export function WorldPanel({
  store,
  state,
  preview,
  onPreview,
  selectedEntranceId,
  onSelectEntrance,
  onFocus,
  onEdit,
  selectedDoorId,
  onSelectDoor,
  selectedTrapId,
  onSelectTrap,
  placingTrap,
  onPlaceTrap,
  travelAsk,
}: {
  store: GameStore;
  state: RoomState;
  onEdit: () => void;
  selectedDoorId?: string | null;
  onSelectDoor?: (id: string | null) => void;
  selectedTrapId?: string | null;
  onSelectTrap?: (id: string | null) => void;
  /** A trap waiting to be put down: the next tap on the map places it. */
  placingTrap?: TrapKind | null;
  onPlaceTrap?: (kind: TrapKind | null) => void;
  /** Counts up when the DM asks for the travel map (the party is at the edge of the map). */
  travelAsk?: number;
  preview: PlacePreview | null;
  onPreview: (p: PlacePreview | null) => void;
  selectedEntranceId: string | null;
  onSelectEntrance: (id: string | null) => void;
  onFocus: (at: Point) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'here' | 'new' | 'all' | 'travel'>('here');
  const place = state.place;
  // Arriving somewhere new: show what's here (but a trip stopped on the road stays on Travel,
  // where the DM carries on).
  const paused = !!state.travel?.trip;
  useEffect(() => setTab(paused ? 'travel' : 'here'), [state.placeId, paused]);
  useEffect(() => {
    if (travelAsk) setTab('travel');
  }, [travelAsk]);
  const run = async (p: Promise<unknown>) => {
    setBusy(true);
    try {
      await p;
      setError(null);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const partyLevel = Math.max(1, Math.round(avg(state.characters.filter((c) => c.ownerId).map((c) => c.level)) || 1));

  if (preview) {
    const p = preview.place;
    const fromEntrance = !!preview.args.entranceId;
    return (
      <div className="stack-sm" data-testid="place-preview">
        <div className="selected-head">
          <div className="grow">
            <strong>{p.name}</strong>
            <div className="hint">
              {`Preview · ${kindLabel(p.kind, isTown(p)).toLowerCase()} · ${p.size.w * 5} × ${p.size.h * 5} ft · only you can see this`}
            </div>
          </div>
        </div>
        <PlaceFacts place={p} />
        {(p.kind === 'cave' || p.kind === 'dungeon') && (
          <UndergroundPicker
            value={preview.args.context.underground}
            onChange={(underground) => onPreview(makePreview({ ...preview.args, context: { ...preview.args.context, underground } }, place))}
          />
        )}
        <div className="button-row">
          <button className="button" disabled={busy} onClick={() => onPreview(makePreview({ ...preview.args, seed: newSeed() }, place))} data-testid="preview-reroll">
            <Icon name="rotate" size={18} />
            Another one
          </button>
          <button className="button" disabled={busy} onClick={() => onPreview(null)}>
            Cancel
          </button>
        </div>
        <div className="button-row">
          <button
            className="button primary"
            disabled={busy}
            data-testid="preview-use"
            onClick={async () => {
              if (await run(store.request('place:generate', { ...preview.args, go: true }))) {
                onPreview(null);
                onSelectEntrance(null);
                setTab('here');
              }
            }}
          >
            {fromEntrance ? 'Use it and go in' : 'Use it and take the party there'}
          </button>
          <button
            className="button"
            disabled={busy}
            onClick={async () => {
              if (await run(store.request('place:generate', { ...preview.args, go: false }))) {
                onPreview(null);
                setTab('here');
              }
            }}
          >
            Keep it for later
          </button>
        </div>
        {error && <p className="error">{error}</p>}
      </div>
    );
  }

  const back = (
    <button className="text-button back-link" onClick={() => setTab('here')} data-testid="world-back">
      <Icon name="chevronLeft" size={18} />
      {place ? `Back to ${place.name}` : 'Back'}
    </button>
  );
  return (
    <div className="stack-sm places-panel" data-testid="world-panel">
      {error && (
        <p className="error" onClick={() => setError(null)}>
          {error}
        </p>
      )}
      {tab !== 'here' && back}
      {tab === 'here' && place && selectedDoorId && (
        <DoorCard store={store} state={state} doorId={selectedDoorId} onClose={() => onSelectDoor?.(null)} />
      )}
      {tab === 'here' && place && selectedTrapId && (
        <TrapCard store={store} state={state} trapId={selectedTrapId} onClose={() => onSelectTrap?.(null)} />
      )}
      {tab === 'here' && place && (
        <HereTab
          store={store}
          state={state}
          place={place}
          run={run}
          busy={busy}
          partyLevel={partyLevel}
          onPreview={onPreview}
          selectedEntranceId={selectedEntranceId}
          onSelectEntrance={onSelectEntrance}
          onFocus={onFocus}
          onEdit={onEdit}
          onTab={setTab}
        />
      )}
      {tab === 'here' && place && <TrapsSection state={state} placing={placingTrap ?? null} onPlace={(k) => onPlaceTrap?.(k)} onSelect={(id) => onSelectTrap?.(id)} />}
      {tab === 'here' && !place && <p className="hint">No map yet: make the first place.</p>}
      {tab === 'here' && (
        <button className="button block places-new" onClick={() => setTab('new')} data-testid="world-new">
          <Icon name="plus" size={18} />
          New place
        </button>
      )}
      {tab === 'new' && <NewPlaceForm partyLevel={partyLevel} onPreview={(args) => onPreview(makePreview(args, place))} />}
      {tab === 'all' && <AllPlaces store={store} state={state} run={run} busy={busy} />}
      {tab === 'travel' && <TravelPanel store={store} state={state} run={run} busy={busy} />}
    </div>
  );
}

function PlaceFacts({ place }: { place: Place }) {
  const doors = place.entrances.filter((e) => e.kind !== 'exit').length;
  const monsters = place.encounters?.reduce((n, e) => n + e.count, 0) ?? 0;
  return (
    <p className="hint">
      {[doors && `${doors} way${doors === 1 ? '' : 's'} in`, place.npcs.length && `${place.npcs.length} ${place.npcs.length === 1 ? 'person' : 'people'}`, monsters && `${monsters} monster${monsters === 1 ? '' : 's'} waiting`]
        .filter(Boolean)
        .join(' · ') || 'Nothing in it yet.'}
    </p>
  );
}

function HereTab({
  store,
  state,
  place,
  run,
  busy,
  partyLevel,
  onPreview,
  selectedEntranceId,
  onSelectEntrance,
  onFocus,
  onEdit,
  onTab,
}: {
  store: GameStore;
  state: RoomState;
  onEdit: () => void;
  onTab: (t: 'new' | 'all' | 'travel') => void;
  place: Place;
  run: (p: Promise<unknown>) => Promise<boolean>;
  busy: boolean;
  partyLevel: number;
  onPreview: (p: PlacePreview | null) => void;
  selectedEntranceId: string | null;
  onSelectEntrance: (id: string | null) => void;
  onFocus: (at: Point) => void;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [find, setFind] = useState('');
  // Big maps (towns) have many ways in and people: the ones near the party first. The
  // order is fixed when the place (or "show all") changes, not each time the party moves,
  // so the list doesn't reshuffle under the DM's finger after "Walk in".
  const party = state.tokens.filter((t) => t.kind === 'player');
  const partyCentre = party.length ? { x: party.reduce((a, t) => a + t.x, 0) / party.length, y: party.reduce((a, t) => a + t.y, 0) / party.length } : state.view;
  const [centre, setCentre] = useState(partyCentre);
  useEffect(() => setCentre(partyCentre), [place.id, find === '']); // eslint-disable-line react-hooks/exhaustive-deps
  const far = (p: { x: number; y: number }) => Math.hypot(p.x - centre.x, p.y - centre.y);
  const LIST = 12;
  const sortedWays = place.entrances.length > LIST ? [...place.entrances].sort((a, b) => far(a) - far(b)) : place.entrances;
  const looking = find.trim().toLowerCase();
  // (found by its name or its kind: "inn", "cave", "stairs")
  const kindOf = (e: Entrance) => (e.building && BUILDING_TYPES.find((b) => b.type === e.building)?.label) || ENTRANCE_LABEL[e.kind];
  const ways = looking ? sortedWays.filter((e) => `${e.name} ${kindOf(e)}`.toLowerCase().includes(looking)) : sortedWays.slice(0, LIST);
  const homeOf = (n: Npc) => place.entrances.find((e) => e.id === n.entranceId);
  // (someone on the map is where their token is: townsfolk brought to life have no home)
  const whereIs = (n: Npc) => state.tokens.find((t) => t.npcId === n.id) ?? homeOf(n) ?? place.start;
  const people = place.npcs.length > LIST ? [...place.npcs].sort((a, b) => far(whereIs(a)) - far(whereIs(b))).slice(0, LIST) : place.npcs;
  const [allPeople, setAllPeople] = useState(false);
  const here = party.length;
  const parent = place.parentId ? state.places.find((p) => p.id === place.parentId) : undefined;
  const selected = place.entrances.find((e) => e.id === selectedEntranceId);
  const monsters = useMonsters();
  const update = (args: Omit<Requests['place:update']['args'], 'placeId'>) => run(store.request('place:update', { placeId: place.id, ...args }));

  const makeInside = (e: Entrance) => onPreview(makePreview({ kind: 'blank', seed: newSeed(), context: { ...place.context, level: partyLevel }, entranceId: e.id }, place));
  const goThrough = (e: Entrance) =>
    run(store.request('place:enter', { entranceId: e.id })).then((ok) => {
      if (!ok) return;
      // A building on this map: the party is inside it now, so look there (and keep the
      // panel as it is, so it doesn't jump). Elsewhere a new place opens.
      if (e.embedded) onFocus(insideDoor(place, e));
      else onSelectEntrance(null);
    });

  async function putOnMap(npc: Npc) {
    const door = place.entrances.find((e) => e.id === npc.entranceId);
    // People of a walk-in building are found inside it.
    const at = door?.embedded ? insideDoor(place, door) : door;
    await run(store.request('token:add', { name: npc.name.split(' ')[0], kind: 'npc', color: '#808080', npcId: npc.id, ...(at ? { x: at.x, y: at.y } : {}) }));
  }

  async function placeMonsters(i: number) {
    const enc = place.encounters![i];
    const m = monsters?.find((x) => x.index === enc.monster);
    if (!m) return;
    const ok = await run(
      (async () => {
        for (let n = 1; n <= enc.count; n++) {
          await store.request('token:add', { name: enc.count > 1 ? `${m.name} ${n}` : m.name, kind: 'monster', color: '#4d4d4d', x: enc.x, y: enc.y, stats: monsterStats(m), speedFt: m.speed.walk ?? 30 });
        }
        await store.request('place:update', { placeId: place.id, encounters: place.encounters!.filter((_, j) => j !== i) });
      })(),
    );
    if (ok) onFocus(enc);
  }

  const wayIcon = (e: Entrance) => (e.kind === 'exit' ? 'route' : e.kind === 'deeper' || e.kind === 'up' ? 'stairs' : e.kind === 'cave' ? 'castle' : 'door');
  const wayStatus = (e: Entrance) =>
    [
      kindOf(e),
      place.entrances.length > LIST ? `${Math.max(5, Math.round(far(e)) * 5)} ft` : '',
      e.hidden ? 'hidden from players' : '',
      !e.embedded && e.kind !== 'exit' && !e.targetId ? 'nothing made inside yet' : '',
    ]
      .filter(Boolean)
      .join(' · ');
  return (
    <>
      <div className="card place-here">
        <span className="label-caps">The party is in</span>
        {renaming !== null ? (
          <form
            className="inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              update({ name: renaming }).then(() => setRenaming(null));
            }}
          >
            <input value={renaming} onChange={(e) => setRenaming(e.target.value)} maxLength={60} aria-label="Place name" autoFocus />
            <button className="button small primary">Save</button>
          </form>
        ) : (
          <strong className="place-name place-here-name" data-testid="place-name" translate="no">
            {place.name}
          </strong>
        )}
        <span className="hint">
          {kindLabel(place.kind, isTown(place))}
          {parent ? ` in ${parent.name}` : ''} · {place.context.mood}
          {here ? ` · ${here} ${here === 1 ? 'character' : 'characters'} here` : ''}
        </span>
        <span className="row-buttons">
          <button className="text-button" onClick={onEdit} data-testid="edit-map">
            <Icon name="pencil" size={16} />
            Edit map
          </button>
          {renaming === null && (
            <button className="text-button" onClick={() => setRenaming(place.name)}>
              Rename
            </button>
          )}
        </span>
      </div>
      {parent && (
        <button className="button block" disabled={busy} onClick={() => run(store.request('place:go', { placeId: parent.id }))} data-testid="go-parent">
          <Icon name="undo" size={18} />
          Take the party back to {parent.name}
        </button>
      )}

      <div className="section-head">
        <h3 className="section-title">Ways in and out</h3>
        {place.entrances.length > LIST && <span className="hint">nearest first</span>}
      </div>
      {place.entrances.length === 0 ? (
        <p className="hint">No doors or caves on this map.</p>
      ) : (
        <ul className="list ways-list">
          {wayRows(place.entrances, ways).map(({ e, under }) => (
            <li key={e.id} className={`${under ? 'sub-way' : ''} ${selected?.id === e.id ? 'sel' : ''}`}>
              <button
                className="way-pick grow"
                onClick={() => {
                  onSelectEntrance(selected?.id === e.id ? null : e.id);
                  onFocus(e);
                }}
                aria-expanded={selected?.id === e.id}
              >
                <span className="icon-ring small" aria-hidden="true">
                  <Icon name={wayIcon(e)} size={18} />
                </span>
                <span className="grow">
                  <strong>{under ? partName(e, under) : e.name}</strong>
                  <span className={`hint block ${!e.embedded && e.kind !== 'exit' && !e.targetId ? 'new' : ''}`}>{wayStatus(e)}</span>
                </span>
              </button>
              {e.embedded || e.kind === 'exit' || e.targetId ? (
                <button className="button small" disabled={busy} onClick={() => goThrough(e)} title={e.embedded ? 'The party walks in through the front door' : undefined}>
                  {e.kind === 'exit' ? 'Go out' : e.embedded ? 'Walk in' : 'Go in'}
                </button>
              ) : (
                <button className="button small" onClick={() => makeInside(e)}>
                  Make
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {selected && (
        <div className="card stack-sm" data-testid="entrance-card">
          <div className="row">
            <strong className="grow">{selected.name}</strong>
            <button className="icon-btn" onClick={() => onSelectEntrance(null)} aria-label="Close">
              <Icon name="close" size={18} />
            </button>
          </div>
          <div className="button-row">
            {selected.embedded || selected.kind === 'exit' || selected.targetId ? (
              <button className="button primary" disabled={busy} onClick={() => goThrough(selected)} data-testid="entrance-go">
                {selected.kind === 'exit' ? 'Take the party out' : 'Go in with the party'}
              </button>
            ) : (
              <button className="button primary" onClick={() => makeInside(selected)} data-testid="entrance-make">
                Make what's inside
              </button>
            )}
            <button
              className="button"
              disabled={busy}
              onClick={() => {
                const name = prompt('Name', selected.name);
                if (name) update({ entrance: { entranceId: selected.id, name } });
              }}
            >
              Rename
            </button>
            {selected.kind !== 'exit' && (
              <button className="button" disabled={busy} onClick={() => update({ entrance: { entranceId: selected.id, hidden: !selected.hidden } })}>
                {selected.hidden ? 'Show to players' : 'Hide from players'}
              </button>
            )}
          </div>
        </div>
      )}
      {place.entrances.length > LIST && (
        <label className="search-field">
          <Icon name="search" size={16} />
          <input value={find} onChange={(e) => setFind(e.target.value)} placeholder={`Find one of ${place.entrances.length} doors and stairs`} aria-label="Find a way in" data-testid="find-way" />
        </label>
      )}

      <div className="section-head">
        <h3 className="section-title">People here</h3>
        {place.npcs.length > LIST && (
          <button className="text-button" onClick={() => setAllPeople(!allPeople)}>
            {allPeople ? 'Nearest only' : `All ${place.npcs.length}`}
          </button>
        )}
      </div>
      {(allPeople ? place.npcs : people).map((n) => (
        <NpcCard
          key={n.id}
          npc={n}
          home={place.entrances.find((e) => e.id === n.entranceId)?.name}
          busy={busy}
          onPut={() => putOnMap(n)}
          onRemove={() => update({ npcs: place.npcs.filter((x) => x.id !== n.id) })}
          onSave={(next) => update({ npcs: place.npcs.map((x) => (x.id === n.id ? next : x)) })}
        />
      ))}
      <button
        className="button block"
        disabled={busy}
        onClick={() => update({ npcs: [...place.npcs, randomNpc(newSeed(), NPC_ROLES[Math.floor(Math.random() * NPC_ROLES.length)], place.context, place.npcs)] })}
        data-testid="add-npc"
      >
        + Add a person
      </button>

      {!!place.encounters?.length && (
        <>
          <h3 className="section-title">Monsters waiting here</h3>
          <ul className="list compact">
            {place.encounters.map((enc, i) => (
              <li key={i}>
                <button className="text-button grow" onClick={() => onFocus(enc)}>
                  {enc.count} × {monsters?.find((m) => m.index === enc.monster)?.name ?? enc.monster}
                </button>
                <button className="button small primary" disabled={busy || !monsters} onClick={() => placeMonsters(i)} data-testid="place-monsters">
                  Put on the map
                </button>
                <button className="icon-btn" disabled={busy} onClick={() => update({ encounters: place.encounters!.filter((_, j) => j !== i) })} aria-label="Remove">
                  <Icon name="close" size={18} />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="section-head">
        <h3 className="section-title">Further away</h3>
        <button className="text-button" onClick={() => onTab('travel')} data-testid="world-travel">
          Travel map
        </button>
      </div>
      <button className="text-button" onClick={() => onTab('all')} data-testid="world-all">
        {`All places (${state.places.length})`}
      </button>

      <h3 className="section-title">Notes</h3>
      <Notes key={place.id} text={place.context.description} onSave={(description) => update({ description })} />
    </>
  );
}

function Notes({ text, onSave }: { text: string; onSave: (t: string) => void }) {
  const [value, setValue] = useState(text);
  return (
    <textarea
      rows={3}
      value={value}
      placeholder="What this place is about (only you see this)"
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => value !== text && onSave(value)}
      maxLength={500}
    />
  );
}

function NpcCard({ npc, home, busy, onPut, onRemove, onSave }: { npc: Npc; home?: string; busy: boolean; onPut: () => void; onRemove: () => void; onSave: (n: Npc) => void }) {
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<Npc | null>(null);
  return (
    <div className="expandable">
      <button className="expandable-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <strong>{npc.name}</strong>
        <span className="hint grow">
          {npc.role}
          {home ? ` · ${home}` : ''}
        </span>
        <Icon name={open ? 'chevronUp' : 'chevronDown'} size={18} />
      </button>
      {open && (
        <div className="expandable-body stack-sm">
          {edit ? (
            <form
              className="stack-sm"
              onSubmit={(e) => {
                e.preventDefault();
                onSave(edit);
                setEdit(null);
              }}
            >
              {(['name', 'role', 'personality', 'look', 'secret'] as const).map((k) => (
                <label key={k} className="stack-sm">
                  <span className="field-label">{k}</span>
                  <input value={edit[k]} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} />
                </label>
              ))}
              <div className="button-row">
                <button className="button primary">Save</button>
                <button type="button" className="button" onClick={() => setEdit(null)}>
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <>
              <p>
                <span className="field-label">Personality</span> {npc.personality}
              </p>
              <p>
                <span className="field-label">Look</span> {npc.look}
              </p>
              <p>
                <span className="field-label">Secret</span> {npc.secret}
              </p>
              <div className="button-row">
                <button className="button small primary" disabled={busy} onClick={onPut}>
                  Put on the map
                </button>
                <button className="button small" onClick={() => setEdit(npc)}>
                  Edit
                </button>
                <button className="button small danger" disabled={busy} onClick={() => confirm(`Remove ${npc.name}?`) && onRemove()}>
                  Remove
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function NewPlaceForm({ partyLevel, onPreview }: { partyLevel: number; onPreview: (args: Requests['place:generate']['args']) => void }) {
  const [kind, setKind] = useState<GenerateKind>('village');
  const [building, setBuilding] = useState<BuildingType>('inn');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [mood, setMood] = useState('peaceful');
  const [size, setSize] = useState<PlaceContext['size']>('medium');
  const [level, setLevel] = useState(partyLevel);
  const [underground, setUnderground] = useState<UndergroundKind | undefined>(undefined);
  const [biome, setBiome] = useState<Biome>('woodland');
  const [schools, setSchools] = useState(false);
  return (
    <form
      className="stack-sm"
      onSubmit={(e) => {
        e.preventDefault();
        onPreview({ kind, building, name: name.trim() || undefined, seed: newSeed(), context: { description, mood, size, level, ...(kind !== 'building' && kind !== 'blank' ? { biome } : {}), ...(underground && (kind === 'cave' || kind === 'dungeon') ? { underground } : {}), ...(schools && kind === 'village' ? { schools: [...SCHOOL_KINDS] } : {}) } });
      }}
      data-testid="new-place-form"
    >
      <div className="segmented">
        {PLACE_KINDS.map((k) => (
          <button type="button" key={k.kind} className={kind === k.kind ? 'on' : ''} onClick={() => setKind(k.kind)}>
            {k.label}
          </button>
        ))}
      </div>
      {kind === 'building' && (
        <label className="inline-label">
          Kind of building
          <select value={building} onChange={(e) => setBuilding(e.target.value as BuildingType)}>
            {BUILDING_TYPES.map((b) => (
              <option key={b.type} value={b.type}>
                {b.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {(kind === 'cave' || kind === 'dungeon') && <UndergroundPicker value={underground} onChange={setUnderground} />}
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name (leave empty for a random one)" maxLength={60} aria-label="Name" />
      <textarea
        rows={3}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder="Describe it, e.g. “a fishing village by a river, near an old mine, people are afraid of the woods”. Words like river, mine, walled, market, farms, temple, haunted or abandoned change what's made."
        maxLength={500}
        aria-label="Description"
      />
      {kind !== 'building' && kind !== 'blank' && (
        <label className="inline-label">
          Country
          <select value={biome} onChange={(e) => setBiome(e.target.value as Biome)} data-testid="place-biome">
            {BIOMES.map((b) => (
              <option key={b.biome} value={b.biome}>
                {b.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="inline-label">
        Mood
        <select value={mood} onChange={(e) => setMood(e.target.value)}>
          {MOODS.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      </label>
      <div className="segmented">
        {(['small', 'medium', 'large'] as const).map((s) => (
          <button type="button" key={s} className={size === s ? 'on' : ''} onClick={() => setSize(s)}>
            {s[0].toUpperCase() + s.slice(1)}
          </button>
        ))}
      </div>
      {kind === 'village' && (
        <label className="check">
          <input type="checkbox" checked={schools} onChange={(e) => setSchools(e.target.checked)} data-testid="place-schools" />
          Add a library, a training yard and an archery range
        </label>
      )}
      <label className="inline-label">
        Party level (for monsters)
        <input type="number" min={1} max={20} value={level} onChange={(e) => setLevel(Math.max(1, Math.min(20, Number(e.target.value) || 1)))} style={{ width: 80 }} />
      </label>
      <button className="button primary block" data-testid="preview-place">
        Make a preview
      </button>
      <p className="hint">You see the preview first. Roll another until you like it; players only see it once you use it.</p>
    </form>
  );
}

function AllPlaces({ store, state, run, busy }: { store: GameStore; state: RoomState; run: (p: Promise<unknown>) => Promise<boolean>; busy: boolean }) {
  // Show the places as a tree: villages, with their buildings and caves inside.
  const children = (id: string | null) => state.places.filter((p) => p.parentId === id || (id === null && p.parentId && !state.places.some((q) => q.id === p.parentId)));
  const rows: { p: PlaceSummary; depth: number }[] = [];
  const walk = (id: string | null, depth: number) => {
    for (const p of children(id)) {
      rows.push({ p, depth });
      walk(p.id, depth + 1);
    }
  };
  walk(null, 0);
  return (
    <ul className="list compact" data-testid="all-places">
      {rows.map(({ p, depth }) => (
        <li key={p.id} style={{ paddingLeft: depth * 16 }}>
          <span className="grow">
            {p.name}
            <span className="hint"> · {kindLabel(p.kind, p.town).toLowerCase()}</span>
          </span>
          {p.id === state.placeId ? (
            <span className="pill">Party is here</span>
          ) : (
            <>
              <button className="button small" disabled={busy} onClick={() => run(store.request('place:go', { placeId: p.id }))}>
                Go
              </button>
              <button
                className="icon-btn"
                disabled={busy}
                aria-label={`Delete ${p.name}`}
                onClick={() => confirm(`Delete ${p.name} and everything inside it? Monsters and NPCs there are removed too.`) && run(store.request('place:delete', { placeId: p.id }))}
              >
                <Icon name="close" size={18} />
              </button>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

function avg(list: number[]) {
  return list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0;
}

/** DM: a door picked on the map: open or close it, lock or unlock it. */
function DoorCard({ store, state, doorId, onClose }: { store: GameStore; state: RoomState; doorId: string; onClose: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const door = state.place?.features.find((f) => f.t === 'door' && f.id === doorId);
  if (!door || door.t !== 'door') return null;
  const { open, locked, broken, damage, secret, found } = doorState(state.doors, door);
  const strength = doorStrength(state.place?.kind);
  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: Error) => setError(e.message));
  return (
    <div className="card stack-sm" data-testid="door-card">
      <div className="selected-head">
        <strong className="grow">
          Door · {broken ? 'broken' : open ? 'open' : 'closed'}
          {locked ? ' · locked' : ''}
          {secret && !found ? ' · secret' : ''}
        </strong>
        <button className="icon-btn" onClick={onClose} aria-label="Close">
          <Icon name="close" size={18} />
        </button>
      </div>
      <p className="hint">
        A {strength.name}: AC {strength.ac}, {strength.hp - damage} of {strength.hp} hit points left. Forcing it takes a DC {strength.forceDc} Strength (Athletics) check; picking the lock, DC {strength.pickDc}.
      </p>
      {broken || damage ? (
        <button className="button" onClick={() => run(store.request('door:repair', { doorId }))} data-testid="door-repair">
          Mend the door
        </button>
      ) : null}
      {!broken && <div className="button-row">
        <button className="button primary" onClick={() => run(store.door('door:toggle', { doorId }, { open: !open }))} data-testid="door-open">
          {open ? 'Close it' : 'Open it'}
        </button>
        <button className="button" onClick={() => run(store.door('door:lock', { doorId, locked: !locked }, { locked: !locked, ...(locked ? {} : { open: false }) }))} data-testid="door-lock">
          {locked ? 'Unlock' : 'Lock'}
        </button>
        <button className="button" onClick={() => run(store.request('door:secret', { doorId, secret: !(secret && !found) }))} data-testid="door-secret">
          {secret && !found ? 'Show it to the players' : 'Make it secret'}
        </button>
      </div>}
      <p className="hint">Players open and close doors by tapping them when their character is next to one. A locked door stays shut for them.</p>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/** DM: the traps here, and putting down a new one. */
function TrapsSection({ state, placing, onPlace, onSelect }: { state: RoomState; placing: TrapKind | null; onPlace: (k: TrapKind | null) => void; onSelect: (id: string) => void }) {
  const [kind, setKind] = useState<TrapKind>('pit');
  const traps = state.traps ?? [];
  return (
    <details className="card stack-sm" data-testid="traps-section">
      <summary>
        <strong>Traps</strong> <span className="hint">({traps.length})</span>
      </summary>
      {traps.map((t) => (
        <button key={t.id} className="button small block" onClick={() => onSelect(t.id)} data-testid={`trap-row-${t.kind}`}>
          {TRAPS[t.kind].name} · {t.disarmed ? 'disarmed' : t.sprung ? 'sprung' : t.found ? 'found' : 'hidden'}
        </button>
      ))}
      <div className="row">
        <select value={kind} onChange={(e) => setKind(e.target.value as TrapKind)} data-testid="trap-kind" aria-label="Kind of trap">
          {TRAP_KINDS.map((k) => (
            <option key={k} value={k}>
              {TRAPS[k].name}
            </option>
          ))}
        </select>
        <button className={`button ${placing ? 'on' : ''}`} onClick={() => onPlace(placing ? null : kind)} data-testid="trap-place">
          {placing ? 'Cancel' : 'Put it on the map'}
        </button>
      </div>
      {placing && <p className="hint">Tap the map where the {TRAPS[placing].name.toLowerCase()} goes.</p>}
      <p className="hint small">Players don't see a trap until someone notices it (passive Perception walking by, or Search). Walking into it sets it off.</p>
    </details>
  );
}

/** DM: one trap: what it does, found or not, re-arm, remove. */
function TrapCard({ store, state, trapId, onClose }: { store: GameStore; state: RoomState; trapId: string; onClose: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const trap = state.traps?.find((t) => t.id === trapId);
  if (!trap) return null;
  const r = TRAPS[trap.kind];
  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: Error) => setError(e.message));
  return (
    <div className="card stack-sm" data-testid="trap-card">
      <div className="selected-head">
        <strong className="grow">
          {r.name} · {trap.disarmed ? 'disarmed' : trap.sprung ? 'sprung' : trap.found ? 'found' : 'hidden'}
        </strong>
        <button className="icon-btn" onClick={onClose} aria-label="Close">
          <Icon name="close" size={18} />
        </button>
      </div>
      <p className="hint">
        {r.text} Notice: DC {r.findDc} Perception. Disarm: DC {r.disarmDc} with thieves' tools. DC {r.saveDc} {r.save.toUpperCase()} save
        {r.damage ? ` or ${r.damage}${r.half ? ' (half on a success)' : ''}` : ''}
        {r.condition ? `, ${r.condition}` : ''}.
      </p>
      <div className="button-row">
        <button className="button" onClick={() => run(store.request('trap:update', { trapId, found: !trap.found }))} data-testid="trap-found">
          {trap.found ? 'Hide it again' : 'Show it to the players'}
        </button>
        {(trap.sprung || trap.disarmed) && (
          <button className="button" onClick={() => run(store.request('trap:update', { trapId, rearm: true }))} data-testid="trap-rearm">
            Set it again
          </button>
        )}
        <button
          className="button danger"
          onClick={() => {
            run(store.request('trap:update', { trapId, remove: true }));
            onClose();
          }}
          data-testid="trap-remove"
        >
          Remove
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/** What kind of place under the ground ("Surprise me": from the description, the land around it, or chance). */
function UndergroundPicker({ value, onChange }: { value: UndergroundKind | undefined; onChange: (k: UndergroundKind | undefined) => void }) {
  return (
    <label className="inline-label">
      Kind of place
      <select value={value ?? ''} onChange={(e) => onChange((e.target.value || undefined) as UndergroundKind | undefined)} data-testid="underground-kind">
        <option value="">Surprise me</option>
        {UNDERGROUND_KINDS.map((u) => (
          <option key={u.kind} value={u.kind}>
            {u.label}
          </option>
        ))}
      </select>
    </label>
  );
}

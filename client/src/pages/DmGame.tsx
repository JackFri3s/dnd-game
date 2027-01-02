import { NewPlayers } from '../components/NewPlayers.tsx';
import type { Point } from '../../../shared/geometry.ts';
import { useDmUnread } from '../components/Handouts.tsx';
import { RestAsks } from '../components/Rest.tsx';
import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { TrapKind } from '../../../shared/traps.ts';
import type { Member, RoomState, Token, TokenKind } from '../../../shared/protocol.ts';
import { useGame, type GameStore } from '../game.ts';
import { KeptOutList, RemoveButtons } from '../components/KeepOut.tsx';
import { settingsLink, useHandheld, usePanelSide, useSettings } from '../settings.ts';
import { Icon, type IconName } from '../components/Icon.tsx';
import { WaitingBar } from '../components/Reaction.tsx';
import { AskForRoll, AttemptResult, ClearOf, DmAttempts } from '../components/Attempts.tsx';
import { useGroupOnMap } from '../components/GroupTurn.tsx';
import { StrikeLine, useStrikes } from '../components/Strikes.tsx';
import { MapBoard } from '../components/MapBoard.tsx';
import type { Camera } from '../components/mapboard/types.ts';
import { TableSound } from '../components/TableSound.tsx';
import { MainScreenControls } from '../components/MainScreenControls.tsx';
import { SoundPage } from '../components/SoundPage.tsx';
import { SceneMenu, sceneSummary } from '../components/SceneMenu.tsx';
import { keepOnMap, seeAll, shownView } from '../camera.ts';
import { downState } from '../down.ts';
import { DarkHint } from '../components/DarkHint.tsx';
import { unseenText, useSight } from '../components/FogLayer.tsx';
import { RealDiceToggle } from '../components/RealDiceToggle.tsx';
import { openRulesHelp } from '../components/RulesHelp.tsx';
import { HouseRulesPanel } from '../components/HouseRules.tsx';
import { ActionPanel, AimBar, useAim, useLocalHighlight } from '../components/Actions.tsx';
import { CombatPanel } from '../components/CombatPanel.tsx';
import { MonsterBlock } from '../components/MonsterAttacks.tsx';
import { MonsterPicker } from '../components/MonsterPicker.tsx';
import { RollResult } from '../components/RollResult.tsx';
import { TargetBar } from '../components/TargetBar.tsx';
import { TokenStatus } from '../components/TokenStatus.tsx';
import { useMonsters } from '../components/monsters.ts';
import { useTargeting } from '../components/targeting.ts';
import { combatInfo } from '../components/fight.ts';
import { useRules } from '../rules/index.ts';
import { CharacterList } from '../characters/CharacterList.tsx';
import { seatNumber } from '../seats.ts';
import type { PlacePreview } from '../components/WorldPanel.tsx';
import { MapEditorPanel, useMapEditor } from '../components/MapEditor.tsx';
import { EncounterBuilder, LootBar, NearbyBar, PartyLootPanel, ShopScreen } from '../components/Treasure.tsx';
import type { Container } from '../../../shared/treasure.ts';
import { StoryPanel, useBubbles } from '../components/Story.tsx';

// The World tab (map generators, travel), saving and custom content are downloaded when first opened.
const WorldPanel = lazy(() => import('../components/WorldPanel.tsx').then((m) => ({ default: m.WorldPanel })));
const CampaignPanel = lazy(() => import('../components/CampaignPanel.tsx').then((m) => ({ default: m.CampaignPanel })));
const HomebrewPanel = lazy(() => import('../characters/HomebrewPanel.tsx').then((m) => ({ default: m.HomebrewPanel })));
const loading = <p className="hint">Loading…</p>;

const TOKEN_SHADES = ['#1a1a1a', '#4d4d4d', '#808080', '#b3b3b3'];
/** The side panel: its four tabs, the fight (while there is one), and the campaign (from the menu). */
type Panel = 'combat' | 'add' | 'world' | 'story' | 'party' | 'campaign';
const TABS: { id: Panel; label: string; icon: IconName }[] = [
  { id: 'world', label: 'Places', icon: 'castle' },
  { id: 'add', label: 'Creatures', icon: 'paw' },
  { id: 'story', label: 'Story', icon: 'book' },
  { id: 'party', label: 'Party', icon: 'people' },
];
/** The menus that open from the top bar, over the map. */
type Popover = 'scene' | 'ask' | 'table' | 'sound' | 'menu' | null;

/** Pixels per 5 ft at which the DM can comfortably tap a token. */
const TAPPABLE_SCALE = 32;

/** The DM's device during play: the whole map, every token, and the controls. */
export function DmGame({ store, state, undo }: { store: GameStore; state: RoomState; undo: { label: string; at: number }[] }) {
  const [camera, setCamera] = useState<Camera>({ ...state.view, scale: 40 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>('world');
  const [popover, setPopover] = useState<Popover>(null);
  const group = useGroupOnMap();
  const toggle = (p: Popover) => setPopover((now) => (now === p ? null : p));
  // A popover closes when the DM taps anywhere else.
  const popRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!popover) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Element;
      if (popRef.current?.contains(t) || t.closest?.(`[data-pop="${popover}"]`)) return;
      setPopover(null);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [popover]);
  // A fight starts: its panel opens (and the Places tab is back when it ends).
  const fighting = !!state.combat;
  useEffect(() => {
    if (fighting) setPanel('combat');
    else setPanel((p) => (p === 'combat' ? 'world' : p));
  }, [fighting]);
  // "The party is at the edge of the map" can be put aside until the party moves on.
  const [edgeDismissed, setEdgeDismissed] = useState<string | null>(null);
  const [partyTab, setPartyTab] = useState<'characters' | 'players' | 'loot'>('characters');
  // Asks the World panel to open its travel map (counts up each time).
  const [travelAsk, setTravelAsk] = useState(0);
  const [lootBox, setLootBox] = useState<Container | null>(null);
  // Townsfolk just tapped: ringed at once, while the server makes them a person.
  const [waking, setWaking] = useState<Point[]>([]);
  const wakingNow = useRef<Point[]>([]);
  /** They are a person now (or, without a token, could not be made one): chosen, once. */
  const woke = (at: Point, tokenId?: string) => {
    const here = (p: Point) => p.x === at.x && p.y === at.y;
    if (tokenId && wakingNow.current.some(here)) {
      setError(null);
      setSelectedId(tokenId);
      setPanel('add');
    }
    wakingNow.current = wakingNow.current.filter((p) => !here(p));
    setWaking(wakingNow.current);
  };
  // (as soon as the game shows them, in the same picture; the answer to the request comes a little later)
  const { woken } = state;
  useLayoutEffect(() => {
    if (woken?.tokenId) woke(woken, woken.tokenId);
  }, [woken]); // eslint-disable-line react-hooks/exhaustive-deps
  const [shopFor, setShopFor] = useState<string | null>(null);
  const [campaignTab, setCampaignTab] = useState<'saves' | 'custom' | 'house'>('saves');
  const [showStats, setShowStats] = useState(true);
  const { dmRoofs, dmSound, dmVolume } = useSettings();
  const highlight = useLocalHighlight();
  const side = usePanelSide();
  const handheld = useHandheld();
  const [error, setError] = useState<string | null>(null);
  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: Error) => setError(e.message));

  const selected = state.tokens.find((t) => t.id === selectedId) ?? null;
  const players = state.members.filter((m) => m.role === 'player');
  const table = state.members.find((m) => m.role === 'table');
  const following = (state.table.camera?.mode ?? 'auto') === 'auto';
  const owner = selected?.ownerId ? state.members.find((m) => m.id === selected.ownerId) : null;
  const selectedCharacter = selected?.characterId ? (state.characters.find((c) => c.id === selected.characterId) ?? null) : null;
  const rules = useRules(state.homebrew);
  const aimState = useAim(store, state, highlight);
  const targeting = useTargeting(store, state, highlight);
  const strikes = useStrikes(store);
  const { waits, aims } = useGame(store);
  const { current, movedFt } = combatInfo(state);
  const monsters = useMonsters();
  const selectedMonster = selected?.stats?.monster ? monsters?.find((m) => m.index === selected.stats!.monster) : undefined;
  const [preview, setPreview] = useState<PlacePreview | null>(null);
  const [entranceId, setEntranceId] = useState<string | null>(null);
  const [doorId, setDoorId] = useState<string | null>(null);
  const [trapId, setTrapId] = useState<string | null>(null);
  /** One thing on the map is picked at a time: its card opens and it glows, the last one's goes. */
  const pickThing = (it: { entrance?: string; door?: string; trap?: string; box?: Container }) => {
    setEntranceId(it.entrance ?? null);
    setDoorId(it.door ?? null);
    setTrapId(it.trap ?? null);
    setLootBox(it.box ?? null);
    setPanel('world');
  };
  const [placingTrap, setPlacingTrap] = useState<TrapKind | null>(null);
  const [editing, setEditing] = useState(false);
  const editor = useMapEditor(store, state.place, camera.scale);
  const bubbles = useBubbles(state);
  const dmUnread = useDmUnread(state);
  const boardRef = useRef<HTMLDivElement>(null);
  /**
   * A view the game picks for the DM (a new place, the Main Screen's view, a place in a list):
   * kept on the map where the map is big enough, as on the Main Screen, so no empty strip past
   * the village's edge. Dragging and zooming the map by hand stay free.
   */
  // (The board now: code finishing after an await, e.g. closing a preview once the new place is
  // made, must not keep the view on the old map's board.)
  const boardNow = useRef(state.board);
  boardNow.current = state.board;
  const onMap = (c: Camera): Camera => {
    picked.current = true;
    const box = boardRef.current?.getBoundingClientRect();
    return box?.width ? keepOnMap(c, { w: box.width, h: box.height }, boardNow.current) : c;
  };
  // Still the game's pick (not moved by hand): the panel folding or the window changing size keeps it on the map.
  const picked = useRef(true);
  const board = state.board;
  useEffect(() => {
    const el = boardRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (!picked.current || !el.clientWidth) return;
      setCamera((c) => {
        const next = keepOnMap(c, { w: el.clientWidth, h: el.clientHeight }, board);
        return next.x === c.x && next.y === c.y ? c : next;
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [board]);

  // A new place: look at where the party arrives, close enough that tokens can be tapped
  // (a preview of the whole place zoomed far out).
  useEffect(() => {
    setCamera((c) => onMap({ ...c, ...state.view, scale: Math.max(c.scale, TAPPABLE_SCALE) }));
    setEntranceId(null);
  }, [state.placeId]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Everyone in the fight in view, as close as that allows. */
  const showFight = () => {
    const el = boardRef.current;
    const ids = state.combat?.order.map((e) => e.tokenId) ?? [];
    const fighters = state.tokens.filter((t) => ids.includes(t.id) && downState(t, state) !== 'out');
    if (!el || !fighters.length) return;
    // (the buttons along the top and the line at the bottom stay clear of them)
    const room = { w: el.clientWidth - 40, h: el.clientHeight - 130 };
    setCamera(onMap(seeAll(fighters, room, { most: 64, least: 12, pad: 1.5 })));
  };
  // Once by itself, when the fight begins. After that the map only moves when the DM asks.
  const begun = !!state.combat?.round;
  const wasBegun = useRef(begun);
  useEffect(() => {
    if (begun && !wasBegun.current) showFight();
    wasBegun.current = begun;
  }, [begun]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Where a creature stands on the board, in screen pixels. */
  const spotOf = (t: Token) => ({ x: (t.x - camera.x) * camera.scale + (boardRef.current?.clientWidth ?? 0) / 2, y: (t.y - camera.y) * camera.scale + (boardRef.current?.clientHeight ?? 0) / 2 });

  // The latest view, for code that runs after an await (the party may have moved meanwhile).
  const viewRef = useRef(state.view);
  viewRef.current = state.view;
  // The zoom before a preview, to come back to afterwards.
  const zoomBeforePreview = useRef<number | null>(null);
  function showPreview(p: PlacePreview | null) {
    setPreview(p);
    if (p) {
      picked.current = false; // (the preview is another map: nothing to keep it on)
      zoomBeforePreview.current ??= camera.scale;
      setCamera((c) => ({ ...c, x: p.place.size.w / 2, y: p.place.size.h / 2, scale: Math.min(c.scale, 14) }));
    } else {
      const scale = zoomBeforePreview.current;
      zoomBeforePreview.current = null;
      setCamera((c) => onMap({ ...c, ...viewRef.current, scale: scale ?? c.scale }));
    }
  }
  // The party at the edge of a map out in the country: on to somewhere else, by the travel map.
  const here = state.place;
  const atEdge =
    !!here && !here.parentId && (here.kind === 'wild' || here.kind === 'village') && !state.combat && !state.travel?.trip &&
    state.tokens.some((t) => t.kind === 'player' && (t.x < 2 || t.y < 2 || t.x > here.size.w - 2 || t.y > here.size.h - 2));

  // While previewing, the DM's map shows the preview instead of the real place.
  const mapState: RoomState = preview
    ? { ...state, place: preview.place, board: preview.place.size, tokens: [], areas: [], highlight: null }
    : editing && editor.view
      ? { ...state, place: editor.view }
      : state;

  const partyAt = state.tokens.filter((t) => t.kind === 'player').map((t) => `${t.x},${t.y}`).join(';');
  const showEdge = atEdge && !preview && edgeDismissed !== `${state.placeId}|${partyAt}`;
  const { combat } = state;
  return (
    <div className={`game-layout dm-layout panel-${side} ${handheld && combat ? 'calm' : ''}`} data-testid="dm-game">
      {dmSound === 'on' && <TableSound state={state} volume={dmVolume} along={state.playing} />}
      <div className="game-board" ref={boardRef}>
        <div className="strike-edge on-dm">
          <StrikeLine state={state} strikes={strikes} />
          {waits.length > 0 && <WaitingBar waits={waits} onSkip={(askId) => run(store.request('reaction:skip', { askId }))} />}
        </div>
        <div className="attempt-edge">
          <AttemptResult state={state} />
        </div>
        <DmAttempts store={store} state={state} run={run} spotOf={spotOf} />
        {preview && <div className="preview-banner">Preview of {preview.place.name}: only you can see it</div>}
        <MapBoard
          moveAnywhere
          state={mapState}
          fog={preview || editing ? undefined : 'dm'}
          camera={camera}
          onCameraChange={(c) => {
            picked.current = false;
            setCamera(c);
          }}
          canDrag={() => !preview && !editing}
          tool={editing && !preview ? editor.mapTool : null}
          onMoveToken={(token, to) =>
              // the map needs the refusal too, to put the token back
              store.request('token:move', { tokenId: token.id, x: to.x, y: to.y }).then(
                () => setError(null),
                (e: Error) => {
                  setError(e.message);
                  throw e;
                },
              )
            }
          selectedTokenId={selectedId}
          onSelectToken={(t) => {
            // (a row of the group is waiting for whom it attacks)
            if (t && group.pick.current?.(t)) return;
            setSelectedId(t?.id ?? null);
            if (t) setPanel('add');
          }}
          tableFrame={
            preview
              ? undefined
              : {
                  onMove: (c) => run(store.request('view:set', { ...c, scale: shownView(state).scale })),
                  following: following,
                  onFollow: () => run(store.request('view:mode', { mode: 'auto' })),
                }
          }
          onTapEntrance={
            preview || editing
              ? undefined
              : (e) => pickThing({ entrance: e.id })
          }
          selectedEntranceId={entranceId}
          onTapDoor={
            preview || editing
              ? undefined
              : (door) => {
                  if (targeting.pending?.kind === 'attack') return targeting.tapDoor(door);
                  pickThing({ door: door.id });
                }
          }
          selectedDoorId={doorId}
          showLocks
          roofs={dmRoofs === 'off' ? 'off' : 'see-through'}
          onTapMap={
            placingTrap
              ? (at) => {
                  store.request('trap:add', { kind: placingTrap, x: at.x, y: at.y }).then(({ trapId: id }) => setTrapId(id), () => {});
                  setPlacingTrap(null);
                }
              : aimState.aim
                ? aimState.tapMap
                : targeting.pending
                  ? targeting.tap
                  : undefined
          }
          onTapTrap={(t) => pickThing({ trap: t.id })}
          selectedTrapId={trapId}
          selectedContainerKey={panel === 'world' ? lootBox?.key : null}
          onTapContainer={
            preview || editing
              ? undefined
              : (box) => pickThing({ box })
          }
          onTapFolk={
            preview || editing || !state.place
              ? undefined
              : (at, to) => {
                  // Someone in the scenery becomes a real person: their token is chosen, ready to move or talk through.
                  if (wakingNow.current.some((p) => p.x === at.x && p.y === at.y)) return;
                  wakingNow.current = [...wakingNow.current, at];
                  setWaking(wakingNow.current);
                  store.request('folk:wake', { placeId: state.place!.id, ...at, ...(to ? { to } : {}) }).then(
                    ({ tokenId }) => woke(at, tokenId),
                    (e: Error) => {
                      setError(e.message);
                      woke(at);
                    },
                  );
                }
          }
          waking={waking}
          movedFt={movedFt}
          currentTokenId={current?.id ?? null}
          showHp
          strikes={strikes}
          aims={panel === 'combat' ? group.aims : undefined}
          areaPreview={aimState.preview}
          reachOf={current && !current.ownerId && current.kind !== 'player' && !preview && !editing ? current.id : null}
          aimsOf={preview ? undefined : Object.values(aims)}
          onAim={preview ? undefined : (aim) => store.request('aim:show', { aim }).catch(() => {})}
          onDragArea={aimState.aim ? aimState.tapMap : undefined}
          inArea={aimState.inside.map((x) => ({ id: x.token.id, ally: x.ally }))}
          coverMarks={targeting.coverMarks}
          targets={targeting.targets}
          localHighlight={preview ? null : highlight.local}
          bubbles={preview ? undefined : bubbles}
        />
        {/* Over the map: the fight (top left; on a phone its panel says the round), and the few things the DM needs all the time (top right). */}
        <div className={`hud dm-top ${combat?.round ? 'fighting' : ''}`}>
          {combat && !handheld && (
            <button className="plate fight-chip" onClick={() => setPanel('combat')} data-testid="fight-chip">
              <Icon name="swords" size={18} />
              {combat.round ? `Fight · Round ${combat.round}` : 'Fight · rolling initiative'}
            </button>
          )}
          {!!combat?.round && (
            <button className="plate tool show-fight" onClick={showFight} title="Show the fight" aria-label="Show the fight" data-testid="show-fight">
              <Icon name="target" size={18} />
              <span className="tool-words">Show the fight</span>
            </button>
          )}
          <div className="grow" />
          <div className="plate dm-toolbar">
            <button
              className="tool icon-tool"
              disabled={!undo.length}
              onClick={() => run(store.request('dm:undo', {}))}
              title={undo[0] ? `Undo: ${undo[0].label}` : 'Nothing to undo'}
              aria-label={undo[0] ? `Undo: ${undo[0].label}` : 'Undo'}
              data-testid="dm-undo"
            >
              <Icon name="undo" size={18} />
            </button>
            <button className={`tool ${popover === 'scene' ? 'on' : ''}`} onClick={() => toggle('scene')} aria-expanded={popover === 'scene'} data-pop="scene" data-testid="scene-menu">
              <Icon name={state.settings.time === 'night' ? 'moon' : 'sun'} size={18} />
              Scene
              <span className="tool-note">{sceneSummary(state.settings)}</span>
              <Icon name="chevronDown" size={14} />
            </button>
            <button className={`tool ${popover === 'table' ? 'on' : ''}`} onClick={() => toggle('table')} aria-expanded={popover === 'table'} data-pop="table" data-testid="tab-table">
              <Icon name="screen" size={18} />
              Main Screen
              <span className="tool-note">
                {state.table.curtain ? 'Curtain closed' : state.table.prep ? 'Preparing' : following ? 'Following the party' : 'Where you point it'}
                {!table?.connected && ' · off'}
              </span>
              <Icon name="chevronDown" size={14} />
            </button>
            <button className={`tool icon-tool ${popover === 'ask' ? 'on' : ''}`} onClick={() => toggle('ask')} aria-expanded={popover === 'ask'} aria-label="Ask for a roll" title="Ask for a roll" data-pop="ask" data-testid="ask-roll">
              <Icon name="dice" size={20} />
            </button>
            <button className={`tool icon-tool ${popover === 'sound' ? 'on' : ''}`} onClick={() => toggle('sound')} aria-expanded={popover === 'sound'} aria-label="Sound" title="Sound" data-pop="sound" data-testid="tab-sound">
              <Icon name="speakerOn" size={20} />
            </button>
          </div>
          {!combat && (
            <button className="plate tool fight-start" onClick={() => setPanel('combat')} data-testid="tab-combat">
              <Icon name="swords" size={18} />
              Start a fight
            </button>
          )}
          <button className={`plate tool icon-tool ${popover === 'menu' ? 'on' : ''}`} onClick={() => toggle('menu')} aria-expanded={popover === 'menu'} aria-label="Menu" title="Menu" data-pop="menu" data-testid="dm-menu">
            <Icon name="menu" size={20} />
          </button>
        </div>
        {popover === 'scene' && (
          <div className="hud dm-pop" ref={popRef}>
            <SceneMenu store={store} state={state} run={run} />
          </div>
        )}
        {popover === 'ask' && (
          <ClearOf outer={popRef} spots={state.tokens.filter((t) => t.kind === 'player' && !t.left).map(spotOf)} others={state.tokens.filter((t) => t.kind !== 'player' && !t.left).map(spotOf)}>
            <div className="hud">
              <AskForRoll store={store} state={state} onDone={() => setPopover(null)} />
            </div>
          </ClearOf>
        )}
        {popover === 'table' && (
          <div className="hud dm-pop" ref={popRef}>
            <MainScreenControls store={store} state={state} dmCamera={camera} onCentre={() => {
                const shown = shownView(state);
                setCamera(onMap({ ...camera, x: shown.x, y: shown.y }));
              }} />
          </div>
        )}
        {popover === 'sound' && (
          <div className="hud dm-pop sound-page" ref={popRef}>
            <SoundPage store={store} state={state} />
          </div>
        )}
        {popover === 'menu' && (
          <div className="hud dm-pop dm-menu" ref={popRef}>
            <p className="hint">
              {state.campaign?.name} · game <strong>{state.code}</strong> · <span className={`dot ${table?.connected ? 'on' : 'off'}`} /> {table?.connected ? 'Main Screen on' : 'Main Screen off'}
            </p>
            <div className="menu-list">
              <button className="button block" onClick={() => (setPanel('campaign'), setPopover(null))} data-testid="tab-campaign">
                <Icon name="bookmark" size={18} />
                Campaign: saving, custom content, house rules
              </button>
              <button className="button block" onClick={() => (openRulesHelp(), setPopover(null))} data-testid="open-rules-help">
                <Icon name="info" size={18} />
                Rules help
              </button>
              <RealDiceToggle store={store} />
              <a className="button block" href={settingsLink()} data-testid="open-settings">
                <Icon name="gear" size={18} />
                Settings
              </a>
              <button className="button block" onClick={() => run(store.request('game:phase', { phase: 'lobby' }))} title="Shows the join screen on the Main Screen again">
                Back to the lobby
              </button>
              <button className="button block danger" onClick={() => store.leave()}>Leave game</button>
            </div>
          </div>
        )}
      </div>
      <aside className="game-controls dm-panel">
        {editing ? (
          <MapEditorPanel editor={editor} onDone={() => setEditing(false)} />
        ) : (
        <>
        <div className="tabs dm-tabs" role="tablist">
          {combat && (
            <button className={panel === 'combat' ? 'on' : ''} onClick={() => setPanel('combat')} data-testid="tab-combat">
              Fight
            </button>
          )}
          {TABS.map((p) => (
            <button
              key={p.id}
              className={panel === p.id ? 'on' : ''}
              onClick={() => {
                // Creatures again: back to the list (the selected creature is let go).
                if (p.id === 'add') setSelectedId(null);
                setPanel(p.id);
              }}
              data-testid={`tab-${p.id}`}
            >
              {p.label}
              {p.id === 'party' && state.xpPending ? <span className="tab-dot" /> : null}
              {p.id === 'story' && (state.talks.some((t) => t.waiting) || dmUnread) ? <span className="tab-dot" /> : null}
            </button>
          ))}
        </div>
        {panel === 'campaign' && (
          <div className="row panel-title">
            <h2 className="grow">Campaign</h2>
            <button className="icon-btn" onClick={() => setPanel('world')} aria-label="Close"><Icon name="close" size={18} /></button>
          </div>
        )}
        {error && (
          <p className="error" onClick={() => setError(null)}>
            {error}
          </p>
        )}
        <RestAsks store={store} state={state} />
        <NewPlayers store={store} state={state} />
        {!preview && <DarkHint store={store} state={state} />}
        {state.xpPending && !(panel === 'party' && partyTab === 'loot') && (
          <button
            className="button block xp-banner"
            onClick={() => {
              setPanel('party');
              setPartyTab('loot');
            }}
            data-testid="xp-banner"
          >
            {state.xpPending.total.toLocaleString('en')} XP to share out
          </button>
        )}
        {showEdge && (
          <div className="card edge-note" data-testid="edge-note">
            <button
              className="text-button grow"
              onClick={() => {
                setPanel('world');
                setTravelAsk((n) => n + 1);
              }}
              data-testid="edge-travel"
            >
              The party is at the edge of the map: open the travel map
            </button>
            <button className="icon-btn" onClick={() => setEdgeDismissed(`${state.placeId}|${partyAt}`)} aria-label="Not now" title="Not now" data-testid="edge-dismiss">
              <Icon name="close" size={18} />
            </button>
          </div>
        )}

        {panel === 'add' &&
          (selected ? (
            <div className="stack-sm">
              <div className="selected-head">
                <span className="portrait small" style={{ background: selected.color }} aria-hidden="true">{selected.name.trim().charAt(0).toUpperCase()}</span>
                <div className="grow">
                  <strong>{selected.name}</strong>
                  <div className="hint" data-testid="selected-owner">{selected.kind === 'player' ? playerLine(selected, owner, !!state.table.flat) : (selected.npcId && state.place?.npcs.find((n) => n.id === selected.npcId)?.role) || (selected.stats?.monster && !selected.npcId ? 'monster' : selected.kind)}</div>
                </div>
                {selected.stats && (
                  <span className="seals">
                    <span className="seal" title="Hit points" data-testid="selected-hp">
                      <b>{selected.stats.hp.current}</b>
                      <small>HP</small>
                    </span>
                    <span className="seal" title="Armor Class" data-testid="selected-ac">
                      <b>{selected.stats.ac}</b>
                      <small>AC</small>
                    </span>
                  </span>
                )}
                <button className="icon-btn" onClick={() => setSelectedId(null)} aria-label="Back to all creatures" title="Back to all creatures"><Icon name="close" size={18} /></button>
              </div>
              <UnseenNote state={state} token={selected} />
              <h4 className="section-label">Health and conditions</h4>
              <TokenStatus store={store} state={state} token={selected} rules={rules} dm />
              <h4 className="section-label">Actions</h4>
              {targeting.pending ? (
                <TargetBar targeting={targeting} />
              ) : aimState.aim ? (
                <AimBar aimState={aimState} character={selectedCharacter} rules={rules} />
              ) : (
                <ActionPanel
                  store={store}
                  state={state}
                  token={selected}
                  character={selectedCharacter}
                  rules={rules}
                  aimState={aimState}
                  canRemoveArea={() => true}
                  dmTools
                  targeting={targeting}
                  highlight={highlight}
                />
              )}
              {selected.characterId && !targeting.pending && (
                <NearbyBar store={store} state={state} token={selected} onShop={() => setShopFor(selected.id)} onRoll={targeting.show} />
              )}
              {selectedMonster && !targeting.pending && (
                <>
                  <button className="section-toggle" onClick={() => setShowStats(!showStats)} aria-expanded={showStats}>
                    Stat block <Icon name={showStats ? 'chevronUp' : 'chevronDown'} size={16} />
                  </button>
                  {showStats && <MonsterBlock key={selected.id} dm store={store} state={state} monster={selectedMonster} token={selected} targeting={targeting} />}
                </>
              )}
              <h4 className="section-label">Token</h4>
              {selected.kind !== 'player' && (
                <button
                  className={`button ${selected.hidden ? 'on' : ''}`}
                  aria-pressed={!!selected.hidden}
                  onClick={() => run(store.request('token:hidden', { tokenId: selected.id, hidden: !selected.hidden }))}
                  data-testid="token-hidden"
                >
                  <Icon name={selected.hidden ? 'eyeOff' : 'follow'} size={18} />
                {selected.hidden ? 'Hidden from players: show' : 'Hide from players'}
                </button>
              )}
              <label className="inline-label">
                Light
                <select value={selected.light ?? 0} onChange={(e) => run(store.request('token:light', { tokenId: selected.id, light: Number(e.target.value) }))} data-testid="token-light">
                  <option value={0}>None</option>
                  <option value={5}>Candle (5 ft)</option>
                  <option value={20}>Torch (20 ft)</option>
                  <option value={30}>Lantern (30 ft)</option>
                  <option value={60}>Daylight spell (60 ft)</option>
                </select>
              </label>
              {selected.kind === 'player' && (
                <label className="inline-label">
                  Played by
                  <select
                    value={selected.ownerId && owner ? selected.ownerId : ''}
                    onChange={(e) => run(store.request('token:assign', { tokenId: selected.id, memberId: e.target.value || null }))}
                  >
                    <option value="">Nobody right now</option>
                    {players.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button
                className="button danger"
                onClick={() => {
                  if (!confirm(`Remove ${selected.name} from the map?`)) return;
                  run(store.request('token:remove', { tokenId: selected.id }));
                  setSelectedId(null);
                }}
              >
                Remove {selected.name} from the map
              </button>
            </div>
          ) : (
            <>
              <p className="hint">Tap a creature on the map to see its health, conditions and actions. Drag it to move it.</p>
              <h4 className="section-label">A monster from the rules</h4>
              {/* (the list stays, to add more; tap one on the map to see it) */}
              <MonsterPicker store={store} onAdded={() => {}} />
              <h4 className="section-label">Your own token</h4>
              <AddToken store={store} onAdded={(id) => setSelectedId(id)} />
              <h4 className="section-label">Plan an encounter</h4>
              <EncounterBuilder store={store} state={state} onAdded={() => {}} />
            </>
          ))}

        {panel === 'combat' && (
          <CombatPanel
            store={store}
            state={state}
            onRoll={targeting.show}
            targeting={targeting}
            group={group}
            calm={handheld}
            onSelect={(id) => {
              setSelectedId(id);
              setPanel('add');
            }}
          />
        )}

        {/* A chest, barrel, crate or desk tapped on the map: what's inside. */}
        {panel === 'world' && lootBox && (
          <div className="loot-slot">
            <LootBar key={lootBox.key} store={store} state={state} container={lootBox} rules={rules} onClose={() => setLootBox(null)} />
          </div>
        )}
        {panel === 'world' && (
          <Suspense fallback={loading}>
          <WorldPanel
            store={store}
            state={state}
            preview={preview}
            onPreview={showPreview}
            selectedEntranceId={entranceId}
            onSelectEntrance={setEntranceId}
            onFocus={(at) => setCamera((c) => onMap({ ...c, x: at.x, y: at.y }))}
            onEdit={() => setEditing(true)}
            selectedDoorId={doorId}
            onSelectDoor={setDoorId}
            selectedTrapId={trapId}
            onSelectTrap={setTrapId}
            placingTrap={placingTrap}
            onPlaceTrap={setPlacingTrap}
            travelAsk={travelAsk}
          />
          </Suspense>
        )}

        {panel === 'party' && (
          <>
            <div className="tabs" role="tablist">
              <button className={partyTab === 'characters' ? 'on' : ''} onClick={() => setPartyTab('characters')}>Characters ({state.characters.length})</button>
              <button className={partyTab === 'players' ? 'on' : ''} onClick={() => setPartyTab('players')}>Players ({players.length})</button>
              <button className={partyTab === 'loot' ? 'on' : ''} onClick={() => setPartyTab('loot')} data-testid="tab-loot">
                Loot &amp; XP{!!state.xpPending && <span className="tab-dot" aria-label="new" />}
              </button>
            </div>
            {partyTab === 'characters' && <CharacterList store={store} state={state} />}
            {partyTab === 'loot' && <PartyLootPanel store={store} state={state} rules={rules} />}
          </>
        )}

        {panel === 'campaign' && (
          <>
            <div className="tabs" role="tablist">
              <button className={campaignTab === 'saves' ? 'on' : ''} onClick={() => setCampaignTab('saves')}>Saving</button>
              <button className={campaignTab === 'custom' ? 'on' : ''} onClick={() => setCampaignTab('custom')}>Custom content</button>
              <button className={campaignTab === 'house' ? 'on' : ''} onClick={() => setCampaignTab('house')} data-testid="tab-house-rules">House rules</button>
            </div>
            {campaignTab === 'house' && <HouseRulesPanel store={store} state={state} />}
            <Suspense fallback={loading}>
              {campaignTab === 'saves' && <CampaignPanel store={store} state={state} />}
              {campaignTab === 'custom' && (rules ? <HomebrewPanel store={store} homebrew={state.homebrew} rules={rules} myId="" isDm /> : <p className="hint">Loading the rules…</p>)}
            </Suspense>
          </>
        )}

        {panel === 'story' && <StoryPanel store={store} state={state} />}


        {panel === 'party' && partyTab === 'players' && (
          <ul className="list">
            {players.length === 0 && <li className="hint">No players yet.</li>}
            {players.map((p) => (
              <li key={p.id}>
                <span className="badge-dot" style={{ background: p.color }} />
                <span className="grow">
                  {p.name}
                  <span className="hint"> · Seat {seatNumber(p.seat) || '–'}{!p.connected && ' · away'}</span>
                </span>
                <RemoveButtons store={store} player={p} run={run} note=" Their character waits out of sight until it is played again." />
              </li>
            ))}
          </ul>
        )}
        {panel === 'party' && partyTab === 'players' && <KeptOutList store={store} state={state} run={run} />}
        </>
        )}
      </aside>
      {/* (on a phone in a fight it stands in the panel, not over the map) */}
      {!(handheld && combat && panel === 'combat') && <RollResult roll={targeting.result} onClose={targeting.clearResult} fade />}
      {shopFor && state.tokens.find((t) => t.id === shopFor) && state.characters.find((c) => c.id === state.tokens.find((t) => t.id === shopFor)!.characterId) && (
        <ShopScreen
          store={store}
          state={state}
          token={state.tokens.find((t) => t.id === shopFor)!}
          character={state.characters.find((c) => c.id === state.tokens.find((t) => t.id === shopFor)!.characterId)!}
          rules={rules}
          onClose={() => setShopFor(null)}
          onRoll={targeting.show}
        />
      )}
    </div>
  );
}

/** With fog of war: the selected creature is kept off the players' screens, and why. */
function UnseenNote({ state, token }: { state: RoomState; token: Token }) {
  const sight = useSight(state, 'party');
  const why = sight && token.kind !== 'player' && !token.hidden ? sight.sight.why(token) : null;
  return why ? (
    <p className="hint" data-testid="selected-unseen">
      <Icon name="eyeOff" size={16} /> {unseenText(why)}
    </p>
  ) : null;
}

/** Who plays a player token, with their seat, so two tokens with the same name can be told apart. */
function playerLine(token: Token, owner: Member | null | undefined, flat: boolean) {
  if (token.left) return 'player left the game: waiting out of sight';
  if (!owner) return 'no player';
  // (seats only matter when the Main Screen lies flat on the table)
  const seat = flat ? seatNumber(owner.seat) : null;
  return `played by ${owner.name}${seat ? ` · seat ${seat}` : ''}${owner.connected ? '' : ' · away'}`;
}

function AddToken({ store, onAdded }: { store: GameStore; onAdded: (id: string) => void }) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<TokenKind>('monster');
  const [color, setColor] = useState(TOKEN_SHADES[0]);
  const [error, setError] = useState<string | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    try {
      const { tokenId } = await store.request('token:add', { name: name || (kind === 'npc' ? 'NPC' : 'Monster'), kind, color });
      setName('');
      setError(null);
      onAdded(tokenId);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <form className="stack-sm" onSubmit={add}>
      <div className="segmented">
        <button type="button" className={kind === 'monster' ? 'on' : ''} onClick={() => setKind('monster')}>Monster</button>
        <button type="button" className={kind === 'npc' ? 'on' : ''} onClick={() => setKind('npc')}>NPC</button>
      </div>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === 'npc' ? 'e.g. Torva the smith' : 'e.g. Goblin 1'} maxLength={24} aria-label="Token name" />
      <div className="swatches">
        {TOKEN_SHADES.map((c) => (
          <button
            type="button"
            key={c}
            className={`swatch ${c === color ? 'on' : ''}`}
            style={{ background: c }}
            onClick={() => setColor(c)}
            aria-label={`Shade ${c}`}
          />
        ))}
      </div>
      <button className="button primary block">Add to the map</button>
      <p className="hint">New tokens appear in the middle of what the Main Screen shows.</p>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

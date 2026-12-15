import { useDmUnread } from '../components/Handouts.tsx';
import { RestAsks } from '../components/Rest.tsx';
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import type { TrapKind } from '../../../shared/traps.ts';
import type { Member, RoomState, Token, TokenKind } from '../../../shared/protocol.ts';
import type { GameStore } from '../game.ts';
import { KeptOutList, RemoveButtons } from '../components/KeepOut.tsx';
import { nextPanelSide, settingsLink, usePanelSide } from '../settings.ts';
import { Icon, type IconName } from '../components/Icon.tsx';
import { MapBoard, type Camera } from '../components/MapBoard.tsx';
import { MainScreenControls } from '../components/MainScreenControls.tsx';
import { keepOnMap, shownView } from '../camera.ts';
import { DarkHint } from '../components/DarkHint.tsx';
import { unseenText, useSight } from '../components/FogLayer.tsx';
import { RealDiceToggle } from '../components/RealDiceToggle.tsx';
import { openRulesHelp } from '../components/RulesHelp.tsx';
import { HouseRulesPanel } from '../components/HouseRules.tsx';
import { ActionPanel, AimBar, useAim, useLocalHighlight } from '../components/Actions.tsx';
import { CombatPanel, MonsterBlock, MonsterPicker, RollResult, TargetBar, TokenStatus, combatInfo, useMonsters, useTargeting } from '../components/Combat.tsx';
import { useRules } from '../rules/index.ts';
import { CharacterList } from '../characters/CharacterList.tsx';
import { seatNumber } from '../seats.ts';
import type { PlacePreview } from '../components/WorldPanel.tsx';
import { MapEditorPanel, useMapEditor } from '../components/MapEditor.tsx';
import { EncounterBuilder, LootBar, NearbyBar, PartyLootPanel, ShopScreen } from '../components/Treasure.tsx';
import { containerNear, type Container } from '../../../shared/treasure.ts';
import { StoryPanel, useBubbles } from '../components/Story.tsx';

// The World tab (map generators, travel), saving and custom content are downloaded when first opened.
const WorldPanel = lazy(() => import('../components/WorldPanel.tsx').then((m) => ({ default: m.WorldPanel })));
const CampaignPanel = lazy(() => import('../components/CampaignPanel.tsx').then((m) => ({ default: m.CampaignPanel })));
const HomebrewPanel = lazy(() => import('../characters/HomebrewPanel.tsx').then((m) => ({ default: m.HomebrewPanel })));
const loading = <p className="hint">Loading…</p>;

const TOKEN_SHADES = ['#1a1a1a', '#4d4d4d', '#808080', '#b3b3b3'];
type Panel = 'token' | 'combat' | 'add' | 'world' | 'story' | 'party' | 'campaign' | 'table';
const PANELS: { id: Panel; label: string; icon: IconName }[] = [
  { id: 'token', label: 'Selected', icon: 'pointer' },
  { id: 'combat', label: 'Combat', icon: 'swords' },
  { id: 'add', label: 'Add', icon: 'plus' },
  { id: 'world', label: 'World', icon: 'castle' },
  { id: 'story', label: 'Story', icon: 'book' },
  { id: 'party', label: 'Party', icon: 'people' },
  { id: 'campaign', label: 'Campaign', icon: 'bookmark' },
  { id: 'table', label: 'Main Screen', icon: 'screen' },
];

/** Pixels per 5 ft at which the DM can comfortably tap a token. */
const TAPPABLE_SCALE = 32;

/** The DM's device during play: the whole map, every token, and the controls. */
export function DmGame({ store, state, undo }: { store: GameStore; state: RoomState; undo: { label: string; at: number }[] }) {
  const [camera, setCamera] = useState<Camera>({ ...state.view, scale: 40 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [panel, choosePanel] = useState<Panel>('add');
  // The side panel can be folded away to see the whole map; choosing a panel opens it again.
  const [panelOpen, setPanelOpen] = useState(true);
  const setPanel = (p: Panel) => {
    choosePanel(p);
    setPanelOpen(true);
  };
  const [partyTab, setPartyTab] = useState<'characters' | 'players' | 'loot'>('characters');
  // Asks the World panel to open its travel map (counts up each time).
  const [travelAsk, setTravelAsk] = useState(0);
  const [treasureTool, setTreasureTool] = useState(false);
  const [lootBox, setLootBox] = useState<Container | null>(null);
  const [shopFor, setShopFor] = useState<string | null>(null);
  const [campaignTab, setCampaignTab] = useState<'saves' | 'custom' | 'house'>('saves');
  const [showStats, setShowStats] = useState(true);
  const highlight = useLocalHighlight();
  const [menu, setMenu] = useState(false);
  const side = usePanelSide();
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
  const { current, movedFt } = combatInfo(state);
  const monsters = useMonsters();
  const selectedMonster = selected?.stats?.monster ? monsters?.find((m) => m.index === selected.stats!.monster) : undefined;
  const [preview, setPreview] = useState<PlacePreview | null>(null);
  const [entranceId, setEntranceId] = useState<string | null>(null);
  const [doorId, setDoorId] = useState<string | null>(null);
  const [trapId, setTrapId] = useState<string | null>(null);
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

  return (
    <div className={`game-layout dm-layout panel-${side} ${panelOpen || editing ? '' : 'panel-closed'}`} data-testid="dm-game">
      {/* (still there while drawing the map, greyed out, so the map doesn't jump sideways) */}
      <nav className="dm-rail" aria-label="Panels">
        {PANELS.map((p) => (
          <button key={p.id} className={`rail-btn ${panel === p.id && panelOpen && !editing ? 'on' : ''}`} disabled={editing} onClick={() => setPanel(p.id)} data-testid={`tab-${p.id}`}>
            <Icon name={p.icon} />
            <span className="rail-label">{p.label}</span>
            {p.id === 'combat' && state.combat ? <span className="tab-dot" /> : null}
            {p.id === 'party' && state.xpPending ? <span className="tab-dot" /> : null}
            {p.id === 'story' && (state.talks.some((t) => t.waiting) || dmUnread) ? <span className="tab-dot" /> : null}
          </button>
        ))}
      </nav>
      <div className="game-board" ref={boardRef}>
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
            setSelectedId(t?.id ?? null);
            if (t) setPanel('token');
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
              : (e) => {
                  setEntranceId(e.id);
                  setPanel('world');
                }
          }
          selectedEntranceId={entranceId}
          onTapDoor={
            preview || editing
              ? undefined
              : (door) => {
                  if (targeting.pending?.kind === 'attack') return targeting.tapDoor(door);
                  setDoorId(door.id ?? null);
                  setEntranceId(null);
                  setPanel('world');
                }
          }
          selectedDoorId={doorId}
          showLocks
          roofs="see-through"
          onTapMap={
            treasureTool && state.place
              ? (at) => {
                  const box = containerNear(state.place!, at);
                  setLootBox(box);
                  if (!box) setError('No chest, barrel, crate or desk there.');
                  else setError(null);
                }
              : placingTrap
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
          onTapTrap={(t) => {
            setTrapId(t.id);
            setDoorId(null);
            setPanel('world');
          }}
          selectedTrapId={trapId}
          movedFt={movedFt}
          currentTokenId={current?.id ?? null}
          showHp
          areaPreview={aimState.preview}
          inArea={aimState.inside.map((x) => ({ id: x.token.id, ally: x.ally }))}
          coverMarks={targeting.coverMarks}
          localHighlight={preview ? null : highlight.local}
          bubbles={preview ? undefined : bubbles}
        />
        {/* Over the map: where we are (top left) and the few things the DM needs all the time (top right). */}
        <div className="hud dm-top">
          <div className="place-card">
            <strong className="place-card-title">{state.campaign?.name ?? 'Dungeon Master'}</strong>
            {state.place?.name && <span className="place-name" translate="no">{state.place.name}</span>}
            <span className="hint place-card-status">
              <span>{`game ${state.code}`}</span>
              <span>
                <span className={`dot ${table?.connected ? 'on' : 'off'}`} /> {table?.connected ? 'Main Screen on' : 'Main Screen off'}
              </span>
            </span>
          </div>
          <div className="dm-actions">
            <button
              className="button small"
              disabled={!undo.length}
              onClick={() => run(store.request('dm:undo', {}))}
              title={undo[0] ? `Undo: ${undo[0].label}` : 'Nothing to undo'}
              data-testid="dm-undo"
            >
              <Icon name="undo" size={16} />
              <span className="action-label">{undo[0] ? `Undo: ${undo[0].label.length > 22 ? undo[0].label.slice(0, 21) + '…' : undo[0].label}` : 'Undo'}</span>
            </button>
            <button className="button small" onClick={() => {
                const shown = shownView(state);
                setCamera(onMap({ ...camera, x: shown.x, y: shown.y }));
              }} title="Centre your map on what the Main Screen shows" aria-label="Centre on the Main Screen">
              <Icon name="target" size={16} />
              <span className="action-label">Main Screen</span>
            </button>
            {/* What the Main Screen does, one tap away (not only in the Main Screen tab). */}
            <button
              className={`button small ${following ? 'on' : ''}`}
              aria-pressed={following}
              onClick={() => run(store.request('view:mode', { mode: following ? 'directed' : 'auto' }))}
              title={following ? 'The Main Screen follows the party. Tap to keep it where it is.' : 'The Main Screen shows what you point it at. Tap to follow the party.'}
              data-testid="header-follow"
            >
              <Icon name="follow" size={16} />
              <span className="action-label">{following ? 'Following' : 'Follow the party'}</span>
            </button>
            <button
              className={`button small ${state.table.curtain ? 'on' : ''}`}
              onClick={() => run(store.request('table:curtain', { on: !state.table.curtain }))}
              aria-pressed={!!state.table.curtain}
              title="Hide the Main Screen behind a waiting scene"
              data-testid="curtain-toggle"
            >
              <Icon name="curtain" size={16} />
              <span className="action-label">{state.table.curtain ? 'Curtain is closed' : 'Curtain'}</span>
            </button>
            <button className={`button small icon-only ${menu ? 'on' : ''}`} onClick={() => setMenu(!menu)} aria-expanded={menu} aria-label="Menu" title="Menu">
              <Icon name="menu" size={16} />
            </button>
          </div>
        </div>
        {menu && (
          <div className="hud game-menu dm-menu">
            <div className="button-row">
              <button className="button" onClick={() => run(store.request('game:phase', { phase: 'lobby' }))} title="Shows the join screen on the Main Screen again">
                Back to the lobby
              </button>
              <a className="button" href={settingsLink()} data-testid="open-settings">Settings</a>
              <RealDiceToggle store={store} />
              <button className="button" onClick={() => openRulesHelp()} data-testid="open-rules-help">
                <Icon name="info" size={18} />
                Rules help
              </button>
              <button className="button" onClick={() => nextPanelSide(side)} aria-label="Move the controls" title="Move the controls to another side">
                <Icon name="swap" size={18} />
                Move the controls
              </button>
              <button className="button danger" onClick={() => store.leave()}>Leave game</button>
            </div>
          </div>
        )}
      </div>
      <aside className="game-controls dm-panel">
        {editing ? (
          <MapEditorPanel editor={editor} onDone={() => setEditing(false)} />
        ) : (
        <>
        <div className="panel-head">
          <h2>{PANELS.find((p) => p.id === panel)?.label}</h2>
          <button className="icon-btn panel-fold" onClick={() => setPanelOpen(false)} aria-label="Fold the panel away" title="Fold the panel away to see the whole map" data-testid="panel-fold">
            <Icon name={side === 'left' ? 'chevronLeft' : side === 'bottom' ? 'chevronDown' : 'chevronRight'} size={18} />
          </button>
        </div>
        {error && (
          <p className="error" onClick={() => setError(null)}>
            {error}
          </p>
        )}
        <RestAsks store={store} state={state} />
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
        {atEdge && !preview && (
          <button
            className="button block"
            onClick={() => {
              setPanel('world');
              setTravelAsk((n) => n + 1);
            }}
            data-testid="edge-travel"
          >
            The party is at the edge of the map: open the travel map
          </button>
        )}

        {panel === 'token' &&
          (selected ? (
            <div className="stack-sm">
              <div className="selected-head">
                <span className="portrait small" style={{ background: selected.color }} aria-hidden="true">{selected.name.trim().charAt(0).toUpperCase()}</span>
                <div className="grow">
                  <strong>{selected.name}</strong>
                  <div className="hint" data-testid="selected-owner">{selected.kind === 'player' ? playerLine(selected, owner) : selected.stats?.monster ? 'monster' : selected.kind}</div>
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
                <button className="icon-btn" onClick={() => setSelectedId(null)} aria-label="Deselect"><Icon name="close" size={18} /></button>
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
                  {showStats && <MonsterBlock store={store} monster={selectedMonster} token={selected} targeting={targeting} />}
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
            <div className="empty-state">
              <strong>Nothing selected</strong>
              <p className="hint">Tap a token on the map to see its health, conditions and actions. Drag tokens to move them.</p>
            </div>
          ))}

        {panel === 'combat' && (
          <CombatPanel
            store={store}
            state={state}
            onRoll={targeting.show}
            onSelect={(id) => {
              setSelectedId(id);
              setPanel('token');
            }}
          />
        )}

        {panel === 'add' && (
          <>
            <h4 className="section-label">A monster from the rules</h4>
            <MonsterPicker store={store} onAdded={(id) => setSelectedId(id)} />
            <h4 className="section-label">Your own token</h4>
            <AddToken store={store} onAdded={(id) => setSelectedId(id)} />
            <h4 className="section-label">Plan an encounter</h4>
            <EncounterBuilder store={store} state={state} onAdded={(id) => setSelectedId(id)} />
          </>
        )}

        {panel === 'world' && (
          <div className="stack-sm treasure-tool">
            <button
              className={`button wrap ${treasureTool ? 'on' : ''}`}
              aria-pressed={treasureTool}
              onClick={() => {
                setTreasureTool(!treasureTool);
                setLootBox(null);
              }}
              data-testid="treasure-tool"
            >
              <Icon name="coins" size={18} />
                {treasureTool ? 'Tap a chest, barrel, crate or desk… (tap here to stop)' : 'Treasure: what’s in a chest or desk'}
            </button>
            {lootBox && <LootBar key={lootBox.key} store={store} state={state} container={lootBox} rules={rules} onClose={() => setLootBox(null)} />}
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

        {panel === 'table' && <MainScreenControls store={store} state={state} dmCamera={camera} />}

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
      <RollResult roll={targeting.result} onClose={targeting.clearResult} />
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
function playerLine(token: Token, owner: Member | null | undefined) {
  if (token.left) return 'player left the game: waiting out of sight';
  if (!owner) return 'no player';
  const seat = seatNumber(owner.seat);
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

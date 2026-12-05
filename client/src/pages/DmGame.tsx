import { useDmUnread } from '../components/Handouts.tsx';
import { RestAsks } from '../components/Rest.tsx';
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import type { TrapKind } from '../../../shared/traps.ts';
import { LAND_CHUNKS, chunkOf } from '../../../shared/places.ts';
import type { Member, RoomState, Token, TokenKind } from '../../../shared/protocol.ts';
import type { GameStore } from '../game.ts';
import { KeptOutList, RemoveButtons } from '../components/KeepOut.tsx';
import { nextPanelSide, settingsLink, usePanelSide } from '../settings.ts';
import { SIDE_ICON } from '../seats.ts';
import { MapBoard, type Camera } from '../components/MapBoard.tsx';
import { MainScreenControls } from '../components/MainScreenControls.tsx';
import { shownView } from '../camera.ts';
import { DarkHint } from '../components/DarkHint.tsx';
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
const PANELS: { id: Panel; label: string }[] = [
  { id: 'token', label: 'Selected' },
  { id: 'combat', label: 'Combat' },
  { id: 'add', label: 'Add' },
  { id: 'world', label: 'World' },
  { id: 'story', label: 'Story' },
  { id: 'party', label: 'Party' },
  { id: 'campaign', label: 'Campaign' },
  { id: 'table', label: 'Main Screen' },
];

/** Pixels per 5 ft at which the DM can comfortably tap a token. */
const TAPPABLE_SCALE = 32;

/** The DM's device during play: the whole map, every token, and the controls. */
export function DmGame({ store, state, undo }: { store: GameStore; state: RoomState; undo: { label: string; at: number }[] }) {
  const [camera, setCamera] = useState<Camera>({ ...state.view, scale: 40 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>('add');
  const [partyTab, setPartyTab] = useState<'characters' | 'players' | 'loot'>('characters');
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

  // A new place: look at where the party arrives, close enough that tokens can be tapped
  // (a preview of the whole place zoomed far out).
  useEffect(() => {
    setCamera((c) => ({ ...c, ...state.view, scale: Math.max(c.scale, TAPPABLE_SCALE) }));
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
      zoomBeforePreview.current ??= camera.scale;
      setCamera((c) => (p.place.land ? { ...c, ...p.place.start, scale: Math.min(c.scale, 10) } : { ...c, x: p.place.size.w / 2, y: p.place.size.h / 2, scale: Math.min(c.scale, 14) }));
    } else {
      const scale = zoomBeforePreview.current;
      zoomBeforePreview.current = null;
      setCamera((c) => ({ ...c, ...viewRef.current, scale: scale ?? c.scale }));
    }
  }
  // Open land: where the DM looks (and stays a moment), the land gets made.
  const land = state.place?.land;
  useEffect(() => {
    if (!land || preview) return;
    const { cx, cy } = chunkOf(camera);
    if (cx < 0 || cy < 0 || cx >= LAND_CHUNKS || cy >= LAND_CHUNKS || land.chunks.includes(`${cx},${cy}`)) return;
    const timer = setTimeout(() => store.request('land:explore', { x: camera.x, y: camera.y }).catch(() => {}), 700);
    return () => clearTimeout(timer);
  }, [camera.x, camera.y, land, preview, store]);

  // While previewing, the DM's map shows the preview instead of the real place.
  const mapState: RoomState = preview
    ? { ...state, place: preview.place, board: preview.place.size, tokens: [], areas: [], highlight: null }
    : editing && editor.view
      ? { ...state, place: editor.view }
      : state;

  return (
    <div className={`game-layout panel-${side}`} data-testid="dm-game">
      <header className="game-bar dm-bar">
        <div className="grow title-block">
          <strong>{state.campaign?.name ?? 'Dungeon Master'}</strong>
          <span className="hint">
            game {state.code} · <span className={`dot ${table?.connected ? 'on' : 'off'}`} /> Main Screen {table?.connected ? 'on' : 'off'}
          </span>
        </div>
        <button
          className="button small"
          disabled={!undo.length}
          onClick={() => run(store.request('dm:undo', {}))}
          title={undo[0] ? `Undo: ${undo[0].label}` : 'Nothing to undo'}
          data-testid="dm-undo"
        >
          ↶ {undo[0] ? `Undo: ${undo[0].label.length > 22 ? undo[0].label.slice(0, 21) + '…' : undo[0].label}` : 'Undo'}
        </button>
        <button className="button small" onClick={() => {
            const shown = shownView(state);
            setCamera({ ...camera, x: shown.x, y: shown.y });
          }} title="Centre your map on what the Main Screen shows">
          ◎ Main Screen
        </button>
        {/* What the Main Screen does, one tap away (not only in the Main Screen tab). */}
        <button
          className={`button small ${following ? 'on' : ''}`}
          aria-pressed={following}
          onClick={() => run(store.request('view:mode', { mode: following ? 'directed' : 'auto' }))}
          title={following ? 'The Main Screen follows the party. Tap to keep it where it is.' : 'The Main Screen shows what you point it at. Tap to follow the party.'}
          data-testid="header-follow"
        >
          {following ? '⟲ Following' : '⟲ Follow the party'}
        </button>
        <button
          className={`button small ${state.table.curtain ? 'on' : ''}`}
          onClick={() => run(store.request('table:curtain', { on: !state.table.curtain }))}
          aria-pressed={!!state.table.curtain}
          title="Hide the Main Screen behind a waiting scene"
          data-testid="curtain-toggle"
        >
          {state.table.curtain ? '▣ Curtain is closed' : '▢ Curtain'}
        </button>
        <button className="icon-btn" onClick={() => nextPanelSide(side)} aria-label="Move the controls" title="Move the controls to another side">
          {SIDE_ICON[side]}
        </button>
        <button className={`icon-btn ${menu ? 'on' : ''}`} onClick={() => setMenu(!menu)} aria-expanded={menu} aria-label="Menu">
          ☰
        </button>
      </header>
      {menu && (
        <div className="game-menu">
          <div className="button-row">
            <button className="button" onClick={() => run(store.request('game:phase', { phase: 'lobby' }))} title="Shows the join screen on the Main Screen again">
              Back to the lobby
            </button>
            <a className="button" href={settingsLink()} data-testid="open-settings">Settings</a>
            <RealDiceToggle store={store} />
            <button className="button" onClick={() => openRulesHelp()} data-testid="open-rules-help">
              ⓘ Rules help
            </button>
            <button className="button danger" onClick={() => store.leave()}>Leave game</button>
          </div>
        </div>
      )}
      <div className="game-body">
      <div className="game-board">
        {preview && <div className="preview-banner">Preview of {preview.place.name}: only you can see it</div>}
        <MapBoard
          state={mapState}
          fog={preview || editing ? undefined : 'dm'}
          camera={camera}
          onCameraChange={setCamera}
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
      </div>
      <footer className="game-controls">
        {editing ? (
          <MapEditorPanel editor={editor} onDone={() => setEditing(false)} />
        ) : (
        <>
        <nav className="tab-bar">
          {PANELS.map((p) => (
            <button key={p.id} className={panel === p.id ? 'on' : ''} onClick={() => setPanel(p.id)} data-testid={`tab-${p.id}`}>
              {p.label}
              {p.id === 'combat' && state.combat ? <span className="tab-dot" /> : null}
              {p.id === 'party' && state.xpPending ? <span className="tab-dot" /> : null}
              {p.id === 'story' && (state.talks.some((t) => t.waiting) || dmUnread) ? <span className="tab-dot" /> : null}
            </button>
          ))}
        </nav>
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
            ★ {state.xpPending.total.toLocaleString('en')} XP to share out
          </button>
        )}

        {panel === 'token' &&
          (selected ? (
            <div className="stack-sm">
              <div className="selected-head">
                <span className="badge-dot big" style={{ background: selected.color }} />
                <div className="grow">
                  <strong>{selected.name}</strong>
                  <div className="hint" data-testid="selected-owner">{selected.kind === 'player' ? playerLine(selected, owner) : selected.stats?.monster ? `monster · AC ${selected.stats.ac}` : selected.kind}</div>
                </div>
                <button className="icon-btn" onClick={() => setSelectedId(null)} aria-label="Deselect">✕</button>
              </div>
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
                    Stat block {showStats ? '▾' : '▸'}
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
                  {selected.hidden ? '👁 Hidden from players: show' : '👁 Hide from players'}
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
              className={`button ${treasureTool ? 'on' : ''}`}
              aria-pressed={treasureTool}
              onClick={() => {
                setTreasureTool(!treasureTool);
                setLootBox(null);
              }}
              data-testid="treasure-tool"
            >
              💰 {treasureTool ? 'Tap a chest, barrel, crate or desk… (tap here to stop)' : 'Treasure: what’s in a chest or desk'}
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
            onFocus={(at) => setCamera((c) => ({ ...c, x: at.x, y: at.y }))}
            onEdit={() => setEditing(true)}
            selectedDoorId={doorId}
            onSelectDoor={setDoorId}
            selectedTrapId={trapId}
            onSelectTrap={setTrapId}
            placingTrap={placingTrap}
            onPlaceTrap={setPlacingTrap}
          />
          </Suspense>
        )}

        {panel === 'party' && (
          <>
            <div className="segmented">
              <button className={partyTab === 'characters' ? 'on' : ''} onClick={() => setPartyTab('characters')}>Characters ({state.characters.length})</button>
              <button className={partyTab === 'players' ? 'on' : ''} onClick={() => setPartyTab('players')}>Players ({players.length})</button>
              <button className={partyTab === 'loot' ? 'on' : ''} onClick={() => setPartyTab('loot')} data-testid="tab-loot">
                Loot &amp; XP{state.xpPending ? ' •' : ''}
              </button>
            </div>
            {partyTab === 'characters' && <CharacterList store={store} state={state} />}
            {partyTab === 'loot' && <PartyLootPanel store={store} state={state} rules={rules} />}
          </>
        )}

        {panel === 'campaign' && (
          <>
            <div className="segmented">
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
      </footer>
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
    </div>
  );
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

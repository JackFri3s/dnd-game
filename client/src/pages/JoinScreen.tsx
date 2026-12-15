import { Suspense, lazy, useEffect, useState } from 'react';
import { SEATS, type Member, type RoomState, type SeatId } from '../../../shared/protocol.ts';
import { clientId, loadSession, peekRoom, read, saveSession, write, type ApiError } from '../socket.ts';
import { GameStore, useGame } from '../game.ts';
import { seatNumber } from '../seats.ts';
import { settingsLink } from '../settings.ts';
import { DiceAskDialog } from '../components/DiceAsk.tsx';
import { useWakeLock } from '../wakeLock.ts';
import { CalibrationControls } from '../components/CalibrationControls.tsx';
import { CharacterList } from '../characters/CharacterList.tsx';
import { useRules } from '../rules/index.ts';
import { KeptOutList, RemoveButtons } from '../components/KeepOut.tsx';
import { Icon } from '../components/Icon.tsx';

// The game screens and the bigger panels are downloaded when they are first needed, so the
// join form opens quickly on a phone. The lobby fetches its game screen while people wait.
const loadPlayerGame = () => import('./PlayerGame.tsx');
const loadDmGame = () => import('./DmGame.tsx');
const PlayerGame = lazy(() => loadPlayerGame().then((m) => ({ default: m.PlayerGame })));
const DmGame = lazy(() => loadDmGame().then((m) => ({ default: m.DmGame })));
const RulesHelpHost = lazy(() => import('../components/RulesHelp.tsx').then((m) => ({ default: m.RulesHelpHost })));
const CampaignPanel = lazy(() => import('../components/CampaignPanel.tsx').then((m) => ({ default: m.CampaignPanel })));
const CharacterScreen = lazy(() => import('../characters/CharacterScreen.tsx').then((m) => ({ default: m.CharacterScreen })));
const HomebrewPanel = lazy(() => import('../characters/HomebrewPanel.tsx').then((m) => ({ default: m.HomebrewPanel })));

const loading = <p className="hint">Loading…</p>;

function KeepAwake({ active }: { active: boolean }) {
  useWakeLock(active);
  return null;
}

type Role = 'player' | 'dm';
const stores = { player: new GameStore('player'), dm: new GameStore('dm') };

/** The page for players and the DM: join a game, then the lobby, then the game itself. */
export function JoinScreen({ initialRole }: { initialRole: Role }) {
  // The game this device was in last time (if any), and the game in the link (if any).
  const [last] = useState(lastGame);
  const [linkCode] = useState(() => new URLSearchParams(window.location.search).get('code')?.toUpperCase() || null);
  // A code in the link wins: a new session's link must not land in last week's game.
  const [resume, setResume] = useState(() => !!last && (!linkCode || linkCode === last.code));
  // Same role as last time (a DM is usually the DM again).
  const [role, setRole] = useState<Role>(() => last?.role ?? initialRole);
  const store = stores[role];
  const game = useGame(store);

  useEffect(() => {
    if (resume) store.resume();
  }, [store, resume]);

  /** Back to the game this device was in last time, instead of the one in the link. */
  function goBack() {
    if (!last) return;
    window.history.replaceState(null, '', window.location.pathname);
    setRole(last.role);
    setResume(true);
  }

  /** Leave the game and come back to the join form in the other role. */
  async function switchRole(to: Role) {
    await store.leave();
    setRole(to);
  }

  const inGame = game.me && game.state;
  const playing = game.state?.phase === 'playing';
  return (
    <main className={`page join ${inGame && playing ? 'in-play' : ''}`}>
      {!(inGame && playing) && (
        <header className="page-header">
          <a href="/" className="back"><Icon name="chevronLeft" size={18} />dnd</a>
          {game.code && (
            <span className={`dot ${game.status === 'open' ? 'on' : 'off'}`} title={game.status === 'open' ? 'Connected' : 'Offline'} />
          )}
        </header>
      )}
      {inGame && game.status !== 'open' && <p className="status warn">Connection lost, reconnecting…</p>}
      {game.notice && (
        <p className={`status ${inGame && playing ? 'toast' : ''}`} onClick={() => store.dismissNotice()} role="status">
          {game.notice} <span className="hint">(tap to close)</span>
        </p>
      )}
      {inGame && playing && <DiceAskDialog store={store} asks={game.asks} />}
      <KeepAwake active={!!(inGame && playing)} />
      {inGame && (
        <Suspense fallback={null}>
          <RulesHelpHost homebrew={game.state?.homebrew} />
        </Suspense>
      )}
      <Suspense fallback={loading}>
      {game.ended === 'replaced' ? (
        <button className="button primary block" onClick={() => store.open(game.code!)}>Use this device instead</button>
      ) : inGame ? (
        role === 'player' ? (
          playing ? (
            <PlayerGame store={store} me={game.me!} state={game.state!} onSwitchRole={() => switchRole('dm')} />
          ) : (
            <PlayerLobby store={store} me={game.me!} state={game.state!} onSwitchRole={() => switchRole('dm')} />
          )
        ) : playing ? (
          <DmGame store={store} state={game.state!} undo={game.undo} />
        ) : (
          <DmLobby store={store} me={game.me!} state={game.state!} onSwitchRole={() => switchRole('player')} />
        )
      ) : (
        <JoinForm store={store} role={role} onRoleChange={setRole} oldGame={!resume && last && last.code !== linkCode ? last : null} onGoBack={goBack} />
      )}
      </Suspense>
    </main>
  );
}

/** The game this device was in last time, and in which role. */
function lastGame(): { role: Role; code: string } | null {
  for (const role of ['dm', 'player'] as const) {
    const code = loadSession(role)?.code;
    if (code) return { role, code };
  }
  return null;
}

const NO_GAME = "There's no game with that code. Check the code on the Main Screen.";

function JoinForm({
  store,
  role,
  onRoleChange,
  oldGame,
  onGoBack,
}: {
  store: GameStore;
  role: Role;
  onRoleChange: (r: Role) => void;
  oldGame: { role: Role; code: string } | null;
  onGoBack: () => void;
}) {
  const [code, setCode] = useState(
    () => new URLSearchParams(window.location.search).get('code')?.toUpperCase() ?? '',
  );
  const [name, setName] = useState(() => read('dnd.name') ?? '');
  const [seat, setSeat] = useState<SeatId | null>(null);
  const [preview, setPreview] = useState<RoomState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The code was looked up and there is no such game.
  const [missing, setMissing] = useState(false);
  // The name of the game this device was in before (to offer going back), if it still exists.
  const [oldName, setOldName] = useState<string | null>(null);

  // Look up the game as soon as a full code is typed, to show free seats.
  useEffect(() => {
    setPreview(null);
    setMissing(false);
    // A new code: what was said about the old one no longer applies.
    setError(null);
    if (code.length !== 4) return;
    let cancelled = false;
    peekRoom(code).then(
      (s) => {
        if (cancelled) return;
        setPreview(s);
        setError(null);
      },
      (e: ApiError) => {
        if (cancelled) return;
        setMissing(e.status === 404);
        setError(e.status === 404 ? NO_GAME : e.message);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [code]);

  const oldCode = oldGame?.code;
  useEffect(() => {
    setOldName(null);
    if (!oldCode) return;
    let cancelled = false;
    peekRoom(oldCode).then(
      (s) => !cancelled && setOldName(s.campaign?.name ?? ''),
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [oldCode]);

  const dm = preview?.members.find((m) => m.role === 'dm' && !m.coDm);
  const dmTaken = !!dm && dm.id !== clientId;
  const [coDmKey, setCoDmKey] = useState('');
  const takenSeats = new Set(
    preview?.members.filter((m) => m.role === 'player' && m.id !== clientId).map((m) => m.seat) ?? [],
  );

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // Already known: don't try to connect to a game that isn't there.
    if (missing) {
      setError(NO_GAME);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await store.join(code, { role, name, seat: role === 'player' ? seat : null, ...(role === 'dm' && dmTaken && coDmKey ? { coDmKey } : {}) });
      write('dnd.name', name.trim());
      // This is the game now: a reload must not go back to an older one in the other role.
      saveSession(null, role === 'dm' ? 'player' : 'dm');
    } catch (err) {
      setError((err as Error).message);
      // Look again: a game that isn't there says so instead of a connection error.
      if (code.length === 4) {
        await peekRoom(code).then(setPreview, (e: ApiError) => {
          if (e.status !== 404) return;
          setMissing(true);
          setError(NO_GAME);
        });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card" onSubmit={submit}>
      <h2>Join the game</h2>
      <div className="segmented" role="radiogroup" aria-label="Join as">
        <button type="button" role="radio" aria-checked={role === 'player'} className={role === 'player' ? 'on' : ''} onClick={() => onRoleChange('player')}>
          Player
        </button>
        <button type="button" role="radio" aria-checked={role === 'dm'} className={role === 'dm' ? 'on' : ''} onClick={() => onRoleChange('dm')}>
          Dungeon Master
        </button>
      </div>
      <label>
        Game code
        <input
          className="code-input"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4))}
          placeholder="ABCD"
          autoCapitalize="characters"
          autoComplete="off"
          inputMode="text"
          required
        />
      </label>
      <label>
        Your name
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={24} required />
      </label>

      {role === 'dm' && dmTaken && (
        <div className="stack-sm" data-testid="co-dm">
          <p className="hint">
            {dm!.name} is already the Dungeon Master. You can join as <strong>co-DM</strong> (with the same powers) with the campaign key: {dm!.name} finds it in the Campaign tab, under “More”.
          </p>
          <label>
            Campaign key
            <input
              value={coDmKey}
              onChange={(e) => setCoDmKey(e.target.value.toUpperCase())}
              placeholder="Not needed if the campaign is already on this device"
              autoCapitalize="characters"
              autoComplete="off"
              data-testid="co-dm-key"
            />
          </label>
        </div>
      )}

      {role === 'player' && preview && (
        <fieldset>
          <legend>Where are you sitting?</legend>
          <p className="hint">Match the seat numbers shown on the Main Screen.</p>
          <SeatPicker value={seat} taken={takenSeats} onChange={setSeat} />
          <p className="hint">{seat ? `Seat ${seatNumber(seat)}` : 'No seat chosen: the first free one will be used.'}</p>
        </fieldset>
      )}

      {error && <p className="error" data-testid="join-error">{error}</p>}
      <button className="button primary block big" disabled={busy || code.length !== 4 || !name.trim()}>
        {busy ? 'Joining…' : role === 'dm' ? (dmTaken ? 'Join as co-DM' : 'Join as Dungeon Master') : 'Join as player'}
      </button>
      {oldGame && oldName !== null && (
        <button type="button" className="text-button" onClick={onGoBack} data-testid="go-back-old-game">
          Go back to {oldName ? <strong>{oldName}</strong> : 'your last game'} (game {oldGame.code}) instead
        </button>
      )}
    </form>
  );
}

function PlayerLobby({
  store,
  me,
  state,
  onSwitchRole,
}: {
  store: GameStore;
  me: Member;
  state: RoomState;
  onSwitchRole: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [showCharacter, setShowCharacter] = useState(false);
  const myCharacter = state.characters.find((c) => c.ownerId === me.id) ?? null;
  const taken = new Set(state.members.filter((m) => m.role === 'player' && m.id !== me.id).map((m) => m.seat));
  const dm = state.members.find((m) => m.role === 'dm' && !m.coDm) ?? state.members.find((m) => m.role === 'dm');
  const others = state.members.filter((m) => m.role === 'player' && m.id !== me.id);

  useEffect(() => {
    void loadPlayerGame();
  }, []);

  function changeSeat(seat: SeatId) {
    store.request('seat:change', { seat }).then(() => setError(null), (e: Error) => setError(e.message));
  }

  return (
    <section className="card" data-testid="player-lobby">
      <p className="label">You're in game <strong>{state.code}</strong></p>
      <h2 className="me-name">
        <span className="badge-dot big" style={{ background: me.color }} />
        {me.name}
      </h2>
      <p>
        Waiting for the Dungeon Master to start
        {state.campaign ? <> <strong>{state.campaign.name}</strong></> : ' the campaign'}.
      </p>
      <div className="character-card">
        <div className="label">Your character</div>
        {myCharacter ? (
          <div className="row">
            <div className="grow">
              <strong data-testid="my-character">{myCharacter.name}</strong>
              <div className="hint">{myCharacter.summary.classLine}</div>
            </div>
            <button className="button small" onClick={() => setShowCharacter(true)}>Open</button>
          </div>
        ) : state.campaign ? (
          <button className="button primary block" onClick={() => setShowCharacter(true)} data-testid="create-character">
            Create your character
          </button>
        ) : (
          <p className="hint">You can create your character once the Dungeon Master has chosen the campaign.</p>
        )}
      </div>
      {showCharacter && (
        <Suspense fallback={loading}>
          <CharacterScreen store={store} character={myCharacter} editable onClose={() => setShowCharacter(false)} />
        </Suspense>
      )}
      <fieldset>
        <legend>Your seat</legend>
        <SeatPicker value={me.seat} taken={taken} onChange={changeSeat} />
      </fieldset>
      {error && <p className="error">{error}</p>}
      <h3>At the table</h3>
      <MemberList dm={dm} players={others} />
      <div className="row-buttons">
        {!dm && (
          <button className="text-button" onClick={onSwitchRole}>
            Be the Dungeon Master instead
          </button>
        )}
        <button className="text-button" onClick={() => store.leave()}>Leave game</button>
      </div>
    </section>
  );
}

function DmLobby({
  store,
  me,
  state,
  onSwitchRole,
}: {
  store: GameStore;
  me: Member;
  state: RoomState;
  onSwitchRole: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const players = state.members.filter((m) => m.role === 'player');
  const table = state.members.find((m) => m.role === 'table');
  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: Error) => setError(e.message));

  useEffect(() => {
    void loadDmGame();
  }, []);

  return (
    <section className="stack" data-testid="dm-lobby">
      <div className="card">
        <div className="label">Dungeon Master · game {state.code}</div>
        <h2 className="me-name">{me.name}</h2>
        <p className="status-line">
          <span className={`dot ${table?.connected ? 'on' : 'off'}`} /> Main Screen {table?.connected ? 'connected' : 'offline'}
        </p>
      </div>

      <div className="card">
        <h3 className="step-title"><span className="step-num">1</span> Campaign</h3>
        <Suspense fallback={loading}>
          <CampaignPanel store={store} state={state} />
        </Suspense>
      </div>

      {state.campaign && (
        <div className="card">
          <h3>Characters</h3>
          <CharacterList store={store} state={state} />
        </div>
      )}

      {state.campaign && <CustomContentCard store={store} state={state} />}

      <div className="card">
        <h3 className="step-title"><span className="step-num">2</span> Main Screen size</h3>
        <CalibrationControls store={store} table={state.table} />
      </div>

      <div className="card">
        <h3 className="step-title"><span className="step-num">3</span> Players ({players.length})</h3>
        {players.length === 0 && <p className="hint">Players join by scanning the QR code on the Main Screen.</p>}
        <ul className="list">
          {players.map((p) => (
            <li key={p.id}>
              <span className="badge-dot" style={{ background: p.color }} />
              <span className="grow">
                {p.name}
                <span className="hint"> · Seat {seatNumber(p.seat) || '–'}{!p.connected && ' · away'}</span>
              </span>
              <RemoveButtons store={store} player={p} run={run} />
            </li>
          ))}
        </ul>
        <KeptOutList store={store} state={state} run={run} />
      </div>
      <div className="card">
        <button
          className="button primary block big"
          disabled={!state.campaign}
          onClick={() => run(store.request('game:phase', { phase: 'playing' }))}
          data-testid="start-campaign"
        >
          {state.campaign ? `Start ${state.campaign.name}` : 'Choose a campaign first (step 1)'}
        </button>
        <p className="hint">Players can still join after the start: the join code stays visible on the Main Screen.</p>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="row-buttons">
        <button className="text-button" onClick={onSwitchRole}>Join as a player instead</button>
        <button className="text-button" onClick={() => store.leave()}>Leave game</button>
        <a className="text-button" href={settingsLink()}>Settings</a>
      </div>
    </section>
  );
}

function MemberList({ dm, players }: { dm: Member | undefined; players: Member[] }) {
  return (
    <ul className="list">
      <li>
        <span className="badge-dot dm" />
        {dm ? <>{dm.name} <span className="hint">Dungeon Master{dm.coDm && ' (co-DM)'}{!dm.connected && ' · away'}</span></> : <span className="hint">No Dungeon Master yet</span>}
      </li>
      {players.map((p) => (
        <li key={p.id}>
          <span className="badge-dot" style={{ background: p.color }} /> {p.name}
          {!p.connected && <span className="hint"> · away</span>}
        </li>
      ))}
    </ul>
  );
}

/** A small drawing of the table with the 8 seats around the Main Screen. */
function SeatPicker({
  value,
  taken,
  onChange,
}: {
  value: SeatId | null;
  taken: Set<SeatId | null>;
  onChange: (s: SeatId) => void;
}) {
  return (
    <div className="seat-picker">
      <div className="seat-picker-table">Main Screen</div>
      {SEATS.map((s, i) => (
        <button
          type="button"
          key={s.id}
          className={`seat-pick seat-${s.id} ${value === s.id ? 'selected' : ''}`}
          disabled={taken.has(s.id)}
          onClick={() => onChange(s.id)}
          aria-pressed={value === s.id}
          aria-label={`Seat ${i + 1}${taken.has(s.id) ? ' (taken)' : ''}`}
        >
          {i + 1}
        </button>
      ))}
    </div>
  );
}

/** The DM's custom content, folded away until opened (the rules load when it opens). */
function CustomContentCard({ store, state }: { store: GameStore; state: RoomState }) {
  const [open, setOpen] = useState(false);
  const count = state.homebrew.species.length + state.homebrew.classes.length + state.homebrew.spells.length + state.homebrew.items.length;
  return (
    <div className="card">
      <h3>Custom content ({count})</h3>
      {open ? <CustomContentInner store={store} state={state} /> : <button className="button block" onClick={() => setOpen(true)}>Species, classes, spells and items</button>}
    </div>
  );
}

function CustomContentInner({ store, state }: { store: GameStore; state: RoomState }) {
  const rules = useRules(state.homebrew);
  if (!rules) return <p className="hint">Loading the rules…</p>;
  return (
    <Suspense fallback={loading}>
      <HomebrewPanel store={store} homebrew={state.homebrew} rules={rules} myId="" isDm />
    </Suspense>
  );
}

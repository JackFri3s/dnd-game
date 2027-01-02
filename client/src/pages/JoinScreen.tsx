import { Suspense, lazy, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { SEATS, type Member, type RoomPeek, type RoomState, type SeatId } from '../../../shared/protocol.ts';
import { myId } from '../device.ts';
import { loadSession, peekRoom, read, saveSession, write, type ApiError } from '../socket.ts';
import { GameStore, useGame } from '../game.ts';
import { lastGame, saidNotNow, sayNotNow, stillHere, wasAway, type LastGame } from '../lastGame.ts';
import { GoBackCard, GoBackTo, useLastName } from './GoBack.tsx';
import { seatNumber } from '../seats.ts';
import { DiceAskDialog } from '../components/DiceAsk.tsx';
import { useWakeLock } from '../wakeLock.ts';
import { KeptOutList, RemoveButtons } from '../components/KeepOut.tsx';
import { Icon } from '../components/Icon.tsx';
import { NewPlayers } from '../components/NewPlayers.tsx';
import { CarryOver, InstallInvite } from '../components/Install.tsx';
import { UpdateCard } from '../components/UpdateCard.tsx';
import { readKept } from '../kept.ts';
import { useTestSeat } from '../test-table/useTestSeat.ts';

// The game screens and the bigger panels are downloaded when they are first needed, so the
// join form opens quickly on a phone. The lobby fetches its game screen while people wait.
const loadPlayerGame = () => import('./PlayerGame.tsx');
const loadDmGame = () => import('./DmGame.tsx');
const PlayerGame = lazy(() => loadPlayerGame().then((m) => ({ default: m.PlayerGame })));
const DmGame = lazy(() => loadDmGame().then((m) => ({ default: m.DmGame })));
const Offline = lazy(() => import('./Offline.tsx').then((m) => ({ default: m.Offline })));
const RulesHelpHost = lazy(() => import('../components/RulesHelp.tsx').then((m) => ({ default: m.RulesHelpHost })));
const CampaignPicker = lazy(() => import('../components/CampaignPanel.tsx').then((m) => ({ default: m.CampaignPicker })));
const CoDmsAndKey = lazy(() => import('../components/CampaignPanel.tsx').then((m) => ({ default: m.CoDmsAndKey })));
const CharacterScreen = lazy(() => import('../characters/CharacterScreen.tsx').then((m) => ({ default: m.CharacterScreen })));

const loading = <p className="hint">Loading…</p>;

function KeepAwake({ active }: { active: boolean }) {
  useWakeLock(active);
  return null;
}

/** How long opening the game may take before the phone shows what it kept instead. */
const PATIENCE_MS = 2500;

/** What this phone kept of the game it is in, when that can't be reached (null: it can, or nothing is kept). Until the game itself is back. */
function useKeptInstead(waiting: boolean, connected: boolean) {
  const [shown, setShown] = useState<ReturnType<typeof readKept>>(null);
  useEffect(() => {
    if (!waiting) return setShown(null);
    if (connected) return;
    const t = setTimeout(() => setShown((s) => s ?? readKept()), navigator.onLine ? PATIENCE_MS : 0);
    return () => clearTimeout(t);
  }, [waiting, connected]);
  return waiting ? shown : null;
}

const watchOnline = (fn: () => void) => {
  const kinds = ['online', 'offline'] as const;
  kinds.forEach((k) => window.addEventListener(k, fn));
  return () => kinds.forEach((k) => window.removeEventListener(k, fn));
};
const useOnline = () => useSyncExternalStore(watchOnline, () => navigator.onLine);

/** Keeps when this device was last in its game, and what the campaign is called (see lastGame.ts). */
function useStillHere(role: Role, code: string | null, name: string | undefined) {
  useEffect(() => {
    if (!code) return;
    const here = () => stillHere(role, code, name);
    const hidden = () => document.visibilityState === 'hidden' && here();
    here();
    // (now and then, for a page that ends without a word)
    const timer = setInterval(here, 60_000);
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', here);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', here);
    };
  }, [role, code, name]);
}

type Role = LastGame['role'];
/** The last game: asking about it, on the way back after a yes, not now, or nothing to ask (any more). */
type Return = 'ask' | 'going' | 'not-now' | 'settled';
const stores = { player: new GameStore('player'), dm: new GameStore('dm') };

/** The page for players and the DM: join a game, then the lobby, then the game itself. `start`: the page to show instead of the join form while the last game is only offered. */
export function JoinScreen({ initialRole, start }: { initialRole: Role; start?: ReactNode }) {
  // The game this device was in last time (if any), and the game in the link (if any).
  const [last] = useState(lastGame);
  const [linkCode] = useState(() => new URLSearchParams(window.location.search).get('code')?.toUpperCase() || null);
  const [back, setBack] = useState<Return>(() => {
    // The link of this very game was the choice itself.
    if (!last || linkCode === last.code) return 'settled';
    // A code in the link wins: a new session's link must not land in last week's game.
    if (linkCode || saidNotNow(last)) return 'not-now';
    return wasAway(last) ? 'ask' : 'settled';
  });
  // Same role as last time (a DM is usually the DM again), unless they chose another way in after "Not now".
  const [role, setRole] = useState<Role>(() => (last && (linkCode || back !== 'not-now') ? last.role : initialRole));
  const store = stores[role];
  const game = useGame(store);

  // Not away for long, or the link of this game: straight back.
  useEffect(() => {
    if (back === 'settled' && last) stores[last.role].resume();
    // (only when the page opens)
  }, []);
  useTestSeat(store, game, linkCode);

  /** Back to the game this device was in last time. */
  function goBack() {
    if (!last) return;
    setRole(last.role);
    stores[last.role].resume();
    setBack('going');
  }

  function notNow() {
    store.stop();
    sayNotNow(last!.code);
    setRole(initialRole);
    setBack('not-now');
  }

  /** Leave the game and come back to the join form in the other role. */
  async function switchRole(to: Role) {
    await store.leave();
    setRole(to);
  }

  const inGame = game.me && game.state;
  useStillHere(role, inGame ? game.code : null, game.state?.campaign?.name);
  // In a game: the address no longer names it, or this tab, opened again next week, would go in without asking.
  useEffect(() => {
    if (!inGame) return;
    sayNotNow(null);
    const url = new URL(location.href);
    url.pathname = role === 'dm' ? '/dm' : '/join';
    url.searchParams.delete('code');
    url.searchParams.delete('app');
    window.history.replaceState(null, '', url);
  }, [!!inGame, role]);
  // Back in, or it didn't work out (the game says why).
  const arrived = !!inGame || !game.code || !!game.ended;
  useEffect(() => {
    if (inGame || (back === 'going' && arrived)) setBack('settled');
  }, [back, arrived, !!inGame]);

  const offered = back === 'settled' ? null : last;
  const lastName = useLastName(offered);
  const online = useOnline();
  const playing = game.state?.phase === 'playing';
  // (without a connection there is nothing to go back to yet: first what can be read, then the question)
  const unreachable = back === 'ask' ? !online : !!game.code && !inGame && loadSession('player')?.code === game.code;
  const kept = useKeptInstead(role === 'player' && unreachable, game.status === 'open');
  const notice = game.notice && (
    <p className={`status ${inGame && playing ? 'toast' : ''}`} onClick={() => store.dismissNotice()} role="status">
      {game.notice} <span className="hint">(tap to close)</span>
    </p>
  );
  const reconnecting = game.status !== 'open' && <p className="reconnecting" role="status" data-testid="reconnecting">Reconnecting…</p>;
  if (inGame && playing) {
    return (
      <main className="page join in-play">
        {reconnecting}
        {notice}
        <UpdateCard fighting={!!game.state!.combat} />
        <DiceAskDialog store={store} state={game.state} asks={game.asks} />
        <KeepAwake active />
        <Suspense fallback={null}>
          <RulesHelpHost homebrew={game.state?.homebrew} />
        </Suspense>
        <Suspense fallback={loading}>
          {role === 'player' ? (
            <PlayerGame store={store} me={game.me!} state={game.state!} onSwitchRole={() => switchRole('dm')} />
          ) : (
            <DmGame store={store} state={game.state!} undo={game.undo} />
          )}
        </Suspense>
      </main>
    );
  }
  const card = offered && back !== 'not-now' && !kept && !inGame && (
    <GoBackCard last={offered} name={lastName.name} going={back === 'going'} onGoBack={goBack} onNotNow={notNow} />
  );
  if (start && offered && !kept && !inGame) {
    return (
      <>
        {card}
        {start}
      </>
    );
  }
  return (
    <main className="sheet-desk join">
      {card}
      <UpdateCard />
      <section className="sheet-page">
        {inGame && reconnecting}
        {notice}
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
              <PlayerLobby store={store} me={game.me!} state={game.state!} onSwitchRole={() => switchRole('dm')} />
            ) : (
              <DmLobby store={store} state={game.state!} />
            )
          ) : kept ? (
            <Offline {...kept} asks={back === 'ask'} />
          ) : (
            <JoinForm
              store={store}
              role={role}
              onRoleChange={setRole}
              linkCode={linkCode}
              oldGame={back === 'not-now' && last && !lastName.gone ? { code: last.code, name: lastName.name } : null}
              onGoBack={goBack}
            />
          )}
        </Suspense>
      </section>
    </main>
  );
}

const NO_GAME = "There's no game with that code. Check the code on the Main Screen.";

function JoinForm({
  store,
  role,
  onRoleChange,
  linkCode,
  oldGame,
  onGoBack,
}: {
  store: GameStore;
  role: Role;
  onRoleChange: (r: Role) => void;
  linkCode: string | null;
  /** The game this device was in before, to offer going back. */
  oldGame: { code: string; name: string } | null;
  onGoBack: () => void;
}) {
  const [code, setCode] = useState(linkCode ?? '');
  const [name, setName] = useState(() => read('dnd.name') ?? '');
  const [seat, setSeat] = useState<SeatId | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [preview, setPreview] = useState<RoomPeek | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The code was looked up and there is no such game.
  const [missing, setMissing] = useState(false);

  // Look up the game as soon as a full code is typed, to show free seats.
  useEffect(() => {
    setPreview(null);
    setMissing(false);
    setNeedsKey(false);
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

  const dm = preview?.members.find((m) => m.role === 'dm' && !m.coDm);
  const dmTaken = !!dm && dm.id !== myId();
  const [coDmKey, setCoDmKey] = useState('');
  // The campaign's own DM isn't in the game, and this device doesn't have the campaign: its key shows it's theirs.
  const [needsKey, setNeedsKey] = useState(false);
  const askKey = role === 'dm' && (dmTaken || needsKey);
  const takenSeats = new Set(
    preview?.members.filter((m) => m.role === 'player' && m.id !== myId()).map((m) => m.seat ?? null) ?? [],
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
      await store.join(code, { role, name, seat: role === 'player' ? seat : null, ...(role === 'player' && isNew ? { isNew } : {}), ...(askKey && coDmKey ? { coDmKey } : {}) });
      write('dnd.name', name.trim());
      // This is the game now: a reload must not go back to an older one in the other role.
      saveSession(null, role === 'dm' ? 'player' : 'dm');
    } catch (err) {
      setError((err as Error).message);
      if (role === 'dm' && !dmTaken && preview?.campaign) setNeedsKey(true);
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

  const flat = !!preview?.table.flat;
  return (
    <form className="sheet-form" onSubmit={submit}>
      <div className="topline">
        <a href="/" className="text-button back-link">
          <Icon name="chevronLeft" size={18} />
          Back
        </a>
      </div>
      <h1 className="page-title">{role === 'dm' ? 'Run the game' : 'Join a game'}</h1>
      <hr />
      <label className="field">
        <span className="label-caps">Game code</span>
        <span className="code-boxes">
          <input
            className="code-input"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4))}
            autoCapitalize="characters"
            autoComplete="off"
            inputMode="text"
            aria-label="Game code"
            required
          />
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className={`code-box ${i === Math.min(code.length, 3) ? 'next' : ''}`} aria-hidden="true">
              {code[i] ?? ''}
            </span>
          ))}
        </span>
        <span className="hint">
          {role === 'dm' ? (
            <>
              Shown on the Main Screen. No Main Screen yet? Open this site on the TV and choose <em>Start a game here</em>.
            </>
          ) : (
            'Four letters, shown on the Main Screen.'
          )}
        </span>
      </label>
      <label className="field">
        <span className="label-caps">Your name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={24} required />
      </label>

      {askKey && (
        <div className="stack-sm" data-testid="co-dm">
          {dmTaken && <p className="hint">
            {dm.name} is already the Dungeon Master. You can join as <strong>co-DM</strong> (with the same powers) with the campaign key: {dm.name} finds it in the menu, under Campaign.
          </p>}
          <label className="field">
            <span className="label-caps">Campaign key</span>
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

      {/* Seats only matter when the Main Screen lies flat with players all around it. */}
      {role === 'player' && flat && (
        <fieldset>
          <legend>Where are you sitting?</legend>
          <p className="hint">Match the seat numbers shown on the Main Screen.</p>
          <SeatPicker value={seat} taken={takenSeats} onChange={setSeat} />
          <p className="hint">{seat ? `Seat ${seatNumber(seat)}` : 'No seat chosen: the first free one will be used.'}</p>
        </fieldset>
      )}

      {role === 'player' && (
        <label className="check">
          <input type="checkbox" checked={isNew} onChange={(e) => setIsNew(e.target.checked)} data-testid="im-new" />
          I'm new: I'll find my class in the game
        </label>
      )}

      {role === 'player' && <CarryOver />}
      {error && <p className="error" data-testid="join-error">{error}</p>}
      <div className="grow" />
      <div className="sheet-actions">
        <button className="button primary block big" disabled={busy || code.length !== 4 || !name.trim()}>
          {busy ? 'Joining…' : role === 'dm' ? (dmTaken ? 'Join as co-DM' : 'Join as Dungeon Master') : 'Join as a player'}
        </button>
        <button type="button" className="text-button" onClick={() => onRoleChange(role === 'dm' ? 'player' : 'dm')} data-testid="switch-role">
          {role === 'dm' ? 'I am a player' : 'I am the Dungeon Master'}
        </button>
        {oldGame && (
          <button type="button" className="text-button" onClick={onGoBack} data-testid="go-back-old-game">
            <GoBackTo {...oldGame} />
          </button>
        )}
      </div>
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
  // Characters nobody here plays (made by the Dungeon Master, or left by a player): one can be taken.
  const free = state.characters.filter((c) => !state.members.some((m) => m.id === c.ownerId && m.connected));

  useEffect(() => {
    void loadPlayerGame();
  }, []);

  function changeSeat(seat: SeatId) {
    store.request('seat:change', { seat }).then(() => setError(null), (e: Error) => setError(e.message));
  }

  return (
    <div className="sheet-form" data-testid="player-lobby">
      <div className="topline">
        <span className="fine">
          Game <strong>{state.code}</strong>
          {state.campaign && <> · {state.campaign.name}</>}
        </span>
        <button className="text-button" onClick={() => store.leave()}>Leave game</button>
      </div>
      <h1 className="page-title">{myCharacter ? `You're ready, ${me.name}` : `Welcome, ${me.name}`}</h1>
      <p className="lede">
        {myCharacter ? 'The game starts when the Dungeon Master is ready.' : state.campaign ? 'While the Dungeon Master gets ready, make your character.' : 'The Dungeon Master is choosing the campaign. You can make your character once they have.'}
      </p>
      <hr />
      <h3 className="label-caps">Your character</h3>
      {myCharacter ? (
        <div className="card lobby-character">
          <span className="grow">
            <strong className="card-title" data-testid="my-character">{myCharacter.name}</strong>
            <span className="hint block">{myCharacter.summary.classLine}</span>
            <button className="text-button" onClick={() => setShowCharacter(true)}>Open</button>
          </span>
          <span className="seals">
            <span className="seal">
              <b>{myCharacter.summary.ac}</b>
              <small>AC</small>
            </span>
            <span className="seal">
              <b>{myCharacter.hp.max}</b>
              <small>HP</small>
            </span>
          </span>
        </div>
      ) : (
        <div className="card empty-state">
          <strong className="card-title">No character yet</strong>
          <p className="hint">It takes about ten minutes, step by step. The app does the maths.</p>
        </div>
      )}
      {showCharacter && (
        <Suspense fallback={loading}>
          <CharacterScreen store={store} character={myCharacter} editable onClose={() => setShowCharacter(false)} />
        </Suspense>
      )}
      <InstallInvite store={store} />
      {/* Seats only matter when the Main Screen lies flat with players all around it. */}
      {state.table.flat && (
        <fieldset>
          <legend>Your seat</legend>
          <SeatPicker value={me.seat} taken={taken} onChange={changeSeat} />
        </fieldset>
      )}
      {error && <p className="error">{error}</p>}
      <h3 className="label-caps">At the table</h3>
      <ul className="list people">
        <li>
          {dm ? <Face name={dm.name} color="var(--accent)" /> : <span className="face-free" />}
          <span className="grow">{dm ? dm.name : 'No Dungeon Master yet'}</span>
          <span className="hint">{dm ? `Dungeon Master${dm.coDm ? ' (co-DM)' : ''}${dm.connected ? '' : ' · away'}` : ''}</span>
        </li>
        {others.map((p) => (
          <li key={p.id}>
            <Face name={p.name} color={p.color} />
            <span className="grow">{p.name}</span>
            <span className="hint">{readiness(state, p)}</span>
          </li>
        ))}
        <li>
          <Face name={me.name} color={me.color} />
          <span className="grow">
            {me.name} <span className="hint">(you)</span>
          </span>
          <span className="hint">{myCharacter ? 'ready' : 'no character yet'}</span>
        </li>
      </ul>
      <div className="grow" />
      <div className="sheet-actions">
        {myCharacter ? (
          <p className="waiting-line">
            <span className="dot-wait" aria-hidden="true" />
            Waiting for the Dungeon Master
          </p>
        ) : state.campaign ? (
          <>
            <button className="button primary block big" onClick={() => setShowCharacter(true)} data-testid="create-character">
              Make my character
            </button>
            {free.length > 0 && (
              <button className="text-button" onClick={() => setShowCharacter(true)} data-testid="use-made-character">
                {`Use one the Dungeon Master made (${free.length})`}
              </button>
            )}
          </>
        ) : null}
        {!dm && (
          <button className="text-button" onClick={onSwitchRole}>
            Be the Dungeon Master instead
          </button>
        )}
      </div>
    </div>
  );
}

/** Whether a player at the table is ready to play. */
function readiness(state: RoomState, p: Member) {
  const c = state.characters.find((x) => x.ownerId === p.id);
  const away = p.connected ? '' : ' · away';
  return (c ? `${c.name}, ready` : 'no character yet') + away;
}

/** A round face with someone's first letter, in their colour. */
function Face({ name, color }: { name: string; color: string }) {
  return (
    <span className="portrait small" style={{ background: color }} aria-hidden="true">
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

function DmLobby({ store, state }: { store: GameStore; state: RoomState }) {
  const [error, setError] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const players = state.members.filter((m) => m.role === 'player');
  const table = state.members.find((m) => m.role === 'table');
  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: Error) => setError(e.message));

  useEffect(() => {
    void loadDmGame();
  }, []);
  // A campaign was just opened: show it, ready to start.
  useEffect(() => setChoosing(false), [state.campaign?.name]);

  const picking = !state.campaign || choosing;
  return (
    <div className="sheet-form" data-testid="dm-lobby">
      <div className="topline">
        <span className="fine">
          Game <strong>{state.code}</strong>
        </span>
        <span className="fine">
          <span className={`dot ${table?.connected ? 'on' : 'off'}`} /> {table?.connected ? 'Main Screen connected' : 'Main Screen offline'}
        </span>
      </div>
      {picking ? (
        <>
          <h1 className="page-title">Choose a campaign</h1>
          <hr />
          <Suspense fallback={loading}>
            <CampaignPicker store={store} state={state} onCancel={state.campaign ? () => setChoosing(false) : undefined} />
          </Suspense>
        </>
      ) : (
        <>
          <h1 className="page-title place-name" data-testid="campaign-name">{state.campaign!.name}</h1>
          <p className="hint">
            <button className="text-button" onClick={() => setChoosing(true)}>Change the campaign</button>
          </p>
          <hr />
          <h3 className="label-caps">At the table</h3>
          {players.length === 0 && <p className="hint">Players join by scanning the QR code on the Main Screen.</p>}
          <ul className="list people">
            {players.map((p) => (
              <li key={p.id}>
                <Face name={p.name} color={p.color} />
                <span className="grow">
                  {p.name}
                  {state.table.flat && <span className="hint"> · seat {seatNumber(p.seat) || '–'}</span>}
                  <span className="hint block">{readiness(state, p)}</span>
                </span>
                <RemoveButtons store={store} player={p} run={run} />
              </li>
            ))}
          </ul>
          <NewPlayers store={store} state={state} />
          <KeptOutList store={store} state={state} run={run} />
          <p className="hint">Others can still join after the start: the code stays on the Main Screen.</p>
          <Suspense fallback={null}>
            <CoDmsAndKey store={store} state={state} />
          </Suspense>
          <div className="grow" />
          {error && <p className="error">{error}</p>}
          <div className="sheet-actions">
            <button className="button primary block big" onClick={() => run(store.request('game:phase', { phase: 'playing' }))} data-testid="start-campaign">
              Start the game
            </button>
            <button className="text-button" onClick={() => store.leave()}>Leave game</button>
          </div>
        </>
      )}
    </div>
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

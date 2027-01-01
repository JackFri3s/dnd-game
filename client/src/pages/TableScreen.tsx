import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { SEATS, type Aiming, type Member, type RoomState } from '../../../shared/protocol.ts';
import { GameStore, useGame } from '../game.ts';
import { SIDE_ROTATION } from '../seats.ts';
import { MapBoard } from '../components/MapBoard.tsx';
import type { Camera } from '../components/mapboard/types.ts';
import { read, write } from '../socket.ts';
import { useSettings } from '../settings.ts';
import { TableUpdate } from '../components/UpdateCard.tsx';
import { CalibrationCard } from '../components/CalibrationCard.tsx';
import { WaitingBar } from '../components/Reaction.tsx';
import { StrikeLine, toldRolls, useBlowSounds, useStrikes, type SeenStrike } from '../components/Strikes.tsx';
import { AttemptResult } from '../components/Attempts.tsx';
import { RollToasts } from '../components/RollToasts.tsx';
import { InitiativeBar } from '../components/InitiativeBar.tsx';
import { combatInfo } from '../components/fight.ts';
import { DiceThrows } from '../components/DiceThrows.tsx';
import { diceOf } from '../dice/when.ts';
import { spanOf } from '../../../shared/grid.ts';
import { Lead, partyTokens, tableCamera } from '../camera.ts';
import { useFullscreen, useWakeLock } from '../wakeLock.ts';
import { RecapOverlay, useBubbles } from '../components/Story.tsx';
import { TableHandout } from '../components/Handouts.tsx';
import { TableRegion } from '../components/TableRegion.tsx';
import { TableSound } from '../components/TableSound.tsx';
import { isTooDark } from '../components/DarkHint.tsx';

const store = new GameStore('table');
let starting = false; // guards against starting two games at once

function startNewGame(setError: (e: string | null) => void) {
  if (starting) return;
  starting = true;
  store
    .create()
    .then(() => setError(null), (e: Error) => setError(e.message))
    .finally(() => {
      starting = false;
    });
}

export function TableScreen() {
  const game = useGame(store);
  const [error, setError] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);

  // Open last time's game on this screen, or start a new one.
  useEffect(() => {
    if (!store.getSnapshot().code && !store.resume()) startNewGame(setError);
  }, []);

  // The saved game is gone (e.g. deleted after a long time): start a fresh one.
  useEffect(() => {
    if (game.ended === 'no-room') startNewGame(setError);
  }, [game.ended]);

  const code = game.code;
  const joinUrl = code ? `${window.location.origin}/join?code=${code}` : '';
  useEffect(() => {
    if (!joinUrl) return;
    QRCode.toDataURL(joinUrl, { margin: 1, width: 360, color: { dark: '#000000', light: '#ffffff' } })
      .then(setQr)
      .catch(() => setQr(null));
  }, [joinUrl]);

  // Tell the game how big this screen is, so the DM can see what it shows. During play the
  // map board reports it (with what it shows), so a resize isn't sent twice.
  const joined = !!game.me && game.status === 'open';
  const onMap = game.state?.phase === 'playing' && !game.state.table.calibrating;
  useEffect(() => {
    if (!joined || onMap) return;
    let timer: number | undefined;
    const report = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        store.request('table:viewport', { w: window.innerWidth, h: window.innerHeight }).catch(() => {});
      }, 300);
    };
    report();
    window.addEventListener('resize', report);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', report);
    };
  }, [joined, onMap]);

  // Calibration belongs to this screen: remember it here, and reuse it in every new game.
  const table = game.state?.table;
  useEffect(() => {
    if (!joined || !table) return;
    if (table.calibrated && !table.calibrating) {
      write('dnd.calibration', JSON.stringify({ pxPerMm: table.pxPerMm, hexMm: table.hexMm }));
    } else if (!table.calibrated && !table.calibrating) {
      try {
        const saved = JSON.parse(read('dnd.calibration') ?? 'null');
        if (saved) store.request('table:calibrate', { ...saved, done: true }).catch(() => {});
      } catch {
        // ignore a broken saved value
      }
    }
  }, [joined, table?.calibrated, table?.calibrating, table?.pxPerMm, table?.hexMm]); // eslint-disable-line react-hooks/exhaustive-deps

  // A keyboard on the Main Screen can also fine-tune the calibration (+ / - keys).
  const calibrating = game.state?.table.calibrating;
  useEffect(() => {
    if (!calibrating) return;
    const onKey = (e: KeyboardEvent) => {
      const t = store.getSnapshot().state?.table;
      if (!t) return;
      const step = e.shiftKey ? 0.01 : 0.002;
      if (e.key === '+' || e.key === '=' || e.key === 'ArrowUp') store.request('table:calibrate', { pxPerMm: t.pxPerMm * (1 + step) });
      if (e.key === '-' || e.key === 'ArrowDown') store.request('table:calibrate', { pxPerMm: t.pxPerMm * (1 - step) });
      if (e.key === 'Enter') store.request('table:calibrate', { done: true });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [calibrating]);

  if (game.state?.table.calibrating) {
    return <CalibrationCard table={game.state.table} />;
  }

  if (game.state?.phase === 'playing' && code) {
    return (
      <>
        <TableBoard state={game.state} code={code} connected={game.status === 'open'} />
        <TableUpdate playing fighting={!!game.state.combat} />
      </>
    );
  }

  const members = game.state?.members ?? [];
  const dm = members.find((m) => m.role === 'dm' && !m.coDm) ?? members.find((m) => m.role === 'dm');
  const players = members.filter((m) => m.role === 'player');
  const flat = !!game.state?.table.flat;

  if (game.ended === 'replaced') {
    return (
      <main className="table-screen sheet-desk">
        <section className="sheet-page table-lobby">
          <h1 className="page-title">This game is open on another screen</h1>
          <p className="lede">{game.notice}</p>
          <button className="button primary" onClick={() => store.open(code!)}>Use this screen instead</button>
        </section>
      </main>
    );
  }

  return (
    <main className="table-screen sheet-desk">
      <TableUpdate playing={false} fighting={false} />
      {/* Seats around the edge only when the screen lies flat with players all around it. */}
      {flat &&
        SEATS.map((seat, i) => {
          const player = players.find((p) => p.seat === seat.id);
          return (
            <div key={seat.id} className={`seat seat-${seat.id}`}>
              <div className="seat-inner" style={{ transform: `rotate(${SIDE_ROTATION[seat.side]}deg)` }}>
                {player ? <PlayerBadge player={player} /> : <span className="seat-free">Seat {i + 1}</span>}
              </div>
            </div>
          );
        })}

      {game.state && <RollToasts state={game.state} flat={!flat} />}
      <section className="sheet-page table-lobby">
        <div className="table-lobby-join">
          {qr && <img className="qr" src={qr} alt={`QR code to join game ${code}`} />}
          <p className="lede">
            Scan with your phone, or go to
            <strong className="join-url block">{window.location.host}/join</strong>
          </p>
        </div>
        <div className="table-lobby-main">
          <h1 className="page-title">Gather round, adventurers</h1>
          <hr />
          {error && <p className="error">{error}</p>}
          {code && game.status !== 'open' && <p className="status warn">Connecting to the game…</p>}
          {code && (
            <>
              <h3 className="label-caps">Game code</h3>
              <p className="room-code" data-testid="room-code">{code}</p>
              <h3 className="label-caps">At the table</h3>
              <ul className="table-people">
                <li>
                  {dm ? <Face name={dm.name} color="var(--accent)" /> : <span className="face-free" />}
                  <span>
                    {dm ? dm.name : 'No Dungeon Master yet'}
                    <em className="block">{dm ? (dm.connected ? 'Dungeon Master' : 'Dungeon Master, away') : `Join at ${window.location.host}/dm`}</em>
                  </span>
                </li>
                {players.map((p) => {
                  const c = game.state?.characters.find((x) => x.ownerId === p.id);
                  return (
                    <li key={p.id} className={p.connected ? '' : 'away'} data-testid={`seat-player-${p.name}`}>
                      <Face name={p.name} color={p.color} />
                      <span>
                        {p.name}
                        <em className="block">{c ? `${c.summary.classLine.split(' ')[0] || c.name}, ready` : 'making a character'}</em>
                      </span>
                    </li>
                  );
                })}
                <li className="waiting">
                  <span className="face-free" />
                  <span>Waiting for more players</span>
                </li>
              </ul>
            </>
          )}
        </div>
        <footer className="table-lobby-foot">
          <em>{dm ? 'The Dungeon Master starts the game when everyone is ready.' : 'The Dungeon Master joins on a tablet or laptop.'}</em>
          {game.state?.campaign && <em>Campaign: {game.state.campaign.name}</em>}
        </footer>
      </section>
    </main>
  );
}

/** A round face with someone's first letter, in their colour. */
function Face({ name, color }: { name: string; color: string }) {
  return (
    <span className="portrait" style={{ background: color }} aria-hidden="true">
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

function PlayerBadge({ player }: { player: Member }) {
  return (
    <span className={`player-badge ${player.connected ? '' : 'away'}`} style={{ borderColor: player.color }}>
      <span className="badge-dot" style={{ background: player.color }} />
      {player.name}
      {!player.connected && <em> (away)</em>}
    </span>
  );
}

/** The Main Screen during play: following the party, or showing what the DM points at. */
function TableBoard({ state, code, connected }: { state: RoomState; code: string; connected: boolean }) {
  useWakeLock(true);
  useFullscreenKey();
  const bubbles = useBubbles(state);
  // (a browser that can't draw them, or the DM's switch: the rolls show as cards)
  const [diceBroken, setDiceBroken] = useState(false);
  const noDice = diceBroken || state.settings?.rollingDice === false;
  const strikes = useStrikes(store, !noDice);
  useBlowSounds(strikes);
  const { waits, aims, thrown } = useGame(store);
  const wantsSound = useSettings().sound !== 'off';
  const [screen, setScreen] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const onResize = () => setScreen({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const camera = useFollow(state, screen, strikes, Object.values(aims));
  const scale = camera.scale;
  // Where the tokens are on this screen: dice cards keep out of their way.
  const tokenSpots = state.tokens.filter((t) => !t.hidden).map((t) => ({ x: (t.x - camera.x) * scale + screen.w / 2, y: (t.y - camera.y) * scale + screen.h / 2, r: scale * 0.55 * spanOf(t) }));
  const toldElsewhere = [...toldRolls(strikes), ...(state.attempts ?? []).flatMap((a) => a.rollIds ?? [])];
  // Leaving the map (lobby, calibration): the DM's frame shouldn't keep showing this view.
  useEffect(() => () => void store.request('table:viewport', { w: window.innerWidth, h: window.innerHeight, shown: null }).catch(() => {}), []);
  // Tell the game what the table shows, for the frame on the DM's map.
  useEffect(() => {
    const shown = state.table.shown;
    if (shown && shown.x === camera.x && shown.y === camera.y && shown.scale === camera.scale) return;
    const timer = window.setTimeout(() => {
      store.request('table:viewport', { w: screen.w, h: screen.h, shown: camera }).catch(() => {});
    }, 400);
    return () => clearTimeout(timer);
  }, [camera.x, camera.y, camera.scale, screen.w, screen.h, !state.table.shown]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <main className="table-screen playing">
      <MapBoard
        moveAnywhere
        state={state}
        fog="party"
        camera={camera}
        canDrag={() => true}
        onMoveToken={(token, to) => store.request('token:move', { tokenId: token.id, x: to.x, y: to.y })}
        faceSeats={!!state.table.flat}
        creditRight
        currentTokenId={combatInfo(state).current?.id ?? null}
        movedFt={combatInfo(state).movedFt}
        bubbles={bubbles}
        strikes={strikes}
        aimsOf={Object.values(aims)}
      />
      <TableRegion state={state} />
      <InitiativeBar state={state} strikes={strikes} both={!!state.table.flat} width={screen.w} />
      <div className={`strike-edge ${state.combat ? 'fight' : ''}`}>
        {/* (what the first one's strike did stays readable while the next one is asked) */}
        <StrikeLine state={state} strikes={strikes} />
        {waits.length > 0 && <WaitingBar waits={waits} />}
      </div>
      <RecapOverlay state={state} />
      <RollToasts state={state} flat={!state.table.flat} avoid={{ points: tokenSpots, screen }} told={noDice ? toldElsewhere : [...toldElsewhere, ...thrown.filter((t) => diceOf(t.roll).length).map((t) => t.roll.id)]} />
      {!noDice && <DiceThrows state={state} thrown={thrown} told={new Set(toldElsewhere)} points={tokenSpots} screen={screen} upright={!state.table.flat} onBroken={() => setDiceBroken(true)} />}
      <div className="attempt-edge">
        <AttemptResult state={state} after={noDice ? 0 : 1550} />
      </div>
      <TableHandout state={state} />
      {isTooDark(state) && (
        <div className="table-dark-hint" data-testid="table-dark-hint">
          It's too dark to see. Light a torch with the flame button on your phone.
        </div>
      )}
      {(state.table.curtain || state.table.prep) && <WaitingScene state={state} />}
      {/* No buttons on the Main Screen: where we are (top left) and how to join (bottom right). */}
      {(state.campaign || state.place) && (
        <div className="table-corner" data-testid="table-place">
          <strong className={state.place ? 'place-name' : undefined}>{state.place?.name ?? state.campaign!.name}</strong>
          <em>{state.combat ? (state.combat.round ? `Round ${state.combat.round}` : 'Roll for initiative') : state.place && state.campaign ? state.campaign.name : ''}</em>
        </div>
      )}
      <div className="table-join">
        {!connected && <span className="status warn">Reconnecting…</span>}
        <span>
          Join at <strong>{window.location.host}</strong> · code <strong>{code}</strong>
        </span>
        {state.settings?.miniatures && !state.table.calibrated ? <span className="hint">Not calibrated: the DM can calibrate for miniatures.</span> : <ScaleBar pxPer5ft={scale} />}
      </div>
      <TableSound state={state} wanted={wantsSound} thrown={!noDice} hint report={(playing) => store.request('sound:playing', { playing })} />
    </main>
  );
}

/** Where this screen looks: with whoever's turn it is or who moved last, and still while something happens (see tableCamera). */
function useFollow(state: RoomState, screen: { w: number; h: number }, strikes: SeenStrike[], aims: Aiming[]): Camera {
  const [, again] = useState(0);
  const now = Date.now();
  // Who moved last.
  const lead = useRef(new Lead());
  const positions = useRef(new Map<string, string>());
  const party = new Set(partyTokens(state).map((t) => t.id));
  for (const t of state.tokens) {
    const at = `${t.x},${t.y}`;
    const was = positions.current.get(t.id);
    if (was !== undefined && was !== at && party.has(t.id)) lead.current.moved(t.id, now);
    positions.current.set(t.id, at);
  }
  const wait = lead.current.settle(now);
  useEffect(() => {
    if (wait === null) return;
    const t = setTimeout(() => again((n) => n + 1), wait + 20);
    return () => clearTimeout(t);
  });
  // Both ends of a blow stay in view for the rest of that turn: no going to and fro between shots.
  const turn = state.combat ? `${state.combat.round}:${state.combat.turn}` : null;
  const struck = useRef<{ key: string; turn: string | null; ids: string[] } | null>(null);
  const live = strikes.filter((s) => s.scene.ends > now);
  const key = live.at(-1)?.scene.key;
  if (key && key !== struck.current?.key) struck.current = { key, turn, ids: live.flatMap((s) => (s.by ? [s.by, s.to] : [s.to])) };
  if (!live.length && (!turn || struck.current?.turn !== turn)) struck.current = null;
  const spotOf = (id: string | null) => state.tokens.filter((t) => t.id === id);
  const actor = combatInfo(state).current?.id;
  const ends = [
    ...(struck.current?.ids ?? []).flatMap(spotOf),
    ...aims.flatMap((a) => (a.kind === 'move' ? (a.tokenId === actor ? [a.to] : []) : [...spotOf(a.area.tokenId), a.area.target])),
  ];
  const held = useRef<{ key: string; camera: Camera } | null>(null);
  // (another place, another size or zoom: nothing to hold on to)
  const view = JSON.stringify([state.placeId, screen, state.table.camera, state.settings?.miniatures, state.table.pxPerMm]);
  const camera = tableCamera(state, screen, { lead: lead.current.id, ends, still: live.length > 0, held: held.current?.key === view ? held.current.camera : null });
  held.current = { key: view, camera };
  return camera;
}

/** The DM drew the curtain (or is preparing): nothing of the map shows. */
function WaitingScene({ state }: { state: RoomState }) {
  return (
    <div className="waiting-scene" data-testid="curtain">
      <div className="waiting-inner">
        <p className="waiting-title">{state.campaign?.name ?? 'The adventure'}</p>
        <p>{state.table.prep ? 'The Dungeon Master is preparing what comes next…' : 'The Dungeon Master is setting the scene…'}</p>
      </div>
    </div>
  );
}

/** The F key puts the Main Screen in full screen (and back): no button on the screen for it. */
function useFullscreenKey() {
  const fullscreen = useFullscreen();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey && !e.altKey) fullscreen.toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
}

/** A small ruler on the Main Screen: how long 10 feet is on the table. */
function ScaleBar({ pxPer5ft }: { pxPer5ft: number }) {
  const { unit } = useSettings();
  return (
    <span className="scale-bar">
      <span className="scale-line" style={{ width: pxPer5ft * 2 }} />
      {unit === 'm' ? '3 m' : '10 ft'}
    </span>
  );
}

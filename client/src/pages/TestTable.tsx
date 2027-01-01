import { useEffect, useRef, useState } from 'react';
import { Icon, type IconName } from '../components/Icon.tsx';
import { forgetTests, read, write } from '../storage.ts';
import { frameName, type Seat } from '../testSeat.ts';

const PLAYERS = [
  { seat: 'p1', name: 'Ana' },
  { seat: 'p2', name: 'Ben' },
  { seat: 'p3', name: 'Cleo' },
  { seat: 'p4', name: 'Dov' },
] as const;
const FIRST = 2;
const COUNT = 'test.players';
/** The Main Screen is shown as on a TV this size, scaled down to fit. */
const TV = { w: 1280, h: 800 };

/** The code of the game the test Main Screen is in (null: none yet). */
function testCode(): string | null {
  try {
    return JSON.parse(read('test.table.dnd.session.table') ?? 'null')?.code ?? null;
  } catch {
    return null;
  }
}

/** One frame per seat, all connected, one of them in view. */
function Table() {
  const [code, setCode] = useState(testCode);
  const [count, setCount] = useState(() => Math.min(PLAYERS.length, Math.max(FIRST, Number(read(COUNT)) || FIRST)));
  const [shown, setShown] = useState<Seat>('table');
  const [waiting, setWaiting] = useState<ReadonlySet<Seat>>(new Set());
  const stage = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(TV);

  // The Main Screen's frame makes the game (or a new one, once an old one is gone): the others join it.
  useEffect(() => {
    const look = () => setCode(testCode());
    window.addEventListener('storage', look);
    look();
    return () => window.removeEventListener('storage', look);
  }, []);

  useEffect(() => {
    const heard = (e: MessageEvent<{ testSeat?: Seat; waiting?: boolean }>) => {
      const { testSeat, waiting } = e.data ?? {};
      if (e.origin !== location.origin || !testSeat) return;
      setWaiting((was) => {
        const now = new Set(was);
        if (waiting) now.add(testSeat);
        else now.delete(testSeat);
        return now;
      });
    };
    window.addEventListener('message', heard);
    return () => window.removeEventListener('message', heard);
  }, []);

  useEffect(() => {
    const el = stage.current!;
    const watch = new ResizeObserver(() => setRoom({ w: el.clientWidth, h: el.clientHeight }));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  function addPlayer() {
    write(COUNT, String(count + 1));
    setCount(count + 1);
    setShown(PLAYERS[count].seat);
  }

  const players = PLAYERS.slice(0, count);
  const seats: { seat: Seat; name: string; icon: IconName; src: string }[] = [
    // (drawn at one pixel per pixel: a phone's fine screen would make a TV's picture too heavy)
    { seat: 'table', name: 'Screen', icon: 'screen', src: '/table?res=1' },
    ...(code ? [{ seat: 'dm' as const, name: 'DM', icon: 'crown' as const, src: `/dm?code=${code}` }, ...players.map((p) => ({ ...p, icon: 'phone' as const, src: `/join?code=${code}` }))] : []),
  ];
  const scale = Math.min(room.w / TV.w, room.h / TV.h);

  return (
    <main className="test-table">
      <div className="test-stage" ref={stage}>
        {seats.map(({ seat, name, src }) => (
          <iframe
            key={seat}
            name={frameName(seat)}
            title={name}
            src={src}
            allow="autoplay; screen-wake-lock; fullscreen; clipboard-write"
            data-testid={`test-frame-${seat}`}
            data-away={seat === shown ? undefined : ''}
            style={seat === 'table' ? { width: TV.w, height: TV.h, left: (room.w - TV.w * scale) / 2, top: (room.h - TV.h * scale) / 2, transform: `scale(${scale})` } : undefined}
          />
        ))}
      </div>
      <nav className="test-bar" aria-label="Test table">
        {seats.map(({ seat, name, icon }) => (
          <button key={seat} aria-pressed={seat === shown} onClick={() => setShown(seat)} data-testid={`test-seat-${seat}`}>
            <Icon name={icon} size={20} />
            <span>{name}</span>
            {waiting.has(seat) && <span className="test-dot" role="status" aria-label="Waiting for an answer" />}
          </button>
        ))}
        {count < PLAYERS.length && (
          <button onClick={addPlayer} aria-label="Add test player" data-testid="test-add">
            <Icon name="plus" size={20} />
            <span>Add</span>
          </button>
        )}
      </nav>
    </main>
  );
}

/** Play a whole game alone: the Main Screen, the DM and test players on one device. */
export function TestTable() {
  // With a game from before: on with it, or a new one.
  const [playing, setPlaying] = useState(() => !testCode());
  if (playing) return <Table />;
  return (
    <main className="sheet-desk">
      <section className="sheet-page">
        <div className="sheet-form">
          <div className="topline">
            <a href="/" className="text-button back-link">
              <Icon name="chevronLeft" size={18} />
              Back
            </a>
          </div>
          <h1 className="page-title">Test table</h1>
          <hr />
          <p className="hint">Play a whole game by yourself: the Main Screen, the Dungeon Master and test players on this one device. Your real games are left alone.</p>
          <div className="grow" />
          <div className="sheet-actions">
            <button className="button primary block big" onClick={() => setPlaying(true)} data-testid="test-continue">
              Continue
            </button>
            <button className="text-button" onClick={() => { forgetTests(); setPlaying(true); }} data-testid="test-new">
              New test game
            </button>
          </div>
        </div>
      </section>
    </main>
  );
}

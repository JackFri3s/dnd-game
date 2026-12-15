import { useEffect, useMemo, useRef, useState } from 'react';
import type { Handout, Message, RoomState } from '../../../shared/protocol.ts';
import type { Character } from '../../../shared/rules.ts';
import type { GameStore } from '../game.ts';
import { read, write } from '../socket.ts';
import { Icon } from './Icon.tsx';

// Handouts (letters, notes, maps and pictures the DM gives the players) and private
// messages between the DM and one player.

/** Where a handout's picture is served. */
function imageUrl(code: string, id: string) {
  return `/api/rooms/${code}/images/${id}`;
}

/** A picture made small enough to send: at most 1280 px across, as a JPEG under ~600 KB. */
async function shrinkImage(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('That file is not a picture this device can open.'));
      i.src = url;
    });
    for (const max of [1280, 1024, 800, 640]) {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#fff'; // transparent parts of a PNG on white, not black
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      for (const q of [0.82, 0.7, 0.55]) {
        const data = canvas.toDataURL('image/jpeg', q);
        if (data.length < 600_000) return data;
      }
    }
    throw new Error('That picture is too big, even made smaller.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** A handout as the players see it: a sheet of parchment with a title, a picture and words. */
function HandoutCard({ handout, code, big }: { handout: Handout; code: string; big?: boolean }) {
  return (
    <article className={`handout ${big ? 'big' : ''}`} data-testid={`handout-${handout.title}`}>
      <h3>{handout.title}</h3>
      {handout.image && <img src={imageUrl(code, handout.image)} alt={handout.title} />}
      {handout.text && <p className="handout-text">{handout.text}</p>}
    </article>
  );
}

/** On the Main Screen (and at home): the handout the DM is showing everyone. */
export function TableHandout({ state, onClose }: { state: RoomState; onClose?: () => void }) {
  if (!state.showing) return null;
  return (
    <div className="handout-overlay" data-testid="table-handout" onClick={onClose}>
      <HandoutCard handout={state.showing} code={state.code} big />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Unread: remembered on each device
// ---------------------------------------------------------------------------

/** When this device last looked at something (e.g. the messages), and whether anything is newer. */
export function useSeen(key: string, latest: number): [boolean, () => void] {
  const [seen, setSeen] = useState(() => Number(read(key) ?? 0));
  const mark = () => {
    const now = Math.max(latest, Date.now());
    write(key, String(now));
    setSeen(now);
  };
  return [latest > seen, mark];
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

function Thread({ messages, dmSide, name }: { messages: Message[]; dmSide: boolean; name: string }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' }); // (newer browsers return a promise: not a cleanup)
  }, [messages.length]);
  if (!messages.length) return <p className="hint">No messages yet. Only you and {dmSide ? name : 'the DM'} can read these.</p>;
  return (
    <div className="talk-lines" data-testid="messages">
      {messages.map((m) => (
        <div key={m.id} className={`talk-line ${m.fromDm === dmSide ? 'player' : 'npc'}`}>
          <strong>{m.fromDm ? 'DM' : name}</strong> {m.text}
        </div>
      ))}
      <div ref={end} />
    </div>
  );
}

function Compose({ onSend, placeholder }: { onSend: (text: string) => Promise<unknown>; placeholder: string }) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const send = () => {
    if (!text.trim()) return;
    onSend(text).then(
      () => {
        setText('');
        setError(null);
      },
      (e: Error) => setError(e.message),
    );
  };
  return (
    <>
      <div className="row">
        <input
          className="grow"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && send()}
          placeholder={placeholder}
          aria-label="Message"
          maxLength={1000}
          data-testid="message-text"
        />
        <button className="button primary" onClick={send} disabled={!text.trim()} data-testid="message-send">
          Send
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </>
  );
}

/** A player's private messages with the DM. */
export function PlayerMessages({ store, state, character, onClose }: { store: GameStore; state: RoomState; character: Character; onClose: () => void }) {
  const messages = state.messages.filter((m) => m.characterId === character.id);
  return (
    <div className="overlay" role="dialog" aria-modal="true" data-testid="player-messages">
      <div className="overlay-inner stack-sm">
        <header className="builder-head">
          <button className="text-button" onClick={onClose}>
            <Icon name="chevronLeft" size={18} />
            Back to the map
          </button>
        </header>
        <h2 className="char-name">Messages with the DM</h2>
        <Thread messages={messages} dmSide={false} name={character.name} />
        <Compose placeholder="Write to the DM…" onSend={(text) => store.request('msg:send', { characterId: character.id, text })} />
      </div>
    </div>
  );
}

/** The DM's messages: one conversation per character. */
function DmMessages({ store, state }: { store: GameStore; state: RoomState }) {
  const playing = state.characters.filter((c) => c.ownerId && state.members.some((m) => m.id === c.ownerId && m.role === 'player'));
  const others = state.characters.filter((c) => !playing.includes(c) && state.messages.some((m) => m.characterId === c.id));
  const list = [...playing, ...others];
  const [pick, setPick] = useState<string | null>(null);
  const chosen = list.find((c) => c.id === pick) ?? null;
  const lastFrom = (id: string) => Math.max(0, ...state.messages.filter((m) => m.characterId === id && !m.fromDm).map((m) => m.at));
  if (!list.length) return <p className="hint">Nobody is playing a character yet.</p>;
  if (chosen) {
    return (
      <div className="stack-sm">
        <div className="row">
          <button className="text-button" onClick={() => setPick(null)}>
            <Icon name="chevronLeft" size={18} />
            Everyone
          </button>
          <strong className="grow">{chosen.name}</strong>
        </div>
        <SeenMark id={`dnd.seen.msg.dm.${state.code}.${chosen.id}`} latest={lastFrom(chosen.id)} mark />
        <Thread messages={state.messages.filter((m) => m.characterId === chosen.id)} dmSide name={chosen.name} />
        <Compose placeholder={`Write to ${chosen.name} only…`} onSend={(text) => store.request('msg:send', { characterId: chosen.id, text })} />
      </div>
    );
  }
  return (
    <div className="stack-sm">
      <p className="hint">Private messages: only you and that player can read them.</p>
      {list.map((c) => (
        <button key={c.id} className="button row" onClick={() => setPick(c.id)} data-testid={`messages-${c.name}`}>
          <span className="grow">{c.name}</span>
          <SeenMark id={`dnd.seen.msg.dm.${state.code}.${c.id}`} latest={lastFrom(c.id)} />
        </button>
      ))}
    </div>
  );
}

/** A dot when there's something new; with `mark`, looking at it counts as reading it. */
function SeenMark({ id, latest, mark }: { id: string; latest: number; mark?: boolean }) {
  const [unread, markRead] = useSeen(id, latest);
  useEffect(() => {
    if (mark && unread) markRead();
  });
  return unread && !mark ? <span className="pill warn">new</span> : null;
}

/** Whether the DM has messages they haven't read. */
export function useDmUnread(state: RoomState): boolean {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 2000);
    return () => clearInterval(t);
  }, []);
  return state.characters.some((c) => {
    const latest = Math.max(0, ...state.messages.filter((m) => m.characterId === c.id && !m.fromDm).map((m) => m.at));
    return latest > Number(read(`dnd.seen.msg.dm.${state.code}.${c.id}`) ?? 0);
  });
}

// ---------------------------------------------------------------------------
// Handouts: the DM's side
// ---------------------------------------------------------------------------

function HandoutEditor({ store, handout, onDone }: { store: GameStore; handout: Handout | null; onDone: () => void }) {
  const [title, setTitle] = useState(handout?.title ?? '');
  const [text, setText] = useState(handout?.text ?? '');
  const [image, setImage] = useState<string | null | undefined>(undefined); // undefined: unchanged
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const preview = image ?? (image === undefined && handout?.image ? imageUrl(store.getSnapshot().code ?? '', handout.image) : null);
  const choose = (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    shrinkImage(file).then(
      (data) => {
        setImage(data);
        setError(null);
      },
      (e: Error) => setError(e.message),
    ).finally(() => setBusy(false));
  };
  const save = () => {
    setBusy(true);
    store
      .request('handout:save', { handout: { id: handout?.id, title, text }, ...(image !== undefined ? { image } : {}) })
      .then(onDone, (e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <div className="card stack-sm" data-testid="handout-editor">
      <label className="field">
        <span>Title</span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="A letter sealed with black wax" data-testid="handout-title" />
      </label>
      <label className="field">
        <span>What it says</span>
        <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} placeholder="The words on the page, a description, or leave empty for just a picture" data-testid="handout-text" />
      </label>
      <label className="field">
        <span>Picture (a map, a portrait, a drawing…)</span>
        <input type="file" accept="image/*" onChange={(e) => choose(e.target.files?.[0])} data-testid="handout-image" />
      </label>
      {preview && (
        <div className="row">
          <img className="handout-thumb" src={preview} alt="" />
          <button className="button small" onClick={() => setImage(null)}>
            Remove picture
          </button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      <div className="button-row">
        <button className="button primary" onClick={save} disabled={busy} data-testid="handout-save">
          {busy ? 'Working…' : 'Save'}
        </button>
        <button className="button" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function DmHandouts({ store, state }: { store: GameStore; state: RoomState }) {
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: Error) => setError(e.message));
  const playing = useMemo(
    () => state.characters.filter((c) => c.ownerId && state.members.some((m) => m.id === c.ownerId && m.role === 'player')),
    [state.characters, state.members],
  );
  const name = (id: string) => state.characters.find((c) => c.id === id)?.name ?? '?';
  if (editing) return <HandoutEditor store={store} handout={state.handouts.find((h) => h.id === editing) ?? null} onDone={() => setEditing(null)} />;
  return (
    <div className="stack-sm">
      <p className="hint">Letters, notes, maps and pictures: show them on the Main Screen, or give them to someone (it pops up on their phone and they keep it).</p>
      <button className="button primary" onClick={() => setEditing('new')} data-testid="handout-new">
        New handout
      </button>
      {state.showing && (
        <div className="row card">
          <span className="grow">
            On the Main Screen: <strong>{state.showing.title}</strong>
          </span>
          <button className="button small" onClick={() => run(store.request('handout:hide', {}))} data-testid="handout-hide">
            Take it off
          </button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      {[...state.handouts].reverse().map((h) => (
        <div key={h.id} className="card stack-sm" data-testid={`dm-handout-${h.title}`}>
          <button className="expandable-head row" onClick={() => setOpen(open === h.id ? null : h.id)} aria-expanded={open === h.id}>
            <strong className="grow">{h.title}</strong>
            {h.image && <span aria-label="has a picture"><Icon name="image" size={18} /></span>}
          </button>
          <p className="hint">{Object.keys(h.given).length ? `Given to ${Object.keys(h.given).map(name).join(', ')}` : 'Not given to anyone yet'}</p>
          {open === h.id && <HandoutCard handout={h} code={state.code} />}
          <div className="button-row">
            <button className="button small" onClick={() => run(store.request('handout:give', { handoutId: h.id, to: 'table' }))} data-testid="handout-show">
              Show on the Main Screen
            </button>
            <button className="button small" onClick={() => run(store.request('handout:give', { handoutId: h.id, to: 'everyone' }))} disabled={!playing.length} data-testid="handout-everyone">
              Give to everyone
            </button>
            <select
              aria-label={`Give "${h.title}" to`}
              value=""
              onChange={(e) => e.target.value && run(store.request('handout:give', { handoutId: h.id, to: e.target.value }))}
              data-testid="handout-to"
            >
              <option value="">Give to…</option>
              {playing.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="button-row">
            <button className="text-button" onClick={() => setEditing(h.id)}>
              Edit
            </button>
            <button className="text-button danger" onClick={() => confirm(`Delete "${h.title}"?`) && run(store.request('handout:delete', { handoutId: h.id }))}>
              Delete
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

/** The DM's handouts and messages (tabs of the Story panel). */
export { DmHandouts, DmMessages };

// ---------------------------------------------------------------------------
// Handouts: the player's side
// ---------------------------------------------------------------------------

/** Everything your character has been given. */
export function PlayerHandouts({ state, onClose }: { state: RoomState; onClose: () => void }) {
  const list = [...state.handouts].sort((a, b) => Math.max(...Object.values(b.given)) - Math.max(...Object.values(a.given)));
  return (
    <div className="overlay" role="dialog" aria-modal="true" data-testid="player-handouts">
      <div className="overlay-inner stack-sm">
        <header className="builder-head">
          <button className="text-button" onClick={onClose}>
            <Icon name="chevronLeft" size={18} />
            Back to the map
          </button>
        </header>
        <h2 className="char-name">Handouts</h2>
        {!list.length && <p className="empty-state">Nothing yet. Letters, maps and pictures the DM gives you are kept here.</p>}
        {list.map((h) => (
          <HandoutCard key={h.id} handout={h} code={state.code} />
        ))}
      </div>
    </div>
  );
}

/** A handout just given to you pops up (once). Handouts shown on the Main Screen don't. */
export function useNewHandout(state: RoomState): [Handout | null, () => void] {
  const key = `dnd.seen.handouts.${state.code}`;
  const latest = Math.max(0, ...state.handouts.flatMap((h) => Object.values(h.given)));
  // A device that never looked starts from what's there now (no flood of old handouts).
  const [seen, setSeen] = useState(() => Number(read(key) ?? latest));
  const fresh = state.handouts.filter((h) => h.id !== state.showing?.id && Object.values(h.given).some((at) => at > seen));
  const mark = () => {
    write(key, String(latest));
    setSeen(latest);
  };
  // What came with the Main Screen counts as seen.
  useEffect(() => {
    if (!fresh.length && latest > seen) mark();
  });
  return [fresh[0] ?? null, mark];
}

export function HandoutPopup({ handout, code, onClose }: { handout: Handout; code: string; onClose: () => void }) {
  return (
    <div className="handout-overlay" role="dialog" aria-modal="true" onClick={onClose} data-testid="handout-popup">
      <div className="stack-sm">
        <p className="hint center">The DM gave you this</p>
        <HandoutCard handout={handout} code={code} big />
        <p className="hint center">Tap to close · kept in your handouts</p>
      </div>
    </div>
  );
}

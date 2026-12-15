import { DmHandouts, DmMessages, useDmUnread } from './Handouts.tsx';
import { useEffect, useMemo, useState } from 'react';
import type { Character } from '../../../shared/rules.ts';
import type { DiceRoll, RoomState, Token } from '../../../shared/protocol.ts';
import type { GameStore } from '../game.ts';
import type { Npc } from '../../../shared/places.ts';
import { ATTITUDES, TALK_OPTIONS, factsFor, npcReply, playerLine, type Attitude, type Conversation, type TalkKind } from '../../../shared/talk.ts';
import { STATUS_TEXT, type Quest, type QuestStatus } from '../../../shared/quests.ts';
import { makeRng } from '../../../shared/random.ts';
import { Icon } from './Icon.tsx';

// The story: talking to people, quests, and the "last time on…" recap.

const ATTITUDE_TEXT: Record<Attitude, string> = { hostile: 'Hostile', indifferent: 'Indifferent', friendly: 'Friendly' };

/** The conversation with the person a token stands for. */
function conversationFor(state: RoomState, t: Token): Conversation | undefined {
  return state.talks.find((c) => c.key === (t.npcId ?? `t:${t.id}`) || c.tokenId === t.id);
}

function Lines({ conv, max = 8 }: { conv: Conversation | undefined; max?: number }) {
  if (!conv?.lines.length) return <p className="hint">You haven’t spoken yet.</p>;
  return (
    <ul className="talk-lines" data-testid="talk-lines">
      {conv.lines.slice(-max).map((l, i) => (
        <li key={i} className={`talk-line ${l.from}`}>
          <strong>{l.who}</strong> {l.text}
          {l.check && <span className={`hint check ${l.check.success ? 'ok' : 'no'}`}> · {l.check.label}: {l.check.total} {l.check.success ? 'success' : 'failure'}</span>}
        </li>
      ))}
    </ul>
  );
}

/** On a player's phone: talking to the person they tapped. */
export function TalkBar({ store, state, token, person, onClose, onRoll, onShop }: { store: GameStore; state: RoomState; token: Token; person: Token; onClose: () => void; onRoll: (r: DiceRoll) => void; onShop?: () => void }) {
  const conv = conversationFor(state, person);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const far = Math.hypot(person.x - token.x, person.y - token.y) > 8;
  async function say(kind: TalkKind, words?: string) {
    setBusy(true);
    try {
      const { roll } = await store.request('talk:say', { tokenId: token.id, npcTokenId: person.id, kind, ...(words ? { text: words } : {}) });
      if (roll) onRoll(roll);
      setText('');
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const waiting = conv?.waiting;
  return (
    <div className="stack-sm talk-bar" data-testid="talk-bar">
      <div className="row">
        <strong className="grow">Talking to {person.name}</strong>
        <button className="icon-btn" onClick={onClose} aria-label="Stop talking">
          <Icon name="close" size={18} />
        </button>
      </div>
      <Lines conv={conv} />
      {waiting && <p className="hint">The Dungeon Master is answering for {person.name}…</p>}
      {far && <p className="hint">Get closer to talk (within 40 ft).</p>}
      <div className="chip-row">
        {TALK_OPTIONS.map((o) => (
          <button key={o.kind} className="chip" disabled={busy || far} onClick={() => say(o.kind)} data-testid={`talk-${o.kind}`}>
            {o.label}
          </button>
        ))}
        {onShop && (
          <button className="chip" onClick={onShop}>
            <Icon name="cart" size={18} />
            Buy
          </button>
        )}
      </div>
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) say('say', text);
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Say something…" maxLength={300} aria-label="Say something" data-testid="talk-text" />
        <button className="button small" disabled={busy || far || !text.trim()} data-testid="talk-send">
          Say
        </button>
      </form>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Quests
// ---------------------------------------------------------------------------

/** A player's quest log. */
export function QuestLog({ store, state, onClose }: { store: GameStore; state: RoomState; onClose: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: Error) => setError(e.message));
  const groups: [string, Quest[]][] = [
    ['Offered to you', state.quests.filter((q) => q.status === 'offered')],
    ['In progress', state.quests.filter((q) => q.status === 'active')],
    ['Finished', state.quests.filter((q) => q.status === 'done' || q.status === 'failed')],
  ];
  return (
    <div className="overlay" role="dialog" aria-modal="true" data-testid="quest-log">
      <div className="overlay-inner stack-sm">
        <header className="builder-head">
          <button className="text-button" onClick={onClose}>
            <Icon name="chevronLeft" size={18} />
            Back to the map
          </button>
        </header>
        <h2 className="char-name">Quests</h2>
        {error && <p className="error">{error}</p>}
        {!state.quests.length && <p className="empty-state">No quests yet. Talk to people: someone may need help.</p>}
        {groups.map(([title, list]) =>
          list.length ? (
            <section key={title} className="stack-sm">
              <h4 className="section-label">{title}</h4>
              {list.map((q) => (
                <div key={q.id} className={`card stack-sm quest ${q.status}`} data-testid={`quest-${q.title}`}>
                  <div className="row">
                    <strong className="grow">{q.title}</strong>
                    <span className="hint">{STATUS_TEXT[q.status]}</span>
                  </div>
                  <span className="hint">{`From ${q.giver}${q.reward ? ` · reward: ${q.reward}` : ''}`}</span>
                  <p>{q.text}</p>
                  {q.steps.length > 0 && (
                    <ul className="list compact">
                      {q.steps.map((s, i) => (
                        <li key={i}>
                          <label className="check">
                            <input type="checkbox" checked={s.done} disabled={q.status !== 'active'} onChange={() => run(store.request('quest:update', { questId: q.id, step: i }))} />
                            <span className={s.done ? 'done' : ''}>{s.text}</span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  )}
                  {q.status === 'offered' && (
                    <button className="button primary" onClick={() => run(store.request('quest:update', { questId: q.id, status: 'active' }))} data-testid="quest-accept">
                      Take it on
                    </button>
                  )}
                </div>
              ))}
            </section>
          ) : null,
        )}
      </div>
    </div>
  );
}

const blankQuest = (): Partial<Quest> & { title: string } => ({ title: '', giver: '', text: '', reward: '', status: 'secret', steps: [] });

function QuestEditor({ store, state, quest, people, onDone }: { store: GameStore; state: RoomState; quest: Partial<Quest> & { title: string }; people: Npc[]; onDone: () => void }) {
  const [q, setQ] = useState(quest);
  const [steps, setSteps] = useState((quest.steps ?? []).map((s) => s.text).join('\n'));
  const [error, setError] = useState<string | null>(null);
  async function save() {
    try {
      const old = new Map((quest.steps ?? []).map((s) => [s.text, s.done]));
      const giver = people.find((n) => n.id === q.giverId);
      await store.request('quest:save', {
        quest: { ...q, giver: giver?.name ?? q.giver ?? '', steps: steps.split('\n').map((t) => t.trim()).filter(Boolean).map((t) => ({ text: t, done: old.get(t) ?? false })) },
      });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  void state;
  return (
    <div className="card stack-sm" data-testid="quest-editor">
      <input value={q.title} onChange={(e) => setQ({ ...q, title: e.target.value })} placeholder="Title" aria-label="Quest title" data-testid="quest-title" />
      <label className="inline-label">
        Given by
        <select value={q.giverId ?? ''} onChange={(e) => setQ({ ...q, giverId: e.target.value || undefined, giver: people.find((n) => n.id === e.target.value)?.name ?? q.giver })}>
          <option value="">{q.giver && !q.giverId ? q.giver : 'Someone (not on a card)'}</option>
          {people.map((n) => (
            <option key={n.id} value={n.id}>
              {n.name} ({n.role})
            </option>
          ))}
        </select>
      </label>
      {!q.giverId && <input value={q.giver ?? ''} onChange={(e) => setQ({ ...q, giver: e.target.value })} placeholder="Who asks" aria-label="Who asks" />}
      <textarea value={q.text ?? ''} onChange={(e) => setQ({ ...q, text: e.target.value })} placeholder="What they want" aria-label="What they want" rows={3} />
      <textarea value={steps} onChange={(e) => setSteps(e.target.value)} placeholder="Steps, one per line" aria-label="Steps" rows={3} />
      <input value={q.reward ?? ''} onChange={(e) => setQ({ ...q, reward: e.target.value })} placeholder="Reward, in words" aria-label="Reward" />
      <div className="inline-form">
        <input type="number" min={0} value={q.gold ?? ''} onChange={(e) => setQ({ ...q, gold: Number(e.target.value) || undefined })} placeholder="Gold paid" aria-label="Gold paid" />
        <input type="number" min={0} value={q.xp ?? ''} onChange={(e) => setQ({ ...q, xp: Number(e.target.value) || undefined })} placeholder="XP each" aria-label="XP each" />
      </div>
      <div className="button-row">
        <button className="button primary" disabled={!q.title.trim()} onClick={save} data-testid="quest-save">
          Save
        </button>
        <button className="button" onClick={onDone}>
          Cancel
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

function DmQuests({ store, state }: { store: GameStore; state: RoomState }) {
  const [editing, setEditing] = useState<(Partial<Quest> & { title: string }) | null>(null);
  const [giver, setGiver] = useState('');
  const [error, setError] = useState<string | null>(null);
  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: Error) => setError(e.message));
  const people = state.place?.npcs ?? [];
  const order: QuestStatus[] = ['active', 'offered', 'secret', 'done', 'failed'];
  const quests = [...state.quests].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  return (
    <div className="stack-sm" data-testid="dm-quests">
      {editing ? (
        <QuestEditor store={store} state={state} quest={editing} people={people} onDone={() => setEditing(null)} />
      ) : (
        <>
          <div className="inline-form">
            <select value={giver} onChange={(e) => setGiver(e.target.value)} aria-label="Who gives the made-up quest">
              <option value="">Anyone here</option>
              {people.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name}
                </option>
              ))}
            </select>
            <button className="button small" onClick={() => run(store.request('quest:make', giver ? { giverId: giver } : {}))} data-testid="quest-make">
              <Icon name="sparkle" size={18} />
              Make one up
            </button>
            <button className="button small" onClick={() => setEditing(blankQuest())} data-testid="quest-new">
              + Write one
            </button>
          </div>
          <p className="hint">“Not given yet” quests are yours alone; when people speak for themselves, they offer them to whoever asks about work.</p>
        </>
      )}
      {error && <p className="error">{error}</p>}
      {quests.map((q) => (
        <div key={q.id} className={`card stack-sm quest ${q.status}`} data-testid={`dm-quest-${q.title}`}>
          <div className="row">
            <strong className="grow">{q.title}</strong>
            <select value={q.status} onChange={(e) => run(store.request('quest:update', { questId: q.id, status: e.target.value as QuestStatus }))} aria-label={`State of ${q.title}`} data-testid="quest-status">
              {Object.entries(STATUS_TEXT).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          <span className="hint">{`From ${q.giver || 'someone'}${q.reward ? ` · ${q.reward}` : ''}${q.gold ? ` · pays ${q.gold} gp` : ''}${q.xp ? ` · ${q.xp} XP each` : ''}`}</span>
          <p>{q.text}</p>
          {q.steps.map((s, i) => (
            <label key={i} className="check">
              <input type="checkbox" checked={s.done} onChange={() => run(store.request('quest:update', { questId: q.id, step: i }))} /> {s.text}
            </label>
          ))}
          <div className="row-buttons">
            <button className="text-button" onClick={() => setEditing(q)}>
              Edit
            </button>
            <button className="text-button danger" onClick={() => confirm(`Delete “${q.title}”?`) && run(store.request('quest:delete', { questId: q.id }))}>
              Delete
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The DM: conversations
// ---------------------------------------------------------------------------

function DmConversation({ store, state, conv }: { store: GameStore; state: RoomState; conv: Conversation }) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: Error) => setError(e.message));
  const npc = state.place?.npcs.find((n) => n.id === conv.key);
  const token = state.tokens.find((t) => t.id === conv.tokenId);
  const lastPlayer = [...conv.lines].reverse().find((l) => l.from === 'player');
  const kind = lastPlayer ? kindOf(lastPlayer.text) : 'greet';
  const attitude = (lastPlayer?.characterId && conv.attitude[lastPlayer.characterId]) || 'indifferent';
  // Ready-made answers in the person's voice, for the DM to tap or change.
  const suggestions = useMemo(() => {
    if (!npc || !state.place) return [];
    const facts = factsFor(state.place, state.settings.time, state.quests, npc, token ?? state.place.start);
    const check = lastPlayer?.check ? { success: lastPlayer.check.success } : undefined;
    const out = new Set<string>();
    for (let i = 1; i <= 6 && out.size < 3; i++) out.add(npcReply(npc, kind, attitude, facts, makeRng(conv.lines.length * 31 + i), check, lastPlayer?.who));
    return [...out];
  }, [npc, state.place, state.settings.time, state.quests, token, kind, attitude, lastPlayer, conv.lines.length]);
  const people = Object.keys(conv.attitude).map((id) => state.characters.find((c) => c.id === id)).filter((c): c is Character => !!c);
  return (
    <div className={`card stack-sm conversation ${conv.waiting ? 'waiting' : ''}`} data-testid={`conversation-${conv.name}`}>
      <div className="row">
        <strong className="grow">{conv.name}</strong>
        {conv.waiting && <span className="pill warn">waiting for you</span>}
      </div>
      {npc && (
        <p className="hint">
          {npc.role} · {npc.personality} · {npc.look}
          <br />
          Secret: {npc.secret}
        </p>
      )}
      <Lines conv={conv} max={10} />
      {people.map((c) => (
        <label key={c.id} className="inline-label">
          {c.name}
          <select value={conv.attitude[c.id]} onChange={(e) => run(store.request('talk:attitude', { key: conv.key, characterId: c.id, attitude: e.target.value as Attitude }))} aria-label={`How ${conv.name} feels about ${c.name}`}>
            {ATTITUDES.map((a) => (
              <option key={a} value={a}>
                {ATTITUDE_TEXT[a]}
              </option>
            ))}
          </select>
        </label>
      ))}
      {suggestions.length > 0 && (
        <div className="stack-sm">
          {suggestions.map((s) => (
            <button key={s} className="suggestion" onClick={() => setText(s)} data-testid="talk-suggest">
              {s}
            </button>
          ))}
        </div>
      )}
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) run(store.request('talk:reply', { key: conv.key, text }).then(() => setText('')));
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={`Answer as ${conv.name.split(' ')[0]}…`} aria-label={`Answer as ${conv.name}`} data-testid="talk-reply-input" />
        <button className="button small primary" disabled={!text.trim()} data-testid="talk-reply-send">
          Say
        </button>
      </form>
      {state.settings.voices === 'auto' && (
        <label className="check">
          <input type="checkbox" checked={!!conv.dmTook} onChange={(e) => run(store.request('talk:take', { key: conv.key, on: e.target.checked }))} data-testid="talk-take" /> {`I answer for ${conv.name.split(' ')[0]} myself`}
        </label>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/** Which option a player line came from (for the DM's suggestions). */
function kindOf(text: string): TalkKind {
  return TALK_OPTIONS.find((o) => text === playerLine(o.kind))?.kind ?? 'say';
}

function DmTalk({ store, state }: { store: GameStore; state: RoomState }) {
  const [error, setError] = useState<string | null>(null);
  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: Error) => setError(e.message));
  const voices = state.settings.voices ?? 'dm';
  const talks = [...state.talks].sort((a, b) => Number(!!b.waiting) - Number(!!a.waiting) || b.updatedAt - a.updatedAt);
  return (
    <div className="stack-sm">
      <div className="segmented small">
        <button className={voices === 'dm' ? 'on' : ''} onClick={() => run(store.request('campaign:settings', { settings: { voices: 'dm' } }))} data-testid="voices-dm">
          I speak for them
        </button>
        <button className={voices === 'auto' ? 'on' : ''} onClick={() => run(store.request('campaign:settings', { settings: { voices: 'auto' } }))} data-testid="voices-auto">
          They speak for themselves
        </button>
      </div>
      <p className="hint">{voices === 'dm' ? 'When a player talks to someone, it waits here for your answer (with ready-made lines).' : 'People answer on their own from who they are and what they know. You see everything and can step in.'}</p>
      {error && <p className="error">{error}</p>}
      {!talks.length && <p className="empty-state">Nobody has talked to anyone here yet. Players tap a person near them to talk.</p>}
      {talks.map((c) => (
        <DmConversation key={c.key} store={store} state={state} conv={c} />
      ))}
    </div>
  );
}

function DmRecap({ store, state }: { store: GameStore; state: RoomState }) {
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: Error) => setError(e.message));
  return (
    <div className="stack-sm">
      <button className={`button ${state.recap ? 'on' : ''}`} onClick={() => run(store.request('recap:show', { on: !state.recap }))} data-testid="recap-show">
        {state.recap ? 'Hide the recap' : 'Show “last time on…” on every screen'}
      </button>
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (note.trim()) run(store.request('log:add', { text: note }).then(() => setNote('')));
        }}
      >
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add to the story, e.g. They promised the elder to return" aria-label="Add to the story" data-testid="log-note" />
        <button className="button small" disabled={!note.trim()} data-testid="log-add">
          Add
        </button>
      </form>
      {error && <p className="error">{error}</p>}
      <h4 className="section-label">What happened (latest last)</h4>
      <ul className="list compact" data-testid="story-log">
        {(state.log ?? []).map((l, i) => (
          <li key={i} className={l.session ? 'session-mark' : ''}>
            {l.session ? <strong>— {l.text} —</strong> : l.text}
          </li>
        ))}
        {!state.log?.length && <li className="hint">Nothing yet.</li>}
      </ul>
    </div>
  );
}

/** The DM's Story tab. */
export function StoryPanel({ store, state }: { store: GameStore; state: RoomState }) {
  const waiting = state.talks.some((t) => t.waiting);
  const unread = useDmUnread(state);
  const [tab, setTab] = useState<'quests' | 'talk' | 'handouts' | 'messages' | 'recap'>(waiting ? 'talk' : 'quests');
  useEffect(() => {
    if (waiting) setTab('talk');
  }, [waiting]);
  return (
    <>
      <div className="tabs" role="tablist">
        <button className={tab === 'quests' ? 'on' : ''} onClick={() => setTab('quests')} data-testid="story-quests">
          Quests{state.quests.length ? ` ${state.quests.length}` : ''}
        </button>
        <button className={tab === 'talk' ? 'on' : ''} onClick={() => setTab('talk')} data-testid="story-talk">
          People{!!waiting && <span className="tab-dot" aria-label="new" />}
        </button>
        <button className={tab === 'handouts' ? 'on' : ''} onClick={() => setTab('handouts')} data-testid="story-handouts">
          Handouts
        </button>
        <button className={tab === 'messages' ? 'on' : ''} onClick={() => setTab('messages')} data-testid="story-messages">
          Messages{!!unread && <span className="tab-dot" aria-label="new" />}
        </button>
        <button className={tab === 'recap' ? 'on' : ''} onClick={() => setTab('recap')} data-testid="story-recap">
          Recap
        </button>
      </div>
      {tab === 'quests' && <DmQuests store={store} state={state} />}
      {tab === 'talk' && <DmTalk store={store} state={state} />}
      {tab === 'recap' && <DmRecap store={store} state={state} />}
      {tab === 'handouts' && <DmHandouts store={store} state={state} />}
      {tab === 'messages' && <DmMessages store={store} state={state} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// On every screen: the recap, and speech bubbles
// ---------------------------------------------------------------------------

export function RecapOverlay({ state, onClose }: { state: RoomState; onClose?: () => void }) {
  if (!state.recap) return null;
  return (
    <div className="recap-overlay" data-testid="recap" onClick={onClose}>
      <div className="recap-card">
        <h2>{state.recap.title}</h2>
        <ul>
          {state.recap.lines.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
        {onClose && <p className="hint">Tap to close</p>}
      </div>
    </div>
  );
}

/** What people said in the last few seconds, by token (for bubbles over the map). */
export function useBubbles(state: RoomState, seconds = 12): Record<string, string> {
  const [now, setNow] = useState(() => Date.now());
  const latest = Math.max(0, ...state.talks.flatMap((c) => c.lines.map((l) => l.at)));
  useEffect(() => {
    if (Date.now() - latest > seconds * 1000) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [latest, seconds]);
  const out: Record<string, string> = {};
  // Only the newest line of each conversation: an answer replaces the question above two
  // tokens standing side by side, so bubbles don't pile on top of each other.
  for (const c of state.talks) {
    const l = [...c.lines].reverse().find((x) => x.from !== 'dm');
    if (!l || now - l.at > seconds * 1000) continue;
    const tokenId = l.from === 'npc' ? c.tokenId : state.tokens.find((t) => t.characterId === l.characterId)?.id;
    if (tokenId) out[tokenId] = l.text;
  }
  return out;
}

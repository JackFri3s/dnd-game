import { useEffect, useRef, useState } from 'react';
import { ABILITY_NAMES, SKILLS, checkLabel } from '../../../shared/checks.ts';
import { feetBetween } from '../../../shared/grid.ts';
import { signed } from '../../../shared/rules.ts';
import type { Attempt, AttemptEffect, RoomState, Token } from '../../../shared/protocol.ts';
import type { GameStore } from '../game.ts';
import { sameSide } from '../../../shared/spells.ts';
import { downState } from '../down.ts';
import { Icon } from './Icon.tsx';
import { TokenFace } from './TokenFace.tsx';

// Something else: a player tries what isn't on any list, and the DM can ask anyone for a roll.
// The player's card and roll, the DM's cards, and the result everyone sees.

const SHOW_MS = 11000;
const nameOf = (state: RoomState, id?: string) => state.tokens.find((t) => t.id === id)?.name ?? 'Someone';

// ---- the player ----

const IDEAS = {
  enemy: ['Throw sand in their eyes', 'Kick something over at them', 'Talk to them', 'Take something from their belt'],
  other: ['Kick over the table', 'Cut a rope', 'Swing across', 'Shout for help'],
};

/** The last row of the list, for anything that isn't on it; tapped, it asks for the player's own words. */
export function SomethingElse({ store, state, token, target }: { store: GameStore; state: RoomState; token: Token; target?: Token }) {
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState('');
  const [error, setError] = useState<string | null>(null);
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) card.current?.scrollIntoView({ block: 'start' });
  }, [open]);
  const waiting = state.attempts?.some((a) => a.from === 'player' && a.stage === 'asked' && a.who[0].tokenId === token.id);
  if (waiting) return <IdeaWaiting store={store} state={state} token={token} />;
  if (!open) {
    return (
      <button className="move-card else" onClick={() => setOpen(true)} data-testid="something-else">
        <Icon name="pencil" size={20} />
        <span className="grow">
          <strong>Something else…</strong>
          <span>Say what you want to try, the DM decides</span>
        </span>
      </button>
    );
  }
  const close = () => (setOpen(false), setWords(''), setError(null));
  const send = () =>
    store.request('try:ask', { tokenId: token.id, words, ...(target && target.id !== token.id ? { targetId: target.id } : {}) }).then(close, (e: Error) => setError(e.message));
  return (
    <div className="stack-sm idea-card" ref={card} data-testid="idea-card">
      <label className="idea-label" htmlFor="idea-words">What do you want to try?</label>
      <textarea id="idea-words" rows={2} maxLength={200} value={words} onChange={(e) => setWords(e.target.value)} placeholder="In your own words" />
      <div className="pill-grid">
        {IDEAS[target && !sameSide(token, target) ? 'enemy' : 'other'].map((x) => (
          <button key={x} className="pill" onClick={() => setWords(x)}>{x}</button>
        ))}
      </div>
      {error && <p className="error">{error}</p>}
      <div className="button-row">
        <button className="button" onClick={close}>Back</button>
        <button className="button primary" disabled={!words.trim()} onClick={() => void send()} data-testid="idea-send">Ask the DM</button>
      </div>
      {!!state.combat && <p className="hint">The DM decides what it takes. It usually uses your Action.</p>}
    </div>
  );
}

/** The player's idea is with the DM: what they asked, and a way to take it back. */
function IdeaWaiting({ store, state, token }: { store: GameStore; state: RoomState; token: Token }) {
  const mine = state.attempts?.find((a) => a.from === 'player' && a.stage === 'asked' && a.who[0].tokenId === token.id);
  if (!mine) return null;
  return (
    <div className="idea-waiting" role="status" data-testid="idea-waiting">
      <Icon name="clock" size={18} />
      <span className="grow">
        <strong>The DM is thinking about it</strong>
        <q translate="no">{mine.words}</q>
      </span>
      <button className="button small" onClick={() => void store.request('try:cancel', { attemptId: mine.id }).catch(() => {})}>Never mind</button>
    </div>
  );
}

/** A roll the DM wants from this player: big enough to read across the table, one tap. */
export function RollAsk({ store, state, meId }: { store: GameStore; state: RoomState; meId: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mineIn = (a: Attempt) => a.who.find((w) => w.total === undefined && state.tokens.find((t) => t.id === w.tokenId)?.ownerId === meId);
  const ask = state.attempts?.find((a) => a.stage === 'roll' && mineIn(a));
  const me = ask && mineIn(ask);
  if (!ask || !me) return null;
  const others = ask.who.filter((w) => w !== me).map((w) => nameOf(state, w.tokenId));
  const roll = () => {
    setBusy(true);
    store.request('try:roll', { attemptId: ask.id, tokenId: me.tokenId }).then(() => setError(null), (e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  return (
    <div className="overlay dice-ask react" role="dialog" aria-modal="true" aria-labelledby="roll-ask-title" data-testid="roll-ask">
      <div className="overlay-inner card stack-sm">
        <div className="react-head">
          <h3 id="roll-ask-title">{ask.from === 'player' ? 'The DM says: try it!' : 'The DM asks for a roll'}</h3>
        </div>
        {ask.words && <p className="idea-words"><q translate="no">{ask.words}</q></p>}
        {others.length > 0 && <p className="hint">{`Together with ${others.join(', ')}`}</p>}
        <div className="roll-ask-what">
          <b>d20</b>
          <b>{signed(me.bonus ?? 0)}</b>
          <span>{checkLabel(ask.check!)}</span>
        </div>
        {ask.dc ? <p>{`You need ${ask.dc} or more`}</p> : null}
        {error && <p className="error">{error}</p>}
        <button className="button primary block" disabled={busy} onClick={roll} data-testid="roll-ask-roll">Roll</button>
      </div>
    </div>
  );
}

// ---- everyone ----

/** What was tried and just answered, for a moment: on the Main Screen, the phones and the DM's device. */
export function AttemptResult({ state }: { state: RoomState }) {
  const [now, setNow] = useState(Date.now());
  // (by this device's clock; those from before it opened aren't shown again)
  const seen = useRef<Map<string, number> | null>(null);
  const done = (state.attempts ?? []).filter((a) => a.stage === 'done');
  seen.current ??= new Map(done.map((a) => [a.id, 0]));
  for (const a of done) if (!seen.current.has(a.id)) seen.current.set(a.id, Date.now());
  const last = done.filter((a) => now - seen.current!.get(a.id)! < SHOW_MS).pop();
  useEffect(() => setNow(Date.now()), [state.attempts]);
  useEffect(() => {
    if (!last) return;
    const t = setTimeout(() => setNow(Date.now()), 1000);
    return () => clearTimeout(t);
  });
  if (!last) return null;
  const one = last.who.length === 1 ? last.who[0] : null;
  const face = one && state.tokens.find((t) => t.id === one.tokenId);
  const title = last.no ? 'The DM says no' : last.ok && (last.from === 'player' || (one && last.who[0].ok)) ? 'It works!' : last.who.some((w) => w.ok === false) && one ? 'It fails' : checkLabel(last.check ?? 'attack');
  return (
    <div className={`attempt-result ${last.no || (one && one.ok === false) ? 'bad' : 'good'}`} role="status" onClick={() => (seen.current!.set(last.id, 0), setNow(Date.now()))} data-testid="attempt-result">
      {face && <TokenFace token={face} state={state} size={56} />}
      <div>
        <strong>{title}</strong>
        {one && one.total !== undefined && <span className="attempt-total">{`${one.d20} ${one.bonus && one.bonus < 0 ? '−' : '+'} ${Math.abs((one.total ?? 0) - (one.d20 ?? 0))} = `}<b>{one.total}</b></span>}
        {last.words && <q translate="no">{last.words}</q>}
        {!one && (
          <ul>
            {last.who.map((w) => (
              <li key={w.tokenId}>
                <span translate="no">{nameOf(state, w.tokenId)}</span> <b>{w.total ?? '–'}</b>
                {w.ok !== undefined && <em>{w.ok ? 'made it' : 'not enough'}</em>}
              </li>
            ))}
          </ul>
        )}
        {last.happened && <em>{last.happened}</em>}
      </div>
    </div>
  );
}

// ---- the DM ----

const HARD = [
  { dc: 10, label: 'Easy' },
  { dc: 15, label: 'Medium' },
  { dc: 20, label: 'Hard' },
  { dc: 25, label: 'Very hard' },
];

/** Which roll: the usual ones to tap, every other in a list. */
function CheckPick({ value, quick, onChange }: { value: string; quick: string[]; onChange: (v: string) => void }) {
  const rest = [...Object.keys(SKILLS), ...Object.keys(ABILITY_NAMES).map((a) => `save-${a}`), ...Object.keys(ABILITY_NAMES), 'attack'].filter((x) => !quick.includes(x));
  return (
    <div className="pill-grid" role="group" aria-label="What to roll">
      {quick.map((x) => (
        <button key={x} className={`pill ${value === x ? 'on' : ''}`} aria-pressed={value === x} onClick={() => onChange(x)} data-testid={`check-${x}`}>{checkLabel(x)}</button>
      ))}
      <select className={`pill ${rest.includes(value) ? 'on' : ''}`} value={rest.includes(value) ? value : ''} onChange={(e) => e.target.value && onChange(e.target.value)} aria-label="Another roll">
        <option value="">Other…</option>
        {rest.map((x) => <option key={x} value={x}>{checkLabel(x)}</option>)}
      </select>
    </div>
  );
}

function HardPick({ dc, onDc, none, show, onShow }: { dc: number | null; onDc: (n: number | null) => void; none?: boolean; show: boolean; onShow: (v: boolean) => void }) {
  return (
    <>
      <div className="pill-grid" role="group" aria-label="How hard">
        {none && <button className={`pill ${dc === null ? 'on' : ''}`} aria-pressed={dc === null} onClick={() => onDc(null)}>No number</button>}
        {HARD.map((h) => (
          <button key={h.dc} className={`pill ${dc === h.dc ? 'on' : ''}`} aria-pressed={dc === h.dc} onClick={() => onDc(h.dc)} data-testid={`hard-${h.dc}`}>
            <span>{h.label}</span> <b>{h.dc}</b>
          </button>
        ))}
      </div>
      {dc !== null && (
        <label className="check">
          <input type="checkbox" checked={show} onChange={(e) => onShow(e.target.checked)} />
          They may see the number
        </label>
      )}
    </>
  );
}

const EFFECTS: { kind: AttemptEffect['kind']; label: string }[] = [
  { kind: 'prone', label: 'falls Prone' },
  { kind: 'push', label: 'is pushed 5 ft' },
  { kind: 'damage', label: 'takes 1d6' },
];

/** What players want to try, waiting for the DM: a roll, simply yes, or no. And rolls still to come. */
export function DmAttempts({ store, state, run }: { store: GameStore; state: RoomState; run: (p: Promise<unknown>) => unknown }) {
  const asked = state.attempts?.find((a) => a.from === 'player' && a.stage === 'asked');
  const rolling = state.attempts?.filter((a) => a.stage === 'roll') ?? [];
  if (!asked && !rolling.length) return null;
  return (
    <div className="dm-attempts">
      {asked && <DecideCard key={asked.id} store={store} state={state} attempt={asked} run={run} />}
      {rolling.map((a) => (
        <div key={a.id} className="hud attempt-wait" data-testid="attempt-wait">
          <span className="grow">
            <strong>{checkLabel(a.check!)}</strong>
            {a.who.map((w) => (
              <span key={w.tokenId} className="attempt-who">
                <span translate="no">{nameOf(state, w.tokenId)}</span> {w.total !== undefined ? <b>{w.total}</b> : <button className="button small" onClick={() => run(store.request('try:roll', { attemptId: a.id, tokenId: w.tokenId }))}>Roll for them</button>}
              </span>
            ))}
          </span>
          <button className="icon-btn" aria-label="Drop it" title="Drop it" onClick={() => run(store.request('try:cancel', { attemptId: a.id }))}>
            <Icon name="close" size={18} />
          </button>
        </div>
      ))}
    </div>
  );
}

function DecideCard({ store, state, attempt, run }: { store: GameStore; state: RoomState; attempt: Attempt; run: (p: Promise<unknown>) => unknown }) {
  const me = state.tokens.find((t) => t.id === attempt.who[0].tokenId);
  // Whom it may do something to: the one they tapped, else the enemies closest to them.
  const near = me ? state.tokens.filter((t) => !t.left && !sameSide(me, t) && !downState(t, state)).sort((a, b) => feetBetween(me, a) - feetBetween(me, b)).slice(0, 4) : [];
  const first = state.tokens.find((t) => t.id === attempt.targetId && t.id !== me?.id) ?? near[0];
  const [target, setTarget] = useState<string | undefined>(first?.id);
  const [check, setCheck] = useState('acrobatics');
  const [dc, setDc] = useState<number | null>(15);
  const [show, setShow] = useState(false);
  const [effect, setEffect] = useState<AttemptEffect['kind'] | null>(null);
  const [free, setFree] = useState(false);
  const inTurn = !!state.combat?.round && state.combat.order[state.combat.turn]?.tokenId === me?.id;
  const answer = (a: 'yes' | 'no' | 'roll') =>
    run(store.request('try:decide', {
      attemptId: attempt.id, answer: a, free,
      ...(a === 'roll' ? { check, dc, showDc: show } : {}),
      ...(effect && target ? { effect: { kind: effect, targetId: target } } : {}),
    }));
  const targets = first && !near.some((t) => t.id === first.id) ? [first, ...near] : near;
  return (
    <div className="hud decide-card stack-sm" data-testid="decide-card">
      <div className="react-head">
        {me && <TokenFace token={me} state={state} size={44} />}
        <h3>{`${me?.name ?? 'Someone'} wants to try something`}</h3>
      </div>
      <p className="idea-words"><q translate="no">{attempt.words}</q></p>
      <span className="field-label">They roll</span>
      <CheckPick value={check} quick={['acrobatics', 'athletics', 'attack']} onChange={setCheck} />
      <span className="field-label">How hard</span>
      <HardPick dc={dc} onDc={setDc} show={show} onShow={setShow} />
      {first && (
        <>
          <span className="field-label">If it works</span>
          {targets.length > 1 && (
            <select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Who it happens to">
              {targets.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          )}
          <div className="pill-grid" role="group" aria-label="What happens">
            {EFFECTS.map((e) => (
              <button key={e.kind} className={`pill ${effect === e.kind ? 'on' : ''}`} aria-pressed={effect === e.kind} onClick={() => setEffect(effect === e.kind ? null : e.kind)} data-testid={`effect-${e.kind}`}>
                {targets.length > 1 ? e.label : `${first.name} ${e.label}`}
              </button>
            ))}
          </div>
        </>
      )}
      <div className="button-row">
        <button className="button primary" onClick={() => answer('roll')} data-testid="decide-roll">Ask for the roll</button>
        <button className="button" onClick={() => answer('yes')} data-testid="decide-yes">Just yes</button>
        <button className="button" onClick={() => answer('no')} data-testid="decide-no">No</button>
      </div>
      {inTurn && (
        <label className="check">
          <input type="checkbox" checked={free} onChange={(e) => setFree(e.target.checked)} />
          Free: it doesn't use their Action
        </label>
      )}
    </div>
  );
}

/** The DM asks one or more characters for a roll, any time. */
export function AskForRoll({ store, state, onDone }: { store: GameStore; state: RoomState; onDone: () => void }) {
  const party = state.tokens.filter((t) => t.kind === 'player' && !t.left && t.characterId);
  const [who, setWho] = useState<string[]>(party.length === 1 ? [party[0].id] : []);
  const [check, setCheck] = useState('perception');
  const [dc, setDc] = useState<number | null>(null);
  const [show, setShow] = useState(false);
  const [words, setWords] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState<{ tokenId: string; total: number; ok?: boolean }[] | null>(null);
  const all = who.length === party.length;
  const send = (hidden: boolean) =>
    store.request('try:request', { tokenIds: who, check, dc, showDc: show, words, ...(hidden ? { secret: true } : {}) }).then(
      (r) => (hidden ? setSecret(r.results) : onDone()),
      (e: Error) => setError(e.message),
    );
  return (
    <div className="stack-sm" data-testid="ask-for-roll">
      <h3 className="section-title">Ask for a roll</h3>
      <span className="field-label">Who</span>
      <div className="pill-grid" role="group" aria-label="Who rolls">
        {party.map((t) => (
          <button key={t.id} className={`pill ${who.includes(t.id) ? 'on' : ''}`} aria-pressed={who.includes(t.id)} onClick={() => setWho(who.includes(t.id) ? who.filter((x) => x !== t.id) : [...who, t.id])} translate="no" data-testid={`who-${t.name}`}>{t.name}</button>
        ))}
        {party.length > 1 && <button className={`pill ${all ? 'on' : ''}`} aria-pressed={all} onClick={() => setWho(all ? [] : party.map((t) => t.id))} data-testid="who-all">Everyone</button>}
      </div>
      <span className="field-label">What</span>
      <CheckPick value={check} quick={['perception', 'insight', 'stealth', 'save-wis', 'save-dex']} onChange={setCheck} />
      <span className="field-label">How hard</span>
      <HardPick dc={dc} onDc={setDc} none show={show} onShow={setShow} />
      <label className="field">
        <span className="field-label">What they read</span>
        <input value={words} maxLength={200} onChange={(e) => setWords(e.target.value)} placeholder="Something moves in the dark" />
      </label>
      {error && <p className="error">{error}</p>}
      {secret && (
        <ul className="secret-rolls" data-testid="secret-rolls">
          {secret.map((r) => (
            <li key={r.tokenId}>
              <span translate="no">{nameOf(state, r.tokenId)}</span> <b>{r.total}</b> {r.ok !== undefined && <em>{r.ok ? 'made it' : 'not enough'}</em>}
            </li>
          ))}
        </ul>
      )}
      <div className="button-row">
        <button className="button primary" disabled={!who.length} onClick={() => void send(false)} data-testid="ask-send">Send to their phones</button>
        <button className="button" disabled={!who.length} onClick={() => void send(true)} data-testid="ask-secret">Roll in secret</button>
      </div>
      <p className="hint">Rolled in secret: only you see it, and nobody knows.</p>
    </div>
  );
}

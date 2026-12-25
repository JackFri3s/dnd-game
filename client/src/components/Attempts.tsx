import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ABILITY_NAMES, SKILLS, checkLabel } from '../../../shared/checks.ts';
import { feetBetween } from '../../../shared/grid.ts';
import { signed } from '../../../shared/rules.ts';
import type { Attempt, AttemptEffect, RoomState, Token } from '../../../shared/protocol.ts';
import { readingTime } from '../dice/when.ts';
import type { GameStore } from '../game.ts';
import { sameSide } from '../../../shared/spells.ts';
import { downState } from '../down.ts';
import { Icon } from './Icon.tsx';
import { TokenFace } from './TokenFace.tsx';

// Something else: a player tries what isn't on any list, and the DM can ask anyone for a roll.
// The player's card and roll, the DM's cards, and the result everyone sees.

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
    // At the top of the screen, ideas first: the keyboard comes up from below and covers none of it.
    <div className="overlay dice-ask idea-over" role="dialog" aria-modal="true" aria-label="Your idea" data-testid="idea-card">
     <div className="overlay-inner card stack-sm idea-card">
      <label className="idea-label" htmlFor="idea-words">What do you want to try?</label>
      {target && target.id !== token.id && <p className="hint">With <span translate="no">{target.name}</span></p>}
      <div className="pill-grid">
        {IDEAS[target && !sameSide(token, target) ? 'enemy' : 'other'].map((x) => (
          <button key={x} className={`pill ${words === x ? 'on' : ''}`} onClick={() => setWords(x)}>{x}</button>
        ))}
      </div>
      <textarea id="idea-words" rows={2} maxLength={200} value={words} onChange={(e) => setWords(e.target.value)} placeholder="Or in your own words" />
      {error && <p className="error">{error}</p>}
      <div className="button-row">
        <button className="button" onClick={close}>Back</button>
        <button className="button primary" disabled={!words.trim()} onClick={() => void send()} data-testid="idea-send">Ask the DM</button>
      </div>
      {!!state.combat && <p className="hint">The DM decides what it takes. It usually uses your Action.</p>}
     </div>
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
/** What came of it. `after`: how long to wait with it (ms), where the dice are still rolling. */
export function AttemptResult({ state, after = 0 }: { state: RoomState; after?: number }) {
  const [now, setNow] = useState(Date.now());
  // (by this device's clock; those from before it opened aren't shown again)
  const seen = useRef<Map<string, number> | null>(null);
  const done = (state.attempts ?? []).filter((a) => a.stage === 'done');
  seen.current ??= new Map(done.map((a) => [a.id, 0]));
  for (const a of done) if (!seen.current.has(a.id)) seen.current.set(a.id, Date.now() + (a.rollIds?.length ? after : 0));
  const stays = (a: Attempt) => 800 + readingTime(`${a.words ?? ''}${a.happened ?? ''}`) + 500 * (a.who.length - 1);
  const last = done.filter((a) => now >= seen.current!.get(a.id)! && now - seen.current!.get(a.id)! < stays(a)).pop();
  const soon = done.some((a) => seen.current!.get(a.id)! > now);
  useEffect(() => setNow(Date.now()), [state.attempts]);
  useEffect(() => {
    if (!last && !soon) return;
    const t = setTimeout(() => setNow(Date.now()), soon ? 150 : 1000);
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

function HardPick({ dc, onDc, none, all }: { dc: number | null; onDc: (n: number | null) => void; none?: boolean; /** Very hard too. */ all: boolean }) {
  return (
      <div className="pill-grid" role="group" aria-label="How hard">
        {none && <button className={`pill ${dc === null ? 'on' : ''}`} aria-pressed={dc === null} onClick={() => onDc(null)}>No number</button>}
        {HARD.filter((h) => all || h.dc < 25 || h.dc === dc).map((h) => (
          <button key={h.dc} className={`pill ${dc === h.dc ? 'on' : ''}`} aria-pressed={dc === h.dc} onClick={() => onDc(h.dc)} data-testid={`hard-${h.dc}`}>
            <span>{h.label}</span> <b>{h.dc}</b>
          </button>
        ))}
    </div>
  );
}

/** Whether they see the number to beat: the DM's choice each time. */
const ShowNumber = ({ show, onShow }: { show: boolean; onShow: (v: boolean) => void }) => (
  <label className="check">
    <input type="checkbox" checked={show} onChange={(e) => onShow(e.target.checked)} />
    They may see the number
  </label>
);

type Corner = 'tl' | 'tr' | 'br' | 'bl';

/**
 * A card over the DM's map, in a corner where it covers none of these spots (screen pixels on
 * the board). It stays where it is as long as it can: it only moves when the map or a creature
 * has come to rest under it. `others`: better not over these either.
 */
export function ClearOf({ spots, others, children, outer }: { spots: { x: number; y: number }[]; others: { x: number; y: number }[]; children: ReactNode; outer?: RefObject<HTMLDivElement | null> }) {
  const own = useRef<HTMLDivElement>(null);
  const ref = outer ?? own;
  const [corner, setCorner] = useState<Corner>('tl');
  const placed = useRef(false);
  const key = [...spots, ...others].map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(';');
  useLayoutEffect(() => {
    const settle = () => {
      const card = ref.current?.getBoundingClientRect();
      const board = ref.current?.offsetParent?.getBoundingClientRect();
      if (!card || !board) return;
      const covers = (c: Corner) => {
        const x = c.endsWith('l') ? 10 : board.width - card.width - 10;
        const y = c.startsWith('t') ? 62 : board.height - card.height - 10;
        // (30: a creature's picture around its middle)
        const under = (p: { x: number; y: number }) => p.x > x - 30 && p.x < x + card.width + 30 && p.y > y - 30 && p.y < y + card.height + 30;
        return spots.filter(under).length * 100 + others.filter(under).length;
      };
      // (it only leaves its corner for `spots`, not for the others)
      setCorner((now) => (placed.current && covers(now) < 100 ? now : [now, ...(['tl', 'tr', 'br', 'bl'] as const)].sort((a, b) => covers(a) - covers(b))[0]));
    };
    // (at once when it opens; after that when the map has come to rest)
    let t = 0;
    if (placed.current) t = window.setTimeout(settle, 400);
    else {
      settle();
      placed.current = true;
    }
    // (opened further it takes more room: it moves before that is drawn, however slow the map's frames are)
    const mo = new MutationObserver(settle);
    if (ref.current) mo.observe(ref.current, { childList: true, subtree: true });
    return () => (clearTimeout(t), mo.disconnect());
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className={`dm-attempts at-${corner}`} ref={ref}>{children}</div>;
}

const EFFECTS: { kind: AttemptEffect['kind']; label: string }[] = [
  { kind: 'prone', label: 'falls Prone' },
  { kind: 'push', label: 'is pushed 5 ft' },
  { kind: 'damage', label: 'takes 1d6' },
];

/** What players want to try, waiting for the DM: a roll, simply yes, or no. And rolls still to come. */
export function DmAttempts({ store, state, run, spotOf }: { store: GameStore; state: RoomState; run: (p: Promise<unknown>) => unknown; spotOf: (t: Token) => { x: number; y: number } }) {
  const asked = state.attempts?.find((a) => a.from === 'player' && a.stage === 'asked');
  const rolling = state.attempts?.filter((a) => a.stage === 'roll') ?? [];
  if (!asked && !rolling.length) return null;
  // Never over those it is about, nor over the characters.
  const about = [asked?.targetId, asked?.who[0].tokenId];
  const here = state.tokens.filter((t) => !t.left);
  const main = (t: Token) => about.includes(t.id) || t.kind === 'player';
  return (
    <ClearOf spots={here.filter(main).map(spotOf)} others={here.filter((t) => !main(t)).map(spotOf)} key={asked?.id ?? 'rolling'}>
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
    </ClearOf>
  );
}

/** Opens the rest of a card. */
const MoreButton = ({ open, onToggle, words }: { open: boolean; onToggle: () => void; words: string }) => (
  <button className="text-button card-more" onClick={onToggle} aria-expanded={open} data-testid="card-more">
    {open ? 'Show less' : words}
    <Icon name={open ? 'chevronUp' : 'chevronDown'} size={16} />
  </button>
);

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
  const [more, setMore] = useState(false);
  const inTurn = !!state.combat?.round && state.combat.order[state.combat.turn]?.tokenId === me?.id;
  const answer = (a: 'yes' | 'no' | 'roll') =>
    run(store.request('try:decide', {
      attemptId: attempt.id, answer: a, free,
      ...(a === 'roll' ? { check, dc, showDc: show } : {}),
      ...(effect && target ? { effect: { kind: effect, targetId: target } } : {}),
    }));
  const targets = first && !near.some((t) => t.id === first.id) ? [first, ...near] : near;
  return (
    <div className={`hud decide-card stack-sm ${more ? 'opened' : ''}`} data-testid="decide-card">
     <div className="stack-sm">
      <div className="react-head">
        {me && <TokenFace token={me} state={state} size={36} />}
        <div>
          <h3>{`${me?.name ?? 'Someone'} wants to try something`}</h3>
          <p className="idea-words"><q translate="no">{attempt.words}</q></p>
        </div>
      </div>
      <CheckPick value={check} quick={['acrobatics', 'athletics', 'attack']} onChange={setCheck} />
      <HardPick dc={dc} onDc={setDc} all={more} />
      <div className="button-row">
        <button className="button primary" onClick={() => answer('roll')} data-testid="decide-roll">Ask for the roll</button>
        <button className="button" onClick={() => answer('yes')} data-testid="decide-yes">Just yes</button>
        <button className="button" onClick={() => answer('no')} data-testid="decide-no">No</button>
      </div>
      <MoreButton open={more} onToggle={() => setMore(!more)} words="What happens, and more" />
     </div>
     {more && <div className="stack-sm">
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
      <ShowNumber show={show} onShow={setShow} />
      {inTurn && (
        <label className="check">
          <input type="checkbox" checked={free} onChange={(e) => setFree(e.target.checked)} />
          Free: it doesn't use their Action
        </label>
      )}
     </div>}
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
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState<{ tokenId: string; total: number; ok?: boolean }[] | null>(null);
  const all = who.length === party.length;
  const send = (hidden: boolean) =>
    store.request('try:request', { tokenIds: who, check, dc, showDc: show, words, ...(hidden ? { secret: true } : {}) }).then(
      (r) => (hidden ? setSecret(r.results) : onDone()),
      (e: Error) => setError(e.message),
    );
  return (
    <div className={`stack-sm ${more ? 'opened' : ''}`} data-testid="ask-for-roll">
     <div className="stack-sm">
      <h3 className="section-title">Ask for a roll</h3>
      <div className="pill-grid" role="group" aria-label="Who rolls">
        {party.map((t) => (
          <button key={t.id} className={`pill ${who.includes(t.id) ? 'on' : ''}`} aria-pressed={who.includes(t.id)} onClick={() => setWho(who.includes(t.id) ? who.filter((x) => x !== t.id) : [...who, t.id])} translate="no" data-testid={`who-${t.name}`}>{t.name}</button>
        ))}
        {party.length > 1 && <button className={`pill ${all ? 'on' : ''}`} aria-pressed={all} onClick={() => setWho(all ? [] : party.map((t) => t.id))} data-testid="who-all">Everyone</button>}
      </div>
      <CheckPick value={check} quick={['perception', 'insight', 'stealth', 'save-wis', 'save-dex']} onChange={setCheck} />
      <HardPick dc={dc} onDc={setDc} none all={more} />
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
      <MoreButton open={more} onToggle={() => setMore(!more)} words="Tell them why, and more" />
      <p className="hint">Rolled in secret: only you see it, and nobody knows.</p>
     </div>
      {more && (
        <div className="stack-sm">
          <label className="field">
            <span className="field-label">What they read</span>
            <input value={words} maxLength={200} onChange={(e) => setWords(e.target.value)} placeholder="Something moves in the dark" />
          </label>
          {dc !== null && <ShowNumber show={show} onShow={setShow} />}
        </div>
      )}
    </div>
  );
}

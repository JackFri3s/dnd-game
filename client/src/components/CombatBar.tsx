import { several, turnPlaces } from '../../../shared/groups.ts';
import { useState, type ReactNode } from 'react';
import { combatInfo, moveLeft } from './fight.ts';
import { HelpButton } from './RulesHelp.tsx';
import type { RoomState, Token, TurnUse } from '../../../shared/protocol.ts';
import { classLevels } from '../../../shared/rules.ts';
import { attacksPerAction } from '../../../shared/turns.ts';
import type { GameStore } from '../game.ts';
import { formatDistance, useSettings } from '../settings.ts';
import { Icon } from './Icon.tsx';

// Player: the combat bar on the phone.

export function CombatBar({ store, state, token, about, onBack }: {
  store: GameStore;
  state: RoomState;
  token: Token | null;
  /** Who or what was tapped: it takes the title's place (End turn and what's left stay in view). */
  about?: { title: string; name: boolean; sub: string; hurt?: string } | null;
  onBack?: () => void;
}) {
  const { unit } = useSettings();
  const { combat, current, used } = combatInfo(state);
  const [error, setError] = useState<string | null>(null);
  if (!combat) return null;
  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: Error) => setError(e.message));
  const mine = token ? combat.order.find((e) => e.tokenId === token.id) : undefined;
  const myTurn = !!token && current?.id === token.id;
  // (several of one kind have their turn together)
  const together = turnPlaces(combat.order, (id) => state.tokens.find((t) => t.id === id), combat.apart).find((p) => p.some((e) => e.tokenId === current?.id));
  const turnWords = current && (together?.length ?? 1) > 1 ? `${several(current.name)} take their turn` : `${current?.name ?? '…'}'s turn`;
  const u = token ? used(token) : {};
  const ch = token?.characterId ? state.characters.find((c) => c.id === token.characterId) : undefined;
  const { loaded, left } = token ? moveLeft(state, token) : { loaded: { speed: 0, note: '' }, left: 0 };
  const atZero = !!ch && ch.hp.current <= 0;
  // Extra Attack: the attacks still to make with this turn's Attack action.
  const attacksLeft = ch ? attacksPerAction(classLevels(ch)) - (u.attacks ?? 0) : 0;

  return (
    <div className={`combat-bar ${myTurn ? 'my-turn' : ''}`} data-testid="combat-bar" data-token={token?.id}>
      {combat.round === 0 ? (
        <div className="row">
          <strong className="grow">Roll for initiative!</strong>
          {mine && mine.init === null && (
            <button className="button small primary" onClick={() => token && run(store.request('combat:initiative', { tokenId: token.id }))} data-testid="roll-initiative">
              Roll initiative
            </button>
          )}
          {mine && mine.init !== null && <span>You rolled {mine.init}</span>}
        </div>
      ) : myTurn ? (
        <>
          {/* The turn pill: whose turn, how far you can still move, and End turn within thumb reach. */}
          <div className="turn-head">
            {about && onBack && <BackButton onBack={onBack} />}
            <span className="grow">
              {about ? (
                <AboutPick about={about} />
              ) : (
                <>
                  <strong className="turn-title">
                    Your turn <HelpButton term="turn" label="your turn" />
                  </strong>
                  <span className="turn-sub">{`Round ${combat.round}`}</span>
                </>
              )}
            </span>
            <button className="button primary small end-turn" onClick={() => run(store.request('combat:next', { of: current.id }))} data-testid="end-turn">
              End turn
            </button>
          </div>
          {!atZero && loaded.note && <p className="hint" data-testid="load-note">{loaded.note}</p>}
          {/* At 0 HP there is nothing to do but the death save (shown with your hit points). */}
          {!atZero && <>
          {/* What's left this turn, as small chips (Dash, Disengage and Dodge are with the actions). */}
          <UseSigns used={u} attacksLeft={attacksLeft}>
            <b className="turn-feet" title="Movement left this turn" data-testid="feet-left">{`${formatDistance(left, unit)} left`}</b>
          </UseSigns>
          </>}
        </>
      ) : about ? (
        <div className="turn-head">
          {onBack && <BackButton onBack={onBack} />}
          <span className="grow">
            <AboutPick about={about} />
          </span>
          <span className="hint">{turnWords}</span>
        </div>
      ) : (
        <div className="row">
          <span className="grow">
            {`Round ${combat.round}`} · <strong>{turnWords}</strong>
          </span>
          {token && u.reaction ? <span className="hint">Reaction used</span> : null}
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

export const USES = ['action', 'bonus', 'reaction'] as const;
export const USE_NAMES = { action: 'Action', bonus: 'Bonus', reaction: 'Reaction' };
/** What each is for, in one line, and its entry in the rules help. */
const USE_MEANS = {
  action: { term: 'action', line: 'One each turn: attack, cast a spell, Dash, Dodge, Help or Hide.' },
  bonus: { term: 'bonus-action', line: 'One quick extra a turn, only for what says Bonus.' },
  reaction: { term: 'reaction', line: "One each round, also on someone else's turn. You are asked when you can use it." },
};

/** What's left this turn, as signs: a full mark is ready, an empty one used. A tap says what it is and changes nothing. */
function UseSigns({ used, attacksLeft, children }: { used: TurnUse; attacksLeft: number; children: ReactNode }) {
  const [open, setOpen] = useState<(typeof USES)[number] | null>(null);
  return (
    <>
      <div className="use-signs" data-i18n="turn">
        {USES.map((w) => (
          <button key={w} className={`use-sign ${used[w] ? 'used' : ''}`} onClick={() => setOpen(open === w ? null : w)} aria-expanded={open === w} data-testid={`sign-${w}`}>
            <i aria-hidden="true" />
            <span>{USE_NAMES[w]}</span>
            {/* (ready: just the word; once used it's crossed out and says so) */}
            {w === 'action' && used.attacks && attacksLeft > 0 ? <small>{`${attacksLeft} attack${attacksLeft > 1 ? 's' : ''} left`}</small> : used[w] ? <small>used</small> : null}
          </button>
        ))}
        {children}
      </div>
      {open && (
        <p className="hint use-means" role="status" data-testid="use-means">
          <span>{USE_MEANS[open].line}</span> {used[open] && <span>Used: the DM can give it back.</span>} <HelpButton term={USE_MEANS[open].term} label={USE_NAMES[open]} />
        </p>
      )}
    </>
  );
}

/** Back to everyone around you, from the one tapped. */
function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <button className="icon-btn" onClick={onBack} aria-label="Back" title="Back" data-testid="pick-back">
      <Icon name="chevronLeft" size={20} />
    </button>
  );
}

/** Who was tapped, in the sheet's head: the name, how far, and how it looks. */
function AboutPick({ about }: { about: { title: string; name: boolean; sub: string; hurt?: string } }) {
  return (
    <>
      <strong className="turn-title" translate={about.name ? 'no' : undefined} data-testid="pick-title">{about.title}</strong>
      <span className="turn-sub">
        <span>{about.sub}</span>
        {about.hurt && <> · <b className="hurt">{about.hurt}</b></>}
      </span>
    </>
  );
}

/**
 * Dash, Disengage and Dodge on your turn: a row at the top of the actions card (each takes
 * your Action; the server says so when it's gone).
 */
export function TurnOptions({ store, state, token }: { store: GameStore; state: RoomState; token: Token | null }) {
  const { combat, current, used } = combatInfo(state);
  const [error, setError] = useState<string | null>(null);
  const ch = token?.characterId ? state.characters.find((c) => c.id === token.characterId) : undefined;
  if (!combat || combat.round === 0 || !token || current?.id !== token.id || (ch && ch.hp.current <= 0)) return null;
  const u = used(token);
  const toggle = (what: 'dash' | 'disengage' | 'dodge') =>
    store.request('combat:use', { tokenId: token.id, what, value: !u[what] }).then(() => setError(null), (e: Error) => setError(e.message));
  return (
    <div className="turn-options" data-testid="turn-options">
      <div className="turn-options-row">
        {(['dash', 'disengage', 'dodge'] as const).map((w) => (
          <button key={w} className={`use-button option ${u[w] ? 'on' : ''}`} onClick={() => toggle(w)} aria-pressed={!!u[w]} title={w === 'dash' ? 'Double movement' : w === 'disengage' ? 'No opportunity attacks' : 'Attacks against you have disadvantage'}>
            {w[0].toUpperCase() + w.slice(1)}
          </button>
        ))}
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

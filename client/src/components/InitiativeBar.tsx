import { several, turnPlaces } from '../../../shared/groups.ts';
import { downState } from '../down.ts';
import { TurnFace } from './TurnFace.tsx';
import { combatInfo } from './fight.ts';
import type { RoomState, Token } from '../../../shared/protocol.ts';
import { useComing, type SeenStrike } from './Strikes.tsx';

// Main Screen: the initiative order along the edges.

interface TurnPlace { tokens: Token[]; init: number | null; now: boolean }

/** Who still has turns, in order. Monsters of one kind stand in one place; what is dead or dropped has none any more. */
function turnsLeft(state: RoomState, coming?: { has: (id: string) => boolean }): TurnPlace[] {
  const { combat, current } = combatInfo(state);
  const tokenOf = (id: string) => state.tokens.find((t) => t.id === id);
  return turnPlaces(combat!.order, tokenOf, combat!.apart).flatMap((place) => {
    const all = place.flatMap((e) => tokenOf(e.tokenId) ?? []);
    const tokens = all.filter((t) => t.id === current?.id || coming?.has(t.id) || downState(t, state) !== 'out');
    return tokens.length ? [{ tokens, init: place[0].init, now: !!current && tokens.includes(current) }] : [];
  });
}

/** Too many to show: from the one whose turn it is, so now and next always do. */
function fromNow(order: TurnPlace[], room: number) {
  const now = Math.max(0, order.findIndex((e) => e.now));
  return order.length <= room ? order : [...order.slice(now), ...order.slice(0, now)].slice(0, room);
}

/** The turn order as a row of small pictures, whose turn it is marked. */
export function TurnFaces({ state }: { state: RoomState }) {
  const order = turnsLeft(state);
  const shown = fromNow(order, 6);
  return (
    <span className="turn-faces">
      {shown.map((e) => (
        <span key={e.tokens[0].id} className={e.now ? 'now' : ''} title={e.tokens[0].name}>
          <TurnFace state={state} tokens={e.tokens} size={26} />
        </span>
      ))}
      {shown.length < order.length && <small>{`+${order.length - shown.length}`}</small>}
    </span>
  );
}

/** How wide one card of the turn order is, and what stays free at both sides for the game code (Main Screen pixels). */
const TURN_CARD = 96;
const TURN_SIDES = 340;

/** The turn order on the Main Screen: a small picture of each, who is now and who is next. */
export function InitiativeBar({ state, strikes, both, width }: { state: RoomState; strikes: SeenStrike[]; both?: boolean; width: number }) {
  const { combat } = combatInfo(state);
  const coming = useComing(strikes);
  if (!combat) return null;
  const order = turnsLeft(state, coming);
  const now = order.findIndex((e) => e.now);
  const next = now >= 0 && order.length > 1 ? order[(now + 1) % order.length] : null;
  const room = Math.max(4, Math.floor((width - 2 * TURN_SIDES) / TURN_CARD));
  const shown = fromNow(order, room);
  const bar = (
    <div className="initiative-bar" data-testid="initiative-bar">
      {combat.round === 0 && <span className="round">Roll initiative</span>}
      {shown.map((e) => {
        const [token] = e.tokens;
        const down = e.tokens.length === 1 && !coming.has(token.id) ? downState(token, state) : null;
        return (
          <span key={token.id} className={`turn-card ${e.now ? 'now' : ''}`} data-testid={`turn-${token.name}`}>
            <small>{e.now ? 'now' : e === next ? 'next' : combat.round === 0 ? (e.init ?? '…') : ''}</small>
            <TurnFace state={state} tokens={e.tokens} size={48} />
            <strong translate="no">{e.tokens.length > 1 ? several(token.name) : token.name}</strong>
            {(down === 'dying' || down === 'stable') && <em>{down === 'dying' ? 'Dying' : 'Stable'}</em>}
          </span>
        );
      })}
      {shown.length < order.length && <span className="turn-more">{`+${order.length - shown.length}`}</span>}
    </div>
  );
  // At the bottom; with the screen flat on the table, also (upside down) at the top for the players across.
  return (
    <>
      <div className="initiative-edge bottom">{bar}</div>
      {both && <div className="initiative-edge top">{bar}</div>}
    </>
  );
}

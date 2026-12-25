import { type RoomState, type Token } from '../../../shared/protocol.ts';
import { downState } from '../down.ts';
import { isHurt } from './Combat.tsx';
import { Icon } from './Icon.tsx';
import { TokenFace } from './TokenFace.tsx';

/** A creature's picture in the turn order: how many it stands for, and a red drop on its edge when it (or one of them) is Bloodied. */
export function TurnFace({ state, tokens, size, colour }: { state: RoomState; tokens: Token[]; size: number; colour?: boolean }) {
  const hurt = tokens.filter((t) => !downState(t, state) && isHurt(state, t)).length;
  const what = hurt > 0 && (tokens.length > 1 ? `${hurt} Bloodied` : 'Bloodied');
  return (
    <span className={`turn-face ${hurt ? 'hurt' : ''}`} style={{ width: size + 8, height: size + 8 }}>
      <span className="turn-pic" style={colour === false ? undefined : { borderColor: tokens[0].color }}>
        <TokenFace token={tokens[0]} state={state} size={size} />
      </span>
      {tokens.length > 1 && <b className="turn-count">{tokens.length}</b>}
      {what && (
        <span className="turn-hurt" title={what}>
          <Icon name="drop" size={Math.round(size * 0.36)} />
          <span className="sr-only">{what}</span>
        </span>
      )}
    </span>
  );
}

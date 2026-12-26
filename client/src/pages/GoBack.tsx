import { useEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icon.tsx';
import type { LastGame } from '../lastGame.ts';
import { peekRoom, read, type ApiError } from '../socket.ts';

/** What the last game is called: as this device knows it, else as the server says (`gone`: there is no such game any more). */
export function useLastName(last: LastGame | null): { name: string; gone: boolean } {
  const [found, setFound] = useState({ name: '', gone: false });
  const code = last?.code;
  useEffect(() => {
    if (!code) return;
    let cancelled = false;
    peekRoom(code).then(
      (s) => !cancelled && setFound({ name: s.campaign?.name ?? '', gone: false }),
      (e: ApiError) => !cancelled && setFound({ name: '', gone: e.status === 404 }),
    );
    return () => {
      cancelled = true;
    };
  }, [code]);
  return { name: last?.name || found.name, gone: found.gone };
}

const GameName = ({ name }: { name?: string }) => (name ? <strong translate="no">{name}</strong> : <>your last game</>);

/** The words of the quiet offer that stays after "Not now" (one span: a button puts its parts side by side). */
export const GoBackTo = ({ name, code }: { name?: string; code: string }) => (
  <span>
    Go back to <GameName name={name} /> (game {code})
  </span>
);

/** After a longer time away: back into the game, or not now? Nothing is joined before the answer. */
export function GoBackCard({ last, name, going, onGoBack, onNotNow }: { last: LastGame; name: string; going: boolean; onGoBack: () => void; onNotNow: () => void }) {
  const card = useRef<HTMLDialogElement>(null);
  // (the browser's own dialog: the page behind can't be reached; the focus starts on the card, so it is read out and no button is ringed)
  useEffect(() => {
    const el = card.current!;
    el.showModal();
    el.focus();
    return () => el.close();
  }, []);
  const me = read('dnd.name');
  return (
    <dialog
      ref={card}
      tabIndex={-1}
      className="card go-back"
      aria-labelledby="go-back-title"
      aria-describedby="go-back-as"
      onCancel={(e) => {
        e.preventDefault();
        onNotNow();
      }}
      data-testid="go-back-card"
    >
      <span className="icon-ring" aria-hidden="true">
        <Icon name={last.role === 'dm' ? 'crown' : 'sheet'} size={22} />
      </span>
      <h2 id="go-back-title" data-i18n="ask">
        Go back to <GameName name={name} />?
      </h2>
      <p id="go-back-as" className="lede" data-i18n="ask">
        {last.role === 'dm' ? 'as the Dungeon Master' : me ? <>as <span translate="no">{me}</span></> : 'as a player'}
      </p>
      <div className="sheet-actions">
        <button className="button primary block big" onClick={onGoBack} data-testid="go-back">
          {going ? 'Going back…' : 'Go back'}
        </button>
        <button className="text-button" onClick={onNotNow} data-testid="not-now">Not now</button>
      </div>
    </dialog>
  );
}

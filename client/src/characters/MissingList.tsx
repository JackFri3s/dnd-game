import { useLayoutEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icon.tsx';

/** One thing still to do before a button can be used; `count` is shown after the text ("Skills still to choose: 2"). */
export interface Missing {
  text: string;
  count?: number;
  /** The choice this is about (its `data-choice` on the page): tapping the item goes there. */
  target?: string;
}

/** Scrolls to a choice on the page and puts the focus in it. */
function goTo(target: string) {
  const el = [...document.querySelectorAll<HTMLElement>('[data-choice]')].find((x) => x.dataset.choice === target);
  if (!el) return;
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.querySelector<HTMLElement>('select, input, button')?.focus({ preventScroll: true });
}

/**
 * What's still missing, shown next to a greyed-out button so nobody is left wondering why
 * it doesn't work. The text and the number are separate, so the text can be translated.
 * `compact`: one line (for a footer on a phone) that opens into the full list when tapped.
 */
export function MissingList({ items, testId, compact = false }: { items: Missing[]; testId?: string; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  const line = useRef<HTMLSpanElement>(null);
  const key = items.map((m) => `${m.text}${m.count ?? ''}`).join('|');
  // Only offer "more" when the line really is cut short.
  useLayoutEffect(() => {
    const el = line.current;
    setCut(!!el && el.scrollWidth > el.clientWidth + 1);
  }, [key, open]);
  if (!items.length) return null;
  const entry = (m: Missing) => (
    <>
      {m.text}
      {m.count !== undefined && <> <strong>{m.count}</strong></>}
    </>
  );
  if (compact && !open) {
    const more = cut || items.length > 1;
    return (
      <div className="missing compact" role="status" data-testid={testId}>
        <button type="button" className="missing-line" aria-expanded={false} onClick={() => setOpen(true)} disabled={!more} data-testid={testId ? `${testId}-more` : undefined}>
          <span className="missing-text" ref={line}>
            <span className="missing-title">Still to do:</span>{' '}
            {items.map((m, i) => (
              <span key={m.text}>
                {i > 0 && ' · '}
                {entry(m)}
              </span>
            ))}
          </span>
          {more && <span className="missing-more" aria-hidden><Icon name="chevronDown" size={16} /></span>}
        </button>
      </div>
    );
  }
  return (
    <div className="missing" role="status" data-testid={testId}>
      {compact ? (
        <button type="button" className="missing-line" aria-expanded onClick={() => setOpen(false)} data-testid={testId ? `${testId}-more` : undefined}>
          <span className="missing-title grow">Still to do:</span>
          <span className="missing-more" aria-hidden><Icon name="chevronUp" size={16} /></span>
        </button>
      ) : (
        <span className="missing-title">Still to do:</span>
      )}
      <ul>
        {items.map((m) => (
          <li key={m.text}>
            {m.target ? (
              <button type="button" className="link" onClick={() => goTo(m.target!)}>
                {entry(m)}
              </button>
            ) : (
              entry(m)
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

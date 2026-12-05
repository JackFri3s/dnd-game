/** One thing still to do before a button can be used; `count` is shown after the text ("Skills still to choose: 2"). */
export interface Missing {
  text: string;
  count?: number;
}

/**
 * What's still missing, shown next to a greyed-out button so nobody is left wondering why
 * it doesn't work. The text and the number are separate, so the text can be translated.
 */
export function MissingList({ items, testId }: { items: Missing[]; testId?: string }) {
  if (!items.length) return null;
  return (
    <div className="missing" role="status" data-testid={testId}>
      <span className="missing-title">Still to do:</span>
      <ul>
        {items.map((m) => (
          <li key={m.text}>
            {m.text}
            {m.count !== undefined && <> <strong>{m.count}</strong></>}
          </li>
        ))}
      </ul>
    </div>
  );
}

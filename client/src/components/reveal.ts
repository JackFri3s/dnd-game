import { useEffect, type RefObject } from 'react';

/** The nearest parent that scrolls up and down (the phone's actions card, the DM panel). */
function scroller(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const y = getComputedStyle(p).overflowY;
    if ((y === 'auto' || y === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}

/**
 * Scroll the card this sits in so the whole element is in view; when it is taller than the
 * card, its bottom (where the button to use it is) wins. Only the card scrolls, never the page.
 */
export function reveal(el: HTMLElement | null) {
  if (!el) return;
  const box = scroller(el);
  if (!box) return;
  const b = box.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  // A header that sticks to the top of the card (the phone's "Hide" handle) hides what's under it.
  const head = [...box.children].find((c) => getComputedStyle(c).position === 'sticky') as HTMLElement | undefined;
  const covered = head ? head.offsetHeight : 0;
  const gap = 8;
  const top = r.top - b.top + box.scrollTop - gap - covered;
  const bottom = r.bottom - b.top + box.scrollTop + gap;
  let next = box.scrollTop;
  if (bottom - top > box.clientHeight) next = bottom - box.clientHeight;
  else if (top < box.scrollTop) next = top;
  else if (bottom > box.scrollTop + box.clientHeight) next = bottom - box.clientHeight;
  if (next !== box.scrollTop) box.scrollTop = Math.max(0, next);
}

/** Bring the element into view inside its card whenever `key` changes (and it is shown). */
export function useReveal(ref: RefObject<HTMLElement | null>, key: unknown) {
  useEffect(() => {
    if (key === null || key === undefined || key === false) return;
    // After layout settles (the card may have just grown).
    const id = requestAnimationFrame(() => reveal(ref.current));
    return () => cancelAnimationFrame(id);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
}

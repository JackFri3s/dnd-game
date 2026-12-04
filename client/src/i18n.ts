// The interface in other languages, chosen per device in Settings. The code is written in
// English; on a device set to another language, a dictionary swaps the visible text (and
// placeholders, labels and tooltips) as it appears on screen. Names, what people write, the
// rules text from the free rules and the map itself are left as they are.

export type Lang = 'en' | 'es';
export const LANGS: { lang: Lang; label: string }[] = [
  { lang: 'en', label: 'English' },
  { lang: 'es', label: 'Español' },
];

const KEY = 'dnd.lang';

export function getLang(): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'en' || saved === 'es') return saved;
  } catch {
    // no storage: fall back to the browser's language
  }
  return navigator.language?.toLowerCase().startsWith('es') ? 'es' : 'en';
}

/** Changes the language of this device (the page reloads in it; the game carries on). */
export function setLang(lang: Lang) {
  try {
    localStorage.setItem(KEY, lang);
  } catch {
    // keeps working for this page only
  }
  location.reload();
}

let dict: Map<string, string> | null = null;
const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
/** Parts of the page that are never translated: the map, people's own writing, names. */
const SKIP = 'svg, textarea, input, script, style, [translate="no"], [contenteditable], .talk-line, .log-text, .handout-text, .message-text';

/** The translation of a piece of text, keeping the spaces around it (null: none). */
export function translate(text: string): string | null {
  if (!dict) return null;
  const core = text.trim();
  if (!core) return null;
  let found = dict.get(core) ?? dict.get(core.replace(/\s+/g, ' '));
  if (found === undefined) {
    // A label with a symbol before it or a count after it: "▢ Curtain", "All places (4)".
    const m = /^([^\p{L}]*?)(\p{L}[^()]*?)(\s*\(\d*\)?|:)?$/u.exec(core);
    const word = m && m[2] !== core ? dict.get(m[2]) : undefined;
    if (m && word !== undefined) found = m[1] + word + (m[3] ?? '');
  }
  if (found === undefined || found === core) return null;
  const lead = text.slice(0, text.length - text.trimStart().length);
  const trail = text.slice(text.trimEnd().length);
  return lead + found + trail;
}

function textNode(n: Text) {
  const parent = n.parentElement;
  if (!parent || parent.closest(SKIP)) return;
  const t = translate(n.nodeValue ?? '');
  if (t !== null) n.nodeValue = t;
}

function element(el: Element) {
  if (el.closest('svg, [translate="no"]')) return;
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    if (v) {
      const t = translate(v);
      if (t !== null) el.setAttribute(a, t);
    }
  }
}

function walk(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) return textNode(root as Text);
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  element(root as Element);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) textNode(n as Text);
    else element(n as Element);
  }
}

/** Starts translating this device's screen, if it isn't in English. */
export async function startTranslation() {
  const lang = getLang();
  document.documentElement.lang = lang;
  if (lang === 'en') return;
  const data = (await import('./i18n/es.json')).default as Record<string, string>;
  dict = new Map(Object.entries(data));
  walk(document.body);
  new MutationObserver((changes) => {
    for (const c of changes) {
      if (c.type === 'characterData') textNode(c.target as Text);
      else if (c.type === 'attributes') element(c.target as Element);
      else c.addedNodes.forEach(walk);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}

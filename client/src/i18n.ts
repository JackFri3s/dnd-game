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
/**
 * Sentences with a part that changes, e.g. "Choose: {}" or "{n} ft": `{}` is any text, `{n}` a
 * number, `{d}` dice ("2d6+3") or a number. In the translation, `{}`, `{n}` and `{d}` take the
 * parts in order, `{1}`, `{2}`… by number
 * (for a different word order). The parts are translated too, when the dictionary knows them.
 */
let patterns: { re: RegExp; to: string }[] = [];
const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
/** Parts of the page that are never translated: the map, people's own writing, names. */
const SKIP = 'svg, textarea, input, script, style, [translate="no"], [contenteditable], .talk-line, .log-text, .handout-text, .message-text';

const SLOTS = new Map([
  ['{}', '(.*?)'],
  ['{n}', '([−+-]?\\d+(?:[.,]\\d+)?)'],
  // Dice or a number: "2d6+3", "1d8 + 1d6", "7".
  ['{d}', '(\\d+(?:d\\d+)?(?:\\s*[+−-]\\s*\\d+(?:d\\d+)?)*)'],
]);

function makePatterns(data: Record<string, string>) {
  const esc = (s: string) => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
  const literal = (k: string) => k.replace(/\{[nd]?\}/g, '').length;
  return Object.entries(data)
    .filter(([k]) => /\{[nd]?\}/.test(k))
    .sort((a, b) => literal(b[0]) - literal(a[0]))
    .map(([k, to]) => ({
      re: new RegExp('^' + k.split(/(\{[nd]?\})/).map((p) => SLOTS.get(p) ?? esc(p)).join('') + '$', 'u'),
      to,
    }));
}

/** A part of a longer text, translated if the dictionary knows it, keeping the spaces around it. */
function part(x: string, depth: number): string {
  const t = x.trim();
  const found = t ? lookup(t, null, depth + 1) : undefined;
  if (found === undefined) return x;
  const at = x.indexOf(t);
  return x.slice(0, at) + found + x.slice(at + t.length);
}

/** The translation of a trimmed piece of text (undefined: none). A context (see `data-i18n`) is tried first. */
function lookup(core: string, ctx: string | null, depth: number): string | undefined {
  if (!dict) return undefined;
  let found = (ctx ? dict.get(`${ctx}|${core}`) : undefined) ?? dict.get(core) ?? dict.get(core.replace(/\s+/g, ' '));
  if (found === undefined) {
    // A label with a symbol before it or a count after it: "▢ Curtain", "All places (4)".
    const m = /^([^\p{L}]*?)(\p{L}[^()]*?)(\s*\(\d*\)?|:)?$/u.exec(core);
    const word = m && m[2] !== core ? dict.get(m[2]) : undefined;
    if (m && word !== undefined) found = m[1] + word + (m[3] ?? '');
  }
  if (found !== undefined || depth > 3) return found;
  // Pieces joined together: "level 1 · 60 ft · concentration".
  // With `all`, only when the dictionary knows every piece (a list of words, not a sentence).
  const joined = (sep: string, all = false) => {
    if (!core.includes(sep)) return undefined;
    const pieces = core.split(sep);
    const done = pieces.map((x) => part(x, depth));
    const changed = done.map((x, k) => x !== pieces[k]);
    return (all ? changed.every(Boolean) : changed.some(Boolean)) ? done.join(sep) : undefined;
  };
  found = joined(' · ');
  if (found !== undefined) return found;
  // A sentence with a changing part.
  for (const p of patterns) {
    const m = p.re.exec(core);
    if (!m) continue;
    const parts = m.slice(1).map((x) => part(x, depth));
    let i = 0;
    const out = p.to.replace(/\{([nd]?|\d)\}/g, (_, k: string) => parts[/\d/.test(k) ? Number(k) - 1 : i++] ?? '');
    if (out !== core) return out;
  }
  // A list of sentences ("A ends; B ends"), or of words ("Fire, Cold").
  return joined('; ') ?? joined(', ', true);
}

/** The translation of a piece of text, keeping the spaces around it (null: none). */
function translate(text: string, ctx: string | null = null): string | null {
  if (!dict) return null;
  const core = text.trim();
  if (!core) return null;
  const found = lookup(core, ctx, 0);
  if (found === undefined || found === core) return null;
  const lead = text.slice(0, text.length - text.trimStart().length);
  const trail = text.slice(text.trimEnd().length);
  return lead + found + trail;
}

/**
 * Text drawn on the map (an SVG, which the page translation leaves alone): "Stairs up",
 * "dying". Returns the text in the chosen language.
 */
export function mapText(text: string): string {
  return translate(text) ?? text;
}

/** Words that mean different things in different places ("Light" armour, the "Light" theme) get a context: `data-i18n="theme"` finds "theme|Light" first. */
const contextOf = (el: Element) => el.closest('[data-i18n]')?.getAttribute('data-i18n') ?? null;

function textNode(n: Text) {
  const parent = n.parentElement;
  if (!parent || parent.closest(SKIP)) return;
  const t = translate(n.nodeValue ?? '', contextOf(parent));
  if (t !== null) n.nodeValue = t;
}

function element(el: Element) {
  if (el.closest('svg, [translate="no"]')) return;
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    if (v) {
      const t = translate(v, contextOf(el));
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
  patterns = makePatterns(data);
  walk(document.body);
  new MutationObserver((changes) => {
    for (const c of changes) {
      if (c.type === 'characterData') textNode(c.target as Text);
      else if (c.type === 'attributes') element(c.target as Element);
      else c.addedNodes.forEach(walk);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}

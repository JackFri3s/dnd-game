import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { Homebrew } from '../../../shared/homebrew.ts';
import { useRules } from '../rules/index.ts';
import { GLOSSARY } from '../rules/glossary.ts';
import { formatRange, useSettings } from '../settings.ts';
import { Icon } from './Icon.tsx';

// The rules help: a searchable list of terms, conditions and spells, with plain
// explanations. Open it anywhere with openRulesHelp(), or a small HelpButton (an info icon).

let openWith: string | null | undefined; // undefined: closed; null: the list; text: one entry or a search
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

/** Opens the rules help (at one term, e.g. "concentration", or a condition such as "poisoned"). */
export function openRulesHelp(term: string | null = null) {
  openWith = term;
  notify();
}

function useOpen() {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => openWith,
  );
}

/** A small info icon that explains a term. */
export function HelpButton({ term, label }: { term: string; label?: string }) {
  return (
    <button type="button" className="help-btn" onClick={() => openRulesHelp(term)} aria-label={`What is ${label ?? term}?`} title={`What is ${label ?? term}?`}>
      <Icon name="info" size={16} />
    </button>
  );
}

interface Entry {
  id: string;
  name: string;
  text: string;
  group: string;
}

/** Shows **bold** parts of rules text in bold, one paragraph per line. */
function RulesText({ text }: { text: string }) {
  return (
    <>
      {text.split('\n').filter(Boolean).map((line, i) => (
        <p key={i}>
          {line.split(/(\*\*[^*]+\*\*)/).map((part, j) => (part.startsWith('**') ? <strong key={j}>{part.slice(2, -2)}</strong> : part))}
        </p>
      ))}
    </>
  );
}

export function RulesHelpHost({ homebrew }: { homebrew?: Homebrew }) {
  const open = useOpen();
  const rules = useRules(homebrew);
  const { unit } = useSettings();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);

  const entries = useMemo<Entry[]>(() => {
    const out: Entry[] = GLOSSARY.map((t) => ({ ...t }));
    for (const c of rules?.conditions ?? []) out.push({ id: c.index, name: c.name, text: c.description, group: 'Conditions' });
    for (const s of rules?.spells ?? []) {
      out.push({
        id: `spell:${s.index}`,
        name: s.name,
        group: 'Spells',
        // The first line in pieces, so each can be translated.
        text: `${s.level === 0 ? 'Cantrip' : `Level ${s.level}`} · ${s.school} · Casting time: ${s.castingTime} · Range: ${formatRange(s.range, unit)} · Duration: ${s.duration}${s.concentration ? ' (concentration)' : ''}\n${s.description}`,
      });
    }
    return out;
  }, [rules, unit]);

  const [group, setGroup] = useState<string | null>(null);
  useEffect(() => {
    if (open === undefined) return;
    if (open?.startsWith('group:')) {
      setGroup(open.slice(6));
      setSelected(null);
      setQuery('');
      return;
    }
    setGroup(null);
    const exact = open && entries.find((e) => e.id === open || e.id === `spell:${open}` || e.name.toLowerCase() === open.toLowerCase());
    setSelected(exact ? exact.id : null);
    setQuery(open && !exact ? open : '');
  }, [open, entries]);

  if (open === undefined) return null;
  const close = () => {
    openWith = undefined;
    notify();
  };
  const entry = selected ? entries.find((e) => e.id === selected) : null;
  const q = query.trim().toLowerCase();
  const matches = q
    ? entries.filter((e) => e.name.toLowerCase().includes(q) || (e.group !== 'Spells' && e.text.toLowerCase().includes(q))).slice(0, 60)
    : entries.filter((e) => (group ? e.group === group : e.group !== 'Spells'));
  const groups = [...new Set(matches.map((e) => e.group))];

  return (
    <div className="overlay rules-help" role="dialog" aria-modal="true" aria-label="Rules help" data-testid="rules-help">
      <div className="overlay-inner stack-sm">
        <div className="selected-head">
          {entry ? (
            <button className="button small" onClick={() => setSelected(null)}>
              <Icon name="chevronLeft" size={18} />
              All rules
            </button>
          ) : (
            <strong className="grow">Rules help</strong>
          )}
          <span className="grow" />
          <button className="icon-btn" onClick={close} aria-label="Close rules help">
            <Icon name="close" size={18} />
          </button>
        </div>
        {entry ? (
          <article className="rules-entry" data-testid="rules-entry">
            <p className="hint">{entry.group}</p>
            {/* Spell names stay as in the rules (as everywhere else). */}
            <h2 translate={entry.group === 'Spells' ? 'no' : undefined}>{entry.name}</h2>
            <RulesText text={entry.text} />
          </article>
        ) : (
          <>
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search: a condition, a spell, an action…" aria-label="Search the rules" autoFocus />
            {groups.map((g) => (
              <section key={g}>
                <h4 className="section-label">{g}</h4>
                <div className="chip-row">
                  {matches
                    .filter((e) => e.group === g)
                    .map((e) => (
                      <button key={e.id} className="chip" onClick={() => setSelected(e.id)} translate={e.group === 'Spells' ? 'no' : undefined}>
                        {e.name}
                      </button>
                    ))}
                </div>
              </section>
            ))}
            {!matches.length && <p className="hint">Nothing found.</p>}
            <p className="hint">Conditions and spells are from the free rules (SRD 5.2.1, CC-BY-4.0); the other explanations are short summaries.</p>
          </>
        )}
      </div>
    </div>
  );
}

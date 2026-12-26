import { useState } from 'react';
import { STATUS_TEXT } from '../../../shared/quests.ts';
import { coinsText } from '../../../shared/treasure.ts';
import type { CharacterItem } from '../../../shared/rules.ts';
import { CharacterSheet } from '../characters/CharacterSheet.tsx';
import { Icon, type IconName } from '../components/Icon.tsx';
import { openRulesHelp, RulesHelpHost } from '../components/RulesHelp.tsx';
import { getLang } from '../i18n.ts';
import type { Kept } from '../kept.ts';
import { useRules } from '../rules/index.ts';

/** "21:40" today, else with the day: "24 December, 21:40". */
function when(at: number) {
  const date = new Date(at);
  const time = date.toLocaleTimeString(getLang(), { hour: '2-digit', minute: '2-digit' });
  return date.toDateString() === new Date().toDateString() ? time : `${date.toLocaleDateString(getLang(), { day: 'numeric', month: 'long' })}, ${time}`;
}

type Part = 'character' | 'bag' | 'quests';

/**
 * A player's phone without a connection: their own character, bag, quests and the rules, as last
 * seen, to read and nothing else. The game keeps trying underneath (GameConnection) and takes
 * this page's place as soon as it is back (`asks`: after a longer time away, the question whether to go back does).
 */
export function Offline({ kept, at, asks }: { kept: Kept; at: number; asks: boolean }) {
  const [part, setPart] = useState<Part | null>(null);
  const rules = useRules(kept.homebrew);
  const { character } = kept;
  const open = kept.quests.filter((q) => q.status === 'active').length;
  return (
    <div className="sheet-form" data-testid="offline">
      <p className="status warn offline-line" role="status" data-testid="offline-line">
        <Icon name="offline" size={20} />
        <span className="grow">No connection: this is from <time translate="no">{when(at)}</time></span>
      </p>
      {part ? (
        <>
          <div className="topline">
            <button className="text-button back-link" onClick={() => setPart(null)} data-testid="offline-back">
              <Icon name="chevronLeft" size={18} />
              Back
            </button>
          </div>
          {part === 'character' ? (
            rules ? <CharacterSheet character={character} rules={rules} editable={false} onSave={nothing} onEdit={nothing} encumbrance={kept.encumbrance} /> : <p className="hint">Loading the rules…</p>
          ) : part === 'bag' ? (
            <Bag kept={kept} />
          ) : (
            <Quests kept={kept} />
          )}
        </>
      ) : (
        <>
          <h1 className="page-title" translate="no">{character.name}</h1>
          <p className="lede">{character.summary.classLine}{kept.campaign && <> · <span translate="no">{kept.campaign}</span></>}</p>
          <hr />
          <nav className="ways">
            <Way icon="sheet" title="Character" text="Abilities, skills, features" onClick={() => setPart('character')} testId="offline-character" />
            <Way icon="bag" title="Bag" text="What you carry" onClick={() => setPart('bag')} testId="offline-bag" />
            <Way icon="scroll" title="Quests and handouts" text={open ? `In progress: ${open}` : 'What you were asked and given'} onClick={() => setPart('quests')} testId="offline-quests" />
            <Way icon="book" title="Rules help" text="Terms, conditions and spells" onClick={() => openRulesHelp()} testId="offline-rules" />
          </nav>
          <p className="hint">
            {asks ? 'You can read, but not play. When the connection is back, you can go back to the game.' : 'You can read, but not play. The game goes on by itself when the connection is back.'}
          </p>
        </>
      )}
      <RulesHelpHost homebrew={kept.homebrew} />
    </div>
  );
}

const nothing = async () => {};

function Way({ icon, title, text, onClick, testId }: { icon: IconName; title: string; text: string; onClick: () => void; testId: string }) {
  return (
    <button className="card choice way" onClick={onClick} data-testid={testId}>
      <span className="icon-ring" aria-hidden="true">
        <Icon name={icon} size={22} />
      </span>
      <span className="grow">
        <strong>{title}</strong>
        <span className="way-text">{text}</span>
      </span>
      <Icon name="chevronRight" size={18} />
    </button>
  );
}

function Items({ items, none }: { items: CharacterItem[]; none: string }) {
  return (
    <ul className="list compact">
      {items.length === 0 && <li className="hint">{none}</li>}
      {items.map((it, i) => (
        <li key={i}>
          <span className="grow">
            {it.qty > 1 ? `${it.qty} × ` : ''}
            {it.name}
            {it.equipped ? <span className="hint"> · worn</span> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Bag({ kept: { character, party } }: { kept: Kept }) {
  return (
    <>
      <h1 className="page-title">Bag and party loot</h1>
      <div className="kv">
        <span>Coins</span>
        <strong>{coinsText(character.gold)}</strong>
      </div>
      <Items items={character.items} none="Nothing in the bag." />
      <h4 className="section-label">The party's loot</h4>
      <div className="kv">
        <span>Gold pot</span>
        <strong>{coinsText(party.gold)}</strong>
      </div>
      <Items items={party.items} none="Nothing yet." />
    </>
  );
}

function Quests({ kept: { quests, handouts } }: { kept: Kept }) {
  return (
    <>
      <h1 className="page-title">Quests and handouts</h1>
      {!quests.length && <p className="hint">No quests yet.</p>}
      {quests.map((q) => (
        <div key={q.id} className={`card stack-sm quest ${q.status}`}>
          <div className="row">
            <strong className="grow">{q.title}</strong>
            <span className="hint">{STATUS_TEXT[q.status]}</span>
          </div>
          <span className="hint">{`From ${q.giver}${q.reward ? ` · reward: ${q.reward}` : ''}`}</span>
          <p>{q.text}</p>
          {q.steps.length > 0 && (
            <ul className="list compact">
              {q.steps.map((s, i) => (
                <li key={i}>
                  <span className={`grow ${s.done ? 'done' : ''}`}>{s.text}</span>
                  {s.done && <Icon name="check" size={18} />}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
      {handouts.length > 0 && <h4 className="section-label">Handouts</h4>}
      {handouts.map((h) => (
        <div key={h.id} className="card stack-sm">
          <strong>{h.title}</strong>
          {h.text && <p className="handout-text">{h.text}</p>}
          {h.picture && <p className="hint">The picture needs a connection.</p>}
        </div>
      ))}
    </>
  );
}

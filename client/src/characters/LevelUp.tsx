import { useState } from 'react';
import {
  ABILITIES,
  ABILITY_NAMES,
  classChoiceLevels,
  classLevels,
  multiclassBlock,
  allFeats,
  mod,
  withSummary,
  type Ability,
  type Character,
  type RulesData,
} from '../../../shared/rules.ts';
import type { DiceRoll } from '../../../shared/protocol.ts';
import { multiclassMissing, multiclassNeeds, setMulticlassPick } from '../../../shared/creation.ts';
import { RuleChoices } from './RuleChoices.tsx';
import { openChoiceItems } from './choices.ts';
import { MissingList, type Missing } from './MissingList.tsx';
import { Icon } from '../components/Icon.tsx';

/**
 * Levelling up, step by step: hit points (roll or average), new features,
 * subclass, ability score improvement or feat, new spells and any new choices.
 */
export function LevelUp({
  character: c,
  rules,
  rollDice,
  onSave,
  onCancel,
}: {
  character: Character;
  rules: RulesData;
  rollDice: (label: string, groups: { count: number; sides: number }[], modifier?: number) => Promise<DiceRoll>;
  onSave: (c: Character) => Promise<unknown>;
  onCancel: () => void;
}) {
  // Which class gets the new level (multiclassing: a class you have, or a new one).
  const current = classLevels(c);
  const [target, setTarget] = useState(c.classIndex);
  const mine = current.find((x) => x.classIndex === target);
  const cls = rules.classes.find((x) => x.index === target);
  const level = c.level + 1;
  const classLevel = (mine?.level ?? 0) + 1;
  const levels = classChoiceLevels(cls);
  const oldRow = cls?.levels.find((l) => l.level === classLevel - 1);
  const row = cls?.levels.find((l) => l.level === classLevel);
  const conMod = mod(c.abilities.con);
  const hitDie = cls?.hitDie ?? 8;
  const dwarf = c.speciesIndex === 'dwarf' ? 1 : 0;

  const [hpRoll, setHpRoll] = useState<number | null>(null);
  const [hpMode, setHpMode] = useState<'average' | 'roll'>('average');
  const [subclass, setSubclass] = useState(mine?.subclassIndex ?? '');
  const [improve, setImprove] = useState<'asi' | 'feat'>('asi');
  const [asi, setAsi] = useState<Partial<Record<Ability, number>>>({});
  const [feat, setFeat] = useState('');
  const [boonAbility, setBoonAbility] = useState<Ability | ''>('');
  const [cantrips, setCantrips] = useState<string[]>([]);
  const [spells, setSpells] = useState<string[]>([]);
  // Wizards made before spellbooks were kept: their prepared spells start the book.
  const [choices, setChoices] = useState(() => {
    const ch = c.choices ?? {};
    if (!current.some((x) => x.classIndex === 'wizard') || ch.spellbook?.length) return ch;
    const wizardSpells = c.spells.filter((s) => rules.spells.find((r) => r.index === s)?.classes.includes('wizard'));
    return wizardSpells.length ? { ...ch, spellbook: wizardSpells } : ch;
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!cls || c.level >= 20) {
    return (
      <div className="stack">
        <p>{c.level >= 20 ? 'This character is already level 20.' : 'Choose a class first (Edit).'}</p>
        <button className="button" onClick={onCancel}>Back</button>
      </div>
    );
  }

  const average = Math.floor(hitDie / 2) + 1;
  // Draconic Resilience: +3 hit points at Sorcerer 3, +1 for each Sorcerer level after.
  const draconic = target === 'sorcerer' && (subclass || mine?.subclassIndex) === 'draconic-sorcery' ? (classLevel === 3 ? 3 : classLevel > 3 ? 1 : 0) : 0;
  const hpGain = Math.max(1, (hpMode === 'roll' && hpRoll !== null ? hpRoll : average) + conMod) + dwarf + draconic;
  const isAsi = levels.asi.includes(classLevel);
  const isBoon = levels.epicBoon.includes(classLevel);
  const isSubclass = levels.subclass.includes(classLevel) && !mine?.subclassIndex;
  const asiTotal = Object.values(asi).reduce((a, b) => a + (b ?? 0), 0);
  const feats = allFeats(c);
  const featOptions = rules.feats.filter(
    (f) => (isBoon ? f.type === 'epic-boon' : f.type === 'general' && f.index !== 'ability-score-improvement') && (f.minLevel ?? 1) <= level && !feats.includes(f.index),
  );
  const newCantrips = Math.max(0, (row?.cantrips ?? 0) - (oldRow?.cantrips ?? 0));
  const newSpells = Math.max(0, (row?.prepared ?? 0) - (oldRow?.prepared ?? 0));
  const maxSpellLevel = (row?.slots ?? []).reduce((m, n, i) => (n > 0 ? i + 1 : m), 0);
  const classSpells = rules.spells.filter((s) => s.classes.includes(cls.index));
  const newFeatures = rules.features.filter(
    (f) => f.class === cls.index && f.level === classLevel && !/subclass$|ability-score-improvement$|epic-boon$/.test(f.index) && (!f.subclass || f.subclass === (subclass || mine?.subclassIndex)),
  );

  // The character after levelling, so new rule choices (e.g. expertise) can be shown.
  const abilities = { ...c.abilities };
  if (isAsi && improve === 'asi') for (const a of ABILITIES) abilities[a] = Math.min(20, abilities[a] + (asi[a] ?? 0));
  if (isBoon && boonAbility) abilities[boonAbility] = Math.min(30, abilities[boonAbility] + 1);
  const levelUpRecord = {
    level,
    hp: hpGain,
    ...(isAsi && improve === 'asi' ? { asi } : {}),
    ...(((isAsi && improve === 'feat') || isBoon) && feat ? { feat } : {}),
  };
  const first = target === c.classIndex;
  const multiclass = first
    ? c.multiclass
    : mine
      ? (c.multiclass ?? []).map((x) => (x.classIndex === target ? { ...x, level: classLevel, subclassIndex: subclass || x.subclassIndex } : x))
      : [...(c.multiclass ?? []), { classIndex: target, subclassIndex: subclass || null, level: 1 }];
  // Skill and tool picks only for the classes the character will really have (not one looked at and left).
  const takenLater = new Set((multiclass ?? []).map((x) => x.classIndex));
  const next: Character = {
    ...c,
    level,
    abilities,
    ...(multiclass?.length ? { multiclass } : {}),
    subclassIndex: first ? subclass || c.subclassIndex : c.subclassIndex,
    hp: { ...c.hp, max: c.hp.max + hpGain, current: c.hp.current + hpGain },
    cantrips: [...c.cantrips, ...cantrips],
    spells: [...c.spells, ...spells],
    choices: {
      ...choices,
      ...(choices.multiclassPicks ? { multiclassPicks: choices.multiclassPicks.filter((p) => takenLater.has(p.classIndex)) } : {}),
      levelUps: [...(choices.levelUps ?? []), levelUpRecord],
    },
  };
  // A new class's skill and tool (Bard, Ranger, Rogue).
  const newClassNeed = !mine ? multiclassNeeds(next, rules).find((n) => n.classIndex === target) : undefined;
  const pick = (next.choices.multiclassPicks ?? []).find((p) => p.classIndex === target);
  const skillName = (i: string) => rules.skills.find((s) => s.index === i)?.name ?? i;
  // (the level-up record stays out of the stored choices: it's added from the form each time)
  const choosePick = (patch: { skill?: string; tool?: string }) => setChoices({ ...setMulticlassPick(next, target, patch), levelUps: choices.levelUps });
  const classText = (list: { classIndex: string; level: number }[]) => list.map((x) => `${rules.classes.find((k) => k.index === x.classIndex)?.name ?? x.classIndex} ${x.level}`).join(' / ');

  // What's still missing, said next to the greyed-out Confirm button.
  const cantripsWanted = Math.min(newCantrips, classSpells.filter((s) => s.level === 0).length);
  const missing: Missing[] = [
    ...(hpMode === 'roll' && hpRoll === null ? [{ text: 'Roll for hit points, or take the average' }] : []),
    ...(isSubclass && !subclass ? [{ text: 'Choose your subclass' }] : []),
    ...(isAsi && improve === 'asi' && asiTotal !== 2 ? [{ text: 'Ability points still to add:', count: 2 - asiTotal }] : []),
    ...(isAsi && improve === 'feat' && !feat ? [{ text: 'Choose a feat' }] : []),
    ...(isBoon && !feat ? [{ text: 'Choose an Epic Boon' }] : []),
    ...(isBoon && !boonAbility ? [{ text: 'Choose the ability that gets +1' }] : []),
    ...(cantrips.length < cantripsWanted ? [{ text: 'Cantrips still to choose:', count: cantripsWanted - cantrips.length }] : []),
    ...(spells.length < newSpells ? [{ text: 'Spells still to choose:', count: newSpells - spells.length }] : []),
    ...multiclassMissing(next, rules).map((m) => ({ text: m.kind === 'skill' ? 'Choose a skill for your new class' : 'Choose a musical instrument for your new class' })),
    ...openChoiceItems(next, rules, 'Choose under “Other choices”: '),
  ];
  const ready = missing.length === 0;

  async function rollHp() {
    try {
      const r = await rollDice(`${c.name}: hit points for level ${level}`, [{ count: 1, sides: hitDie }]);
      setHpRoll(r.groups[0].total);
      setHpMode('roll');
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await onSave(withSummary(next, rules));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const spellPicker = (title: string, list: typeof classSpells, chosen: string[], max: number, setChosen: (v: string[]) => void) => (
    <fieldset>
      <legend>
        {title} ({chosen.length}/{max})
      </legend>
      <div className="pill-grid">
        {list
          .filter((s) => !c.cantrips.includes(s.index) && !c.spells.includes(s.index))
          .map((s) => {
            const on = chosen.includes(s.index);
            return (
              <button key={s.index} className={`pill ${on ? 'prof on' : ''}`} disabled={!on && chosen.length >= max} onClick={() => setChosen(on ? chosen.filter((x) => x !== s.index) : [...chosen, s.index])}>
                <span translate="no">{s.name}</span>
                {s.level > 0 && <span className="hint"> L{s.level}</span>}
              </button>
            );
          })}
      </div>
    </fieldset>
  );

  return (
    <div className="stack-sm" data-testid="level-up">
      <header className="builder-head">
        <button className="text-button" onClick={onCancel}><Icon name="chevronLeft" size={18} />Cancel</button>
      </header>
      <h2>{`${c.name}: level ${c.level} to ${level}`}</h2>
      {/* Every class with its level, before and after (not just the first class). */}
      <p className="hint" data-testid="level-classes">
        {classText(current)}, now <strong>{classText(classLevels(next))}</strong>
      </p>

      <fieldset>
        <legend>Which class?</legend>
        <select
          value={target}
          onChange={(e) => {
            setTarget(e.target.value);
            setSubclass(current.find((x) => x.classIndex === e.target.value)?.subclassIndex ?? '');
            setCantrips([]);
            setSpells([]);
            setHpRoll(null);
          }}
          aria-label="Class for this level"
          data-testid="level-class"
        >
          {current.map((x) => (
            <option key={x.classIndex} value={x.classIndex}>
              {`${rules.classes.find((k) => k.index === x.classIndex)?.name ?? x.classIndex} (level ${x.level} to ${x.level + 1})`}
            </option>
          ))}
          {rules.classes
            .filter((k) => !current.some((x) => x.classIndex === k.index))
            .map((k) => {
              const why = multiclassBlock(c, rules, k.index);
              return (
                <option key={k.index} value={k.index} disabled={!!why} title={why ?? ''}>
                  {`New: ${k.name}${why ? ` · ${why}` : ''}`}
                </option>
              );
            })}
        </select>
        {!mine && <p className="hint">Multiclassing: you get the new class’s level 1 features, its hit die, and some of its training (not its saving throws).</p>}
      </fieldset>

      {newClassNeed && (newClassNeed.skillOptions || newClassNeed.toolOptions || newClassNeed.tool) && (
        <fieldset data-testid="multiclass-training">
          <legend>Training from your new class</legend>
          {newClassNeed.tool && <p className="hint">{`You can use ${newClassNeed.tool}.`}</p>}
          {newClassNeed.skillOptions && (
            <>
              <p className="hint">Choose one skill:</p>
              <div className="pill-grid">
                {newClassNeed.skillOptions.map((s) => (
                  <button key={s} className={`pill ${pick?.skill === s ? 'prof on' : ''}`} aria-pressed={pick?.skill === s} onClick={() => choosePick({ skill: s })}>
                    {skillName(s)}
                  </button>
                ))}
              </div>
            </>
          )}
          {newClassNeed.toolOptions && (
            <label>
              A musical instrument you can play
              <select value={pick?.tool ?? ''} onChange={(e) => choosePick({ tool: e.target.value || undefined })}>
                <option value="">Choose…</option>
                {newClassNeed.toolOptions.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </label>
          )}
        </fieldset>
      )}

      <fieldset>
        <legend>Hit points</legend>
        <div className="segmented">
          <button className={hpMode === 'average' ? 'on' : ''} onClick={() => setHpMode('average')}>
            {`Take the average (${average})`}
          </button>
          <button className={hpMode === 'roll' ? 'on' : ''} onClick={rollHp} data-testid="roll-hp">
            {hpRoll !== null ? `Rolled ${hpRoll} (roll again)` : `Roll 1d${hitDie}`}
          </button>
        </div>
        <p>
          You gain <strong data-testid="hp-gain">{hpGain}</strong>
          {` hit points (${hpMode === 'roll' && hpRoll !== null ? `rolled ${hpRoll}` : `average ${average}`} ${conMod >= 0 ? '+' : '−'} ${Math.abs(conMod)} Constitution${dwarf ? ' + 1 Dwarven Toughness' : ''}${draconic ? ` + ${draconic} Draconic Resilience` : ''}): ${c.hp.max} to ${c.hp.max + hpGain}.`}
        </p>
      </fieldset>

      {isSubclass && (
        <fieldset>
          <legend>Choose your subclass</legend>
          <div className="choice-list">
            {cls.subclasses.map((s) => (
              <button key={s.index} className={`choice ${subclass === s.index ? 'on' : ''}`} onClick={() => setSubclass(s.index)}>
                <strong>{s.name}</strong>
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {newFeatures.length > 0 && (
        <fieldset>
          <legend>New features</legend>
          {newFeatures.map((f) => (
            <p key={f.index}>
              <strong>{f.name}</strong> <span className="hint">— {f.description.split(/(?<=\.)\s/)[0]}</span>
            </p>
          ))}
        </fieldset>
      )}

      {isAsi && (
        <fieldset>
          <legend>Ability Score Improvement</legend>
          <div className="segmented">
            <button className={improve === 'asi' ? 'on' : ''} onClick={() => setImprove('asi')}>+2 to abilities</button>
            <button className={improve === 'feat' ? 'on' : ''} onClick={() => setImprove('feat')}>A feat instead</button>
          </div>
          {improve === 'asi' ? (
            <>
              <p className="hint">{`Add 2 points: +2 to one ability or +1 to two (${asiTotal}/2). Maximum 20.`}</p>
              <div className="ability-table">
                {ABILITIES.map((a) => (
                  <div key={a} className="ability-line">
                    <span className="grow">{ABILITY_NAMES[a]}</span>
                    <span className="stepper">
                      <button className="button small" disabled={!asi[a]} onClick={() => setAsi({ ...asi, [a]: (asi[a] ?? 0) - 1 })} aria-label={`Lower ${ABILITY_NAMES[a]}`}>−</button>
                      <span>{asi[a] ? `+${asi[a]}` : ''}</span>
                      <button
                        className="button small"
                        disabled={asiTotal >= 2 || c.abilities[a] + (asi[a] ?? 0) >= 20}
                        onClick={() => setAsi({ ...asi, [a]: (asi[a] ?? 0) + 1 })}
                        aria-label={`Raise ${ABILITY_NAMES[a]}`}
                      >
                        +
                      </button>
                    </span>
                    <strong className="final">{abilities[a]}</strong>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="choice-list">
              {featOptions.map((f) => (
                <button key={f.index} className={`choice ${feat === f.index ? 'on' : ''}`} onClick={() => setFeat(f.index)}>
                  <strong>{f.name}</strong>
                  <span className="hint">{f.description.replace(/\*\*/g, '').slice(0, 180)}</span>
                </button>
              ))}
            </div>
          )}
        </fieldset>
      )}

      {isBoon && (
        <fieldset>
          <legend>Epic Boon</legend>
          <label>
            +1 to (maximum 30)
            <select value={boonAbility} onChange={(e) => setBoonAbility(e.target.value as Ability)}>
              <option value="">Choose…</option>
              {ABILITIES.map((a) => (
                <option key={a} value={a}>{ABILITY_NAMES[a]}</option>
              ))}
            </select>
          </label>
          <div className="choice-list">
            {featOptions.map((f) => (
              <button key={f.index} className={`choice ${feat === f.index ? 'on' : ''}`} onClick={() => setFeat(f.index)}>
                <strong>{f.name}</strong>
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {newCantrips > 0 && spellPicker('New cantrips', classSpells.filter((s) => s.level === 0), cantrips, newCantrips, setCantrips)}
      {newSpells > 0 &&
        spellPicker(
          target === 'wizard' ? `New prepared spells from your spellbook (up to level ${maxSpellLevel})` : `New prepared spells (up to level ${maxSpellLevel})`,
          classSpells.filter((s) => s.level >= 1 && s.level <= maxSpellLevel && (target !== 'wizard' || (next.choices.spellbook ?? []).includes(s.index))),
          spells,
          newSpells,
          setSpells,
        )}
      {newSpells > 0 && target === 'wizard' && <p className="hint">Add two spells to your spellbook below (Other choices) to prepare them.</p>}
      {row?.slots && row.slots.some((n, i) => n !== (oldRow?.slots?.[i] ?? 0)) && (
        <p className="hint">
          {`Spell slots now: ${row.slots.map((n, i) => (n ? `level ${i + 1}: ${n}` : '')).filter(Boolean).join(' · ')}.`}
        </p>
      )}

      <fieldset>
        <legend>Other choices</legend>
        <RuleChoices character={next} rules={rules} onChange={(ch) => setChoices({ ...ch, levelUps: choices.levelUps })} />
      </fieldset>

      {error && <p className="error">{error}</p>}
      {!ready && <MissingList items={missing} testId="level-up-missing" />}
      <button className="button primary block" disabled={!ready || busy} onClick={confirm} data-testid="confirm-level-up">
        {busy ? 'Saving…' : `Become level ${level}`}
      </button>
    </div>
  );
}

import { useState } from 'react';
import {
  ABILITIES,
  ABILITY_NAMES,
  classLevels,
  derive,
  emptyCharacter,
  bonusHp,
  mod,
  signed,
  withSummary,
  type Ability,
  type Character,
  type RulesData,
} from '../../../shared/rules.ts';
import { averageHpFor, backgroundBonusValid, bonusText, maxHpFor, multiclassNeeds, setMulticlassPick, swapAbilityBonus, switchBackground, type AbilityBonus } from '../../../shared/creation.ts';
import { randomName } from '../rules/index.ts';
import { RuleChoices } from './RuleChoices.tsx';
import { Icon } from '../components/Icon.tsx';

interface Props {
  rules: RulesData;
  initial?: Character;
  onSave: (c: Character) => Promise<unknown>;
  onCancel: () => void;
  onDelete?: () => void;
}

/**
 * Enter an existing character (e.g. from a paper sheet), or edit any character.
 * The app works out the numbers and warns about anything that doesn't add up,
 * but never blocks: the table's word goes.
 */
export function CharacterEditor({ rules, initial, onSave, onCancel, onDelete }: Props) {
  const [c, setC] = useState<Character>(() =>
    initial ? { ...emptyCharacter(), ...initial, choices: initial.choices ?? {}, customFeatures: initial.customFeatures ?? [], autoUsed: initial.autoUsed ?? {} } : { ...emptyCharacter(), createdWith: 'manual', abilityMethod: 'manual' },
  );
  const [newFeature, setNewFeature] = useState({ name: '', description: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [itemQuery, setItemQuery] = useState('');
  const [spellQuery, setSpellQuery] = useState('');
  const set = (patch: Partial<Character>) => setC((prev) => ({ ...prev, ...patch }));
  // The background's +2/+1 (or +1/+1/+1). A character copied from paper usually has it in its
  // scores already; a new one gets it added here.
  const [bonusMode, setBonusMode] = useState<'included' | '2-1' | '1-1-1'>(() => {
    const b = initial?.choices?.backgroundBonus;
    if (b) return Object.keys(b).length === 3 ? '1-1-1' : '2-1';
    return initial ? 'included' : '2-1';
  });
  const recorded = c.choices?.backgroundBonus;
  const [plus2, setPlus2] = useState<Ability | ''>(() => (ABILITIES.find((a) => recorded?.[a] === 2) ?? ''));
  const [plus1, setPlus1] = useState<Ability | ''>(() => (ABILITIES.find((a) => recorded?.[a] === 1) ?? ''));
  /** Puts a background bonus on the scores (taking off the one before), or forgets it when the scores already include it. */
  const applyBonus = (bonus: AbilityBonus | undefined, keepScores = false) =>
    setC((prev) => {
      const choices = { ...(prev.choices ?? {}) };
      const abilities = keepScores ? prev.abilities : swapAbilityBonus(prev.abilities, choices.backgroundBonus, bonus);
      if (bonus) choices.backgroundBonus = bonus;
      else delete choices.backgroundBonus;
      return { ...prev, abilities, choices };
    });

  const cls = rules.classes.find((x) => x.index === c.classIndex);
  const species = rules.species.find((x) => x.index === c.speciesIndex);
  const background = rules.backgrounds.find((b) => b.index === c.backgroundIndex);
  const skillName = (i: string) => rules.skills.find((s) => s.index === i)?.name ?? i;
  const d = c.classIndex ? derive(c, rules) : null;
  const conMod = mod(c.abilities.con);

  // ---- warnings: things that probably aren't right (but are allowed) ----
  const warnings: string[] = [];
  if (cls) {
    const most = maxHpFor(c, rules, conMod) + bonusHp(c);
    if (c.hp.max > most) warnings.push(`${c.hp.max} hit points is more than a level ${c.level} ${cls.name} can have (at most ${most}).`);
    const expectedSkills = cls.skillChoice.choose + (rules.backgrounds.find((b) => b.index === c.backgroundIndex)?.skills.length ?? 2);
    if (c.skills.length > expectedSkills + 2) warnings.push(`${c.skills.length} skill proficiencies is more than usual (about ${expectedSkills}).`);
    const row = cls.levels.find((l) => l.level === c.level);
    if (row?.cantrips !== undefined && c.cantrips.length > row.cantrips) warnings.push(`A level ${c.level} ${cls.name} usually knows ${row.cantrips} cantrips, not ${c.cantrips.length}.`);
    if (row?.prepared !== undefined && c.spells.length > row.prepared) warnings.push(`A level ${c.level} ${cls.name} usually prepares ${row.prepared} spells, not ${c.spells.length}.`);
    if (!cls.spellcasting && c.spells.length + c.cantrips.length > 0) warnings.push(`${cls.name}s don't cast spells (unless a feat or species gives them some).`);
  }
  for (const a of ABILITIES) if (c.abilities[a] > 20) warnings.push(`${ABILITY_NAMES[a]} ${c.abilities[a]} is above the normal maximum of 20.`);
  if (background && bonusMode !== 'included' && !recorded) warnings.push(`Choose where the ${background.name} background's ability increase goes (or say it's already in your scores).`);
  const multiNeeds = multiclassNeeds(c, rules);

  async function save() {
    if (!c.name.trim()) return setError('Give your character a name.');
    if (!c.classIndex || !c.speciesIndex) return setError('Choose a class and a species.');
    setBusy(true);
    setError(null);
    try {
      await onSave(withSummary({ ...c, name: c.name.trim(), hp: { ...c.hp, current: Math.min(c.hp.current, c.hp.max) } }, rules));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const num = (v: string, min: number, max: number) => Math.min(max, Math.max(min, parseInt(v, 10) || 0));
  const itemMatches = itemQuery.length >= 2 ? rules.items.filter((i) => i.name.toLowerCase().includes(itemQuery.toLowerCase())).slice(0, 6) : [];
  const spellMatches =
    spellQuery.length >= 2
      ? rules.spells.filter((s) => s.name.toLowerCase().includes(spellQuery.toLowerCase()) && !c.spells.includes(s.index) && !c.cantrips.includes(s.index)).slice(0, 6)
      : [];

  return (
    <div className="editor" data-testid="editor">
      <header className="builder-head">
        <button className="text-button" onClick={onCancel}><Icon name="chevronLeft" size={18} />Cancel</button>
        <span className="hint">{initial ? 'Edit character' : 'Enter an existing character'}</span>
      </header>

      <label>
        Name
        <div className="inline-form">
          <input value={c.name} onChange={(e) => set({ name: e.target.value })} maxLength={40} aria-label="Name" />
          <button type="button" className="button" onClick={() => set({ name: randomName() })}>Random</button>
        </div>
      </label>

      <div className="grid-2">
        <label>
          Class
          <select value={c.classIndex} onChange={(e) => set({ classIndex: e.target.value, subclassIndex: null })} aria-label="Class">
            <option value="">Choose…</option>
            {rules.classes.map((x) => (
              <option key={x.index} value={x.index}>{x.name}</option>
            ))}
          </select>
        </label>
        <label>
          Level
          <input type="number" min={1} max={20} value={c.level} onChange={(e) => set({ level: num(e.target.value, 1, 20) })} aria-label="Level" />
        </label>
        <label>
          Species
          <select value={c.speciesIndex} onChange={(e) => set({ speciesIndex: e.target.value, subspeciesIndex: null })} aria-label="Species">
            <option value="">Choose…</option>
            {rules.species.map((x) => (
              <option key={x.index} value={x.index}>{x.name}</option>
            ))}
          </select>
        </label>
        {species && species.subspecies.length > 0 ? (
          <label>
            {species.subspecies[0].name.split(':')[0]}
            <select value={c.subspeciesIndex ?? ''} onChange={(e) => set({ subspeciesIndex: e.target.value || null })}>
              <option value="">–</option>
              {species.subspecies.map((x) => (
                <option key={x.index} value={x.index}>{x.name.replace(/^.*?: /, '')}</option>
              ))}
            </select>
          </label>
        ) : (
          <span />
        )}
        <label>
          Background
          <select value={c.backgroundIndex} onChange={(e) => { setC((prev) => switchBackground(prev, rules, e.target.value)); setPlus2(''); setPlus1(''); }} aria-label="Background">
            <option value="">Other / not listed</option>
            {rules.backgrounds.map((x) => (
              <option key={x.index} value={x.index}>{x.name}</option>
            ))}
          </select>
        </label>
        {cls && cls.subclasses.length > 0 && c.level >= 3 ? (
          <label>
            Subclass
            <select value={c.subclassIndex ?? ''} onChange={(e) => set({ subclassIndex: e.target.value || null })}>
              <option value="">Other / not listed</option>
              {cls.subclasses.map((x) => (
                <option key={x.index} value={x.index}>{x.name}</option>
              ))}
            </select>
          </label>
        ) : (
          <span />
        )}
      </div>

      {/* ---------- multiclassing: other classes and their levels (Level above is the total) ---------- */}
      <div className="stack-sm multiclass" data-testid="multiclass">
        {(c.multiclass ?? []).map((m, i) => {
          const k = rules.classes.find((x) => x.index === m.classIndex);
          const change = (patch: Partial<typeof m>) => set({ multiclass: (c.multiclass ?? []).map((x, j) => (j === i ? { ...x, ...patch } : x)) });
          return (
            <div key={i} className="row">
              <select value={m.classIndex} onChange={(e) => change({ classIndex: e.target.value, subclassIndex: null })} aria-label={`Other class ${i + 1}`}>
                {rules.classes.filter((x) => x.index !== c.classIndex).map((x) => (
                  <option key={x.index} value={x.index}>{x.name}</option>
                ))}
              </select>
              <input className="qty" type="number" min={1} max={19} value={m.level} onChange={(e) => change({ level: num(e.target.value, 1, 19) })} aria-label={`Levels in ${k?.name ?? 'other class'}`} />
              {k && k.subclasses.length > 0 && m.level >= 3 && (
                <select value={m.subclassIndex ?? ''} onChange={(e) => change({ subclassIndex: e.target.value || null })} aria-label={`${k.name} subclass`}>
                  <option value="">Subclass…</option>
                  {k.subclasses.map((x) => (
                    <option key={x.index} value={x.index}>{x.name}</option>
                  ))}
                </select>
              )}
              <button className="text-button" onClick={() => set({ multiclass: (c.multiclass ?? []).filter((_, j) => j !== i) })}>Remove</button>
              <MulticlassPicks c={c} rules={rules} classIndex={m.classIndex} needs={multiNeeds} skillName={skillName} onChange={(choices) => set({ choices })} />
            </div>
          );
        })}
        <button
          className="text-button"
          disabled={!c.classIndex || c.level < 2}
          onClick={() => set({ multiclass: [...(c.multiclass ?? []), { classIndex: rules.classes.find((x) => x.index !== c.classIndex && !(c.multiclass ?? []).some((m) => m.classIndex === x.index))?.index ?? 'fighter', subclassIndex: null, level: 1 }] })}
          data-testid="add-class"
        >
          + Another class (multiclass)
        </button>
        {(c.multiclass ?? []).length > 0 && (
          <p className="hint">
            Level {c.level} in all: {classLevels(c).map((x) => `${rules.classes.find((k) => k.index === x.classIndex)?.name ?? 'first class'} ${x.level}`).join(' / ')}.
          </p>
        )}
      </div>

      <h3>Ability scores</h3>
      <div className="grid-3">
        {ABILITIES.map((a) => (
          <label key={a}>
            {ABILITY_NAMES[a]} <span className="hint">{signed(mod(c.abilities[a]))}</span>
            <input type="number" min={1} max={30} value={c.abilities[a]} onChange={(e) => set({ abilities: { ...c.abilities, [a]: num(e.target.value, 1, 30) } })} aria-label={ABILITY_NAMES[a]} />
          </label>
        ))}
      </div>

      {background && (
        <fieldset data-testid="background-bonus">
          <legend>Background bonus ({background.name})</legend>
          <div className="segmented">
            <button className={bonusMode === '2-1' ? 'on' : ''} onClick={() => { setBonusMode('2-1'); if (recorded && Object.keys(recorded).length === 3) applyBonus(undefined); }}>+2 and +1</button>
            <button className={bonusMode === '1-1-1' ? 'on' : ''} onClick={() => { setBonusMode('1-1-1'); applyBonus(Object.fromEntries(background.abilities.map((a) => [a, 1]))); }}>+1 to all three</button>
            <button className={bonusMode === 'included' ? 'on' : ''} onClick={() => { setBonusMode('included'); applyBonus(undefined, true); }}>Already in my scores</button>
          </div>
          {bonusMode === '2-1' && (
            <div className="row">
              <label className="grow">
                +2 to
                <select
                  value={plus2}
                  onChange={(e) => {
                    const a = e.target.value as Ability | '';
                    setPlus2(a);
                    const other = plus1 === a ? '' : plus1;
                    if (other !== plus1) setPlus1('');
                    const bonus = a && other ? { [a]: 2, [other]: 1 } : undefined;
                    applyBonus(bonus && backgroundBonusValid(bonus, background) ? bonus : undefined);
                  }}
                  aria-label="Plus 2"
                >
                  <option value="">Choose…</option>
                  {background.abilities.map((a) => (
                    <option key={a} value={a}>{ABILITY_NAMES[a]}</option>
                  ))}
                </select>
              </label>
              <label className="grow">
                +1 to
                <select
                  value={plus1}
                  onChange={(e) => {
                    const a = e.target.value as Ability | '';
                    setPlus1(a);
                    const bonus = a && plus2 ? { [plus2]: 2, [a]: 1 } : undefined;
                    applyBonus(bonus && backgroundBonusValid(bonus, background) ? bonus : undefined);
                  }}
                  aria-label="Plus 1"
                >
                  <option value="">Choose…</option>
                  {background.abilities.filter((a) => a !== plus2).map((a) => (
                    <option key={a} value={a}>{ABILITY_NAMES[a]}</option>
                  ))}
                </select>
              </label>
            </div>
          )}
          <p className="hint">
            {recorded ? <>Added to your scores: {bonusText(recorded)}.</> : bonusMode === 'included' ? 'Your scores above already include it.' : 'Choose, and it is added to your scores.'}
          </p>
        </fieldset>
      )}

      <h3>Hit points and defence</h3>
      <div className="grid-3">
        <label>
          Max HP
          <input type="number" min={1} value={c.hp.max} onChange={(e) => set({ hp: { ...c.hp, max: num(e.target.value, 1, 999), current: num(e.target.value, 1, 999) } })} aria-label="Max HP" />
        </label>
        <label>
          Armour class <span className="hint">({d ? 'calculated ' + (c.overrides.ac === undefined ? d.ac : '–') : ''})</span>
          <input
            type="number"
            placeholder="auto"
            value={c.overrides.ac ?? ''}
            onChange={(e) => set({ overrides: { ...c.overrides, ac: e.target.value === '' ? undefined : num(e.target.value, 0, 40) } })}
            aria-label="Armour class"
          />
        </label>
        <label>
          Speed (ft)
          <input
            type="number"
            placeholder={String(species?.speed ?? 30)}
            value={c.overrides.speed ?? ''}
            onChange={(e) => set({ overrides: { ...c.overrides, speed: e.target.value === '' ? undefined : num(e.target.value, 0, 300) } })}
            aria-label="Speed"
          />
        </label>
      </div>
      {cls && (
        <p className="hint">
          Average at level {c.level}: {averageHpFor(c, rules, conMod) + bonusHp(c)} HP.{' '}
          <button className="text-button" onClick={() => { const hp = averageHpFor(c, rules, conMod) + bonusHp(c); set({ hp: { ...c.hp, max: hp, current: hp } }); }}>
            Use average
          </button>
        </p>
      )}

      <h3>Skill proficiencies</h3>
      {background && (
        <p className="hint" data-testid="background-gives">
          From your background: {background.skills.map(skillName).join(', ')}
          {background.tools.length ? `; tool: ${background.tools.join(', ')}` : ''}; feat: {background.feat.name}.
        </p>
      )}
      <div className="pill-grid">
        {rules.skills.map((s) => {
          const on = c.skills.includes(s.index);
          return (
            <button key={s.index} className={`pill ${on ? 'prof on' : ''}`} onClick={() => set({ skills: on ? c.skills.filter((x) => x !== s.index) : [...c.skills, s.index] })}>
              {s.name}
            </button>
          );
        })}
      </div>

      <h3>Equipment</h3>
      <ul className="list compact">
        {c.items.map((it, i) => (
          <li key={i}>
            <input className="qty" type="number" min={0} value={it.qty} onChange={(e) => set({ items: c.items.map((x, j) => (j === i ? { ...x, qty: num(e.target.value, 0, 9999) } : x)) })} aria-label={`${it.name} quantity`} />
            <span className="grow">{it.name}</span>
            <button className="text-button" onClick={() => set({ items: c.items.filter((_, j) => j !== i) })}>Remove</button>
          </li>
        ))}
      </ul>
      <div className="inline-form">
        <input value={itemQuery} onChange={(e) => setItemQuery(e.target.value)} placeholder="Add an item (search, or type your own)" aria-label="Add item" />
        <button className="button" disabled={!itemQuery.trim()} onClick={() => { set({ items: [...c.items, { index: null, name: itemQuery.trim(), qty: 1 }] }); setItemQuery(''); }}>
          Add
        </button>
      </div>
      {itemMatches.length > 0 && (
        <div className="chip-row">
          {itemMatches.map((i) => (
            <button key={i.index} className="chip" onClick={() => { set({ items: [...c.items, { index: i.index, name: i.name, qty: 1, ...(i.kind === 'armor' || i.kind === 'shield' ? { equipped: true } : {}) }] }); setItemQuery(''); }}>
              + {i.name}
            </button>
          ))}
        </div>
      )}
      <label>
        Gold
        <input type="number" min={0} step={0.01} value={c.gold} onChange={(e) => set({ gold: Math.round(Math.min(10_000_000, Math.max(0, Number(e.target.value) || 0)) * 100) / 100 })} aria-label="Gold" />
      </label>

      <h3>Spells</h3>
      <ul className="list compact">
        {[...c.cantrips, ...c.spells].map((id) => {
          const s = rules.spells.find((x) => x.index === id);
          return (
            <li key={id}>
              <span className="grow">{s?.name ?? id}</span>
              <span className="hint">{s?.level ? `Level ${s.level}` : 'Cantrip'}</span>
              <button className="text-button" onClick={() => set({ cantrips: c.cantrips.filter((x) => x !== id), spells: c.spells.filter((x) => x !== id) })}>Remove</button>
            </li>
          );
        })}
      </ul>
      <input value={spellQuery} onChange={(e) => setSpellQuery(e.target.value)} placeholder="Add a spell (search)" aria-label="Add spell" />
      {spellMatches.length > 0 && (
        <div className="chip-row">
          {spellMatches.map((s) => (
            <button key={s.index} className="chip" onClick={() => { set(s.level === 0 ? { cantrips: [...c.cantrips, s.index] } : { spells: [...c.spells, s.index] }); setSpellQuery(''); }}>
              + {s.name} <span className="hint">{s.level ? `L${s.level}` : 'cantrip'}</span>
            </button>
          ))}
        </div>
      )}

      {c.classIndex && c.speciesIndex && (
        <>
          <h3>Rule choices</h3>
          <RuleChoices character={c} rules={rules} onChange={(choices) => set({ choices })} />
        </>
      )}

      <h3>Own features &amp; notes</h3>
      <p className="hint">Anything special about this character: a homebrew trait, a boon from the DM, a curse…</p>
      <ul className="list compact">
        {c.customFeatures.map((f, i) => (
          <li key={i}>
            <div className="grow">
              <strong>{f.name}</strong>
              <div className="hint">{f.description}</div>
            </div>
            <button className="text-button" onClick={() => set({ customFeatures: c.customFeatures.filter((_, j) => j !== i) })}>Remove</button>
          </li>
        ))}
      </ul>
      <input value={newFeature.name} onChange={(e) => setNewFeature({ ...newFeature, name: e.target.value })} placeholder="Feature name" aria-label="Own feature name" />
      <textarea value={newFeature.description} onChange={(e) => setNewFeature({ ...newFeature, description: e.target.value })} placeholder="What it does" rows={2} aria-label="Own feature description" />
      <button
        className="button small"
        disabled={!newFeature.name.trim()}
        onClick={() => {
          set({ customFeatures: [...c.customFeatures, { name: newFeature.name.trim(), description: newFeature.description.trim() }] });
          setNewFeature({ name: '', description: '' });
        }}
      >
        Add feature
      </button>

      <h3>About</h3>
      <label>
        Languages <span className="hint">(separated by commas)</span>
        <input value={c.languages.join(', ')} onChange={(e) => set({ languages: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
      </label>
      <label>
        Alignment
        <select value={c.alignment} onChange={(e) => set({ alignment: e.target.value })}>
          <option value="">Not decided</option>
          {rules.alignments.map((a) => (
            <option key={a}>{a}</option>
          ))}
        </select>
      </label>
      {(['appearance', 'personality', 'ideals', 'bonds', 'flaws', 'backstory'] as const).map((k) => (
        <label key={k}>
          {k[0].toUpperCase() + k.slice(1)}
          <textarea value={c.details[k]} onChange={(e) => set({ details: { ...c.details, [k]: e.target.value } })} rows={k === 'backstory' ? 4 : 2} />
        </label>
      ))}

      {warnings.length > 0 && (
        <div className="warnings" data-testid="warnings">
          <strong>Check these</strong>
          <ul>
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
          <p className="hint">You can still save: the Dungeon Master decides.</p>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      <button className="button primary block" onClick={save} disabled={busy} data-testid="save-character">
        {busy ? 'Saving…' : 'Save character'}
      </button>
      {onDelete && (
        <button className="text-button" onClick={onDelete}>
          Delete this character
        </button>
      )}
    </div>
  );
}

/** The skill (and instrument) a class taken by multiclassing lets the character choose. */
function MulticlassPicks({
  c,
  rules,
  classIndex,
  needs,
  skillName,
  onChange,
}: {
  c: Character;
  rules: RulesData;
  classIndex: string;
  needs: ReturnType<typeof multiclassNeeds>;
  skillName: (i: string) => string;
  onChange: (choices: Character['choices']) => void;
}) {
  const need = needs.find((n) => n.classIndex === classIndex);
  if (!need) return null;
  const pick = (c.choices?.multiclassPicks ?? []).find((p) => p.classIndex === classIndex);
  const cls = rules.classes.find((k) => k.index === classIndex);
  return (
    <>
      {need.skillOptions && (
        <select value={pick?.skill ?? ''} onChange={(e) => onChange(setMulticlassPick(c, classIndex, { skill: e.target.value || undefined }))} aria-label={`Skill from ${cls?.name ?? 'that class'}`}>
          <option value="">Skill…</option>
          {[...new Set([...(pick?.skill ? [pick.skill] : []), ...need.skillOptions])].map((s) => (
            <option key={s} value={s}>{skillName(s)}</option>
          ))}
        </select>
      )}
      {need.toolOptions && (
        <select value={pick?.tool ?? ''} onChange={(e) => onChange(setMulticlassPick(c, classIndex, { tool: e.target.value || undefined }))} aria-label={`Instrument from ${cls?.name ?? 'that class'}`}>
          <option value="">Instrument…</option>
          {need.toolOptions.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
      )}
      {need.tool && <span className="hint">+ {need.tool}</span>}
    </>
  );
}

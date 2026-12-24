import { useState } from 'react';
import { type EncumbranceRule, speedWithLoad } from '../../../shared/magic.ts';
import { coinsText } from '../../../shared/treasure.ts';
import { XP_FOR_LEVEL, levelForXp } from '../../../shared/encounters.ts';
import {
  ABILITIES,
  ABILITY_NAMES,
  derive,
  emptyCharacter,
  signed,
  withSummary,
  type Ability,
  type Character,
  type RulesData,
  MULTICLASS_TRAINING,
} from '../../../shared/rules.ts';
import { formatDistance, formatRange, useSettings } from '../settings.ts';
import { hitDicePools, pactSpent } from '../../../shared/rest.ts';
import { Icon } from '../components/Icon.tsx';

/** Resting in a game: the server rolls the Hit Dice and decides (a Long Rest needs the DM's yes). */
export interface RestActions {
  hitDie: (sides: number) => Promise<unknown>;
  short: () => Promise<unknown>;
  /** A player asks the DM; the DM rests the character straight away. */
  long: () => Promise<unknown>;
  /** The player has asked for a Long Rest and waits for the DM. */
  asked: boolean;
  isDm: boolean;
}

interface Props {
  character: Character;
  rules: RulesData;
  editable: boolean;
  onSave: (c: Character) => Promise<unknown>;
  onEdit: () => void;
  onLevelUp?: () => void;
  /** Why levelling up isn't possible yet (the DM grants it, or enough XP). */
  levelUpBlocked?: string | null;
  rest?: RestActions;
  /** Roll dice through the game (shown on the Main Screen). */
  onRoll?: (label: string, modifier: number, dice?: { count: number; sides: number }[]) => void;
  /** In a game: the table's encumbrance rule, which can lower the Speed shown. */
  encumbrance?: EncumbranceRule;
}

/** Characters saved by older versions miss some fields: fill them in. */
function normalizeCharacter(c: Character): Character {
  const base = emptyCharacter();
  return {
    ...base,
    ...c,
    deathSaves: { ...base.deathSaves, ...c.deathSaves },
    trackers: c.trackers ?? [],
    overrides: c.overrides ?? {},
    autoUsed: c.autoUsed ?? {},
    choices: c.choices ?? {},
    customFeatures: c.customFeatures ?? [],
  };
}

/** "2d6+3 Slashing" -> dice and modifier to roll. */
function parseDamage(text: string) {
  const dice = [...text.matchAll(/(\d+)d(\d+)/g)].map((m) => ({ count: Number(m[1]), sides: Number(m[2]) }));
  const mod = text.match(/d\d+\s*([+-−]\s*\d+)/);
  return { dice, modifier: mod ? Number(mod[1].replace('−', '-').replace(/\s/g, '')) : 0 };
}

/**
 * A character sheet laid out like the official 2024 sheet: who they are at the
 * top, then defences, then abilities with their saves and skills, attacks,
 * spells and features. Everything is worked out from the rules.
 */
export function CharacterSheet({ character, rules, editable, onSave, onEdit, onLevelUp, levelUpBlocked, rest, onRoll, encumbrance }: Props) {
  const c = normalizeCharacter(character);
  const { unit } = useSettings();
  const d = derive(c, rules);
  const [amount, setAmount] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [newTracker, setNewTracker] = useState({ name: '', max: '1' });
  const [restError, setRestError] = useState<string | null>(null);
  const restRun = (p: Promise<unknown>) => p.then(() => setRestError(null), (e: Error) => setRestError(e.message));
  const save = (next: Character) => (editable ? onSave(withSummary(next, rules)) : Promise.resolve());
  const roll = (label: string, mod: number, dice?: { count: number; sides: number }[]) => onRoll?.(`${c.name}: ${label}`, mod, dice);
  const toggle = (key: string) => setOpen(open === key ? null : key);

  const background = rules.backgrounds.find((b) => b.index === c.backgroundIndex);
  const subclass = d.cls?.subclasses.find((s) => s.index === c.subclassIndex);
  const subspecies = d.species?.subspecies.find((s) => s.index === c.subspeciesIndex);
  const shield = c.items.some((i) => i.equipped && rules.items.find((r) => r.index === i.index)?.kind === 'shield');

  // ---- hit points ----
  function changeHp(kind: 'damage' | 'heal' | 'temp') {
    const n = Math.abs(parseInt(amount, 10));
    if (!n) return;
    let { current, temp } = c.hp;
    if (kind === 'damage') {
      const fromTemp = Math.min(temp, n);
      temp -= fromTemp;
      current = Math.max(0, current - (n - fromTemp));
    } else if (kind === 'heal') current = Math.min(c.hp.max, Math.max(0, current) + n);
    else temp = Math.max(temp, n); // temporary hit points don't stack
    const deathSaves = current > 0 ? { successes: 0, failures: 0 } : c.deathSaves;
    save({ ...c, hp: { ...c.hp, current, temp }, deathSaves });
    setAmount('');
  }

  // ---- table of weapons and damaging spells ----
  const spellRows = [...new Set([...c.cantrips, ...c.spells, ...d.bonusSpells.map((b) => b.index)])]
    .map((id) => rules.spells.find((s) => s.index === id))
    .filter((s): s is NonNullable<typeof s> => !!s && !!(s.damage || s.attack));
  const armor = [...(d.cls?.proficiencies ?? []), ...d.levels.slice(1).flatMap((x) => MULTICLASS_TRAINING[x.classIndex] ?? [])];
  const has = (name: string) => armor.some((p) => p.toLowerCase().includes(name));
  const traits = d.traitIds.map((t) => rules.traits.find((x) => x.index === t)).filter((t): t is NonNullable<typeof t> => !!t);
  const features = d.levels.flatMap((x) =>
    rules.features.filter((f) => f.class === x.classIndex && f.level <= x.level && !/subclass$/.test(f.index) && (!f.subclass || f.subclass === x.subclassIndex)),
  );
  const pools = hitDicePools(d.hitDice, c);
  // Spell slots by level; a Warlock's Pact Magic has a row of its own, as it comes back sooner.
  const pactGone = pactSpent(c, d.spellcasting);
  const slotRows = (d.spellcasting?.slots ?? []).flatMap((total, lvl) => {
    const pact = d.spellcasting?.pact?.level === lvl + 1 ? d.spellcasting.pact.count : 0;
    const gone = pact ? pactGone : 0;
    return [
      { lvl, pact: false, count: total - pact, used: (c.spellSlotsUsed[lvl] ?? 0) - gone },
      { lvl, pact: true, count: pact, used: gone },
    ].filter((r) => r.count > 0);
  });
  const feats = d.feats.map((f) => rules.feats.find((x) => x.index === f)).filter((f): f is NonNullable<typeof f> => !!f);
  const firstSentence = (text: string) => text.split(/(?<=\.)\s/)[0];

  return (
    <div className="sheet" data-testid="character-sheet">
      {/* ---------- who ---------- */}
      <section className="box sheet-header">
        <div className="row top">
          <div className="grow">
            <div className="field-label">Character name</div>
            <h2 className="char-name">{c.name}</h2>
          </div>
          <div className="level-xp">
            <div className="field-label">Level</div>
            <div className="circle">{c.level}</div>
          </div>
          <div className="level-xp">
            <div className="field-label">XP</div>
            <div className="small-box">{c.xp.toLocaleString('en')}</div>
            {c.level < 20 && <div className="hint xp-next">{levelForXp(c.xp) > c.level ? <strong data-testid="can-level-up">Level up!</strong> : `next: ${XP_FOR_LEVEL[c.level].toLocaleString('en')}`}</div>}
          </div>
          {editable && (
            <div className="head-buttons">
              <button className="icon-btn" onClick={onEdit} aria-label="Edit character" title="Edit">
                <Icon name="pencil" size={18} />
              </button>
              {onLevelUp && c.level < 20 && !levelUpBlocked && (
                <button className="button small" onClick={onLevelUp} data-testid="level-up-button">
                  Level up
                </button>
              )}
            </div>
          )}
        </div>
        {/* On its own line: squeezed in beside the level and XP it pushed the header out of shape on phones. */}
        {editable && onLevelUp && c.level < 20 && levelUpBlocked && (
          <p className="hint level-up-blocked" data-testid="level-up-blocked">{levelUpBlocked}</p>
        )}
        <div className="field-grid">
          <Field label="Background" value={background?.name ?? '–'} />
          <Field label="Class" value={d.levels.length > 1 ? d.levels.map((x) => `${x.cls?.name ?? x.classIndex} ${x.level}`).join(' / ') : d.cls?.name ?? c.classIndex} />
          <Field label="Species" value={[d.species?.name, subspecies ? `(${subspecies.name.replace(/^.*?: /, '')})` : ''].filter(Boolean).join(' ')} />
          <Field label="Subclass" value={d.levels.map((x) => x.cls?.subclasses.find((s) => s.index === x.subclassIndex)?.name).filter(Boolean).join(' / ') || subclass?.name || '–'} />
        </div>
      </section>

      {/* ---------- defences ---------- */}
      <div className="sheet-grid-2">
        <section className="box center">
          <div className="field-label">Armour class</div>
          <div className="big-number" data-testid="ac">{d.ac}</div>
          <div className={`tick ${shield ? 'on' : ''}`}>
            <span className="diamond" /> Shield
          </div>
        </section>
        <section className="box hp-box">
          <div className="hp-main">
            <div className="field-label">Hit points</div>
            <div className="hp" data-testid="hp">
              <strong>{c.hp.current}</strong>
              {c.hp.temp > 0 && <span className="hint"> (+{c.hp.temp} temp)</span>}
            </div>
            {editable && (
              <div className="hp-edit">
                <input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} placeholder="0" aria-label="Amount" />
                <button className="button small" onClick={() => changeHp('damage')}>Damage</button>
                <button className="button small" onClick={() => changeHp('heal')}>Heal</button>
                <button className="button small" onClick={() => changeHp('temp')}>Temp</button>
              </div>
            )}
          </div>
          <div className="hp-side">
            <div className="field-label">Temp</div>
            <div>{c.hp.temp}</div>
            <div className="field-label">Max</div>
            <div>{c.hp.max}</div>
          </div>
        </section>
        <section className="box">
          <div className="field-label center">Hit Point Dice</div>
          <div className="kv"><span>Available</span><strong data-testid="hit-dice-left">{Math.max(0, c.level - c.hitDiceSpent)}</strong></div>
          <div className="kv"><span>Max</span><strong>{d.hitDice.map((h) => `${h.count}d${h.sides}`).join(' + ')}</strong></div>
          {editable && rest && (
            <>
              <p className="hint small">In a Short Rest: spend a die to get back its roll + your Constitution modifier in HP.</p>
              <div className="row-buttons">
                {pools.map((p) => (
                  <button
                    key={p.sides}
                    className="button small"
                    disabled={p.spent >= p.total || c.hp.current >= c.hp.max}
                    onClick={() => restRun(rest.hitDie(p.sides))}
                    data-testid={`spend-d${p.sides}`}
                  >
                    {`Spend a d${p.sides} (${p.total - p.spent} left)`}
                  </button>
                ))}
              </div>
            </>
          )}
        </section>
        <section className="box">
          <div className="field-label center">Death saves</div>
          {(['successes', 'failures'] as const).map((k) => (
            <div key={k} className="death-row">
              <span className="diamonds">
                {[0, 1, 2].map((i) => (
                  <button
                    key={i}
                    className={`diamond ${i < c.deathSaves[k] ? 'on' : ''} ${k}`}
                    disabled={!editable}
                    onClick={() => save({ ...c, deathSaves: { ...c.deathSaves, [k]: i < c.deathSaves[k] ? i : i + 1 } })}
                    aria-label={`${k} ${i + 1}`}
                  />
                ))}
              </span>
              <span className="field-label">{k}</span>
            </div>
          ))}
          {onRoll && c.hp.current <= 0 && (
            <button className="text-button" onClick={() => roll('Death saving throw', 0)}>Roll a death save</button>
          )}
        </section>
      </div>

      {/* ---------- the strip ---------- */}
      <section className="stat-strip">
        <Stat label="Proficiency bonus" value={signed(d.prof)} />
        <button className={`stat inspiration ${c.inspiration ? 'on' : ''}`} disabled={!editable} onClick={() => save({ ...c, inspiration: !c.inspiration })}>
          <span className="diamond big" />
          <span className="field-label">Heroic inspiration</span>
        </button>
        <Stat label="Initiative" value={signed(d.initiative)} onClick={onRoll && (() => roll('Initiative', d.initiative))} />
        <Stat label="Speed" value={formatDistance(speedWithLoad(d.speedFt, encumbrance, { carried: d.carried, str: d.scores.str, size: d.size }).speed, unit)} />
        <Stat label="Size" value={d.size.split(' ')[0]} />
        <Stat label="Passive perception" value={d.passivePerception} />
      </section>
      {(d.darkvision > 0 || d.resistances.length > 0 || d.classNumbers.length > 0) && (
        <section className="box senses">
          {d.darkvision > 0 && <Field label="Darkvision" value={formatDistance(d.darkvision, unit)} />}
          {d.resistances.length > 0 && <Field label="Resistances" value={d.resistances.join(', ')} />}
          {d.classNumbers.map((n) => (
            <Field key={n.label} label={n.label} value={n.value} />
          ))}
        </section>
      )}
      {onRoll && <p className="hint center">Tap a number to roll it. Rolls show on the Main Screen.</p>}

      <div className="sheet-columns">
        {/* ---------- abilities, each with its save and skills ---------- */}
        <section className="ability-blocks">
          {ABILITIES.map((a: Ability) => {
            const skills = d.skills.filter((s) => s.ability === a);
            const saveProf = d.cls?.saves.includes(a);
            return (
              <div key={a} className="box ability-block">
                <div className="field-label center">{ABILITY_NAMES[a]}</div>
                <div className="ability-top">
                  <button className="mod-circle" onClick={() => roll(`${ABILITY_NAMES[a]} check`, d.mods[a])} disabled={!onRoll} aria-label={`${ABILITY_NAMES[a]} check`}>
                    {signed(d.mods[a])}
                  </button>
                  <div className="score-box">
                    {d.scores[a]}
                    <span className="field-label">Score</span>
                  </div>
                </div>
                <button className="skill-row save" onClick={() => roll(`${ABILITY_NAMES[a]} save`, d.saves[a])} disabled={!onRoll}>
                  <span className={`prof-dot ${saveProf ? "on" : ""}`} />
                  <strong>{signed(d.saves[a])}</strong> Saving throw
                </button>
                {skills.map((s) => (
                  <button key={s.index} className="skill-row" onClick={() => roll(s.name, s.bonus)} disabled={!onRoll}>
                    <span className={`prof-dot ${s.proficient ? 'on' : ''} ${s.expert ? 'expert' : ''}`} title={s.expert ? 'Expertise' : undefined} />
                    <strong>{signed(s.bonus)}</strong> {s.name}
                  </button>
                ))}
              </div>
            );
          })}
        </section>

        <div className="sheet-main">
          {/* ---------- weapons, cantrips and damage ---------- */}
          <section className="box">
            <div className="field-label center">Weapons, cantrips &amp; damage</div>
            <table className="attack-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Atk / DC</th>
                  <th>Damage &amp; type</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {d.attacks.map((w, i) => (
                  <tr key={`w${i}`}>
                    <td>{w.name}</td>
                    <td>
                      {w.save ? (
                        <span>{w.save}</span>
                      ) : (
                        <button className="roll-chip" onClick={() => roll(`${w.name} attack`, w.toHit)} disabled={!onRoll}>{signed(w.toHit)}</button>
                      )}
                    </td>
                    <td>
                      <button
                        className="roll-chip"
                        disabled={!onRoll}
                        onClick={() => {
                          const p = parseDamage(w.damage);
                          roll(`${w.name} damage`, p.modifier, p.dice);
                        }}
                      >
                        {w.damage}
                      </button>
                    </td>
                    <td className="hint">{w.range}</td>
                  </tr>
                ))}
                {spellRows.map((s) => (
                  <tr key={s.index}>
                    <td translate="no">{s.name}</td>
                    <td>
                      {s.attack && d.spellcasting ? (
                        <button className="roll-chip" onClick={() => roll(`${s.name} attack`, d.spellcasting!.attack)} disabled={!onRoll}>
                          {signed(d.spellcasting.attack)}
                        </button>
                      ) : s.save && d.spellcasting ? (
                        <span>DC {d.spellcasting.saveDc} {s.save.toUpperCase()}</span>
                      ) : (
                        '–'
                      )}
                    </td>
                    <td>
                      {s.damage ? (
                        <button
                          className="roll-chip"
                          disabled={!onRoll}
                          onClick={() => {
                            const p = parseDamage(s.damage!);
                            roll(`${s.name} damage`, 0, p.dice);
                          }}
                        >
                          {s.damage}
                        </button>
                      ) : (
                        '–'
                      )}
                    </td>
                    <td className="hint">{s.level === 0 ? 'Cantrip' : `Level ${s.level}`}</td>
                  </tr>
                ))}
                {d.attacks.length + spellRows.length === 0 && (
                  <tr>
                    <td colSpan={4} className="hint">No weapons or damaging spells.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </section>

          {/* ---------- limited-use features ---------- */}
          <section className="box">
            <div className="field-label center">Limited-use features</div>
            {d.trackers.map((t) => {
              const used = Math.min(t.max, c.autoUsed[t.key] ?? 0);
              const setUsed = (n: number) => save({ ...c, autoUsed: { ...c.autoUsed, [t.key]: Math.max(0, Math.min(t.max, n)) } });
              return (
                <div key={t.key} className="tracker" data-testid={`tracker-${t.key}`}>
                  <span className="grow">
                    {t.name} <span className="hint">· {t.shortRegain ? `one back on a short rest, all on a long rest` : `${t.recharge} rest`}</span>
                  </span>
                  {t.max <= 10 ? (
                    <span className="diamonds">
                      {Array.from({ length: t.max }, (_, j) => (
                        <button key={j} className={`diamond ${j < used ? 'on' : ''}`} disabled={!editable} onClick={() => setUsed(j < used ? j : j + 1)} aria-label={`${t.name} use ${j + 1}`} />
                      ))}
                    </span>
                  ) : (
                    <span className="stepper">
                      <button className="button small" disabled={!editable || used >= t.max} onClick={() => setUsed(used + 1)} aria-label={`Use ${t.name}`}>−</button>
                      <span className="pool">{t.max - used}/{t.max}</span>
                      <button className="button small" disabled={!editable || used <= 0} onClick={() => setUsed(used - 1)} aria-label={`Restore ${t.name}`}>+</button>
                    </span>
                  )}
                </div>
              );
            })}
            {c.trackers.map((t, i) => (
              <div key={i} className="tracker">
                <span className="grow">{t.name}</span>
                <span className="diamonds">
                  {Array.from({ length: t.max }, (_, j) => (
                    <button
                      key={j}
                      className={`diamond ${j < t.used ? 'on' : ''}`}
                      disabled={!editable}
                      onClick={() => save({ ...c, trackers: c.trackers.map((x, k) => (k === i ? { ...x, used: j < x.used ? j : j + 1 } : x)) })}
                      aria-label={`${t.name} use ${j + 1}`}
                    />
                  ))}
                </span>
                {editable && (
                  <button className="text-button" onClick={() => save({ ...c, trackers: c.trackers.filter((_, k) => k !== i) })} aria-label={`Remove ${t.name}`}>
                    <Icon name="close" size={18} />
                  </button>
                )}
              </div>
            ))}
            {editable && (
              <form
                className="inline-form tracker-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newTracker.name.trim()) return;
                  save({ ...c, trackers: [...c.trackers, { name: newTracker.name.trim(), max: Math.max(1, Math.min(20, Number(newTracker.max) || 1)), used: 0 }] });
                  setNewTracker({ name: '', max: '1' });
                }}
              >
                <input value={newTracker.name} onChange={(e) => setNewTracker({ ...newTracker, name: e.target.value })} placeholder="e.g. Second Wind" aria-label="Feature name" />
                <input className="qty" type="number" min={1} max={20} value={newTracker.max} onChange={(e) => setNewTracker({ ...newTracker, max: e.target.value })} aria-label="Uses" />
                <button className="button small">Add</button>
              </form>
            )}
            {editable && rest && (
              <div className="stack-sm rests">
                <div className="row-buttons">
                  <button className="button small" onClick={() => restRun(rest.short())} data-testid="short-rest">Short Rest (1 hour)</button>
                  {rest.asked ? (
                    <span className="hint" data-testid="long-rest-asked">Waiting for the DM to say yes to a Long Rest…</span>
                  ) : (
                    <button className="button small" onClick={() => restRun(rest.long())} data-testid="long-rest">
                      {rest.isDm ? 'Long Rest (8 hours)' : 'Ask the DM for a Long Rest'}
                    </button>
                  )}
                </div>
                <p className="hint small">A Long Rest takes 8 hours, at most one a day: all HP, Hit Dice, spell slots and features come back.</p>
                {restError && <p className="error" data-testid="rest-error">{restError}</p>}
              </div>
            )}
          </section>

          {/* ---------- spellcasting ---------- */}
          {(d.spellcasting || d.bonusSpells.length > 0) && (
            <section className="box">
              <div className="field-label center">Spellcasting</div>
              {d.spellcasting && (
                <div className="spell-stats">
                  <Stat label="Ability" value={d.spellcasting.ability.toUpperCase()} />
                  <Stat label="Save DC" value={d.spellcasting.saveDc} />
                  <Stat label="Attack bonus" value={signed(d.spellcasting.attack)} />
                </div>
              )}
              {!d.spellcasting && d.bonusSpells.length > 0 && (
                <p className="hint">
                  {`Species and feat spells use ${d.bonusSpells[0].ability.toUpperCase()}: save DC ${8 + d.prof + d.mods[d.bonusSpells[0].ability]}, attack ${signed(d.prof + d.mods[d.bonusSpells[0].ability])}.`}
                </p>
              )}
              {d.spellcasting && d.spellcasting.slots.some((n) => n > 0) && (
                <div className="slots">
                  {slotRows.map((r) => (
                    <div key={`${r.lvl}${r.pact}`} className="slot-row">
                      <span className="field-label">Level {r.lvl + 1}</span>
                      <span className="diamonds">
                        {Array.from({ length: r.count }, (_, i) => (
                          <button
                            key={i}
                            className={`diamond spell-slot ${i < r.used ? 'on' : ''}`}
                            disabled={!editable}
                            onClick={() => {
                              const n = i < r.used ? i : i + 1;
                              const used = [...c.spellSlotsUsed];
                              used[r.lvl] += n - r.used;
                              save({ ...c, spellSlotsUsed: used, ...(d.spellcasting!.pact ? { pactUsed: r.pact ? n : pactGone } : {}) });
                            }}
                            aria-label={`Level ${r.lvl + 1} ${r.pact ? 'Pact Magic ' : ''}slot ${i + 1}${i < r.used ? ' (used)' : ''}`}
                          />
                        ))}
                      </span>
                      {r.pact && <span className="hint" data-testid="pact-slots">Pact Magic: back after a Short Rest</span>}
                    </div>
                  ))}
                </div>
              )}
              {editable && (c.choices.spellbook ?? []).length > 0 && d.spellcasting && (
                <SpellbookPrepare
                  book={c.choices.spellbook ?? []}
                  prepared={c.spells}
                  max={d.spellcasting.prepared}
                  rules={rules}
                  onChange={(spells) => save({ ...c, spells })}
                />
              )}
              {[...new Set([...c.cantrips, ...c.spells, ...d.bonusSpells.map((b) => b.index)])]
                .map((id) => rules.spells.find((x) => x.index === id))
                .filter((s): s is NonNullable<typeof s> => !!s)
                .map((s) => (
                  <Expandable
                    key={s.index}
                    title={s.name}
                    meta={`${s.level === 0 ? 'Cantrip' : `Level ${s.level}`}${d.bonusSpells.find((b) => b.index === s.index) ? ` · ${d.bonusSpells.find((b) => b.index === s.index)!.source}` : ''}`}
                    open={open === s.index}
                    onToggle={() => toggle(s.index)}
                  >
                    <p className="hint">
                      {s.castingTime} · {formatRange(s.range, unit)} · {s.duration}
                      {s.concentration ? ' · concentration' : ''}
                    </p>
                    <p className="prose">{s.description}</p>
                  </Expandable>
                ))}
            </section>
          )}

          {/* ---------- features ---------- */}
          <section className="box">
            <div className="field-label center">Class features</div>
            {features.map((f) => (
              <Expandable key={f.index} title={f.name} meta={`${f.subclass ? (subclass?.name ?? "") : (d.cls?.name ?? "")} ${f.level}`} open={open === f.index} onToggle={() => toggle(f.index)} preview={firstSentence(f.description)}>
                <p className="prose">{f.description}</p>
              </Expandable>
            ))}
          </section>
          {c.customFeatures.length > 0 && (
            <section className="box">
              <div className="field-label center">Own features &amp; notes</div>
              {c.customFeatures.map((f, i) => (
                <Expandable key={i} title={f.name} meta="" open={open === `custom${i}`} onToggle={() => toggle(`custom${i}`)} preview={firstSentence(f.description)}>
                  <p className="prose">{f.description}</p>
                </Expandable>
              ))}
            </section>
          )}
          <div className="sheet-grid-2">
            <section className="box">
              <div className="field-label center">Species traits</div>
              {traits.map((t) => (
                <Expandable key={t.index} title={t.name} meta="" open={open === t.index} onToggle={() => toggle(t.index)} preview={firstSentence(t.description)}>
                  <p className="prose">{t.description}</p>
                </Expandable>
              ))}
            </section>
            <section className="box">
              <div className="field-label center">Feats</div>
              {feats.map((f) => (
                <Expandable key={f.index} title={f.name} meta="" open={open === f.index} onToggle={() => toggle(f.index)} preview={firstSentence(f.description)}>
                  <p className="prose">{f.description}</p>
                </Expandable>
              ))}
              {feats.length === 0 && <p className="hint">–</p>}
            </section>
          </div>

          {/* ---------- training, equipment ---------- */}
          <section className="box">
            <div className="field-label center">Equipment training &amp; proficiencies</div>
            <div className="training">
              <span className="field-label">Armour training</span>
              {['Light', 'Medium', 'Heavy', 'Shields'].map((a) => (
                <span key={a} className={`tick ${has(a.toLowerCase() === 'shields' ? 'shield' : a.toLowerCase() + ' armor') || (a !== 'Shields' && has('all armor')) ? 'on' : ''}`}>
                  <span className="diamond" /> {a}
                </span>
              ))}
            </div>
            <Field label="Weapons" value={armor.filter((p) => /weapon|sword|bow|crossbow|dagger|dart|sling|staff|club|mace|spear|axe|hammer|whip|scimitar|rapier/i.test(p)).join(', ') || '–'} />
            <Field label="Tools" value={d.tools.join(', ') || '–'} />
            <Field label="Languages" value={c.languages.join(', ') || '–'} />
          </section>

          <section className="box">
            <div className="field-label center">Equipment</div>
            <ul className="list compact equipment">
              {c.items.map((it, i) => {
                const r = it.index ? rules.items.find((x) => x.index === it.index) : undefined;
                const m = r?.magic;
                const wearable = r && (r.kind === 'armor' || r.kind === 'shield' || m?.worn);
                const canPlus = r && (r.kind === 'armor' || r.kind === 'shield' || r.kind === 'weapon');
                const change = (patch: Partial<typeof it>) => save({ ...c, items: c.items.map((x, k) => (k === i ? { ...x, ...patch } : x)) });
                const scrollSpells = m?.scrollLevel !== undefined ? rules.spells.filter((s) => s.level === m.scrollLevel) : [];
                return (
                  <li key={i} data-testid={`item-${it.name}`}>
                    <span className="grow">
                      {it.qty > 1 ? `${it.qty} × ` : ''}
                      {it.name}
                      {it.plus ? ` +${it.plus}` : ''}
                      {it.spell ? `: ${rules.spells.find((s) => s.index === it.spell)?.name ?? it.spell}` : ''}
                      {m && <span className="hint"> · {m.rarity}{m.attune ? ', attunement' : ''}</span>}
                      {m?.text && m.scrollLevel === undefined && <span className="hint item-text">{m.text}</span>}
                    </span>
                    {editable && canPlus && (
                      <select className="small-select" value={it.plus ?? 0} onChange={(e) => change({ plus: Number(e.target.value) || undefined })} aria-label={`Magic bonus of ${it.name}`}>
                        {[0, 1, 2, 3].map((n) => (
                          <option key={n} value={n}>{n ? `+${n}` : 'plain'}</option>
                        ))}
                      </select>
                    )}
                    {editable && scrollSpells.length > 0 && (
                      <select className="small-select" value={it.spell ?? ''} onChange={(e) => change({ spell: e.target.value || undefined })} aria-label={`Spell on ${it.name}`}>
                        <option value="">Which spell?</option>
                        {scrollSpells.map((s) => (
                          <option key={s.index} value={s.index}>{s.name}</option>
                        ))}
                      </select>
                    )}
                    {m?.attune &&
                      (editable ? (
                        <button
                          className={`chip ${it.attuned ? 'on' : ''}`}
                          disabled={!it.attuned && d.attuned >= d.maxAttuned}
                          title={!it.attuned && d.attuned >= d.maxAttuned ? 'You can be attuned to three items at most.' : 'Attuning takes a Short Rest with the item.'}
                          onClick={() => change({ attuned: !it.attuned || undefined })}
                        >
                          {it.attuned ? 'Attuned' : 'Attune'}
                        </button>
                      ) : (
                        it.attuned && <span className="hint">attuned</span>
                      ))}
                    {wearable &&
                      (editable ? (
                        <button className={`chip ${it.equipped ? 'on' : ''}`} onClick={() => change({ equipped: !it.equipped })}>
                          {it.equipped ? 'Worn' : 'Wear'}
                        </button>
                      ) : (
                        it.equipped && <span className="hint">worn</span>
                      ))}
                  </li>
                );
              })}
              <li>
                <span className="grow">Coins</span>
                <strong data-testid="coins">{coinsText(c.gold)}</strong>
              </li>
            </ul>
            <div className="kv" data-testid="carrying">
              <span>Carrying</span>
              <strong className={d.carried > d.capacity ? 'warn' : ''}>
                {`${d.carried} / ${d.capacity} lb`}
              </strong>
            </div>
            {d.magicItems.length > 0 || d.attuned > 0 ? (
              <div className="kv">
                <span>Attuned items</span>
                <strong>
                  {d.attuned} / {d.maxAttuned}
                </strong>
              </div>
            ) : null}
          </section>

          {Object.values(c.details).some(Boolean) && (
            <section className="box">
              <div className="field-label center">Appearance, personality &amp; backstory</div>
              {(['appearance', 'personality', 'ideals', 'bonds', 'flaws', 'backstory'] as const).map((k) =>
                c.details[k] ? (
                  <div key={k} className="detail">
                    <div className="field-label">{k}</div>
                    <p className="prose">{c.details[k]}</p>
                  </div>
                ) : null,
              )}
              {c.alignment && <Field label="Alignment" value={c.alignment} />}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="field">
      <div className="field-label">{label}</div>
      <div className="field-value">{value}</div>
    </div>
  );
}

function Stat({ label, value, onClick }: { label: string; value: string | number; onClick?: () => void }) {
  return (
    <button className="stat" onClick={onClick} disabled={!onClick}>
      <span className="field-label">{label}</span>
      <strong>{value}</strong>
    </button>
  );
}

function Expandable({
  title,
  meta,
  open,
  onToggle,
  preview,
  children,
}: {
  title: string;
  meta: string;
  open: boolean;
  onToggle: () => void;
  preview?: string;
  children: React.ReactNode;
}) {
  const { unit } = useSettings();
  // "Darkvision (60 ft.)": the name stays as it is, the range is shown in the chosen unit.
  const range = /^(.*?)\s*\((\d+) ft\.?\)$/.exec(title);
  return (
    <div className={`expandable ${open ? 'open' : ''}`}>
      <button className="expandable-head" onClick={onToggle} aria-expanded={open}>
        <span className="grow">
          {/* Names from the rules (and people's own) stay as they are. */}
          {range ? (
            <strong>
              <span translate="no">{range[1]}</span>
              {` (${formatDistance(Number(range[2]), unit)})`}
            </strong>
          ) : (
            <strong translate="no">{title}</strong>
          )}
          {!open && preview && <span className="hint"> — {preview}</span>}
        </span>
        <span className="hint">{meta}</span>
      </button>
      {open && <div className="expandable-body">{children}</div>}
    </div>
  );
}

/**
 * A wizard prepares spells from the spellbook (after a Long Rest): tap a spell to prepare it
 * or put it away, up to the number the Wizard table allows.
 */
function SpellbookPrepare({ book, prepared, max, rules, onChange }: { book: string[]; prepared: string[]; max: number; rules: RulesData; onChange: (spells: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const inBook = prepared.filter((s) => book.includes(s));
  return (
    <div className="stack-sm" data-testid="spellbook-prepare">
      <button className="text-button" onClick={() => setOpen(!open)}>
        {open ? 'Done preparing' : `Prepare spells from your spellbook (${inBook.length}/${max})`}
      </button>
      {open && (
        <div className="pill-grid">
          {book.map((x) => {
            const s = rules.spells.find((r) => r.index === x);
            const on = prepared.includes(x);
            return (
              <button
                key={x}
                className={`pill ${on ? 'prof on' : ''}`}
                disabled={!on && inBook.length >= max}
                onClick={() => onChange(on ? prepared.filter((p) => p !== x) : [...prepared, x])}
              >
                <span translate="no">{s?.name ?? x}</span>
                <span className="hint"> L{s?.level}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

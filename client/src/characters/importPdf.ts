import { ABILITIES, emptyCharacter, mod, profBonus, type Ability, type Character, type RulesData } from '../../../shared/rules.ts';

// Importing a character from a filled-in PDF character sheet (the official fillable sheets,
// and the ones D&D Beyond exports). Their values live in form fields; the field names differ
// a little between sheets, so they're matched loosely. The result opens in the editor, for the
// player to check before saving.

/** The form fields of a PDF (name → value). Empty if it has none (a scanned or printed sheet). */
export async function readPdfFields(file: Blob): Promise<Record<string, string>> {
  const { PDFDocument, PDFTextField, PDFCheckBox, PDFDropdown, PDFOptionList } = await import('pdf-lib');
  const doc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true, updateMetadata: false });
  const out: Record<string, string> = {};
  for (const f of doc.getForm().getFields()) {
    let value = '';
    if (f instanceof PDFTextField) value = f.getText() ?? '';
    else if (f instanceof PDFCheckBox) value = f.isChecked() ? 'Yes' : '';
    else if (f instanceof PDFDropdown || f instanceof PDFOptionList) value = f.getSelected().join(', ');
    if (value.trim()) out[f.getName()] = value.trim();
  }
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const ABILITY_KEYS: Record<Ability, string[]> = {
  str: ['str', 'strength', 'strscore'],
  dex: ['dex', 'dexterity', 'dexscore'],
  con: ['con', 'constitution', 'conscore'],
  int: ['int', 'intelligence', 'intscore'],
  wis: ['wis', 'wisdom', 'wisscore'],
  cha: ['cha', 'charisma', 'chascore'],
};

/** A character from a sheet's fields, and notes on what couldn't be read. */
export function sheetFromFields(fields: Record<string, string>, rules: RulesData): { character: Character; notes: string[] } {
  const byKey = new Map<string, string>();
  for (const [k, v] of Object.entries(fields)) if (!byKey.has(norm(k))) byKey.set(norm(k), v);
  const get = (...keys: string[]) => keys.map((k) => byKey.get(k)).find((v) => v !== undefined && v !== '') ?? '';
  const int = (v: string) => {
    const m = v.match(/-?\d+/);
    return m ? Number(m[0]) : NaN;
  };
  const notes: string[] = [];
  const c = emptyCharacter();
  c.createdWith = 'manual';
  c.abilityMethod = 'manual';

  c.name = get('charactername', 'name', 'charactername2', 'charname').slice(0, 60);
  if (!c.name) notes.push('No name found.');

  // "Fighter 3 / Wizard 2", "Level 5 Cleric"…
  const classText = get('classlevel', 'classandlevel', 'class', 'classes');
  const found = rules.classes
    .map((k) => {
      // "Fighter 3" first; "3rd-level Fighter" only if that isn't there.
      const m = classText.match(new RegExp(`${escape(k.name)}[^\\d/,;]{0,20}?(\\d{1,2})`, 'i')) ?? classText.match(new RegExp(`(\\d{1,2})\\D{0,12}${escape(k.name)}`, 'i'));
      return m ? { k, level: Number(m[1]), at: classText.search(new RegExp(escape(k.name), 'i')) } : null;
    })
    .filter((x): x is NonNullable<typeof x> => !!x)
    .sort((a, b) => a.at - b.at);
  const levelField = int(get('level', 'characterlevel'));
  if (found.length) {
    c.classIndex = found[0].k.index;
    c.level = Math.min(20, found.reduce((a, x) => a + x.level, 0));
    if (found.length > 1) c.multiclass = found.slice(1).map((x) => ({ classIndex: x.k.index, subclassIndex: null, level: x.level }));
  } else {
    const k = rules.classes.find((x) => new RegExp(`\\b${escape(x.name)}\\b`, 'i').test(classText));
    if (k) c.classIndex = k.index;
    else notes.push('The class wasn’t recognised.');
  }
  if (Number.isFinite(levelField) && !found.length) c.level = Math.min(20, Math.max(1, levelField));
  c.level = Math.max(1, c.level);
  // Subclasses written next to the class ("Fighter 3 (Champion)").
  for (const k of [c.classIndex, ...(c.multiclass ?? []).map((m) => m.classIndex)]) {
    const sub = rules.classes.find((x) => x.index === k)?.subclasses.find((s) => new RegExp(escape(s.name.replace(/^.*?: /, '')), 'i').test(classText));
    if (!sub) continue;
    if (k === c.classIndex) c.subclassIndex = sub.index;
    else c.multiclass = c.multiclass?.map((m) => (m.classIndex === k ? { ...m, subclassIndex: sub.index } : m));
  }

  const speciesText = get('species', 'race', 'racesubrace', 'speciesrace', 'ancestry');
  const species = rules.species.find((s) => new RegExp(`\\b${escape(s.name)}\\b`, 'i').test(speciesText));
  if (species) {
    c.speciesIndex = species.index;
    const sub = species.subspecies.find((s) => new RegExp(escape(s.name.replace(/^.*?: /, '')), 'i').test(speciesText));
    if (sub) c.subspeciesIndex = sub.index;
  } else if (speciesText) notes.push(`Species “${speciesText}” wasn’t recognised.`);

  const bg = get('background');
  const background = rules.backgrounds.find((b) => new RegExp(`\\b${escape(b.name)}\\b`, 'i').test(bg));
  if (background) c.backgroundIndex = background.index;
  c.alignment = get('alignment').slice(0, 30);
  const xp = int(get('xp', 'experiencepoints', 'experience'));
  if (Number.isFinite(xp)) c.xp = Math.max(0, xp);

  // Ability scores.
  for (const a of ABILITIES) {
    const v = int(get(...ABILITY_KEYS[a]));
    if (Number.isFinite(v) && v >= 1 && v <= 30) c.abilities[a] = v;
    else notes.push(`No ${a.toUpperCase()} score found.`);
  }

  // Hit points.
  const max = int(get('hpmax', 'maxhp', 'hitpointmaximum', 'hpmaximum', 'maxhitpoints'));
  const current = int(get('hpcurrent', 'currenthp', 'currenthitpoints'));
  if (Number.isFinite(max) && max > 0) c.hp = { max, current: Number.isFinite(current) ? current : max, temp: 0 };
  else notes.push('No hit point maximum found.');

  // Skills: a bonus of modifier + proficiency means proficient (twice: expertise).
  const prof = profBonus(c.level);
  const expertise: string[] = [];
  for (const s of rules.skills) {
    const v = int(get(norm(s.name), `${norm(s.name)}bonus`, `${norm(s.name)}mod`));
    if (!Number.isFinite(v)) continue;
    const extra = v - mod(c.abilities[s.ability]);
    if (extra >= 2 * prof) {
      c.skills.push(s.index);
      expertise.push(s.index);
    } else if (extra >= prof) c.skills.push(s.index);
  }
  if (expertise.length) c.choices = { ...c.choices, expertise };

  // Money.
  const gp = int(get('gp', 'gold', 'goldpieces'));
  if (Number.isFinite(gp)) c.gold = Math.max(0, gp);

  // Equipment and spells: names from the rules found in the sheet's text.
  const allText = Object.values(fields).join('\n');
  const equipText = Object.entries(fields)
    .filter(([k]) => /equip|wpn|weapon|inventory|item|gear|armor|armour/i.test(k))
    .map(([, v]) => v)
    .join('\n');
  const itemText = equipText || allText;
  const items = [...rules.items].sort((a, b) => b.name.length - a.name.length);
  let rest = itemText;
  for (const it of items) {
    const re = new RegExp(`(?:(\\d+)\\s*[x×]?\\s*)?\\b${escape(it.name)}s?\\b`, 'gi');
    let qty = 0;
    rest = rest.replace(re, (_m, n) => {
      qty += n ? Number(n) : 1;
      return ' ';
    });
    if (qty) c.items.push({ index: it.index, name: it.name, qty, ...(it.kind === 'armor' || it.kind === 'shield' ? { equipped: true } : {}) });
  }
  const spells = [...rules.spells].sort((a, b) => b.name.length - a.name.length);
  // Spells from the spell fields (so a Shield in the pack isn't taken for the spell).
  const spellFields = Object.entries(fields).filter(([k]) => /spell|cantrip|prepared/i.test(k)).map(([, v]) => v).join('\n');
  let spellText = spellFields || Object.entries(fields).filter(([k]) => !/equip|wpn|weapon|inventory|item|gear|armor|armour/i.test(k)).map(([, v]) => v).join('\n');
  for (const s of spells) {
    const re = new RegExp(`\\b${escape(s.name)}\\b`, 'i');
    if (!re.test(spellText)) continue;
    spellText = spellText.replace(new RegExp(`\\b${escape(s.name)}\\b`, 'gi'), ' ');
    (s.level === 0 ? c.cantrips : c.spells).push(s.index);
  }
  // Languages.
  for (const l of rules.languages) if (new RegExp(`\\b${escape(l)}\\b`, 'i').test(allText)) c.languages.push(l);

  const details = c.details;
  details.personality = get('personalitytraits', 'personality').slice(0, 2000);
  details.ideals = get('ideals').slice(0, 2000);
  details.bonds = get('bonds').slice(0, 2000);
  details.flaws = get('flaws').slice(0, 2000);
  details.backstory = get('backstory', 'characterbackstory').slice(0, 10000);
  details.appearance = get('appearance', 'characterappearance').slice(0, 2000);

  return { character: c, notes };
}

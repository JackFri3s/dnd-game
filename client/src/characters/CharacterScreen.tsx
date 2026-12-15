import { Suspense, lazy, useEffect, useState } from 'react';
import type { Character } from '../../../shared/rules.ts';
import type { DiceRoll } from '../../../shared/protocol.ts';
import { useGame, type GameStore } from '../game.ts';
import { useRules } from '../rules/index.ts';
import { CharacterSheet, type RestActions } from './CharacterSheet.tsx';
import { levelUpProblem } from '../../../shared/rest.ts';
import { Icon } from '../components/Icon.tsx';

// Making, editing and levelling up a character happen rarely: they are downloaded when opened,
// so the sheet itself comes up quickly.
const HomebrewPanel = lazy(() => import('./HomebrewPanel.tsx').then((m) => ({ default: m.HomebrewPanel })));
const CharacterBuilder = lazy(() => import('./CharacterBuilder.tsx').then((m) => ({ default: m.CharacterBuilder })));
const CharacterEditor = lazy(() => import('./CharacterEditor.tsx').then((m) => ({ default: m.CharacterEditor })));
const QuickRoll = lazy(() => import('./QuickRoll.tsx').then((m) => ({ default: m.QuickRoll })));
const LevelUp = lazy(() => import('./LevelUp.tsx').then((m) => ({ default: m.LevelUp })));

type Mode = 'sheet' | 'choose' | 'builder' | 'editor' | 'quick' | 'levelup' | 'homebrew';

/**
 * Everything about one character, as a full-screen panel: create one (guided or
 * by entering an existing one), view the sheet, edit it.
 */
export function CharacterScreen({
  store,
  character,
  editable,
  onClose,
}: {
  store: GameStore;
  character: Character | null;
  editable: boolean;
  onClose: () => void;
}) {
  const game = useGame(store);
  const rules = useRules(game.state?.homebrew);
  const [mode, setMode] = useState<Mode>(character ? 'sheet' : 'choose');
  const [lastRoll, setLastRoll] = useState<DiceRoll | null>(null);
  // A character read from a PDF sheet, opened in the editor to check.
  const [imported, setImported] = useState<{ character: Character; notes: string[] } | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [claimNote, setClaimNote] = useState<string | null>(null);
  // Back on a new phone: characters whose player isn't connected can be taken back.
  const state = game.state;
  const claimable =
    game.me?.role === 'player' && state && !state.characters.some((x) => x.ownerId === game.me?.id)
      ? state.characters.filter((x) => !state.members.some((m) => m.id === x.ownerId && m.connected))
      : [];

  async function claim(c: Character) {
    setClaimNote(null);
    try {
      const { claimed } = await store.request('character:claim', { characterId: c.id });
      if (claimed) onClose();
      else setClaimNote('The Dungeon Master has been asked to give you this character.');
    } catch (e) {
      setClaimNote((e as Error).message);
    }
  }

  async function importPdf(file: File | undefined) {
    if (!file || !rules) return;
    setImportError(null);
    try {
      const { readPdfFields, sheetFromFields } = await import('./importPdf.ts');
      const fields = await readPdfFields(file);
      if (!Object.keys(fields).length) {
        setImportError('This PDF has no filled-in form fields (it may be a scan or a printed sheet). Enter the character by hand instead.');
        return;
      }
      setImported(sheetFromFields(fields, rules));
      setMode('editor');
    } catch {
      setImportError('That file couldn’t be read as a PDF character sheet.');
    }
  }
  // The roll result disappears after a few seconds.
  useEffect(() => {
    if (!lastRoll) return;
    const t = setTimeout(() => setLastRoll(null), 6000);
    return () => clearTimeout(t);
  }, [lastRoll]);

  const save = async (c: Character) => {
    await store.request('character:save', { character: c });
  };
  const saveAndShow = async (c: Character) => {
    await save(c);
    setMode('sheet');
    if (!character) onClose();
  };
  const rollDice = async (label: string, groups: { count: number; sides: number; dropLowest?: number }[], modifier = 0) => {
    const { roll } = await store.request('dice:roll', { label, groups, modifier });
    return roll;
  };

  // Resting goes through the server: it rolls the Hit Dice, and a player's Long Rest waits for the DM.
  const isDm = game.me?.role === 'dm';
  const rest: RestActions | undefined = character
    ? {
        hitDie: (sides) => store.request('rest:hitdie', { characterId: character.id, sides }).then(({ roll }) => setLastRoll(roll)),
        short: () => store.request('rest:short', { characterId: character.id }),
        long: () => (isDm ? store.request('rest:long', { characterIds: [character.id] }) : store.request('rest:ask', { characterId: character.id })),
        asked: !!game.state?.restAsks?.some((a) => a.characterId === character.id),
        isDm,
      }
    : undefined;
  // The DM can always change levels; players level up with the XP for it or when the DM says so.
  const levelUpBlocked = character && !isDm ? levelUpProblem(character, game.state?.phase === 'playing') : null;

  async function retire() {
    if (!character) return;
    const dead = character.deathSaves.failures >= 3;
    const text = dead
      ? `${character.name} has died. Make a new character? ${character.name} stays in the game (the DM can still bring them back).`
      : `Leave ${character.name} behind and make a new character? ${character.name} stays in the game for the DM.`;
    if (!confirm(text)) return;
    await store.request('character:retire', { characterId: character.id });
    setMode('choose');
  }

  async function remove() {
    if (!character || !confirm(`Delete ${character.name}? This can't be undone (except by going back to a save point).`)) return;
    await store.request('character:delete', { characterId: character.id });
    onClose();
  }

  return (
    <div className="overlay" role="dialog" aria-modal="true">
      <div className="overlay-inner">
        {mode === 'sheet' && (
          <header className="builder-head">
            <button className="text-button" onClick={onClose}>
              <Icon name="chevronLeft" size={18} />
              Close
            </button>
          </header>
        )}
        <Suspense fallback={<p className="hint">Loading…</p>}>
        {!rules ? (
          <p className="hint">Loading the rules…</p>
        ) : mode === 'choose' ? (
          <div className="stack">
            <header className="builder-head">
              <button className="text-button" onClick={onClose}><Icon name="chevronLeft" size={18} />Back</button>
            </header>
            <h2>New character</h2>
            {claimable.length > 0 && (
              <fieldset className="claim" data-testid="claim-list">
                <legend>Played here before, on another phone?</legend>
                <p className="hint">Take your character back. If your name doesn’t match, the Dungeon Master is asked.</p>
                <ul className="list compact">
                  {claimable.map((x) => (
                    <li key={x.id}>
                      <div className="grow">
                        <strong>{x.name}</strong>
                        <div className="hint">{x.summary.classLine}</div>
                      </div>
                      <button className="button small" onClick={() => claim(x)} data-testid={`claim-${x.name}`}>
                        This is mine
                      </button>
                    </li>
                  ))}
                </ul>
                {claimNote && <p className="hint" role="status" data-testid="claim-note">{claimNote}</p>}
              </fieldset>
            )}
            <button className="choice" onClick={() => setMode('quick')} data-testid="choose-quick">
              <strong>Roll me a character</strong>
              <span className="hint">A few questions (or none), real dice, and a ready level-1 character. Keep it or roll again.</span>
            </button>
            <button className="choice" onClick={() => setMode('builder')} data-testid="choose-builder">
              <strong>Create one step by step</strong>
              <span className="hint">Choose a class, origin and abilities (roll dice or use the standard numbers). The app does the maths.</span>
            </button>
            <button className="choice" onClick={() => setMode('editor')} data-testid="choose-editor">
              <strong>Enter an existing character</strong>
              <span className="hint">Already have a character on paper or in another app? Fill it in here.</span>
            </button>
            <label className="choice file-choice">
              <strong>Import a PDF character sheet</strong>
              <span className="hint">A filled-in, fillable sheet (the official one, or a D&amp;D Beyond export). You check everything before saving.</span>
              <input type="file" accept="application/pdf,.pdf" onChange={(e) => importPdf(e.target.files?.[0])} data-testid="import-pdf" />
            </label>
            {importError && <p className="error">{importError}</p>}
            <button className="text-button" onClick={() => setMode('homebrew')} data-testid="choose-homebrew">
              Make custom content first (your own species, class, spell or item)
            </button>
          </div>
        ) : mode === 'homebrew' ? (
          <div className="stack">
            <header className="builder-head">
              <button className="text-button" onClick={() => setMode(character ? 'sheet' : 'choose')}><Icon name="chevronLeft" size={18} />Back</button>
            </header>
            <h2>Custom content</h2>
            <HomebrewPanel store={store} homebrew={game.state!.homebrew} rules={rules} myId={game.me?.id ?? ''} isDm={game.me?.role === 'dm'} />
          </div>
        ) : mode === 'levelup' && character ? (
          <LevelUp character={character} rules={rules} rollDice={(label, groups, modifier) => rollDice(label, groups, modifier)} onSave={saveAndShow} onCancel={() => setMode('sheet')} />
        ) : mode === 'quick' ? (
          <QuickRoll rules={rules} rollDice={(label, groups) => rollDice(label, groups)} onSave={saveAndShow} onCancel={() => setMode('choose')} />
        ) : mode === 'builder' ? (
          <CharacterBuilder rules={rules} rollDice={(label, groups) => rollDice(label, groups)} onSave={saveAndShow} onCancel={() => (character ? setMode('sheet') : setMode('choose'))} />
        ) : mode === 'editor' ? (
          <>
          {imported && !character && (
            <div className="box import-notes" data-testid="import-notes">
              <strong>Read from the PDF.</strong> Check everything below before saving.
              {imported.notes.length > 0 && (
                <ul>
                  {imported.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <CharacterEditor
            rules={rules}
            initial={character ?? imported?.character ?? undefined}
            onSave={saveAndShow}
            onCancel={() => (character ? setMode('sheet') : setMode('choose'))}
            onDelete={character ? remove : undefined}
          />
          </>
        ) : character ? (
          <>
            <CharacterSheet
              character={character}
              rules={rules}
              editable={editable}
              onSave={save}
              onEdit={() => setMode('editor')}
              onLevelUp={() => setMode('levelup')}
              levelUpBlocked={levelUpBlocked}
              encumbrance={game.state?.settings.house?.encumbrance}
              rest={rest}
              onRoll={
                editable
                  ? (label, modifier, dice) => rollDice(label, dice?.length ? dice : [{ count: 1, sides: 20 }], modifier).then(setLastRoll, () => {})
                  : undefined
              }
            />
            {editable && game.me?.role === 'player' && game.state?.phase === 'playing' && (
              <div className={`box retire ${character.deathSaves.failures >= 3 ? 'dead' : ''}`}>
                {character.deathSaves.failures >= 3 && <p><strong>{character.name} has died.</strong> A cleric’s Revivify can still bring them back; or start again with someone new.</p>}
                <button className="button small" onClick={retire} data-testid="retire-character">
                  {character.deathSaves.failures >= 3 ? 'Make a new character' : 'Retire this character, make a new one'}
                </button>
              </div>
            )}
            {lastRoll && (
              <div className="roll-toast" onClick={() => setLastRoll(null)} data-testid="roll-result">
                <strong>{lastRoll.total}</strong>
                <span>
                  {lastRoll.label.replace(/^.*?: /, '')} · {lastRoll.groups.map((g) => `${g.rolls.length}d${g.sides} (${g.rolls.join(', ')})`).join(' + ')}
                  {lastRoll.modifier ? ` ${lastRoll.modifier > 0 ? '+' : '−'} ${Math.abs(lastRoll.modifier)}` : ''}
                </span>
              </div>
            )}
          </>
        ) : null}
        </Suspense>
      </div>
    </div>
  );
}

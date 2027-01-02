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
const CharacterBuilder = lazy(() => import('./CharacterBuilder.tsx').then((m) => ({ default: m.CharacterBuilder })));
const CharacterEditor = lazy(() => import('./CharacterEditor.tsx').then((m) => ({ default: m.CharacterEditor })));
const QuickRoll = lazy(() => import('./QuickRoll.tsx').then((m) => ({ default: m.QuickRoll })));
const LevelUp = lazy(() => import('./LevelUp.tsx').then((m) => ({ default: m.LevelUp })));

type Mode = 'sheet' | 'choose' | 'builder' | 'editor' | 'quick' | 'levelup';

/**
 * Everything about one character, as a full-screen panel: create one (guided or
 * by entering an existing one), view the sheet, edit it.
 */
export function CharacterScreen({
  store,
  character,
  editable,
  onClose,
  learn,
}: {
  store: GameStore;
  character: Character | null;
  editable: boolean;
  onClose: () => void;
  /** Learning a class at a place: straight to a quick character of one of these. */
  learn?: string[];
}) {
  const game = useGame(store);
  const rules = useRules(game.state?.homebrew);
  const [mode, setMode] = useState<Mode>(learn ? 'quick' : character ? 'sheet' : 'choose');
  const [lastRoll, setLastRoll] = useState<DiceRoll | null>(null);
  const [claimNote, setClaimNote] = useState<string | null>(null);
  // Back on a new phone: characters whose player isn't connected can be asked for.
  const state = game.state;
  const claimable =
    game.me?.role === 'player' && state && !state.characters.some((x) => x.ownerId === game.me?.id)
      ? state.characters.filter((x) => !state.members.some((m) => m.id === x.ownerId && m.connected))
      : [];

  async function claim(c: Character) {
    setClaimNote(null);
    try {
      await store.request('character:claim', { characterId: c.id });
      setClaimNote('The Dungeon Master has been asked to give you this character.');
    } catch (e) {
      setClaimNote((e as Error).message);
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
          <div className="sheet-form choose-how">
            <div className="topline">
              <button className="text-button back-link" onClick={onClose}>
                <Icon name="chevronLeft" size={18} />
                Back
              </button>
            </div>
            <h1 className="page-title">Make your character</h1>
            <hr />
            {claimable.length > 0 && (
              <fieldset className="claim" data-testid="claim-list">
                <legend>Played here before, or made by the Dungeon Master?</legend>
                <p className="hint">Take one of these characters. If it was someone else's, the Dungeon Master is asked.</p>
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
            <div className="ways">
              <button className="card choice way on" onClick={() => setMode('builder')} data-testid="choose-builder">
                <span className="icon-ring" aria-hidden="true">
                  <Icon name="feather" size={22} />
                </span>
                <span className="grow">
                  <strong>Step by step</strong>
                  <span className="way-text">Choose who they are, about ten minutes. The app does the maths.</span>
                </span>
                <Icon name="chevronRight" size={18} />
              </button>
              <button className="card choice way" onClick={() => setMode('quick')} data-testid="choose-quick">
                <span className="icon-ring" aria-hidden="true">
                  <Icon name="dice" size={22} />
                </span>
                <span className="grow">
                  <strong>Roll me one</strong>
                  <span className="way-text">A ready character in a moment. Keep it or roll again.</span>
                </span>
                <Icon name="chevronRight" size={18} />
              </button>
            </div>
            <div className="grow" />
            <div className="sheet-actions">
              <button className="text-button" onClick={() => setMode('editor')} data-testid="choose-editor">
                I already have a character (from paper or another app)
              </button>
            </div>
          </div>
        ) : mode === 'levelup' && character ? (
          <LevelUp character={character} rules={rules} rollDice={(label, groups, modifier) => rollDice(label, groups, modifier)} onSave={saveAndShow} onCancel={() => setMode('sheet')} />
        ) : mode === 'quick' ? (
          <QuickRoll
            rules={rules}
            rollDice={(label, groups) => rollDice(label, groups)}
            classes={learn}
            onSave={learn ? async (c) => (await store.request('school:learn', { character: c }), onClose()) : saveAndShow}
            onCancel={learn ? onClose : () => setMode('choose')}
          />
        ) : mode === 'builder' ? (
          <CharacterBuilder rules={rules} rollDice={(label, groups) => rollDice(label, groups)} onSave={saveAndShow} onCancel={() => (character ? setMode('sheet') : setMode('choose'))} />
        ) : mode === 'editor' ? (
          <CharacterEditor
            rules={rules}
            initial={character ?? undefined}
            onSave={saveAndShow}
            onCancel={() => (character ? setMode('sheet') : setMode('choose'))}
            onDelete={character ? remove : undefined}
          />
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

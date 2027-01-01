import { useState } from 'react';
import type { RoomState, StrikeWith, Token } from '../../../shared/protocol.ts';
import type { RulesMonster } from '../../../shared/rules.ts';
import type { GameStore } from '../game.ts';
import { useRules } from '../rules/index.ts';
import type { DiceAsk, WaitingFor } from '../socket.ts';
import { useMonsters } from './monsters.ts';
import { parseDamageText } from './fight.ts';
import { kitOf } from './kit.ts';
import { Icon } from './Icon.tsx';
import { TokenFace } from './TokenFace.tsx';

// Reactions: the one card for Shield, an Opportunity Attack and Counterspell, and what the DM
// and the Main Screen see while the fight waits for the answer.

/** What a creature can strike with from close by, the best first: its owner's weapons, or its stat block's attacks. */
function closeAttacks(store: GameStore, state: RoomState, token: Token, rules: ReturnType<typeof useRules>, monsters: RulesMonster[] | null): StrikeWith[] {
  const character = state.characters.find((c) => c.id === token.characterId);
  const list = character
    ? kitOf(store, state, token, character, rules).weapons.flatMap((w) => {
        if (w.saveAbility || w.reachFt <= 0 || 'bonusAction' in w || 'nick' in w) return [];
        const d = parseDamageText(kitOf(store, state, token, character, rules).damageOf(w));
        return [{ label: w.name, toHit: w.toHit, damage: d.dice, damageBonus: d.bonus, damageType: d.type, ...(w.weapon ? { weapon: w.weapon } : {}) }];
      })
    : (monsters?.find((m) => m.index === token.stats?.monster)?.actions ?? []).flatMap((a) => {
        if (a.attack === undefined || !a.damage?.length || !a.reach) return [];
        const d = parseDamageText(`${a.damage[0].dice} ${a.damage[0].type}`);
        const extra = a.damage.slice(1).filter((x) => !x.conditional).map((x) => ({ ...parseDamageText(x.dice).dice[0], type: x.type })).filter((x) => x.count);
        return [{ label: a.name, toHit: a.attack, damage: d.dice, damageBonus: d.bonus, damageType: d.type, ...(extra.length ? { extra } : {}) }];
      });
  const worth = (a: StrikeWith) => a.damage.reduce((n, d) => n + (d.count * (d.sides + 1)) / 2, a.damageBonus) + a.toHit / 4;
  return list.sort((a, b) => worth(b) - worth(a)).slice(0, 4);
}

/** The question itself: what happens, the numbers, what it costs, yes or no. */
export function ReactionCard({ store, state, ask }: { store: GameStore; state: RoomState; ask: DiceAsk }) {
  const card = ask.reaction!;
  const rules = useRules(state.homebrew);
  const monsters = useMonsters();
  const [pick, setPick] = useState(0);
  const token = state.tokens.find((t) => t.id === card.tokenId);
  const other = state.tokens.find((t) => t.id === card.targetId);
  const attacks = card.kind === 'strike' && token ? closeAttacks(store, state, token, rules, monsters) : [];
  const attack = attacks[pick] ?? attacks[0];
  const face = other ?? token;
  const answer = (choice: string) => void store.answerDice(ask.askId, null, choice, choice === 'yes' && attack ? attack : undefined).catch(() => {});
  return (
    <div className="overlay dice-ask react" role="dialog" aria-modal="true" aria-labelledby="react-title" data-testid="react-ask">
      <div className="overlay-inner card stack-sm">
        <div className="react-head">
          {face && <TokenFace token={face} state={state} size={48} />}
          <h3 id="react-title">{card.title}</h3>
        </div>
        <p>
          {card.text.map((x, i) => (
            <span key={i}>{x} </span>
          ))}
        </p>
        {card.roll && (
          <div className="react-numbers">
            <b>{card.roll.hits}</b>
            <span>their attack</span>
            <b>{card.roll.ac}</b>
            <span>your Armor Class now</span>
            <b>{card.roll.then}</b>
            <span>with Shield</span>
          </div>
        )}
        {attacks.length > 1 && (
          <div className="pill-grid" role="radiogroup" aria-label="Strike with">
            {attacks.map((a, i) => (
              <button key={a.label} role="radio" aria-checked={a === attack} className={`pill ${a === attack ? 'on' : ''}`} onClick={() => setPick(i)}>
                {a.label}
              </button>
            ))}
          </div>
        )}
        <div className="button-row">
          <button className="button primary" disabled={card.kind === 'strike' && !attack} onClick={() => answer('yes')} data-testid="react-yes">
            {card.kind === 'strike' && attack ? `${card.yes} with ${attack.label}` : card.yes}
          </button>
          <button className="button" onClick={() => answer('no')} data-testid="react-no">
            {card.no}
          </button>
        </div>
        <p className="hint">{card.cost}</p>
      </div>
    </div>
  );
}

/** The fight waits for a Reaction: for whom, and (the DM) one tap to go on without. */
export function WaitingBar({ waits, onSkip }: { waits: WaitingFor[]; onSkip?: (askId: string) => void }) {
  const w = waits[0];
  if (!w) return null;
  return (
    <div className="waiting-bar" role="status" data-testid="waiting-bar">
      <Icon name="clock" size={20} />
      <span>{`Waiting for ${w.name}`}</span>
      {onSkip && (
        <>
          <em>{w.what}</em>
          <button className="button small" onClick={() => onSkip(w.askId)} data-testid="go-on">
            Go on without
          </button>
        </>
      )}
    </div>
  );
}

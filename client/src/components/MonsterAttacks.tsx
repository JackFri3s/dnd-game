import { useState } from 'react';
import { multiattackSequence, strikeStep, onTurn, inTurns, whyNotNow, multiattackLeft } from './fight.ts';
import type { RoomState, Token } from '../../../shared/protocol.ts';
import { ABILITIES, ABILITY_NAMES, mod, signed, type RulesMonster } from '../../../shared/rules.ts';
import { LEGENDARY_ACTIONS } from '../../../shared/turns.ts';
import type { GameStore } from '../game.ts';
import { formatDistance, useSettings } from '../settings.ts';
import { Icon } from './Icon.tsx';
import { type Pending, useTargeting } from './targeting.ts';

/** The DM's way past what a creature has used up: one tap, for the next thing it does this turn. */
function useAnyway(state: RoomState, token: Token) {
  const turn = `${state.combat?.round}:${state.combat?.turn}:${token.id}`;
  const [past, setPast] = useState<string | null>(null);
  return { on: past === turn, allow: () => setPast(turn), done: () => setPast(null) };
}

/** Says plainly that a creature has attacked (or used its Action), with the DM's way past it. */
function SpentNote({ why, anyway }: { why: string; anyway?: ReturnType<typeof useAnyway> }) {
  return (
    <div className="spent-note" data-testid="spent-note">
      <Icon name="check" size={18} />
      <strong className="grow">{anyway?.on ? 'One more, past the rules' : why}</strong>
      {anyway && !anyway.on && (
        <button className="button small" onClick={anyway.allow} data-testid="attack-anyway">Attack anyway</button>
      )}
    </div>
  );
}

/** What a monster's attack does when aimed: the target, the roll, the damage. */
function attackAim(token: Token, a: RulesMonster['actions'][number]): Pending | null {
  return a.attack !== undefined && a.damage?.length ? { kind: 'attack', attackerId: token.id, ...strikeStep(a) } : null;
}

/** Several attacks in a row against one target: what is left of a Multiattack. */
function sequenceAim(token: Token, sequence: ReturnType<typeof multiattackSequence>): Pending {
  return {
    kind: 'attack',
    attackerId: token.id,
    label: 'Multiattack',
    toHit: sequence[0].toHit,
    damage: sequence[0].damage,
    rangeFt: Math.max(...sequence.map((x) => x.rangeFt)),
    melee: sequence.every((x) => x.melee),
    sequence,
  };
}

/** A monster's saving-throw action (a breath, a poison spray), aimed like an attack. */
function saveAim(token: Token, a: RulesMonster['actions'][number]): Pending | null {
  if (!a.dc) return null;
  const main = a.damage?.[0];
  return {
    kind: 'save',
    attackerId: token.id,
    label: a.name,
    ability: a.dc.ability,
    dc: a.dc.value,
    damage: main ? `${main.dice} ${main.type}` : '',
    half: /half as much/i.test(a.desc),
    condition: a.desc.match(/(?:has|have) the (Blinded|Charmed|Deafened|Frightened|Grappled|Incapacitated|Paralyzed|Poisoned|Prone|Restrained|Stunned) condition/)?.[1].toLowerCase(),
    rangeFt: a.range?.normal ?? a.reach ?? 60,
  };
}

/** A monster's spells are only words in its stat block: this says it casts one, for whoever may Counterspell it. */
function CastingButton({ store, token, why, anyway }: { store: GameStore; token: Token; why: string | null; anyway: ReturnType<typeof useAnyway> }) {
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const say = () => {
    setBusy(true);
    store
      .request('combat:casting', { tokenId: token.id, ...(anyway.on ? { anyway: true } : {}) })
      .then((r) => setSaid(r.stopped ? 'Stopped by Counterspell: nothing happens, and its Action is used.' : 'Nobody stops it: go ahead with the spell.'), (e: Error) => setSaid(e.message))
      .finally(() => (setBusy(false), anyway.done()));
  };
  return (
    <>
      <button className="button block" disabled={busy || (!!why && !anyway.on)} onClick={say} data-testid="casts-spell">
        <Icon name="sparkle" size={18} />
        It casts a spell
      </button>
      {said && <p className="hint" role="status">{said}</p>}
    </>
  );
}

/** A monster's attacks as cards: to hit, damage and reach, and a button to aim it (or why it can't now). */
export function AttackCards({ store, state, monster, token, targeting }: { store: GameStore; state: RoomState; monster: RulesMonster; token: Token; targeting: ReturnType<typeof useTargeting> }) {
  const { unit } = useSettings();
  const fmt = (ft: number) => formatDistance(ft, unit);
  const anyway = useAnyway(state, token);
  const actions = [...monster.actions, ...monster.bonusActions].filter((a) => (a.attack !== undefined && a.damage?.length) || a.dc);
  const why = whyNotNow(state, token, monster);
  const sequence = anyway.on ? multiattackSequence(monster) : multiattackLeft(state, token, monster);
  const start = (p: Pending) => targeting.start(anyway.on ? { ...p, anyway: true, onDone: async () => anyway.done() } : p);
  // (its spells: only its own turn's Action is counted)
  const noSpell = onTurn(state, token) ? whyNotNow(state, token, monster, 'Spellcasting') : null;
  return (
    <div className="attack-cards">
      {why && <SpentNote why={why} anyway={anyway} />}
      {monster.actions.some((a) => /spellcasting/i.test(a.name)) && <CastingButton store={store} token={token} why={noSpell} anyway={anyway} />}
      {sequence.length > 1 && (
        <div className="attack-card lead">
          <span className="attack-big">
            <b>{sequence.length}</b>
            <small>attacks</small>
          </span>
          <span className="grow">
            <strong>Multiattack</strong>
            <span className="hint">{sequence.map((x) => x.label).join(', ')}</span>
          </span>
          <button className="button primary" onClick={() => start(sequenceAim(token, sequence))} aria-label="Multiattack">
            Attack
          </button>
        </div>
      )}
      {actions.map((a) => {
        const aim = attackAim(token, a) ?? saveAim(token, a);
        if (!aim) return null;
        const main = a.damage?.[0];
        const off = anyway.on ? null : a.dc && a.attack === undefined ? whyNotNow(state, token, monster, a.name) : why;
        const where = a.range ? (a.range.long ? `${fmt(a.range.normal)} / ${fmt(a.range.long)}` : fmt(a.range.normal)) : `reach ${fmt(a.reach ?? 5)}`;
        return (
          <div key={a.name} className="attack-card">
            <span className="attack-big">
              {a.dc && a.attack === undefined ? (
                <>
                  <b>{`DC ${a.dc.value}`}</b>
                  <small>{a.dc.ability.toUpperCase()}</small>
                </>
              ) : (
                <>
                  <b>{signed(a.attack!)}</b>
                  <small>to hit</small>
                </>
              )}
            </span>
            <span className="grow">
              <strong>{a.name}</strong>
              <span className="hint">{off ?? [main ? `${main.dice} ${main.type}` : '', where].filter(Boolean).join(' · ')}</span>
            </span>
            <button className="button" disabled={!!off} onClick={() => start(aim)} aria-label={`${a.dc && a.attack === undefined ? 'Use' : 'Attack with'} ${a.name}`}>
              {a.dc && a.attack === undefined ? 'Use' : 'Attack'}
            </button>
          </div>
        );
      })}
    </div>
  );
}

/** A monster's stat block, with buttons to attack a target. `dm`: with the way past what it has used up. */
export function MonsterBlock({ store, state, monster, token, targeting, dm }: { store: GameStore; state: RoomState; dm?: boolean; monster: RulesMonster; token: Token; targeting: ReturnType<typeof useTargeting> }) {
  const { unit } = useSettings();
  const used = token.legendary ?? { actions: 0, resist: 0 };
  const resistMax = monster.traits.some((t) => t.name.startsWith('Legendary Resistance')) ? Number(monster.traits.find((t) => t.name.startsWith('Legendary Resistance'))!.desc.match(/(\d+)\/Day/)?.[1] ?? 3) : 0;
  const setUsed = (v: { actions?: number; resist?: number }) => store.request('monster:legendary', { tokenId: token.id, ...v }).catch(() => {});
  const actions = [...monster.actions, ...monster.bonusActions];
  const anyway = useAnyway(state, token);
  const why = whyNotNow(state, token, monster);
  const sequence = anyway.on ? multiattackSequence(monster) : multiattackLeft(state, token, monster);
  const start = (p: Pending) => targeting.start(anyway.on ? { ...p, anyway: true, onDone: async () => anyway.done() } : p);
  const fighting = inTurns(state, token);
  const noLegendary = !fighting ? null : onTurn(state, token) ? "Only after someone else's turn" : used.actions >= LEGENDARY_ACTIONS ? 'None left this round' : null;
  return (
    <div className="monster-block" data-testid="monster-block">
      <div className="hint">
        {monster.size} {monster.type}, {monster.alignment} · CR {monster.cr} · AC {monster.ac} · speed{' '}
        {Object.entries(monster.speed).map(([k, v]) => `${k === 'walk' ? '' : `${k} `}${formatDistance(v, unit)}`).join(', ')}
      </div>
      <div className="monster-abilities">
        {ABILITIES.map((a) => (
          <span key={a}>
            <span className="field-label">{a}</span> {monster.abilities[a]} ({signed(mod(monster.abilities[a]))})
          </span>
        ))}
      </div>
      {monster.senses && <div className="hint">{monster.senses}</div>}
      {[...monster.resistances.map((r) => `resists ${r}`), ...monster.immunities.map((r) => `immune to ${r}`)].length > 0 && (
        <div className="hint">{[...monster.resistances.map((r) => `resists ${r}`), ...monster.immunities.map((r) => `immune to ${r}`)].join(' · ')}</div>
      )}
      {monster.traits.map((t) => (
        <p key={t.name} className="prose">
          <strong>{t.name}.</strong> {t.desc}
        </p>
      ))}
      {resistMax > 0 && (
        <div className="row concentration-row" data-testid="legendary-resistance">
          <span className="grow">
            Legendary Resistance: {resistMax - used.resist} of {resistMax} left today <span className="hint">(turn a failed save into a success)</span>
          </span>
          <button className="button small" disabled={used.resist >= resistMax} onClick={() => setUsed({ resist: used.resist + 1 })}>
            Use one
          </button>
          {used.resist > 0 && (
            <button className="button small" onClick={() => setUsed({ resist: 0 })} title="A new day">
              Reset
            </button>
          )}
        </div>
      )}
      {monster.legendary.length > 0 && (
        <div className="stack-sm legendary" data-testid="legendary-actions">
          <div className="row">
            <strong className="grow">Legendary actions</strong>
            <span className="pips" aria-label={`${LEGENDARY_ACTIONS - used.actions} of ${LEGENDARY_ACTIONS} left this round`}>
              {Array.from({ length: LEGENDARY_ACTIONS }, (_, i) => (
                <span key={i} className={`pip ${i < LEGENDARY_ACTIONS - used.actions ? 'on' : ''}`} />
              ))}
            </span>
            {noLegendary && <span className="hint">{noLegendary}</span>}
          </div>
          <p className="hint small">Used right after another creature's turn; {LEGENDARY_ACTIONS} per round, back at the start of its turn.</p>
          {monster.legendary.map((l) => {
            // "...makes one Rend attack": the attack it names.
            const named = monster.actions.find((a) => a.attack !== undefined && a.damage?.length && new RegExp(`\\b${a.name}\\b`, 'i').test(l.desc));
            return (
              <div key={l.name} className="monster-action">
                <p className="prose">
                  <strong>{l.name}.</strong> {l.desc}
                </p>
                {(named || fighting) && <button
                  className="button small"
                  disabled={!!noLegendary}
                  onClick={() => (named ? targeting.start({ ...attackAim(token, named)!, label: `${l.name} (${named.name})`, legendary: true }) : setUsed({ actions: used.actions + 1 }))}
                  data-testid={`legendary-${l.name}`}
                >
                  Use{named ? `: ${named.name}` : ''}
                </button>}
              </div>
            );
          })}
        </div>
      )}
      {why && <SpentNote why={why} anyway={dm ? anyway : undefined} />}
      {sequence.length > 1 && (
        <button
          className="button primary block"
          onClick={() => start(sequenceAim(token, sequence))}
          data-testid="multiattack"
        >
          Multiattack ({sequence.map((x) => x.label).join(', ')})
        </button>
      )}
      {actions.map((a) => {
        const noSave = a.dc && !anyway.on ? whyNotNow(state, token, monster, a.name) : null;
        return (
          <div key={a.name} className="monster-action">
            <p className="prose">
              <strong>{a.name}.</strong> {a.desc}
            </p>
            {attackAim(token, a) && (
              <button className="button small primary" disabled={!!why && !anyway.on} onClick={() => start(attackAim(token, a)!)}>
                Attack with {a.name}
              </button>
            )}
            {a.dc && (
              <button className="button small primary" disabled={!!noSave} title={noSave ?? undefined} onClick={() => start(saveAim(token, a)!)}>
                {a.name}: DC {a.dc.value} {ABILITY_NAMES[a.dc.ability]} save
              </button>
            )}
            {noSave && <span className="hint">{noSave}</span>}
          </div>
        );
      })}
    </div>
  );
}

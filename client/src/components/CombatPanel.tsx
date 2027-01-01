import { kindName, packKind, several, turnPlaces } from '../../../shared/groups.ts';
import { downState } from '../down.ts';
import { useEffect, useState, type ReactNode } from 'react';
import { TurnFace } from './TurnFace.tsx';
import { GroupTurn, type GroupOnMap } from './GroupTurn.tsx';
import { MonsterHelper } from './MonsterHelper.tsx';
import { combatInfo, hpOfToken, whyNotNow } from './fight.ts';
import { HelpButton } from './RulesHelp.tsx';
import type { DiceRoll, RoomState } from '../../../shared/protocol.ts';
import type { GameStore } from '../game.ts';
import { formatDistance, useSettings } from '../settings.ts';
import { Icon } from './Icon.tsx';
import { useMonsters } from './monsters.ts';
import { useTargeting } from './targeting.ts';
import { TargetBar } from './TargetBar.tsx';
import { RollResult } from './RollResult.tsx';
import { TurnOptions } from './CombatBar.tsx';
import { TurnFaces } from './InitiativeBar.tsx';
import { HpChange, TurnLeft } from './TurnUse.tsx';
import { AttackCards, MonsterBlock } from './MonsterAttacks.tsx';

// DM: running the fight.

export function CombatPanel({
  store,
  state,
  onSelect,
  onRoll,
  targeting,
  group,
  calm,
}: {
  store: GameStore;
  state: RoomState;
  onSelect: (id: string) => void;
  group?: GroupOnMap;
  onRoll?: (r: DiceRoll) => void;
  targeting?: ReturnType<typeof useTargeting>;
  /** On a phone: one thing to do, the turn order and everything else about the creature behind a tap. */
  calm?: boolean;
}) {
  const { combat, current, used } = combatInfo(state);
  const { unit } = useSettings();
  const [statBlock, setStatBlock] = useState(false);
  const [opened, setOpened] = useState<string[]>([]);
  const [wholeOrder, setWholeOrder] = useState(false);
  const [about, setAbout] = useState(false);
  const monsters = useMonsters();
  const [error, setError] = useState<string | null>(null);
  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: Error) => setError(e.message));
  // Not the tokens parked because their player left the game.
  const fighters = state.tokens.filter((t) => !t.left);
  // (on a phone what the last one rolled stands here, and goes with its turn)
  useEffect(() => { if (calm) targeting?.clearResult(); }, [current?.id, combat?.round]); // eslint-disable-line react-hooks/exhaustive-deps
  const [chosen, setChosen] = useState<string[]>(() => fighters.map((t) => t.id));
  const [surprised, setSurprised] = useState<string[]>([]);
  if (!combat) {
    return (
      <div className="stack-sm" data-testid="combat-panel">
        <p className="hint">Who is in the fight? Monsters and NPCs roll initiative at once; players roll on their phones.</p>
        <div className="pill-grid">
          {fighters.map((t) => (
            <button key={t.id} className={`pill ${chosen.includes(t.id) ? 'prof on' : ''}`} onClick={() => setChosen(chosen.includes(t.id) ? chosen.filter((x) => x !== t.id) : [...chosen, t.id])}>
              {t.name}
            </button>
          ))}
        </div>
        <SurpriseFold fold={!!calm}>
        <div className="pill-grid" data-testid="surprised">
          {fighters
            .filter((t) => chosen.includes(t.id))
            .map((t) => (
              <button key={t.id} className={`pill ${surprised.includes(t.id) ? 'on' : ''}`} onClick={() => setSurprised(surprised.includes(t.id) ? surprised.filter((x) => x !== t.id) : [...surprised, t.id])}>
                {surprised.includes(t.id) ? 'Surprised: ' : ''}
                {t.name}
              </button>
            ))}
        </div>
        </SurpriseFold>
        {error && <p className="error">{error}</p>}
        <div className="fight-foot">
          <button className="button primary block" disabled={!chosen.length} onClick={() => run(store.request('combat:start', { tokenIds: chosen, surprised: surprised.filter((id) => chosen.includes(id)) }))} data-testid="start-combat">
            Roll for initiative!
          </button>
        </div>
      </div>
    );
  }

  // Several of one kind at once, unless the DM plays them one by one.
  const kind = current && packKind(current);
  const apart = !!kind && !!combat.apart?.includes(kind);
  const grouped = !!group && !!combat.together?.length && !apart;
  const endFight = () => void (confirm('End the fight?') && run(store.request('combat:end', {})));
  const setApart = (value: boolean) => current && run(store.request('combat:apart', { tokenId: current.id, apart: value }));
  const turnRow = (e: { tokenId: string; init: number | null }, inPack = false) => {
    const t = state.tokens.find((x) => x.id === e.tokenId);
    if (!t) return null;
    const hp = hpOfToken(state, t);
    const now = current?.id === t.id;
    // Dying (death saves) or dead/out: said in words, as on the Main Screen.
    const down = downState(t, state);
    return (
      <li key={e.tokenId} className={`${now && !inPack ? 'current-row' : ''} ${inPack ? 'in-pack' : ''}`}>
        <TurnFace state={state} tokens={[t]} size={28} />
        <button className="link grow turn-name" onClick={() => onSelect(t.id)}>
          <span translate="no">{t.name}</span>
          {now && !inPack && <span className="now"> · now</span>}
          {down === 'dying' ? <span className="down-text"> · dying</span> : down === 'stable' ? <span className="hint"> · stable</span> : down === 'out' ? <span className="down-text"> · dead</span> : null}
        </button>
        {hp && (
          <span className="init-hp" title={`${hp.current} of ${hp.max} hit points`}>
            <span className={`hp-meter ${hp.max && hp.current / hp.max <= 0.25 ? 'low' : ''}`} aria-hidden="true">
              <span style={{ width: `${hp.max ? Math.max(0, Math.min(100, (hp.current / hp.max) * 100)) : 0}%` }} />
            </span>
            {hp.current}/{hp.max}
          </span>
        )}
        {e.init === null ? (
          <button className="button small" onClick={() => run(store.request('combat:initiative', { tokenId: t.id }))}>Roll</button>
        ) : null}
        <input
          className="qty init-input"
          type="number"
          value={e.init ?? ''}
          placeholder="–"
          onChange={(ev) => ev.target.value !== '' && run(store.request('combat:initiative', { tokenId: t.id, value: Number(ev.target.value) }))}
          aria-label={`Initiative for ${t.name}`}
        />
      </li>
    );
  };
  const monster = current?.stats?.monster && monsters ? monsters.find((x) => x.index === current.stats!.monster) : undefined;
  const hpNow = current ? hpOfToken(state, current) : null;
  const acNow = current ? (current.characterId ? state.characters.find((c) => c.id === current.characterId)?.summary.ac : current.stats?.ac) : undefined;
  const places = turnPlaces(combat.order, (id) => state.tokens.find((t) => t.id === id), combat.apart);
  const order = (
    <>
      <div className="section-head">
        <h3 className="section-title grow">{combat.round === 0 ? 'Rolling initiative' : 'Turn order'}</h3>
        <button className="text-button" onClick={endFight} data-testid="end-fight">
          End the fight
        </button>
      </div>
      <ul className="list turn-order">
        {places.map((place) => {
          const tokens = place.flatMap((e) => state.tokens.find((t) => t.id === e.tokenId) ?? []);
          if (tokens.length < 2) return place.map((e) => turnRow(e));
          // Monsters of one kind in one row: how many still stand, each one's hit points at a glance; open it for each by name.
          const [first] = tokens;
          const up = tokens.filter((t) => (hpOfToken(state, t)?.current ?? 1) > 0);
          const open = opened.includes(first.id);
          const now = !!current && tokens.includes(current);
          return [
            <li key={`all-${first.id}`} className={`turn-pack ${now ? 'current-row' : ''}`}>
              <button className="turn-open" onClick={() => setOpened(open ? opened.filter((x) => x !== first.id) : [...opened, first.id])} aria-expanded={open} data-testid={`pack-${kindName(first.name)}`}>
                <TurnFace state={state} tokens={up.length ? up : tokens} size={28} />
                <span className="grow turn-name">
                  <span translate="no">{several(first.name)}</span>
                  {now && <span className="now"> · now</span>}
                  {up.length < tokens.length && <span className="hint">{` · ${up.length} of ${tokens.length} standing`}</span>}
                </span>
                <span className="pack-hp" aria-hidden="true">
                  {tokens.map((t) => {
                    const hp = hpOfToken(state, t);
                    const share = hp?.max ? Math.max(0, Math.min(1, hp.current / hp.max)) : 1;
                    return <i key={t.id} className={share <= 0.5 ? 'low' : ''}><i style={{ height: `${share * 100}%` }} /></i>;
                  })}
                </span>
                <b className="pack-init">{place[0].init ?? '–'}</b>
                <Icon name={open ? 'chevronUp' : 'chevronDown'} size={16} />
              </button>
            </li>,
            ...(open ? place.map((e) => turnRow(e, true)) : []),
          ];
        })}
      </ul>
    </>
  );
  const begin = (
    <button className="button primary block" onClick={() => run(store.request('combat:begin', {}))} data-testid="begin-combat">
      Begin the fight
    </button>
  );
  const seals = (
    <>
      {hpNow && (
        <span className="seal" title="Hit points">
          <b>{hpNow.current}</b>
          <small>{`of ${hpNow.max}`}</small>
        </span>
      )}
      {acNow !== undefined && (
        <span className="seal" title="Armor Class">
          <b>{acNow}</b>
          <small>AC</small>
        </span>
      )}
    </>
  );
  const kindOfOne = current && (monster ? `${monster.size} ${monster.type} · speed ${formatDistance(monster.speed.walk ?? current.speedFt ?? 30, unit)}` : current.kind === 'player' ? 'Plays this turn on their phone' : current.kind);
  const again = apart && !!combat.together?.length && <button className="button block" onClick={() => setApart(false)} data-testid="group-again">Back to the group</button>;
  const attacks = monster && targeting && <AttackCards key={`attacks-${current!.id}`} store={store} state={state} monster={monster} token={current!} targeting={targeting} />;
  const statBlockPart = monster && targeting && (
    <>
      <button className="text-button" onClick={() => setStatBlock(!statBlock)} aria-expanded={statBlock} data-testid="stat-block-toggle">
        {statBlock ? 'Hide the stat block' : 'Stat block'}
      </button>
      {statBlock && <MonsterBlock dm store={store} state={state} monster={monster} token={current!} targeting={targeting} />}
    </>
  );
  const endTurn = (primary: boolean, words: string) => (
    <button className={`button ${primary ? 'primary' : ''}`} onClick={() => run(store.request('combat:next', { of: current!.id }))} data-testid="next-turn">
      {words}
    </button>
  );
  const panel = { 'data-testid': 'combat-panel', 'data-turn': `${combat.round}:${combat.turn}`, 'data-now': current?.id };

  if (calm) {
    const waiting = combat.order.filter((e) => e.init === null).flatMap((e) => state.tokens.find((t) => t.id === e.tokenId) ?? []);
    // Every monster is down: ending the fight is what comes next.
    const foes = combat.order.flatMap((e) => state.tokens.find((t) => t.id === e.tokenId && t.kind === 'monster') ?? []);
    const won = combat.round > 0 && foes.length > 0 && foes.every((t) => downState(t, state) === 'out');
    const result = targeting && <RollResult roll={targeting.result} onClose={targeting.clearResult} inCard />;
    const acted = !!current && (monster ? !!whyNotNow(state, current, monster) : !!used(current).action);
    return (
      <div className="stack-sm fight-panel" {...panel}>
        <button className="turn-strip" onClick={() => setWholeOrder(!wholeOrder)} aria-expanded={wholeOrder} aria-label="Turn order" data-testid="turn-strip">
          <span className="turn-round">{combat.round ? `Round ${combat.round}` : 'Turn order'}</span>
          <TurnFaces state={state} />
          <Icon name={wholeOrder ? 'chevronUp' : 'chevronDown'} size={18} />
        </button>
        {wholeOrder && order}
        {error && <p className="error">{error}</p>}
        {combat.round === 0 ? (
          <>
            {waiting.length ? (
              <ul className="list">
                {waiting.map((t) => (
                  <li key={t.id}>
                    <TurnFace state={state} tokens={[t]} size={28} />
                    <span className="grow">{`Waiting for ${t.name}`}</span>
                    <button className="button small" onClick={() => run(store.request('combat:initiative', { tokenId: t.id }))}>Roll for them</button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="hint">Everyone has rolled.</p>
            )}
            <div className="fight-foot">{begin}</div>
          </>
        ) : targeting?.pending ? (
          <TargetBar targeting={targeting} />
        ) : won ? (
          <>
            {result}
            <h2 className="fight-now-name" data-testid="fight-now">All enemies are down</h2>
            <div className="fight-foot button-row">
              <button className="button primary" onClick={endFight} data-testid="fight-over">End the fight</button>
              {current && endTurn(false, 'Next turn')}
            </div>
          </>
        ) : grouped && monster ? (
          <>
            {result}
            <GroupTurn key={`${combat.round}/${kind}`} store={store} state={state} monster={monster} group={group} calm onAlone={() => setApart(true)} />
          </>
        ) : current && (
          <>
            <button className="fight-now" onClick={() => setAbout(!about)} aria-expanded={about} data-testid="fight-about">
              <span className="grow">
                <span className="fight-now-name"><span data-testid="fight-now" translate="no">{current.name}</span> <Icon name={about ? 'chevronUp' : 'chevronDown'} size={18} /></span>
                <span className="hint">{kindOfOne}</span>
              </span>
              {seals}
            </button>
            {about && (
              <div className="stack-sm fight-about">
                {hpNow && <HpChange store={store} token={current} onMore={() => onSelect(current.id)} />}
                <TurnLeft key={`use-${current.id}`} store={store} state={state} token={current} monster={monster} />
                <TurnOptions store={store} state={state} token={current} />
                {acted && attacks}
                {statBlockPart}
              </div>
            )}
            {result}
            {monster && targeting ? (
              <MonsterHelper key={current.id} store={store} state={state} token={current} monster={monster} onRoll={(r) => onRoll?.(r)} calm={{ done: acted, end: (next) => endTurn(next, 'End turn') }}>
                {again}
                {!acted && attacks}
              </MonsterHelper>
            ) : (
              <div className="fight-foot button-row">{endTurn(true, 'End turn')}</div>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="stack-sm fight-panel" {...panel}>
      {order}
      {combat.round === 0 && begin}
      {error && <p className="error">{error}</p>}

      {targeting?.pending && <TargetBar targeting={targeting} />}
      {grouped && monster && <GroupTurn key={`${combat.round}/${kind}`} store={store} state={state} monster={monster} group={group} onAlone={() => setApart(true)} />}
      {current && !(grouped && monster) && (
        <>
          <hr className="rule" />
          <div className="fight-now">
            <div className="grow">
              <h2 className="fight-now-name" data-testid="fight-now">{current.name}</h2>
              <div className="hint">{kindOfOne}</div>
            </div>
            {seals}
          </div>
          {hpNow && <HpChange store={store} token={current} onMore={() => onSelect(current.id)} />}
          {monster && targeting && (
            <>
              <div className="section-head">
                <h3 className="section-title grow">Attacks</h3>
              </div>
              {again}
              <MonsterHelper key={current.id} store={store} state={state} token={current} monster={monster} onRoll={(r) => onRoll?.(r)} />
              {attacks}
            </>
          )}
          <h3 className="label-caps">This turn</h3>
          <TurnLeft key={`use-${current.id}`} store={store} state={state} token={current} monster={monster} />
          <TurnOptions store={store} state={state} token={current} />
          {statBlockPart}
          <div className="fight-foot button-row">
            {endTurn(true, `End ${current.kind === 'player' ? current.name : `the ${current.name}`}'s turn`)}
          </div>
        </>
      )}
    </div>
  );
}

/** Who may be surprised: on a phone behind a line of its own, most fights have nobody. */
function SurpriseFold({ fold, children }: { fold: boolean; children: ReactNode }) {
  const words = <>Caught off guard? Surprised creatures roll initiative with disadvantage. <HelpButton term="surprise" /></>;
  if (!fold) return <><p className="hint">{words}</p>{children}</>;
  return (
    <details className="more">
      <summary>Somebody is surprised</summary>
      <p className="hint">{words}</p>
      {children}
    </details>
  );
}

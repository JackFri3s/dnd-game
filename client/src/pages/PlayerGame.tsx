import { SCHOOL_CLASSES, schoolAt } from '../../../shared/schools.ts';
import { useArt } from '../art.ts';
import { sameSide, spellsOn } from '../../../shared/spells.ts';
import { toUnits } from '../../../shared/geometry.ts';
import { feetBetween } from '../../../shared/grid.ts';
import { downState } from '../down.ts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { doorState, reachesDoor, type Entrance } from '../../../shared/places.ts';
import type { Member, RoomState } from '../../../shared/protocol.ts';
import type { GameStore } from '../game.ts';
import { formatDistance, settingsLink, usePanelSide, useSettings } from '../settings.ts';
import { useStrikes } from '../components/Strikes.tsx';
import { seeAll } from '../camera.ts';
import { MapBoard } from '../components/MapBoard.tsx';
import type { Camera } from '../components/mapboard/types.ts';
import { ActionPanel, AimBar, useAim, useLocalHighlight } from '../components/Actions.tsx';
import { Vitals, isDown } from '../components/Vitals.tsx';
import { CombatBar, TurnOptions } from '../components/CombatBar.tsx';
import { MonsterBlock } from '../components/MonsterAttacks.tsx';
import { RollResult } from '../components/RollResult.tsx';
import { TargetBar } from '../components/TargetBar.tsx';
import { useMonsters } from '../components/monsters.ts';
import { useTargeting } from '../components/targeting.ts';
import { combatInfo } from '../components/fight.ts';
import type { Token } from '../../../shared/protocol.ts';
import { FightSheet, WhichOne, pickHead, type Pick } from '../components/FightSheet.tsx';
import { StuckDoorBar, TrapBar } from '../components/DoorActions.tsx';
import { useRules } from '../rules/index.ts';
import { CharacterScreen } from '../characters/CharacterScreen.tsx';
import { RealDiceToggle } from '../components/RealDiceToggle.tsx';
import { openRulesHelp } from '../components/RulesHelp.tsx';
import { useFullscreen } from '../wakeLock.ts';
import { WallWayBar } from '../components/WallWay.tsx';
import { BagScreen, NearbyBar, ShopScreen } from '../components/Treasure.tsx';
import { QuestLog, RecapOverlay, TalkBar, useBubbles } from '../components/Story.tsx';
import { shopAt } from '../../../shared/shops.ts';
import { HandoutPopup, PlayerHandouts, PlayerMessages, TableHandout, useNewHandout, useSeen } from '../components/Handouts.tsx';
import { AttemptResult, RollAsk, SomethingElse } from '../components/Attempts.tsx';
import { RollToasts } from '../components/RollToasts.tsx';
import { Icon } from '../components/Icon.tsx';
import { CarryCode } from '../components/Install.tsx';
import { useCovered } from '../components/useCovered.ts';
import type { Character } from '../../../shared/rules.ts';
import { TableSound } from '../components/TableSound.tsx';
import { read, write } from '../socket.ts';

/** A player's phone during play: their own view of the map, and their token's controls. */
export function PlayerGame({
  store,
  me,
  state,
  onSwitchRole,
}: {
  store: GameStore;
  me: Member;
  state: RoomState;
  onSwitchRole: () => void;
}) {
  const myCharacter = state.characters.find((c) => c.ownerId === me.id) ?? null;
  // Your character's token (and any creatures you summoned, which you can switch to).
  const myTokens = state.tokens.filter((t) => t.ownerId === me.id);
  const myToken = myTokens.find((t) => myCharacter && t.characterId === myCharacter.id) ?? myTokens.find((t) => t.kind === 'player') ?? myTokens[0] ?? null;
  // A newcomer standing where a class is taught may learn it (until their first fight).
  const school = me.isNew && !state.combat && state.place && myToken ? schoolAt(state.place, myToken) : null;
  const [activeId, setActiveId] = useState<string | null>(null);
  const summon = activeId ? myTokens.find((t) => t.id === activeId && t.summon) ?? null : null;
  const [peekId, setPeekId] = useState<string | null>(null);
  const peek = peekId ? state.tokens.find((t) => t.id === peekId) ?? null : null;
  const [camera, setCamera] = useState<Camera>(() => {
    const at = myToken ? { x: myToken.x, y: myToken.y } : state.view;
    return { ...at, scale: 56 };
  });
  const [menu, setMenu] = useState(false);
  const [carrying, setCarrying] = useState(false);
  const side = usePanelSide();
  // The actions card can be tucked away to see more of the map.
  const [tucked, setTucked] = useState(false);
  const [showCharacter, setShowCharacter] = useState(false);
  const [learning, setLearning] = useState<string[] | null>(null);
  const [showShop, setShowShop] = useState(false);
  const [showBag, setShowBag] = useState(false);
  const [showQuests, setShowQuests] = useState(false);
  const [talkTo, setTalkTo] = useState<string | null>(null);
  const person = talkTo ? state.tokens.find((t) => t.id === talkTo) ?? null : null;
  const [recapSeen, setRecapSeen] = useState<string | null>(null);
  const [showMessages, setShowMessages] = useState(false);
  const [showHandouts, setShowHandouts] = useState(false);
  const [newHandout, seenHandouts] = useNewHandout(state);
  const lastFromDm = Math.max(0, ...state.messages.filter((m) => m.fromDm).map((m) => m.at));
  const [unreadMessages, readMessages] = useSeen(`dnd.seen.msg.${state.code}`, lastFromDm);
  // Playing from home: the Main Screen's view, its dice and handouts, and sound, on this device.
  const { sound, unit } = useSettings();
  const wantsSound = sound !== 'off';
  const [home, setHome] = useState(() => read('dnd.home') === 'on');
  const [tableView, setTableView] = useState(home);
  const [handoutClosed, setHandoutClosed] = useState<string | null>(null);
  const bubbles = useBubbles(state);
  const newQuests = state.quests.filter((q) => q.status === 'offered').length;
  const rules = useRules(state.homebrew);
  const highlight = useLocalHighlight();
  const aimState = useAim(store, state, highlight);
  const targeting = useTargeting(store, state, highlight);
  const strikes = useStrikes(store);
  const { current, movedFt } = combatInfo(state);
  const [error, setError] = useState<string | null>(null);
  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: Error) => setError(e.message));
  // An error is about what was just tried: it goes after a while, and when the turn moves on.
  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 8000);
    return () => clearTimeout(t);
  }, [error]);
  useEffect(() => setError(null), [state.combat?.turn, state.combat?.round]);
  // In a fight: whom or where the player tapped, to choose what to do there. Another turn starts afresh.
  const [pick, setPick] = useState<Pick | null>(null);
  useEffect(() => {
    setPick(null);
    targeting.clearResult();
  }, [state.combat?.turn, state.combat?.round, state.placeId]); // eslint-disable-line react-hooks/exhaustive-deps
  const dm = state.members.find((m) => m.role === 'dm');
  const fullscreen = useFullscreen();
  const [entrance, setEntrance] = useState<Entrance | null>(null);
  const [asked, setAsked] = useState(false);
  // Someone or some spot tapped in a fight: a way in or a talk still open makes room for it.
  useEffect(() => {
    if (!pick) return;
    setEntrance(null);
    setTalkTo(null);
  }, [pick]);
  // A door that wouldn't open: force it, or pick the lock.
  const [stuckDoor, setStuckDoor] = useState<string | null>(null);
  const [trapId, setTrapId] = useState<string | null>(null);
  const trap = trapId ? state.traps?.find((t) => t.id === trapId) : undefined;
  // At 0 hit points: no moving, attacking or casting, only death saves.
  const down = isDown(myCharacter, myToken);
  // Aiming a spell or an attack: its Cast and Cancel stay in sight even with the actions tucked away.
  const aiming = !!(aimState.aim || targeting.pending);
  // Tap who, then what: for characters in the running fight (not while playing a summoned creature).
  const picking = !!state.combat && state.combat.round > 0 && !!myToken && !!myCharacter && !down && !summon && state.combat.order.some((e) => e.tokenId === myToken.id);
  // (a finger on your own token may be the start of a move: afterwards the one picked before is back)
  const pickBefore = useRef<Pick | null>(null);

  // The phone follows your own character. Looking around stops that for a moment;
  // "Find me" (or a few quiet seconds) brings it back.
  const [following, setFollowing] = useState(true);
  const followTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lookAround = (c: Camera) => {
    setCamera(c);
    setFollowing(false);
    clearTimeout(followTimer.current);
    followTimer.current = setTimeout(() => setFollowing(true), 8000);
  };
  useEffect(() => () => clearTimeout(followTimer.current), []);
  useEffect(() => {
    if (following && myToken) setCamera((c) => (c.x === myToken.x && c.y === myToken.y ? c : { ...c, x: myToken.x, y: myToken.y }));
  }, [following, myToken?.x, myToken?.y]); // eslint-disable-line react-hooks/exhaustive-deps

  // A movement circle bigger than the map on this phone: zoom out until it fits (and back in
  // when it closes), so you can see how far you can go. Range circles (a 120 ft spell) keep
  // the zoom you chose.
  const boardRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  // How much of the map the floating cards cover: the camera centres on the rest.
  const cards = useCovered(boardRef, [topRef, bottomRef]);
  // The round buttons (find me, torch…) stand on the map's edge: the camera keeps clear of
  // them too, so the creatures it centres on aren't under them.
  const covered = useMemo(() => ({ ...cards, right: cards.right + 84 }), [cards]);
  // The cards grew or shrank a good deal (a menu opened, the death saves showed up): look at
  // your character again, in the middle of what's left of the map.
  const lastCovered = useRef(covered);
  useEffect(() => {
    const was = lastCovered.current;
    if (Math.abs(was.top - covered.top) + Math.abs(was.bottom - covered.bottom) + Math.abs(was.left - covered.left) + Math.abs(was.right - covered.right) < 24) return;
    lastCovered.current = covered;
    clearTimeout(followTimer.current);
    setFollowing(true);
  }, [covered]);
  const zoomedFrom = useRef<number | null>(null);
  const anyCircle = highlight.local ?? (state.highlight && myTokens.some((t) => t.id === state.highlight!.tokenId) ? state.highlight : null);
  const shownCircle = anyCircle?.kind === 'move' ? anyCircle : null;
  const circleKey = shownCircle ? `${shownCircle.tokenId}:${shownCircle.kind}:${shownCircle.feet}` : '';
  useEffect(() => {
    if (!shownCircle) {
      if (zoomedFrom.current !== null) {
        const back = zoomedFrom.current;
        setCamera((c) => ({ ...c, scale: back }));
        zoomedFrom.current = null;
      }
      return;
    }
    const t = state.tokens.find((x) => x.id === shownCircle.tokenId);
    const box = boardRef.current?.getBoundingClientRect();
    if (!t || !box) return;
    // (the squares it can reach lie within this many squares of it, diagonals too)
    const radius = 0.5 + toUnits(shownCircle.feet);
    const room = Math.min(box.width - covered.left - covered.right, box.height - covered.top - covered.bottom) / 2 - 12;
    setCamera((c) => {
      if (radius * c.scale <= room) return { ...c, x: t.x, y: t.y };
      if (zoomedFrom.current === null) zoomedFrom.current = c.scale;
      return { x: t.x, y: t.y, scale: Math.max(8, room / radius) };
    });
  }, [circleKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Someone tapped: what works on them has to show, even with the actions tucked away.
  useEffect(() => {
    if (pick) setTucked(false);
  }, [pick]);
  // On your turn the nearest enemy has to be on the screen, and so has whoever you tapped, even
  // when the sheet grew over them. The camera only moves when they aren't.
  const pickedAt = !picking || !myToken || !pick ? null : pick.kind === 'ground' ? pick.at : pick.kind === 'token' ? state.tokens.find((t) => t.id === pick.id) ?? null : null;
  const foe = picking && !aiming && current?.id === myToken?.id ? nearestFoe(state, myToken!) : null;
  const toSee = [myToken, foe, pickedAt].filter((p) => !!p).map((p) => ({ x: p.x, y: p.y }));
  const seeKey = foe || pickedAt ? JSON.stringify(toSee) : '';
  useEffect(() => {
    const box = boardRef.current?.getBoundingClientRect();
    if (!seeKey || !box || (!pickedAt && !following)) return;
    const half = { w: (box.width - covered.left - covered.right) / 2, h: (box.height - covered.top - covered.bottom) / 2 };
    setCamera((c) => {
      const inView = (p: { x: number; y: number }) => (Math.abs(p.x - c.x) + 0.5) * c.scale < half.w && (Math.abs(p.y - c.y) + 0.5) * c.scale < half.h;
      if (toSee.every(inView)) return c;
      // All of them in view: the middle between them, zoomed out no further than it takes.
      return seeAll(toSee, { w: half.w * 2, h: half.h * 2 }, { most: c.scale, least: 20 });
    });
  }, [seeKey, covered]); // eslint-disable-line react-hooks/exhaustive-deps

  // Aiming an area: once the finger is off the map and the area rests, all of it has to show
  // above the sheet. Cast (or not after all), the map goes back to your character.
  const touching = useRef(false);
  const zoomBeforeArea = useRef<number | null>(null);
  const areaKey = aimState.squares ? [...aimState.squares].join(' ') : '';
  useEffect(() => {
    if (!areaKey) return;
    let t = 0;
    const look = () => {
      if (touching.current) {
        t = window.setTimeout(look, 150);
        return;
      }
      const box = boardRef.current?.getBoundingClientRect();
      if (!box) return;
      const room = { w: box.width - covered.left - covered.right, h: box.height - covered.top - covered.bottom };
      const corners = areaKey.split(' ').map((k) => k.split(',').map(Number)).flatMap(([x, y]) => [{ x, y }, { x: x + 1, y: y + 1 }]);
      setCamera((c) => {
        if (corners.every((p) => Math.abs(p.x - c.x) * c.scale < room.w / 2 && Math.abs(p.y - c.y) * c.scale < room.h / 2)) return c;
        zoomBeforeArea.current ??= c.scale;
        return seeAll(corners, room, { most: c.scale, least: 8, pad: 1 });
      });
    };
    t = window.setTimeout(look, 350);
    return () => clearTimeout(t);
  }, [areaKey, covered]);
  const aimingArea = !!aimState.aim;
  useEffect(() => {
    if (aimingArea) return;
    // (after a moment to see what it did)
    const t = setTimeout(() => {
      const back = zoomBeforeArea.current;
      zoomBeforeArea.current = null;
      if (back !== null && myToken) setCamera({ x: myToken.x, y: myToken.y, scale: back });
    }, 2500);
    return () => clearTimeout(t);
  }, [aimingArea]); // eslint-disable-line react-hooks/exhaustive-deps

  // The party went somewhere new: look at where you arrived.
  useEffect(() => {
    const t = state.tokens.find((x) => x.ownerId === me.id);
    setCamera((c) => ({ ...c, ...(t ? { x: t.x, y: t.y } : state.view) }));
    setFollowing(true);
    setEntrance(null);
    setError(null);
  }, [state.placeId]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = state.table.shown;
  const vp = state.table.viewport;
  // (the same one until the table looks elsewhere: a new one takes the map out of the player's hand)
  const [at, size] = [(tableView && home && shown) || null, `${vp?.w} ${vp?.h}`];
  const tableCamera = useMemo<Camera | null>(
    () => at && { x: at.x, y: at.y, scale: vp ? at.scale * Math.min(window.innerWidth / vp.w, window.innerHeight / vp.h) : at.scale },
    [at?.x, at?.y, at?.scale, size], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const switchHome = () => {
    write('dnd.home', home ? 'off' : 'on');
    setTableView(!home);
    setHome(!home);
  };

  const color = myToken?.color ?? me.color;
  const name = myCharacter?.name ?? me.name;
  const slots = myCharacter ? slotsLeft(myCharacter) : [];
  // In a fight the bottom sheet stays small (the map matters most): the turn sits at its top,
  // and the dock's buttons move into the menu.
  const fighting = !!state.combat;
  const dockButtons = (inMenu: boolean) => (
    <>
      {!inMenu && (
        <button className="dock-btn" onClick={() => setShowCharacter(true)} data-testid="open-character">
          <Icon name="sheet" />
          <span>{myCharacter ? 'Character' : 'Make my character'}</span>
        </button>
      )}
      {myCharacter && (
        <button className="dock-btn" onClick={() => setShowBag(true)} title="Bag and party loot" data-testid="open-bag">
          <Icon name="bag" />
          <span>Bag</span>
        </button>
      )}
      <button className={`dock-btn ${newQuests ? 'dot' : ''}`} onClick={() => setShowQuests(true)} title="Quests" data-testid="open-quests">
        <Icon name="scroll" />
        <span>Quests</span>
      </button>
      {myCharacter && (
        <button
          className={`dock-btn ${unreadMessages ? 'dot' : ''}`}
          onClick={() => {
            setShowMessages(true);
            readMessages();
          }}
          aria-label={unreadMessages ? 'Messages with the DM (new)' : 'Messages with the DM'}
          title="Private messages with the DM"
          data-testid="open-messages"
        >
          <Icon name="letter" />
          <span>Messages</span>
        </button>
      )}
    </>
  );

  /** All the character's cards. */
  const actions = (token: Token) => (
    <ActionPanel
      store={store}
      state={state}
      token={token}
      character={myCharacter}
      rules={rules}
      aimState={aimState}
      canRemoveArea={(a) => a.placedBy === me.id}
      targeting={targeting}
      highlight={highlight}
    />
  );

  return (
    <div className={`game-layout player-layout panel-${side} ${fighting ? 'in-combat' : ''} ${pick || aiming ? 'picked' : ''} ${aimingArea ? 'aiming-area' : ''}`} data-testid="player-game">
      <div className="game-board" ref={boardRef} onPointerDownCapture={() => (touching.current = true)} onPointerUpCapture={() => (touching.current = false)} onPointerCancelCapture={() => (touching.current = false)}>
          <MapBoard
            state={state}
            fog={tableCamera ? 'party' : 'mine'}
            meId={me.id}
            camera={tableCamera ?? camera}
            inset={tableCamera ? undefined : covered}
            onCameraChange={(c) => {
              setTableView(false);
              lookAround(c);
            }}
            canDrag={(t) => t.ownerId === me.id && !(t.id === myToken?.id && down)}
            onMoveToken={(token, to) => {
              setPick(pickBefore.current);
              // the map needs the refusal too, to put the token back
              return store.request('token:move', { tokenId: token.id, x: to.x, y: to.y }).then(
                () => setError(null),
                (e: Error) => {
                  setError(e.message);
                  throw e;
                },
              );
            }}
            selectedTokenId={summon?.id ?? myToken?.id}
            onSelectToken={(t) => {
              setActiveId(t && t.ownerId === me.id && t.summon ? t.id : null);
              if (picking) {
                if (t?.id === myToken.id) pickBefore.current = pick;
                targeting.clearResult();
                return setPick(t ? { kind: 'token', id: t.id } : null);
              }
              // Tap a creature with spells on it: what they are (the map only shows a marker).
              setPeekId(t && t.id !== myToken?.id && spellsOn(t, state.tokens).length && !targeting.pending && !aimState.aim ? t.id : null);
              // Tap a person to talk to them.
              if (t && t.kind === 'npc' && !t.summon && !targeting.pending && !aimState.aim) setTalkTo(t.id);
              else setTalkTo(null);
            }}
            bubbles={bubbles}
            onTapMap={aimState.aim ? aimState.tapMap : targeting.pending ? targeting.tap : undefined}
            onTapGround={picking ? (at) => (targeting.clearResult(), setPick({ kind: 'ground', at })) : undefined}
            chosen={(!picking && pick?.kind !== 'crowd') || aimState.aim || !pick || pick.kind === 'all' ? null : pick.kind === 'token' ? { tokenIds: [pick.id] } : pick.kind === 'crowd' ? { tokenIds: pick.ids } : { at: pick.at }}
            onCrowd={(picking || targeting.pending) && !aimState.aim ? (ts, at) => (targeting.clearResult(), setPick({ kind: 'crowd', ids: ts.map((x) => x.id), at })) : undefined}
            strikes={strikes}
            creditElsewhere={!menu && (!tucked || aiming)}
            areaPreview={aimState.preview}
            goTo={picking && current?.id === myToken?.id && !aiming && pick?.kind === 'ground' ? { tokenId: myToken!.id, to: pick.at } : null}
            reachOf={picking && current?.id === myToken?.id && !aiming && (!pick || pick.kind === 'ground') ? myToken!.id : null}
            onAim={(aim) => store.request('aim:show', { aim }).catch(() => {})}
            onDragArea={aimState.aim ? aimState.tapMap : undefined}
            inArea={aimState.inside.map((x) => ({ id: x.token.id, ally: x.ally }))}
            coverMarks={targeting.coverMarks}
            targets={targeting.targets}
            movedFt={movedFt}
            currentTokenId={current?.id ?? null}
            localHighlight={highlight.local}
            onTapEntrance={(e) => {
              setPick(null);
              setEntrance(e);
              setAsked(false);
            }}
            selectedEntranceId={entrance?.id}
            onTapTrap={(t) => setTrapId(t.id)}
            onTapDoor={(door) => {
              if (targeting.pending?.kind === 'attack') return void targeting.tapDoor(door);
              if (!myToken) return;
              // (closing shows at once; opening waits for the server: only it knows whether the door is locked)
              const ask = { doorId: door.id!, tokenId: myToken.id };
              const closing = doorState(state.doors, door).open && reachesDoor(myToken, door);
              (closing ? store.door('door:toggle', ask, { open: false }) : store.request('door:toggle', ask)).then(
                () => (setError(null), setStuckDoor(null)),
                (e: Error) => {
                  setError(e.message);
                  if (/locked/i.test(e.message)) setStuckDoor(door.id!);
                },
              );
            }}
          />
      </div>

      {/* Your character, always in view: portrait, name, hit points and AC; then whose turn it is. */}
      <div className="hud hud-top" ref={topRef}>
        <header className="game-bar hero" data-testid="hero">
          <span className="portrait" style={{ background: color }} aria-hidden="true">
            {name.trim().charAt(0).toUpperCase()}
          </span>
          <div className="hero-main">
            <div className="hero-title">
              <strong className={`bar-name ${name.length > 24 ? "longer" : name.length > 16 ? "long" : ""}`} data-testid="bar-name">{name}</strong>
              {slots.length > 0 && (
                <span className="hero-slots" title={slots.map((s) => `Level ${s.level}: ${s.left} of ${s.total}`).join(' · ')} aria-label="Spell slots left">
                  {slots.map((s) => (
                    <span key={s.level} className="hero-slot-group">
                      {Array.from({ length: s.total }, (_, i) => (
                        <span key={i} className={`hero-slot ${i < s.left ? 'on' : ''}`} />
                      ))}
                    </span>
                  ))}
                </span>
              )}
              {myCharacter && <span className="hero-class">{myCharacter.summary.classLine}</span>}
            </div>
            {myToken && myCharacter ? (
              <Vitals store={store} state={state} token={myToken} character={myCharacter} onRoll={targeting.show} />
            ) : (
              <span className="hint">{myCharacter ? 'Waiting to be put on the map' : 'No character yet'}</span>
            )}
          </div>
          {fighting && (
            <span className="hero-tools">
              <button className="icon-btn" onClick={() => setShowCharacter(true)} aria-label="Character sheet" title="Character sheet" data-testid="open-character">
                <Icon name="sheet" size={20} />
              </button>
              <button className={`icon-btn ${menu ? 'on' : ''} ${unreadMessages || newQuests ? 'dot' : ''}`} onClick={() => setMenu(!menu)} aria-expanded={menu} aria-label="Menu" title="Menu" data-testid="menu">
                <Icon name="menu" size={20} />
              </button>
            </span>
          )}
        </header>
        {/* Where you are (not in a fight: then the turn is what matters). */}
        {!fighting && state.place && (
          <span className="plate place-chip" data-testid="place-chip">
            <strong>{state.place.name}</strong>
          </span>
        )}
      </div>

      {/* Labelled buttons on the map's edge: light a torch, find yourself, see the Main Screen. */}
      {/* (hidden when the cards leave too little map for them, e.g. the menu open on a short phone) */}
      <div
        className={`hud map-buttons ${side === 'bottom' && window.innerHeight - cards.top - cards.bottom < 200 ? 'no-room' : ''}`}
        style={side === 'right' ? { right: cards.right + 10, top: cards.top + 8 } : { top: cards.top + 8 }}
      >
        {myToken && (
          <button
            className={`side-btn ${myToken.light ? 'on' : ''}`}
            onClick={() => store.request('token:light', { tokenId: myToken.id, light: myToken.light ? 0 : 20 }).catch(() => {})}
            aria-label={myToken.light ? 'Put out the torch' : 'Light a torch'}
            aria-pressed={!!myToken.light}
            title={myToken.light ? 'Put out the torch' : 'Light a torch (20 ft bright light, 20 ft dim)'}
            data-testid="torch"
          >
            <Icon name="flame" size={20} />
            <span>Torch</span>
          </button>
        )}
        <button
          className={`side-btn ${following && !tableCamera ? 'on' : ''}`}
          onClick={() => {
            setTableView(false);
            setFollowing(true);
          }}
          aria-label="Find me"
          title="Follow my character"
        >
          <Icon name="target" size={20} />
          <span>Me</span>
        </button>
        {home && (
          <button className={`side-btn ${tableView ? 'on' : ''}`} onClick={() => setTableView(!tableView)} aria-pressed={tableView} aria-label="See what the Main Screen shows" title="See what the Main Screen shows" data-testid="table-view">
            <Icon name="screen" size={20} />
            <span>Table</span>
          </button>
        )}
      </div>

      <div className="hud hud-bottom" ref={bottomRef}>
      {menu ? (
        <div className="game-menu" data-testid="game-menu">
          <p className="hint">
            {state.campaign?.name} · game {state.code} · DM: {dm?.name ?? 'none yet'}
          </p>
          {fighting && <nav className="dock in-menu" aria-label="Your things">{dockButtons(true)}</nav>}
          <div className="button-row">
            <a className="button" href={settingsLink()} data-testid="open-settings">Settings</a>
            <RealDiceToggle store={store} />
            <button className="button" onClick={() => {
                setShowHandouts(true);
                setMenu(false);
              }}
              data-testid="open-handouts"
            >
              Handouts ({state.handouts.length})
            </button>
            <button className={`button ${home ? 'on' : ''}`} aria-pressed={home} onClick={switchHome} title="For someone who isn't at the table: see the Main Screen, its dice and handouts, and hear the sound" data-testid="home-toggle">
              {home ? 'Playing from home: on' : 'Playing from home'}
            </button>
            <button className="button" onClick={() => openRulesHelp()} data-testid="open-rules-help">
              <Icon name="info" size={18} />
              Rules help
            </button>
            <button className={`button ${carrying ? 'on' : ''}`} aria-expanded={carrying} onClick={() => setCarrying(!carrying)} title="Go on in the installed app or on another phone" data-testid="carry-menu">
              <Icon name="phone" size={18} />
              Another phone
            </button>
            {fullscreen.supported && (
              <button className="button" onClick={fullscreen.toggle}>
                {fullscreen.on ? 'Leave full screen' : 'Full screen'}
              </button>
            )}
            {!dm && <button className="button" onClick={onSwitchRole}>Be the Dungeon Master</button>}
            <button className="button danger" onClick={() => store.leave()}>Leave game</button>
          </div>
          {carrying && <CarryCode store={store} />}
        </div>
      ) : (
        <footer className={`game-controls ${tucked && !aiming ? 'tucked' : ''}`}>
          <button className="sheet-handle" onClick={() => setTucked(!tucked)} aria-expanded={!tucked} aria-label={tucked ? 'Show your actions' : 'Hide, to see more of the map'} data-testid="sheet-toggle">
            <span className="grip" aria-hidden="true" />
            {!fighting && <span className="sheet-handle-text">{tucked ? 'Show your actions' : 'Hide, to see more of the map'}</span>}
            {!fighting && <Icon name={tucked ? 'chevronUp' : 'chevronDown'} size={16} />}
          </button>
          <CombatBar store={store} state={state} token={summon ?? myToken} about={myToken && (pick?.kind === 'crowd' || (picking && !aiming)) ? pickHead(state, myToken, pick, (ft) => formatDistance(ft, unit)) : null} onBack={() => (targeting.clearResult(), setPick(null))} />
          {(!tucked || aiming) && (
          <div className="sheet-body">
          {!tucked && !picking && <TurnOptions store={store} state={state} token={summon ?? myToken} />}
          {error && (
            <p className="error" onClick={() => setError(null)}>
              {error}
            </p>
          )}
          {peek && (
            <div className="row" data-testid="token-spells">
              <span className="grow"><strong>{peek.name}</strong>: {spellsOn(peek, state.tokens).map((x) => `${x.spell}${x.by ? ` (from ${x.by})` : ''}`).join(', ')}</span>
              <button className="icon-btn" onClick={() => setPeekId(null)} aria-label="Close"><Icon name="close" size={18} /></button>
            </div>
          )}
          {!myToken ? (
            <p className="hint">{myCharacter ? 'Your token will appear when the Dungeon Master puts you on the map.' : "Your token will appear once you've made your character."}</p>
          ) : trap && !targeting.pending ? (
            <TrapBar store={store} token={myToken} trap={trap} onClose={() => setTrapId(null)} onResult={(r) => targeting.show(r)} />
          ) : stuckDoor && !targeting.pending ? (
            <StuckDoorBar store={store} token={myToken} doorId={stuckDoor} onClose={() => setStuckDoor(null)} onResult={(r) => (setError(null), targeting.show(r))} />
          ) : entrance ? (
            <div className="stack-sm" data-testid="entrance-bar">
              <div className="entrance-bar">
                <div className="grow">
                  <strong>{entrance.name}</strong>
                  <div className="hint">{asked ? 'The Dungeon Master has been asked.' : 'The Dungeon Master decides when the party goes through.'}</div>
                </div>
                <button className="icon-btn" onClick={() => setEntrance(null)} aria-label="Close">
                  <Icon name="close" size={18} />
                </button>
              </div>
              <button
                className="button primary block"
                disabled={asked}
                onClick={() => run(store.request('place:enter', { entranceId: entrance.id }).then(() => setAsked(true)))}
                data-testid="ask-enter"
              >
                {entrance.kind === 'exit' ? 'Ask to leave' : 'Ask to go in'}
              </button>
            </div>
          ) : person && myCharacter && !targeting.pending ? (
            <TalkBar
              store={store}
              state={state}
              token={myToken}
              person={person}
              onClose={() => setTalkTo(null)}
              onRoll={targeting.show}
              onShop={state.place && shopAt(state.place, person) ? () => setShowShop(true) : undefined}
            />
          ) : pick?.kind === 'crowd' ? (
            <WhichOne
              state={state}
              me={myToken}
              ids={pick.ids}
              onPick={(t) => {
                // (while aiming the tap goes on to whoever was meant)
                if (targeting.pending) void targeting.tap({ x: t.x, y: t.y, up: t.up }, t.id);
                setPick(targeting.pending ? null : { kind: 'token', id: t.id });
              }}
              onCloser={() => {
                clearTimeout(followTimer.current);
                setFollowing(false);
                setCamera({ ...pick.at, scale: 72 });
                setPick(null);
              }}
            />
          ) : targeting.pending ? (
            <TargetBar targeting={targeting} />
          ) : aimState.aim ? (
            <AimBar aimState={aimState} character={myCharacter} rules={rules} onRoll={targeting.show} />
          ) : summon ? (
            <div className="stack-sm" data-testid="summon-controls">
              <div className="row">
                <strong className="grow">
                  {summon.name} <span className="hint">· {summon.summon!.spell}</span>
                </strong>
                <button className="button small" onClick={() => setActiveId(null)} data-testid="back-to-character">
                  Back to {myToken.name}
                </button>
              </div>
              <SummonBlock store={store} state={state} token={summon} targeting={targeting} />
            </div>
          ) : down ? (
            <p className="hint">At 0 hit points: your death saves are at the top of the screen.</p>
          ) : (
            <>
            <WallWayBar store={store} state={state} token={myToken} />
            {school && (
              <button className="button primary block" onClick={() => setLearning(SCHOOL_CLASSES[school])} data-testid="learn-here">
                Learn here
              </button>
            )}
            {!state.combat && <NearbyBar store={store} state={state} token={myToken} onShop={() => setShowShop(true)} onRoll={targeting.show} />}
            {picking ? (
              <FightSheet
                store={store}
                state={state}
                token={myToken}
                character={myCharacter}
                rules={rules}
                pick={pick}
                onPick={(p) => (targeting.clearResult(), setPick(p))}
                targeting={targeting}
                aimState={aimState}
                result={<RollResult roll={targeting.result} onClose={targeting.clearResult} inCard />}
                all={actions(myToken)}
                onTalk={(t) => setTalkTo(t.id)}
              />
            ) : (
              <>
                {actions(myToken)}
                <SomethingElse store={store} state={state} token={myToken} />
              </>
            )}
            </>
          )}
          <ArtCredit />
          </div>
          )}
        </footer>
      )}
        {/* The things you open, one thumb away (in a fight they are in the menu). */}
        {!fighting && (
          <nav className="dock" aria-label="Your things">
            {dockButtons(false)}
            <button className={`dock-btn menu-btn ${menu ? 'on' : ''}`} onClick={() => setMenu(!menu)} aria-expanded={menu} data-testid="menu">
              <Icon name="menu" />
              <span>Menu</span>
            </button>
          </nav>
        )}
      </div>

      <RollResult
        roll={picking && !aiming ? null : targeting.result}
        onClose={targeting.clearResult}
        fade
        at={{ top: cards.top + 8, left: cards.left + (window.innerWidth - cards.left - cards.right) / 2, width: Math.min(520, window.innerWidth - cards.left - cards.right - 16) }}
      />
      {state.table.prep && (
        <div className="waiting-scene on-phone" data-testid="prep-wait">
          <div className="waiting-inner">
            <p className="waiting-title">{state.campaign?.name}</p>
            <p>The Dungeon Master is getting things ready. Your character sheet is still open in the menu.</p>
            <button className="button" onClick={() => setShowCharacter(true)}>
              {myCharacter ? 'Open my sheet' : 'Create character'}
            </button>
          </div>
        </div>
      )}
      {learning && <CharacterScreen store={store} character={null} editable learn={learning} onClose={() => setLearning(null)} />}
      {showCharacter && <CharacterScreen store={store} character={myCharacter} editable onClose={() => setShowCharacter(false)} />}
      {showShop && myToken && myCharacter && <ShopScreen store={store} state={state} token={myToken} character={myCharacter} rules={rules} onClose={() => setShowShop(false)} onRoll={targeting.show} />}
      {showBag && myCharacter && <BagScreen store={store} state={state} character={myCharacter} onClose={() => setShowBag(false)} />}
      {showQuests && <QuestLog store={store} state={state} onClose={() => setShowQuests(false)} />}
      {showMessages && myCharacter && (
        <PlayerMessages
          store={store}
          state={state}
          character={myCharacter}
          onClose={() => {
            setShowMessages(false);
            readMessages();
          }}
        />
      )}
      {showHandouts && <PlayerHandouts state={state} onClose={() => setShowHandouts(false)} />}
      {newHandout && <HandoutPopup handout={newHandout} code={state.code} onClose={seenHandouts} />}
      <div className="attempt-edge">
        <AttemptResult state={state} />
      </div>
      <RollAsk store={store} state={state} meId={me.id} />
      {home && <RollToasts state={state} flat told={state.attempts?.flatMap((a) => a.rollIds ?? [])} />}
      {home && <TableSound state={state} wanted={wantsSound} />}
      {home && state.showing && handoutClosed !== state.showing.id && <TableHandout state={state} onClose={() => setHandoutClosed(state.showing!.id)} />}
      {state.recap && recapSeen !== state.recap.title + state.recap.lines.length && <RecapOverlay state={state} onClose={() => setRecapSeen(state.recap!.title + state.recap!.lines.length)} />}
    </div>
  );
}

/** The art packs ask for this credit wherever their pictures are shown. */
function ArtCredit() {
  const art = useArt();
  return art && <p className="hint art-credit-line" data-testid="art-credit">{art.index.credit}</p>;
}

/** The enemy closest to a character, if there is one within 60 ft (what the screen has to show on its turn). */
function nearestFoe(state: RoomState, me: Token): Token | null {
  const foes = state.tokens.filter((t) => t.kind === 'monster' && !sameSide(me, t) && !downState(t, state)).map((t) => ({ t, feet: feetBetween(me, t) }));
  return foes.filter((x) => x.feet <= 60).sort((a, b) => a.feet - b.feet)[0]?.t ?? null;
}

/** Spell slots left per level (levels that have slots), for the little diamonds by your name. */
function slotsLeft(c: Character): { level: number; total: number; left: number }[] {
  return (c.summary.slots ?? [])
    .map((total, i) => ({ level: i + 1, total, left: Math.max(0, total - (c.spellSlotsUsed[i] ?? 0)) }))
    .filter((s) => s.total > 0)
    .slice(0, 3);
}

/** A summoned creature's stat block, with its attacks (the monster data loads only when needed). */
function SummonBlock({ store, state, token, targeting }: { store: GameStore; state: RoomState; token: Token; targeting: ReturnType<typeof useTargeting> }) {
  const monsters = useMonsters();
  const monster = token.stats?.monster ? monsters?.find((m) => m.index === token.stats!.monster) : undefined;
  if (!monsters) return <p className="hint">Loading its stat block…</p>;
  return monster ? <MonsterBlock store={store} state={state} monster={monster} token={token} targeting={targeting} /> : null;
}

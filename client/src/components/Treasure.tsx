import { useMemo, useState } from 'react';
import { derive, itemWeight, type Character, type CharacterItem, type RulesData, type RulesMonster } from '../../../shared/rules.ts';
import type { DiceRoll, RoomState, Token } from '../../../shared/protocol.ts';
import type { GameStore } from '../game.ts';
import { canReach, coinsText, containersOf, lootText, rollLoot, type Container } from '../../../shared/treasure.ts';
import { SHOP_LABEL, bundleOf, isOpen, sellPrice, shopAt, stockFor, withDeal, type Shop } from '../../../shared/shops.ts';
import { DIFFICULTY_TEXT, difficultyOf, partyBudget, shareXp } from '../../../shared/encounters.ts';
import { makeRng } from '../../../shared/random.ts';
import { monsterStats, useMonsters } from './monsters.ts';
import { downState } from '../down.ts';
import { inParty } from '../../../shared/party.ts';
import { asSpellScroll } from '../../../shared/magic.ts';
import { Icon } from './Icon.tsx';

// Treasure and money on the screens: searching, shops, the party's things, experience,
// and the DM's encounter builder.

/** The party's level, as the server works it out (the average of the characters on the map). */
function partyLevelOf(state: RoomState) {
  const levels = state.tokens.flatMap((t) => (inParty(t) && t.characterId ? (state.characters.find((c) => c.id === t.characterId)?.level ?? []) : []));
  return levels.length ? Math.round(levels.reduce((a, b) => a + b, 0) / levels.length) : (state.place?.context.level ?? 1);
}

/** Characters playing now (with a token on the map). */
function partyCharacters(state: RoomState) {
  const ids = new Set(state.tokens.filter((t) => inParty(t) && t.characterId).map((t) => t.characterId!));
  return state.characters.filter((c) => ids.has(c.id));
}

/** What a character standing here could search, and the shop they're in. */
function useNearby(state: RoomState, token: Token | null) {
  const place = state.place;
  const all = useMemo(() => (place ? containersOf(place) : []), [place]);
  if (!token || !place) return { boxes: [] as Container[], bodies: [] as Token[], shop: null as Shop | null };
  const searched = new Set(state.searched ?? []);
  const boxes = all.filter((c) => !searched.has(c.key) && canReach(c, token));
  const bodies = state.tokens.filter((t) => t.kind !== 'player' && !t.looted && !t.summon && downState(t, state) === 'out' && Math.hypot(t.x - token.x, t.y - token.y) <= 1.6);
  return { boxes, bodies, shop: shopAt(place, token) };
}

/** Buttons for what's within reach: search the chest, search the fallen goblin, go into the shop. */
export function NearbyBar({ store, state, token, onShop, onRoll }: { store: GameStore; state: RoomState; token: Token; onShop: () => void; onRoll: (r: DiceRoll) => void }) {
  const { boxes, bodies, shop } = useNearby(state, token);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!token.characterId || (!boxes.length && !bodies.length && !shop)) return null;
  async function search(args: { key?: string; bodyId?: string }) {
    setBusy(true);
    try {
      const { roll } = await store.request('loot:search', { tokenId: token.id, ...args });
      onRoll(roll);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="nearby-bar" data-testid="nearby">
      {shop && (
        <button className="chip on" onClick={onShop} data-testid="open-shop">
          <Icon name="cart" size={18} />
          {shop.name}
        </button>
      )}
      {boxes.slice(0, 4).map((b) => (
        <button key={b.key} className="chip" disabled={busy} onClick={() => search({ key: b.key })} data-testid={`search-${b.kind}`}>
          <Icon name="search" size={18} />
          Search the {b.name}
        </button>
      ))}
      {bodies.slice(0, 3).map((t) => (
        <button key={t.id} className="chip" disabled={busy} onClick={() => search({ bodyId: t.id })} data-testid="search-body">
          <Icon name="search" size={18} />
          Search {t.name}
        </button>
      ))}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shops
// ---------------------------------------------------------------------------

export function ShopScreen({ store, state, token, character, rules, onClose, onRoll }: { store: GameStore; state: RoomState; token: Token; character: Character; rules: RulesData | null; onClose: () => void; onRoll: (r: DiceRoll) => void }) {
  const shop = state.place ? shopAt(state.place, token) : null;
  const [tab, setTab] = useState<'buy' | 'sell'>('buy');
  const [qty, setQty] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const run = (p: Promise<unknown>, text?: string) =>
    p.then(
      () => (setError(null), setSaid(text ?? null)),
      (e: Error) => (setError(e.message), setSaid(null)),
    );
  if (!shop) return null;
  const open = isOpen(shop.kind, state.settings.time);
  const deal = state.deals?.[shop.key]?.[character.id];
  const stock = rules ? stockFor(shop.kind, rules.items, partyLevelOf(state), state.sold?.[shop.key]) : [];
  const load = rules ? derive(character, rules) : null;
  // Pounds, as on the sheet ("3 lb", "½ lb"); nothing for things that weigh nothing.
  const lb = (w: number) => (w > 0 ? ` · ${w < 1 ? Math.round(w * 100) / 100 : Math.round(w * 10) / 10} lb` : '');
  const switchTab = (to: 'buy' | 'sell') => {
    setTab(to);
    // What was said was about the other list.
    setSaid(null);
    setError(null);
  };
  return (
    <div className="overlay" role="dialog" aria-modal="true" data-testid="shop">
      <div className="overlay-inner stack-sm">
        <header className="builder-head">
          <button className="text-button" onClick={onClose}>
            <Icon name="chevronLeft" size={18} />
            Back to the map
          </button>
        </header>
        <h2 className="char-name">{shop.name}</h2>
        <p className="hint">{SHOP_LABEL[shop.kind]}</p>
        <div className="kv">
          <span>{character.name} has</span>
          <strong data-testid="shop-coins">{coinsText(character.gold)}</strong>
        </div>
        {load && (
          <div className="kv" data-testid="shop-carrying">
            <span>Carrying</span>
            <strong className={load.carried > load.capacity ? 'warn' : ''}>
              {`${load.carried} / ${load.capacity} lb`}
            </strong>
          </div>
        )}
        {!open ? (
          <p className="empty-state">Closed for the night. Come back in the morning.</p>
        ) : (
          <>
            <div className="row">
              <span className="grow hint">{deal === undefined ? 'A good talker gets a better price.' : deal < 0 ? `You got ${Math.round(-deal * 100)}% off.` : deal > 0 ? `They charge you ${Math.round(deal * 100)}% more.` : 'No deal: the usual prices.'}</span>
              {deal === undefined && (
                <button className="button small" onClick={() => run(store.request('shop:haggle', { tokenId: token.id }).then((r) => onRoll(r.roll)))} data-testid="haggle">
                  Haggle (Persuasion)
                </button>
              )}
            </div>
            <div className="segmented small">
              <button className={tab === 'buy' ? 'on' : ''} onClick={() => switchTab('buy')} data-testid="shop-buy-tab">Buy</button>
              <button className={tab === 'sell' ? 'on' : ''} onClick={() => switchTab('sell')} data-testid="shop-sell-tab">Sell</button>
            </div>
            {said && <p className="hint" data-testid="shop-said">{said}</p>}
            {error && <p className="error">{error}</p>}
            {tab === 'buy' ? (
              <ul className="list compact">
                {!rules && <li className="hint">Loading…</li>}
                {stock.map((l) => {
                  const n = qty[l.index] ?? 1;
                  const each = withDeal(l.price, deal);
                  return (
                    <li key={l.index}>
                      <span className="grow">
                        {l.name}
                        {l.bundle > 1 && ` (${l.bundle})`}
                        <span className="hint"> · {coinsText(each)}{lb(rules?.items.find((r) => r.index === l.index)?.weight ?? 0)}{l.left !== null ? ` · ${l.left} left` : ''}</span>
                      </span>
                      <input className="qty" type="number" min={1} max={l.left ?? 100} value={n} onChange={(e) => setQty({ ...qty, [l.index]: Math.max(1, Math.min(100, Number(e.target.value) || 1)) })} aria-label={`How many ${l.name}`} />
                      <button
                        className="button small"
                        disabled={l.left === 0 || each * n > character.gold + 1e-9}
                        onClick={() => run(store.request('shop:buy', { tokenId: token.id, index: l.index, qty: n }), `Bought ${l.bundle > 1 ? `${n * l.bundle} ` : n > 1 ? `${n} × ` : ''}${l.name}.`)}
                        data-testid={`buy-${l.index}`}
                      >
                        Buy
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <ul className="list compact">
                {character.items.length === 0 && <li className="hint">Nothing to sell.</li>}
                {character.items.map((it, i) => {
                  const each = rules ? sellPrice(it, rules.items, deal) : 0;
                  // Arrows and the like sell by the bundle (a smaller last one for its share).
                  const bundle = rules ? bundleOf(it, rules.items) : 1;
                  const selling = Math.min(it.qty, bundle);
                  const got = Math.round((each * selling * 100) / bundle) / 100;
                  const pack = rules?.items.find((r) => r.index === it.index)?.kind === 'pack';
                  // Worn or attuned: that is what stops the sale first, so say so (not just "not wanted").
                  const wornOrAttuned = !!(it.equipped || it.attuned);
                  return (
                    <li key={i}>
                      <span className="grow">
                        {it.qty > 1 ? `${it.qty} × ` : ''}
                        {it.name}
                        <span className="hint"> · {pack ? 'sell what’s in it instead' : !each ? (wornOrAttuned ? 'can’t sell it yet' : 'not wanted') : bundle > 1 ? `${coinsText(each)} for ${bundle}` : `${coinsText(each)} each`}{rules ? lb(itemWeight(it, rules.items)) : ''}</span>
                        {wornOrAttuned && !pack && (
                          <span className="hint block" data-testid={`sell-why-${i}`}>{it.attuned ? 'You’re attuned to it: end that first (tap “Attuned” on your sheet).' : 'You’re wearing it: take it off first (tap “Worn” on your sheet).'}</span>
                        )}
                      </span>
                      <button
                        className="button small"
                        disabled={!got || it.equipped || it.attuned}
                        title={it.equipped || it.attuned ? 'Take it off first' : undefined}
                        onClick={() => run(store.request('shop:sell', { tokenId: token.id, item: i, qty: 1 }), `Sold ${selling > 1 ? `${selling} ` : ''}${it.name} for ${coinsText(got)}.`)}
                        data-testid={`sell-${i}`}
                      >
                        {bundle > 1 ? 'Sell a bundle' : 'Sell 1'}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The bag: the party's shared things, and giving things to each other
// ---------------------------------------------------------------------------

export function BagScreen({ store, state, character, onClose }: { store: GameStore; state: RoomState; character: Character; onClose: () => void }) {
  const [gold, setGold] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const others = partyCharacters(state).filter((c) => c.id !== character.id);
  const target = others.find((c) => c.id === to) ?? others[0];
  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: Error) => setError(e.message));
  const amount = Number(gold) || 0;
  return (
    <div className="overlay" role="dialog" aria-modal="true" data-testid="bag">
      <div className="overlay-inner stack-sm">
        <header className="builder-head">
          <button className="text-button" onClick={onClose}>
            <Icon name="chevronLeft" size={18} />
            Back to the map
          </button>
        </header>
        <h2 className="char-name">Bag and party loot</h2>
        {error && <p className="error">{error}</p>}

        <h4 className="section-label">{character.name}</h4>
        <div className="kv">
          <span>Coins</span>
          <strong>{coinsText(character.gold)}</strong>
        </div>
        {others.length > 0 && (
          <label className="inline-label">
            Give to
            <select value={target?.id ?? ''} onChange={(e) => setTo(e.target.value)} data-testid="give-to">
              {others.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="inline-form">
          <input type="number" min={0} step={0.01} value={gold} onChange={(e) => setGold(e.target.value)} placeholder="Gold" aria-label="Gold to move" data-testid="bag-gold" />
          <button className="button small" disabled={amount <= 0} onClick={() => run(store.request('party:put', { characterId: character.id, gold: amount }).then(() => setGold('')))} data-testid="gold-to-party">
            To party pot
          </button>
          {target && (
            <button className="button small" disabled={amount <= 0} onClick={() => run(store.request('item:give', { fromId: character.id, toId: target.id, gold: amount }).then(() => setGold('')))} data-testid="gold-give">
              Give {target.name}
            </button>
          )}
        </div>
        <ul className="list compact">
          {character.items.length === 0 && <li className="hint">Nothing in the bag.</li>}
          {character.items.map((it, i) => (
            <li key={i}>
              <span className="grow">
                {it.qty > 1 ? `${it.qty} × ` : ''}
                {it.name}
                {it.equipped ? <span className="hint"> · worn</span> : null}
              </span>
              <button className="button small" onClick={() => run(store.request('party:put', { characterId: character.id, item: i, qty: 1 }))} data-testid={`put-${i}`}>
                To party
              </button>
              {target && (
                <button className="button small" onClick={() => run(store.request('item:give', { fromId: character.id, toId: target.id, item: i, qty: 1 }))} data-testid={`give-${i}`}>
                  Give
                </button>
              )}
            </li>
          ))}
        </ul>

        <h4 className="section-label">The party's loot</h4>
        <PartyStashList store={store} state={state} takeAs={character} onError={setError} />
      </div>
    </div>
  );
}

function PartyStashList({ store, state, takeAs, onError }: { store: GameStore; state: RoomState; takeAs: Character | null; onError: (e: string | null) => void }) {
  const party = state.party ?? { gold: 0, items: [] };
  const run = (p: Promise<unknown>) => p.then(() => onError(null), (e: Error) => onError(e.message));
  return (
    <ul className="list compact" data-testid="party-loot">
      <li>
        <span className="grow">Gold pot</span>
        <strong data-testid="party-gold">{coinsText(party.gold)}</strong>
        {takeAs && party.gold > 0 && (
          <button className="button small" onClick={() => run(store.request('party:take', { characterId: takeAs.id, gold: party.gold }))} data-testid="take-gold">
            Take all
          </button>
        )}
      </li>
      {party.items.map((it, i) => (
        <li key={i}>
          <span className="grow">
            {it.qty > 1 ? `${it.qty} × ` : ''}
            {it.name}
          </span>
          {takeAs && (
            <button className="button small" onClick={() => run(store.request('party:take', { characterId: takeAs.id, item: i, qty: 1 }))} data-testid={`take-${i}`}>
              Take
            </button>
          )}
        </li>
      ))}
      {party.items.length === 0 && <li className="hint">No shared items.</li>}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// The DM: the party's loot, experience, and what's in a container
// ---------------------------------------------------------------------------

/**
 * "2 Torch, Garnet (100 gp), Potion of Healing, Scroll of Fire Bolt" → items (matched to the
 * rules by name; scrolls by their spell; packs unpacked, as a shop hands them over).
 */
function parseItems(text: string, rules: RulesData | null): CharacterItem[] {
  return text
    .split(/[\n]|,(?![^(]*\))/)
    .map((s) => s.trim())
    .filter(Boolean)
    .flatMap((s) => {
      const m = s.match(/^(\d+)\s*[x×]?\s+(.+)$/i);
      const qty = Math.max(1, Math.min(999, m ? Number(m[1]) : 1));
      const name = (m ? m[2] : s).trim();
      const value = name.match(/\(([\d,]+)\s*gp\)/i);
      const rule = rules?.items.find((r) => r.name.toLowerCase() === name.toLowerCase() || r.name.toLowerCase() === name.toLowerCase().replace(/s$/, ''));
      if (rule?.kind === 'pack' && rule.contents?.length) return rule.contents.map((c) => ({ index: c.index, name: c.name, qty: c.qty * qty }));
      const item: CharacterItem = { index: rule?.index ?? null, name: rule?.name ?? name, qty, ...(value && !rule ? { value: Number(value[1].replace(/,/g, '')) } : {}) };
      return [rules ? asSpellScroll(item, rules.spells) : item];
    });
}
const itemsText = (items: CharacterItem[]) => items.map((i) => (i.qty > 1 ? `${i.qty} ${i.name}` : i.name)).join(', ');

export function PartyLootPanel({ store, state, rules }: { store: GameStore; state: RoomState; rules: RulesData | null }) {
  const [gold, setGold] = useState('');
  const [items, setItems] = useState('');
  const [error, setError] = useState<string | null>(null);
  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: Error) => setError(e.message));
  return (
    <div className="stack-sm">
      <PartyStashList store={store} state={state} takeAs={null} onError={setError} />
      <button className="button" disabled={!state.party?.gold} onClick={() => run(store.request('party:split', {}))} data-testid="split-gold">
        Share the gold out evenly
      </button>
      <h4 className="section-label">Give the party something</h4>
      <div className="inline-form">
        <input type="number" min={0} value={gold} onChange={(e) => setGold(e.target.value)} placeholder="Gold" aria-label="Reward gold" data-testid="reward-gold" />
        <input value={items} onChange={(e) => setItems(e.target.value)} placeholder="Items, e.g. 2 Potion of Healing, Ruby (500 gp)" aria-label="Reward items" />
      </div>
      <button
        className="button"
        disabled={!Number(gold) && !items.trim()}
        onClick={() => run(store.request('party:add', { gold: Number(gold) || 0, items: parseItems(items, rules) }).then(() => (setGold(''), setItems(''))))}
        data-testid="reward-add"
      >
        Add to the party's loot
      </button>
      {error && <p className="error">{error}</p>}
      <h4 className="section-label">Experience</h4>
      <XpPanel store={store} state={state} />
    </div>
  );
}

function XpPanel({ store, state }: { store: GameStore; state: RoomState }) {
  const party = partyCharacters(state);
  const [picked, setPicked] = useState<string[] | null>(null);
  const [manual, setManual] = useState('');
  const [error, setError] = useState<string | null>(null);
  const ids = picked ?? party.filter((c) => c.deathSaves.failures < 3).map((c) => c.id);
  const pending = state.xpPending;
  const each = pending ? shareXp(pending.total, ids.length) : 0;
  const run = (p: Promise<unknown>) => p.then(() => (setError(null), setPicked(null)), (e: Error) => setError(e.message));
  return (
    <div className="stack-sm" data-testid="xp-panel">
      {pending && (
        <div className="card stack-sm xp-pending">
          <strong>
            {pending.total.toLocaleString('en')} XP from the fight
          </strong>
          <span className="hint">{pending.from.join(', ')}</span>
        </div>
      )}
      <div className="chip-row">
        {party.map((c) => (
          <button key={c.id} className={`chip ${ids.includes(c.id) ? 'on' : ''}`} onClick={() => setPicked(ids.includes(c.id) ? ids.filter((x) => x !== c.id) : [...ids, c.id])}>
            {c.name} <span className="chip-meta">{c.xp.toLocaleString('en')} XP</span>
          </button>
        ))}
        {party.length === 0 && <span className="hint">No characters on the map.</span>}
      </div>
      {pending && (
        <div className="button-row">
          <button className="button primary" disabled={!ids.length} onClick={() => run(store.request('xp:award', { amount: each, characterIds: ids }))} data-testid="award-xp">
            Give {each.toLocaleString('en')} XP each
          </button>
          <button className="button" onClick={() => run(store.request('xp:dismiss', {}))}>Not now</button>
        </div>
      )}
      <div className="inline-form">
        <input type="number" min={0} value={manual} onChange={(e) => setManual(e.target.value)} placeholder="XP each (milestone, a good idea…)" aria-label="XP each" data-testid="xp-manual" />
        <button className="button small" disabled={!Number(manual) || !ids.length} onClick={() => run(store.request('xp:award', { amount: Number(manual), characterIds: ids }).then(() => setManual('')))} data-testid="xp-manual-give">
          Give
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/** The DM taps a chest, barrel or desk: what's in it. */
export function LootBar({ store, state, container, rules, onClose }: { store: GameStore; state: RoomState; container: Container; rules: RulesData | null; onClose: () => void }) {
  const have = state.loot?.[container.key];
  const searched = state.searched?.includes(container.key);
  const [gold, setGold] = useState(String(have?.gold ?? ''));
  const [items, setItems] = useState(have ? itemsText([...have.items, ...(have.hidden?.items ?? [])]) : '');
  const [error, setError] = useState<string | null>(null);
  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: Error) => setError(e.message));
  function roll() {
    const l = rollLoot(makeRng((Math.random() * 2 ** 32) >>> 0), container.kind, partyLevelOf(state));
    setGold(String(l.gold + (l.hidden?.gold ?? 0)));
    setItems(itemsText([...l.items, ...(l.hidden?.items ?? [])]));
  }
  return (
    <div className="card stack-sm" data-testid="loot-bar">
      <div className="row">
        <strong className="grow">The {container.name}</strong>
        <button className="icon-btn" onClick={onClose} aria-label="Close">
          <Icon name="close" size={18} />
        </button>
      </div>
      <span className="hint">
        {searched ? `Searched by ${have?.searchedBy}. Refill it to let them find more.` : have?.set ? `You chose: ${lootText(have)}.` : `Not decided yet: treasure for level ${partyLevelOf(state)} is rolled when someone searches it.`}
      </span>
      <div className="inline-form">
        <input type="number" min={0} step={0.01} value={gold} onChange={(e) => setGold(e.target.value)} placeholder="Gold" aria-label="Gold in it" data-testid="loot-gold" />
        <button className="button small" onClick={roll} title="Roll something for you to change">
          <Icon name="dice" size={18} />
          Roll
        </button>
      </div>
      <input value={items} onChange={(e) => setItems(e.target.value)} placeholder="e.g. 3 Torch, Garnet (100 gp), Potion of Healing" aria-label="Items in it" data-testid="loot-items" />
      <div className="button-row">
        <button className="button primary" onClick={() => run(store.request('loot:set', { key: container.key, gold: Number(gold) || 0, items: parseItems(items, rules) }))} data-testid="loot-save">
          Put it in
        </button>
        {have && (
          <button className="button" onClick={() => run(store.request('loot:set', { key: container.key, clear: true }).then(() => (setGold(''), setItems(''))))}>
            Random again
          </button>
        )}
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The encounter builder
// ---------------------------------------------------------------------------

export function EncounterBuilder({ store, state, onAdded }: { store: GameStore; state: RoomState; onAdded: (id: string) => void }) {
  const monsters = useMonsters();
  const [query, setQuery] = useState('');
  const [picks, setPicks] = useState<{ m: RulesMonster; count: number }[]>([]);
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const levels = partyCharacters(state).map((c) => c.level);
  const budget = partyBudget(levels);
  const total = picks.reduce((a, p) => a + p.m.xp * p.count, 0);
  const onMap = state.tokens.filter((t) => t.kind === 'monster' && !t.summon && (t.stats?.hp?.current ?? 1) > 0).reduce((a, t) => a + (t.stats?.xp ?? 0), 0);
  const matches = useMemo(() => (monsters && query.length >= 2 ? monsters.filter((m) => m.name.toLowerCase().includes(query.toLowerCase())).slice(0, 6) : []), [monsters, query]);
  const pick = (m: RulesMonster) => setPicks((p) => (p.some((x) => x.m.index === m.index) ? p.map((x) => (x.m.index === m.index ? { ...x, count: x.count + 1 } : x)) : [...p, { m, count: 1 }]));

  async function place() {
    try {
      let last = '';
      for (const { m, count } of picks) {
        for (let i = 1; i <= count; i++) {
          // (the server puts them by the party, a little apart from it)
          const { tokenId } = await store.request('token:add', { name: count > 1 ? `${m.name} ${i}` : m.name, kind: 'monster', color: '#4d4d4d', stats: monsterStats(m), speedFt: m.speed.walk ?? 30 });
          if (hidden) await store.request('token:hidden', { tokenId, hidden: true });
          last = tokenId;
        }
      }
      setPicks([]);
      setError(null);
      if (last) onAdded(last);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="stack-sm" data-testid="encounter-builder">
      <p className="hint">
        {levels.length ? `For ${levels.length} character${levels.length > 1 ? 's' : ''} (level ${levels.join(', ')}): low ${budget.low} · moderate ${budget.moderate} · high ${budget.high} XP.` : 'Put characters on the map to see how hard a fight is.'}
      </p>
      <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={monsters ? 'Add a monster, e.g. orc' : 'Loading monsters…'} aria-label="Find a monster for the encounter" data-testid="encounter-search" />
      <ul className="list compact">
        {matches.map((m) => (
          <li key={m.index}>
            <span className="grow">
              <strong>{m.name}</strong> <span className="hint">CR {m.cr} · {m.xp} XP</span>
            </span>
            <button className="button small" onClick={() => pick(m)} data-testid={`encounter-add-${m.index}`}>
              +
            </button>
          </li>
        ))}
      </ul>
      {picks.length > 0 && (
        <ul className="list compact">
          {picks.map((p) => (
            <li key={p.m.index}>
              <span className="grow">
                {p.m.name} <span className="hint">× {p.count} · {p.m.xp * p.count} XP</span>
              </span>
              <button className="button small" onClick={() => setPicks(picks.map((x) => (x === p ? { ...x, count: x.count - 1 } : x)).filter((x) => x.count > 0))} aria-label={`One fewer ${p.m.name}`}>
                −
              </button>
              <button className="button small" onClick={() => pick(p.m)} aria-label={`One more ${p.m.name}`}>
                +
              </button>
            </li>
          ))}
        </ul>
      )}
      {(picks.length > 0 || onMap > 0) && levels.length > 0 && (
        <div className={`card difficulty d-${difficultyOf(total || onMap, budget)}`} data-testid="encounter-difficulty">
          <strong>{DIFFICULTY_TEXT[difficultyOf(total || onMap, budget)]}</strong>
          <div className="hint">{picks.length ? `${total} XP` : `On the map now: ${onMap} XP`}</div>
        </div>
      )}
      {picks.length > 0 && (
        <>
          <label className="check">
            <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} /> Hidden from the players for now
          </label>
          <button className="button primary" onClick={place} data-testid="encounter-place">
            Put them on the map
          </button>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

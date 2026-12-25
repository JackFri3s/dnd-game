import type { Combat, Token } from './protocol.ts';

// Monsters of one kind roll one Initiative and act at the same time, so they take one place in
// the turn order. The DM can play a kind one by one (Combat.apart), or give one of them another
// Initiative: then they stand apart.

/** The kind of monster that acts together with others like it (undefined: always acts alone). */
export const packKind = (t: Token | undefined): string | undefined =>
  t?.kind === 'monster' && !t.ownerId && !t.summon && !t.legendary ? t.stats?.monster : undefined;

/** The turn order in places: the ids of those who stand in one place together. */
export function turnPlaces<T extends { tokenId: string; init: number | null }>(order: T[], tokenOf: (id: string) => Token | undefined, apart: string[] = []): T[][] {
  const places: T[][] = [];
  let last: string | undefined;
  for (const e of order) {
    const kind = packKind(tokenOf(e.tokenId));
    const key = kind && !apart.includes(kind) ? `${kind}/${e.init}` : undefined;
    if (key && key === last) places[places.length - 1].push(e);
    else places.push([e]);
    last = key;
  }
  return places;
}

/** The ids acting at the same time as the one whose turn it is, from that one on. */
export function actingNow(combat: Combat, tokenOf: (id: string) => Token | undefined): string[] {
  const id = combat.round > 0 ? combat.order[combat.turn]?.tokenId : undefined;
  const place = turnPlaces(combat.order, tokenOf).find((p) => p.some((e) => e.tokenId === id)) ?? [];
  return place.slice(place.findIndex((e) => e.tokenId === id)).map((e) => e.tokenId);
}

/** "Goblin Warrior 3" is one of the "Goblin Warrior"s. */
export const kindName = (name: string) => name.replace(/ \d+$/, '');

/** "Goblin Warriors", "Wolves", "Swarms of Rats": several of them (monsters keep their English names). */
export function several(name: string): string {
  const [head, ...rest] = kindName(name).split(' of ');
  const many = /[^aeiou]y$/i.test(head)
    ? head.replace(/y$/i, 'ies')
    : /(wol|el|dwar|thie|hal)f$/i.test(head)
      ? head.replace(/f$/i, 'ves')
      : /(s|x|z|ch|sh)$/i.test(head)
        ? `${head}es`
        : /(^|[a-z ])man$/i.test(head) && !/(human|shaman)$/i.test(head)
          ? head.replace(/man$/i, (m) => (m[0] === 'M' ? 'Men' : 'men'))
          : `${head}s`;
  return [many, ...rest].join(' of ');
}

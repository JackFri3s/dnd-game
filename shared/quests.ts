import type { Npc, Place } from './places.ts';
import type { Rng } from './random.ts';

// Quests: who asks, what for, and the reward. The DM writes them or has one made up from
// the place and its people; players see the ones they've been given in their quest log.

export type QuestStatus = 'secret' | 'offered' | 'active' | 'done' | 'failed';

export interface Quest {
  id: string;
  title: string;
  /** Who gives it (an NPC's name; their id when they have one). */
  giver: string;
  giverId?: string;
  text: string;
  /** The reward, in words ("50 gp and a horse"), and what the server pays out when it's done. */
  reward: string;
  gold?: number;
  xp?: number;
  /** 'secret': only the DM knows; 'offered': the giver mentions it; 'active': the party took it on. */
  status: QuestStatus;
  steps: { text: string; done: boolean }[];
  placeId?: string;
  /** The reward has been paid. */
  paid?: boolean;
  createdAt: number;
}

export const STATUS_TEXT: Record<QuestStatus, string> = {
  secret: 'Not given yet',
  offered: 'Offered',
  active: 'In progress',
  done: 'Done',
  failed: 'Failed',
};

const THINGS = ['family ring', 'grandmother’s locket', 'prize goat', 'old sword', 'ledger', 'holy relic', 'lucky charm', 'music box'];
const BEASTS = ['wolves', 'goblins', 'a bear', 'giant rats', 'bandits', 'something with too many legs'];

/** A quest made up from a place: its people, and the dark places nearby. */
export function makeQuest(rng: Rng, place: Pick<Place, 'name' | 'npcs' | 'entrances' | 'context'>, giver?: Npc): Omit<Quest, 'id' | 'createdAt'> {
  const people = place.npcs;
  const who = giver ?? (people.length ? people[Math.floor(rng() * people.length)] : undefined);
  const name = who?.name ?? 'A worried villager';
  const first = name.split(' ')[0];
  const dark = place.entrances.filter((e) => e.kind === 'cave' || e.kind === 'deeper' || /cave|crypt|cellar|ruin|mine|tower/i.test(e.name));
  const other = people.filter((p) => p !== who);
  const level = place.context.level;
  const gold = Math.round((25 + rng() * 50) * Math.max(1, level) / 5) * 5;
  const xp = 50 * Math.max(1, level);
  const choices: (() => Omit<Quest, 'id' | 'createdAt' | 'giver' | 'giverId' | 'status' | 'placeId'>)[] = [];
  if (dark.length) {
    const d = dark[Math.floor(rng() * dark.length)];
    const beast = BEASTS[Math.floor(rng() * BEASTS.length)];
    choices.push(() => ({
      title: `Clear out ${d.name}`,
      text: `${beast[0].toUpperCase() + beast.slice(1)} have made a home in ${d.name}. They come out at night and take what they please. Drive them out.`,
      reward: `${gold} gp`,
      gold,
      xp,
      steps: [{ text: `Find ${d.name}`, done: false }, { text: `Deal with the ${beast}`, done: false }, { text: `Tell ${first}`, done: false }],
    }));
    const thing = THINGS[Math.floor(rng() * THINGS.length)];
    choices.push(() => ({
      title: `${first}'s ${thing}`,
      text: `${first} lost a ${thing} near ${d.name}, and is too frightened to go back for it.`,
      reward: `${Math.round(gold / 2)} gp`,
      gold: Math.round(gold / 2),
      xp: Math.round(xp / 2),
      steps: [{ text: `Search ${d.name}`, done: false }, { text: `Bring the ${thing} back`, done: false }],
    }));
  }
  if (other.length) {
    const o = other[Math.floor(rng() * other.length)];
    choices.push(() => ({
      title: `A message for ${o.name.split(' ')[0]}`,
      text: `${first} needs a letter taken to ${o.name}, the ${o.role}, and doesn’t want anyone else to read it.`,
      reward: `${Math.max(5, Math.round(gold / 5))} gp`,
      gold: Math.max(5, Math.round(gold / 5)),
      xp: Math.round(xp / 4),
      steps: [{ text: `Find ${o.name}`, done: false }, { text: 'Hand over the letter (unopened?)', done: false }],
    }));
    choices.push(() => ({
      title: `Who is ${o.name.split(' ')[0]}?`,
      text: `${first} is sure that ${o.name} is up to something. Find out what.`,
      reward: 'A favour, and a free meal at the inn',
      xp: Math.round(xp / 2),
      steps: [{ text: `Watch ${o.name.split(' ')[0]}`, done: false }, { text: 'Find out their secret', done: false }, { text: `Tell ${first} (or don’t)`, done: false }],
    }));
  }
  choices.push(() => ({
    title: `Trouble on the road`,
    text: `Travellers coming to ${place.name} have been robbed on the road. ${first} wants it stopped.`,
    reward: `${gold} gp`,
    gold,
    xp,
    steps: [{ text: 'Watch the road', done: false }, { text: 'Find the robbers’ hideout', done: false }, { text: 'Stop them', done: false }],
  }));
  const made = choices[Math.floor(rng() * choices.length)]();
  return { ...made, giver: name, ...(who ? { giverId: who.id } : {}), status: 'offered' };
}

import { insideDoor, type Npc, type Place } from './places.ts';
import type { Rng } from './random.ts';
import type { Quest } from './quests.ts';
import { SHOP_LABEL, shopAt } from './shops.ts';

// Talking to people: what a player can say, how people answer on their own (from what they
// know and who they are), and how social checks change their attitude.
// When the campaign is set so the DM speaks for them, these answers are the DM's suggestions.

export type Attitude = 'hostile' | 'indifferent' | 'friendly';
export const ATTITUDES: Attitude[] = ['hostile', 'indifferent', 'friendly'];

export type TalkKind = 'greet' | 'rumours' | 'directions' | 'work' | 'prices' | 'about' | 'persuade' | 'deceive' | 'intimidate' | 'insight' | 'say' | 'bye';

/** What the player can choose, and how it reads in the conversation. */
export const TALK_OPTIONS: { kind: TalkKind; label: string; check?: { skill: string; ability: 'cha' | 'wis' } }[] = [
  { kind: 'greet', label: 'Say hello' },
  { kind: 'rumours', label: 'Ask about rumours' },
  { kind: 'directions', label: 'Ask the way' },
  { kind: 'work', label: 'Ask about work' },
  { kind: 'prices', label: 'Ask about prices' },
  { kind: 'about', label: 'Ask about them' },
  { kind: 'persuade', label: 'Persuade', check: { skill: 'persuasion', ability: 'cha' } },
  { kind: 'deceive', label: 'Deceive', check: { skill: 'deception', ability: 'cha' } },
  { kind: 'intimidate', label: 'Intimidate', check: { skill: 'intimidation', ability: 'cha' } },
  { kind: 'insight', label: 'Read them (Insight)', check: { skill: 'insight', ability: 'wis' } },
  { kind: 'bye', label: 'Say goodbye' },
];

export interface TalkLine {
  from: 'player' | 'npc' | 'dm';
  /** Who spoke: the character's or the person's name ('dm': a note from the DM). */
  who: string;
  text: string;
  at: number;
  characterId?: string;
  /** A social check that went with it: the total and whether it worked. */
  check?: { label: string; total: number; success: boolean };
}

/** A conversation with one person, remembered with the campaign. */
export interface Conversation {
  /** The person: an NPC id, or "t:<token id>" for a token without an NPC card. */
  key: string;
  name: string;
  placeId: string;
  /** The token that stands for them (for speech bubbles). */
  tokenId?: string;
  lines: TalkLine[];
  /** How they feel about each character (DM only). */
  attitude: Record<string, Attitude>;
  /** A player spoke and the DM hasn't answered yet. */
  waiting?: boolean;
  /** The DM answers here even though people speak for themselves. */
  dmTook?: boolean;
  updatedAt: number;
}

/** What the person knows: the game's facts around them. */
export interface TalkFacts {
  placeName: string;
  mood: string;
  description: string;
  time: 'day' | 'night';
  /** Ways out and places nearby, with a direction from where they stand. */
  places: { name: string; dir: string; far: boolean }[];
  /** Quests this person offers (not yet taken). */
  quests: { title: string; text: string; reward: string }[];
  /** Their shop, if they keep one. */
  shop?: { name: string; label: string };
}

/** The DC for a social check, by how they feel. */
export const SOCIAL_DC: Record<Attitude, number> = { friendly: 10, indifferent: 15, hostile: 20 };

/** How a social check changes their attitude. */
export function afterCheck(kind: TalkKind, attitude: Attitude, success: boolean): Attitude {
  const up = (a: Attitude): Attitude => (a === 'hostile' ? 'indifferent' : 'friendly');
  const down = (a: Attitude): Attitude => (a === 'friendly' ? 'indifferent' : 'hostile');
  if (kind === 'persuade') return success ? up(attitude) : attitude;
  if (kind === 'intimidate') return down(attitude); // they may give in, but they won't like you for it
  if (kind === 'deceive') return success ? attitude : down(attitude);
  return attitude;
}

/** The compass direction from one point to another, in words. */
export function directionWord(from: { x: number; y: number }, to: { x: number; y: number }) {
  const a = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI; // 0 = east, 90 = south (y grows down)
  const dirs = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'];
  return dirs[Math.round(((a + 360) % 360) / 45) % 8];
}

/** What the player says, written out for the conversation. */
export function playerLine(kind: TalkKind, text?: string): string {
  if (kind === 'say') return text?.trim() || '…';
  return {
    greet: 'Hello there!',
    rumours: 'Heard anything interesting lately?',
    directions: 'Which way to the places around here?',
    work: 'Is there any work for people like us?',
    prices: 'What are you selling, and for how much?',
    about: 'Tell me about yourself.',
    persuade: text?.trim() || 'Surely you can help us out?',
    deceive: text?.trim() || 'We’re here on the lord’s business, you know.',
    intimidate: text?.trim() || 'You’d better tell us what you know.',
    insight: '(watches them closely)',
    bye: 'Farewell.',
    say: '',
  }[kind];
}

const pick = <T,>(rng: Rng, list: readonly T[]) => list[Math.floor(rng() * list.length)];

/** How the person answers, from who they are and what they know. */
export function npcReply(npc: Pick<Npc, 'name' | 'role' | 'personality' | 'secret'>, kind: TalkKind, attitude: Attitude, facts: TalkFacts, rng: Rng, check?: { success: boolean }, asker = 'friend'): string {
  const p = npc.personality.toLowerCase();
  const first = npc.name.split(' ')[0];
  const cold = attitude === 'hostile';
  const warm = attitude === 'friendly';
  const tone = (text: string) => {
    if (cold) return pick(rng, ['Hmph. ', 'What do you want? ', '*narrows their eyes* ']) + text;
    if (/talks too much|cheerful/.test(p)) return text + pick(rng, [' Oh, and lovely weather, isn’t it?', ' But listen to me go on!', '']);
    if (/nervous/.test(p)) return pick(rng, ['*glances over their shoulder* ', '*lowers their voice* ']) + text;
    if (/short-tempered|gruff/.test(p)) return text.replace(/!$/, '.');
    return text;
  };

  switch (kind) {
    case 'greet':
      if (cold) return pick(rng, ['We don’t get many of your sort here. Move along.', 'Mm. What is it?', `I’ve nothing to say to you, ${asker}.`]);
      return tone(
        pick(rng, [
          `Well met! I’m ${first}, the ${npc.role}. ${facts.time === 'night' ? 'Bit late to be wandering about, isn’t it?' : 'What brings you to ' + facts.placeName + '?'}`,
          `Hello, hello. ${first}’s the name. ${/proud/.test(p) ? 'Finest ' + npc.role + ' for miles, if I say so myself.' : 'Can I help you?'}`,
          `Good ${facts.time === 'night' ? 'evening' : 'day'} to you. ${warm ? 'Friends of the village are friends of mine.' : 'You’re not from around here.'}`,
        ]),
      );

    case 'rumours': {
      if (cold && rng() < 0.7) return 'Rumours? Not for strangers.';
      const near = facts.places.filter((x) => /cave|dungeon|crypt|cellar|ruin|mine|tower|well|wood|forest/i.test(x.name));
      const options: string[] = [];
      if (near.length) {
        const x = pick(rng, near);
        options.push(`They say there’s something nasty in ${x.name.toLowerCase().startsWith('the ') ? x.name : 'the ' + x.name}, off to the ${x.dir}. Folk stay away after dark.`);
      }
      if (facts.mood && facts.mood !== 'peaceful') options.push(`Things have been ${facts.mood} round here lately. ${/haunted/.test(facts.mood) ? 'Lights where no lights should be.' : /war/.test(facts.mood) ? 'Soldiers passing through, taking what they like.' : 'Nobody’s sure why.'}`);
      if (/strange|voices|map|treasure|shortcut/.test(npc.secret) && (warm || check?.success)) options.push(`Between you and me… I ${npc.secret.replace(/^(saw|heard|knows|has)/, (m) => ({ saw: 'saw', heard: 'heard', knows: 'know', has: 'have' })[m] ?? m)}.`);
      if (facts.description) options.push(`You’ve heard about ${facts.placeName}, surely? ${facts.description.split(/(?<=\.)\s/)[0]}`);
      options.push('Old Marta swears she saw a wolf as big as a horse last winter. Then again, Marta swears a lot of things.', 'Prices are up. Roads aren’t safe, merchants don’t come.');
      return tone(pick(rng, options));
    }

    case 'directions': {
      if (!facts.places.length) return tone('Not much around here, I’m afraid. Just us.');
      if (cold && rng() < 0.5) return 'Find your own way.';
      const list = facts.places.slice(0, 3).map((x) => `${x.name} is ${x.far ? 'a good walk' : 'just'} to the ${x.dir}`);
      return tone(list.join('; ') + '.');
    }

    case 'work': {
      if (facts.quests.length) {
        const q = facts.quests[0];
        if (cold) return 'Work? Maybe. Prove you can be trusted first.';
        return tone(`As it happens, yes. ${q.text}${q.reward ? ` I can pay: ${q.reward}.` : ''}`);
      }
      return tone(pick(rng, ['Nothing I need doing. Try the elder, or the inn.', 'Work? Not from me. But keep your ears open at the inn.', `I’m just a ${npc.role}. I don’t hire adventurers.`]));
    }

    case 'prices':
      if (facts.shop) return tone(cold ? `Prices are what they are. ${facts.shop.name} doesn’t haggle with the likes of you.` : `Have a look around ${facts.shop.name}. ${warm ? 'For you, a fair price.' : 'Fair prices, mostly.'}`);
      return tone('I don’t sell anything. Try the shops by day.');

    case 'about':
      if (cold) return 'That’s none of your business.';
      return tone(`I’m the ${npc.role} here. ${/proud/.test(p) ? 'Been at it twenty years.' : /grieving/.test(p) ? 'Lost someone dear last month. It’s… hard.' : /boastful/.test(p) ? 'Did I ever tell you about the time I fought off three bandits?' : /religious/.test(p) ? 'The gods have been good to me.' : /superstitious/.test(p) ? 'Never step on a crack, and never whistle after dark.' : 'Not much to tell, really.'}`);

    case 'persuade':
      if (check?.success) return tone(pick(rng, ['Oh, all right. For you, I’ll do it.', 'You make a fair point. Very well.', 'Fine, fine. You’ve talked me round.']));
      return tone(pick(rng, ['No. And that’s final.', 'Nice try. The answer’s still no.', 'I don’t think so.']));

    case 'deceive':
      if (check?.success) return tone(pick(rng, ['Is that so? Well, in that case…', 'Oh! I didn’t realise. Of course.', 'If you say so.']));
      return pick(rng, ['Do you take me for a fool?', 'That’s a lie and we both know it.', '*folds their arms* I don’t believe a word of that.']);

    case 'intimidate':
      if (check?.success) return pick(rng, ['All right, all right! No need for that.', '*swallows* What do you want to know?', 'Easy now… I’ll tell you.']);
      return pick(rng, ['You don’t scare me.', 'Guards! GUARDS!', '*laughs* Is that meant to frighten me?']);

    case 'insight':
      if (!check?.success) return 'They give nothing away.';
      if (/nothing to hide/.test(npc.secret)) return `${first} seems honest enough: there’s nothing hidden here.`;
      return `${first} is hiding something. ${/owes|stole|wanted|spy/.test(npc.secret) ? 'They’re afraid of being found out.' : /love/.test(npc.secret) ? 'Their eyes keep going to someone across the way.' : 'They know more than they say.'}`;

    case 'bye':
      return tone(cold ? 'Good riddance.' : pick(rng, ['Safe travels.', 'Come back any time.', 'Mind how you go.']));

    default:
      return tone(pick(rng, ['Hmm. I couldn’t say.', 'Is that so?', 'I wouldn’t know about that.', 'Interesting. Very interesting.']));
  }
}

/** What a person standing at `at` knows: the places around, the quests they have, their shop. */
export function factsFor(place: Pick<Place, 'name' | 'entrances' | 'features' | 'context'>, time: 'day' | 'night', quests: Quest[], npc: Pick<Npc, 'id' | 'entranceId'>, at: { x: number; y: number }): TalkFacts {
  const d = (e: { x: number; y: number }) => Math.hypot(e.x - at.x, e.y - at.y);
  const places = place.entrances
    .filter((e) => !e.hidden && e.id !== npc.entranceId)
    .sort((a, b) => d(a) - d(b))
    .slice(0, 6)
    .map((e) => ({ name: e.name, dir: directionWord(at, e), far: d(e) > 30 }));
  const home = place.entrances.find((e) => e.id === npc.entranceId);
  const shop = home?.bid ? shopAt(place, insideDoor(place, home)) : null;
  return {
    placeName: place.name,
    mood: place.context.mood,
    description: place.context.description,
    time,
    places,
    quests: quests.filter((q) => q.giverId === npc.id && (q.status === 'secret' || q.status === 'offered')).map((q) => ({ title: q.title, text: q.text, reward: q.reward })),
    ...(shop ? { shop: { name: shop.name, label: SHOP_LABEL[shop.kind] } } : {}),
  };
}

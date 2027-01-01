// Short, plain explanations of rules terms for the in-game rules help.
// Conditions and spells come from the free rules (SRD) data; these cover the rest.

export interface Term {
  id: string;
  name: string;
  text: string;
  group: 'Rolling' | 'Your turn' | 'Actions' | 'Combat' | 'Magic' | 'Health and rest' | 'The map';
}

export const GLOSSARY: Term[] = [
  // Rolling
  { id: 'd20-test', group: 'Rolling', name: 'd20 test', text: 'Most things you try are decided by rolling a twenty-sided die (d20) and adding a bonus. Ability checks, saving throws and attack rolls are all d20 tests. Reach the number needed (the DC, or a target\'s Armor Class) and you succeed.' },
  { id: 'advantage', group: 'Rolling', name: 'Advantage', text: 'Roll two d20 and use the higher one. You get it when something helps you, like attacking a creature that can\'t see you. Advantage and disadvantage cancel each other out; several sources of advantage still only give one extra die.' },
  { id: 'disadvantage', group: 'Rolling', name: 'Disadvantage', text: 'Roll two d20 and use the lower one. You get it when something hinders you, like being poisoned or attacking at long range.' },
  { id: 'ability-check', group: 'Rolling', name: 'Ability check', text: 'Rolled when you try something with an uncertain outcome: climbing, persuading, noticing a trap. d20 + the ability modifier, plus your proficiency bonus if you\'re proficient in the skill used.' },
  { id: 'saving-throw', group: 'Rolling', name: 'Saving throw', text: 'Rolled to resist something: a spell, poison, a trap. d20 + the ability modifier (plus proficiency if your class gives it). Reach the DC to avoid or reduce the effect.' },
  { id: 'dc', group: 'Rolling', name: 'DC (Difficulty Class)', text: 'The number a check or saving throw has to reach. 10 is easy, 15 medium, 20 hard. A spell\'s DC is 8 + the caster\'s spellcasting modifier + proficiency bonus.' },
  { id: 'proficiency', group: 'Rolling', name: 'Proficiency bonus', text: 'A bonus added to things your character is trained in: their skills, weapons and saving throws. +2 at level 1, rising to +6 at level 17.' },
  { id: 'critical-hit', group: 'Rolling', name: 'Critical hit', text: 'Rolling a 20 on the d20 of an attack always hits and is a critical hit: roll the damage dice twice. A 1 always misses.' },
  { id: 'heroic-inspiration', group: 'Rolling', name: 'Heroic Inspiration', text: 'Given by the DM for great play (and humans start each day with it). Use it to reroll any one die, then it\'s gone.' },

  // Your turn
  { id: 'turn', group: 'Your turn', name: 'Your turn in a fight', text: 'On your turn you can move up to your speed and take one action. You may also get one bonus action if something lets you, and you have one reaction per round (which can be used on other creatures\' turns). You can split your movement around your action.' },
  { id: 'action', group: 'Your turn', name: 'Action', text: 'The main thing you do on your turn: attack, cast a spell, Dash, Disengage, Dodge, Help, Hide, Ready, Search, or use an object.' },
  { id: 'bonus-action', group: 'Your turn', name: 'Bonus action', text: 'An extra, quick thing you can do on your turn, only when a feature or spell says it uses a bonus action (like a second attack with a light weapon, or some spells). One per turn.' },
  { id: 'reaction', group: 'Your turn', name: 'Reaction', text: 'An instant response to something, even on someone else\'s turn: an opportunity attack, or a spell like Shield. One per round; it comes back at the start of your turn.' },
  { id: 'movement', group: 'Your turn', name: 'Movement and speed', text: 'You can move up to your speed (often 30 feet) on your turn, in as many pieces as you like. Difficult terrain costs double. Standing up from prone costs half your speed.' },
  { id: 'opportunity-attack', group: 'Your turn', name: 'Opportunity attack', text: 'When a creature you can see leaves your reach, you can use your reaction to make one melee attack against it. Taking the Disengage action avoids this.' },
  { id: 'initiative', group: 'Your turn', name: 'Initiative', text: 'At the start of a fight everyone rolls a d20 + their Dexterity modifier. Turns go from highest to lowest.' },

  // Actions
  { id: 'dash', group: 'Actions', name: 'Dash', text: 'Use your action to move again: your movement this turn is doubled.' },
  { id: 'disengage', group: 'Actions', name: 'Disengage', text: 'Your movement this turn doesn\'t provoke opportunity attacks.' },
  { id: 'dodge', group: 'Actions', name: 'Dodge', text: 'Until your next turn, attacks against you have disadvantage (if you can see the attacker) and you have advantage on Dexterity saving throws. Lost if you\'re incapacitated or your speed drops to 0.' },
  { id: 'help', group: 'Actions', name: 'Help', text: 'Help an ally with a task (their next ability check has advantage), or distract an enemy within 5 feet (the next attack on it by someone else has advantage).' },
  { id: 'hide', group: 'Actions', name: 'Hide', text: 'Try to hide when you\'re out of sight (heavy cover or darkness): a Dexterity (Stealth) check. While hidden, attackers can\'t target you easily and your attacks have advantage, until you make noise or are found.' },
  { id: 'ready', group: 'Actions', name: 'Ready', text: 'Prepare an action for a trigger you describe ("when the goblin comes through the door, I attack"). When it happens, you use your reaction to do it.' },
  { id: 'search', group: 'Actions', name: 'Search', text: 'Look for something: a Wisdom (Perception) check to spot hidden things, or Investigation to examine closely.' },
  { id: 'grapple', group: 'Actions', name: 'Grapple', text: 'Instead of one attack, grab a creature within reach (no more than one size larger): it makes a Strength or Dexterity saving throw against your Unarmed Strike DC, or it\'s Grappled (speed 0) until it escapes.' },
  { id: 'shove', group: 'Actions', name: 'Shove', text: 'Instead of one attack, push a creature within reach: it makes a Strength or Dexterity saving throw, or you push it 5 feet away or knock it Prone.' },
  { id: 'two-weapon-fighting', group: 'Actions', name: 'Two-weapon fighting', text: 'When you attack with a Light weapon in one hand, you can attack with another Light weapon in the other hand as a bonus action (without adding your ability modifier to that damage).' },

  // Combat
  { id: 'armor-class', group: 'Combat', name: 'Armor Class (AC)', text: 'How hard a creature is to hit. An attack hits if d20 + the attack bonus is at least the target\'s AC.' },
  { id: 'cover', group: 'Combat', name: 'Cover', text: 'Things between you and an attacker protect you. Half cover (a low wall, furniture, another creature): +2 to AC and Dexterity saves. Three-quarters cover (an arrow slit, a thick tree): +5. Total cover (a full wall): you can\'t be targeted directly. While you choose a target the map marks it: ½, ¾, or a cross for total cover.' },
  { id: 'surprise', group: 'Combat', name: 'Surprise', text: 'If a fight starts while you\'re caught off guard, you roll initiative with disadvantage.' },
  { id: 'resistance', group: 'Combat', name: 'Resistance, vulnerability, immunity', text: 'Resistance halves damage of that type, vulnerability doubles it, and immunity means none is taken.' },

  // Magic
  { id: 'concentration', group: 'Magic', name: 'Concentration', text: 'Some spells last only while you concentrate. You can concentrate on one spell at a time; casting another concentration spell ends the first. When you take damage, make a Constitution saving throw (DC 10 or half the damage, whichever is higher) or the spell ends.' },
  { id: 'spell-slots', group: 'Magic', name: 'Spell slots', text: 'Casting a spell of level 1 or higher uses a spell slot of that level or higher. A higher slot often makes the spell stronger. Slots come back after a long rest (warlocks: a short rest).' },
  { id: 'cantrip', group: 'Magic', name: 'Cantrip', text: 'A level-0 spell you can cast as often as you like, without a slot. Damaging cantrips grow stronger at levels 5, 11 and 17.' },
  { id: 'ritual', group: 'Magic', name: 'Ritual', text: 'A spell with the ritual tag can be cast without a slot by taking 10 minutes longer, if your class allows ritual casting.' },

  // Health and rest
  { id: 'hit-points', group: 'Health and rest', name: 'Hit points', text: 'How much harm a creature can take. At 0, a monster usually dies; a character falls unconscious and starts making death saving throws.' },
  { id: 'temporary-hit-points', group: 'Health and rest', name: 'Temporary hit points', text: 'A buffer that\'s lost first when you take damage. They don\'t add up: if you get more, keep the higher number. They go away after a long rest.' },
  { id: 'death-saves', group: 'Health and rest', name: 'Death saving throws', text: 'At 0 hit points, roll a d20 at the start of each of your turns: 10 or more is a success, less is a failure. Three successes: you\'re stable. Three failures: you die. A 20 brings you back with 1 hit point; a 1 counts as two failures. Taking damage at 0 HP is a failure (a critical hit, two).' },
  { id: 'stable', group: 'Health and rest', name: 'Stable', text: 'You\'re unconscious at 0 hit points but no longer making death saves. After 1d4 hours you get 1 hit point back. Healing wakes you right away.' },
  { id: 'short-rest', group: 'Health and rest', name: 'Short rest', text: 'At least an hour of rest. You can spend Hit Dice to heal (roll them and add your Constitution modifier), and some features come back.' },
  { id: 'long-rest', group: 'Health and rest', name: 'Long rest', text: 'At least 8 hours (mostly sleep). You get all your hit points back, half your Hit Dice, all spell slots, and one level of Exhaustion goes away.' },

  // The map
  { id: 'difficult-terrain', group: 'The map', name: 'Difficult terrain', text: 'Rubble, undergrowth, deep snow, shallow water: every foot of movement costs an extra foot.' },
  { id: 'darkvision', group: 'The map', name: 'Darkvision', text: 'You can see in dim light as if it were bright, and in darkness as if it were dim light (in shades of grey), up to a range such as 60 feet.' },
  { id: 'reach', group: 'The map', name: 'Reach and range', text: 'Melee attacks reach 5 feet (some weapons 10). Ranged weapons have a normal range and a long range: attacks beyond normal range have disadvantage, and beyond long range are impossible. Ranges are measured from the edge of your space.' },
];

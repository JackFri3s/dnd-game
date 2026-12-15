# Plan

**Status: the overnight plan (parts 0–8 below) is done and live. Now: the work from the
full test pass, in the order below.**

## Now: after the full test pass
In this order, each group tested, checked by a playtester and deployed before the next:
1. **Game-night breakers** ✔: Main Screen follow, joining with a new code and players who leave,
   one Action/Bonus Action/Reaction per turn and death saves, map walls, roofs, fog and rain.
2. **Code clean-up** ✔: unused code, styles, files and translations removed;
   duplicates merged; the game server split into one file per area (`worker/room/`); smaller
   first downloads; reliable tests; docs up to date.
3. **Rules corrections** (2024 rules, SRD 5.2.1): resting and hit dice, Second Wind, shop prices
   and weights, Weapon Mastery, Divine Order, the wizard's spellbook, Life Domain, species spells,
   skill lists and backgrounds, multiclassing, spell durations and concentration, when players
   may level up and rest. ✔ (what's left is listed under "Later" below)
4. **Confusing screens and Spanish**: what confused testers, and Spanish for all new text
   (the "Choose: …" hints as whole sentences). From the rules playtest: Spirit Guardians aiming
   (tapping your own token, the "hits your own side" warning), mastery boxes that do nothing
   outside a fight, three near-identical off-hand cards, Sell greyed out for worn armour with
   only a tooltip, weights in the shop, the builder's "Still to do" box covering the phone,
   "1 more" for weapon masteries, the d20 of a death save shown on the player's phone, a lost
   concentration save showing its numbers, Magic Missile saying "no slot" only after aiming.
5. **Small problems from the re-check**: edges of the map on the Main Screen, labels during a
   fight, the default zoom, dying vs dead tokens, low walls and sight, initiative cards over the
   map, the DM's tab bar, rejoining after being removed, Dash/Disengage/Dodge using the Action.
   Also: the Soldier's Gaming Set choice, the sheet header overlapping on phones in a game, DM
   notices cut off on the left at 1400 px, roll cards piling up over tokens on the Main Screen,
   the "prone" label placement, being over carrying capacity not slowing you down.
   From the screens playtest: an attuned item's sell reason not shown in an inn ("no lo quieren"),
   monsters added during play landing on the party, same-name labels ("GW" next to "G2"), the DM's
   map very zoomed out at 1400 px, "down!." double punctuation, "Undo Ended the fight", the
   "Way out" label cut off at the map's edge, a flaky camera-follow test under load.
   Left from the small-problems playtest: the Main Screen frame's label cut off on the DM map,
   small dots between words in entrance names, a house shadow drawn past the map's edge, monster
   HP bars over low walls, initiative dice cards staying up into round 2.
6. **New look everywhere**: the Parchment and Candlelight looks on every screen, in and out of
   the game (looks and clean-up done; layouts next: lighter vignette, the board full-screen, clearer layouts).
7. **Art**: the two free Forgotten Adventures packs (top-down tokens, core mapmaking) are the
   base for houses, roofs, map objects, creatures, NPCs and adventurers; missing pieces are
   generated in the same style. The packs are only for this private game: never in the public
   repository, served only to people in a game from private storage.
   Status: the pipeline (`scripts/art/`), the art route and the pictures on the map are built and
   tried locally; switched off until the private storage exists (steps in docs/ART.md). Missing
   pieces: docs/ART-GAPS.md.

Later: monsters drawn with bodies and size, sprites for items and a grid inventory with the
character's paper doll.

Rules left for later: ammunition counted down by ranged attacks; Bard instruments and the Monk's
tool at level 1; Eldritch Invocations and Metamagic choices; Circle of the Land spells; free
casts tied to casting; advantage from traits like Fey Ancestry; features not yet automated
(Reckless Attack, Cunning Action…); Breath Weapon lines; Warlock slots on a Short Rest when
multiclassed; camping giving a Long Rest; Spirit Guardians when a creature enters; Hold Person's
extra targets; Sleep immunities; the concentration question for summons.

## The overnight plan (done)

Work in this order. Each part is tested (Playwright, several devices), committed and
deployed to dnd.chasingthemoon.org before the next one starts, so the live site gets
better step by step. Numbers in brackets are the items picked from the idea list.

## 0. A safety net first [23] ✔
1. Automatic checks on GitHub (Actions) for every push: type checks, build, and the game's
   browser tests (DM, players and Main Screen together).
2. Work happens on a branch; it only goes to `main` (and so live) when the checks pass.
3. **Automatic backups**: every campaign copied every night to separate Cloudflare storage (R2), kept for 30 days; the DM can restore from one.
4. **Error reports**: when something breaks on any screen, the error (what happened, on which screen, the app version) is recorded on the server, so it can be found and fixed.
5. **Protection on the public site**: limits on how fast games can be created and joined and how often game codes can be tried, so strangers can't spam the server or guess codes.
6. **Undo log for the DM**: the DM's recent actions listed, each one undoable (a token moved by mistake, damage on the wrong creature).

## 1. Smooth map on the DM's screen (performance) ✔
1. A repeatable benchmark: frame times while panning and zooming a big village on a slowed CPU.
2. Pan and zoom without re-rendering React: the camera moves the drawing directly and only tells React when the gesture ends.
3. Paint the map once into image tiles per zoom level and reuse them, instead of repainting thousands of shapes every frame. Tokens, ranges and the editor stay live on top.
4. Only draw what's on screen.
5. Check phones and the Main Screen too, and compare with the benchmark.

## 1b. Who looks where (camera) ✔
1. **Phones follow their own character**: centred on it and following it as it moves; drag to look around, "back to me" (and a short pause) snaps back. Independent of the Main Screen.
2. **The Main Screen is the table's camera**, with two modes the DM can switch at any time:
   - **Directed**: the DM chooses what it shows (a battle, an event, a reveal); it glides there smoothly;
   - **Automatic**: out of combat it frames the whole party, zooming out when they spread and in when they gather; in combat it moves to whoever's turn it is, with their targets in view; big moments (combat starting, a door opening on a dark hall) get a short camera move.
   What the DM points it at wins until they let go. The DM's own map stays free, with a frame showing what the table sees.
   The party is the living players still in the game (those at the table first). When not everyone fits (a split party,
   or miniatures at true size) it frames the biggest group, or whoever moved last; it stays inside the map; the DM can
   zoom it closer or further and it keeps following. Only a real drag of the frame (not a tap) points it; the frame and
   the top bar say which mode it is in, with one tap to follow again.
3. **Miniatures mode, per campaign**: off (fully digital) = the Main Screen zooms freely and the automatic camera can zoom; on = true size (1 inch = 5 ft) for real miniatures, pan only, with the bank-card calibration. Off by default for new campaigns; can be changed any time.

## 1c. At the table ✔
1. **Physical dice**: a player (or the DM) can choose "I'll roll myself", per roll or for the whole session, and type in what the dice show; the app does the rest of the maths.
2. **Curtain for the Main Screen**: one DM button that hides the table view behind a "please wait" scene while the DM prepares something.
3. **Session prep mode**: the DM gets the next session ready in advance (encounters and hidden monsters placed, notes, handouts ready) without anyone else seeing it.
4. **Stays awake, installs like an app**: phones and the Main Screen don't dim or lock during a game; the game can be added to the home screen and opens full-screen like a normal app.
5. **Rules help**: tap any condition, spell, action or term ("prone", "advantage", "concentration", "opportunity attack") for a short plain explanation.
6. **Languages**: the whole interface in English or Spanish (more can be added), chosen per device in Settings. Rules text from the free rules stays in English. *(Done last in the run, so everything added overnight is translated too.)*

## 2. Separate places, joined by the travel map [10, 11, 12] ✔
1. **Separate places with edges**: each place is its own map (a village, a town, open land such as a forest clearing or a road crossing, a cave, a dungeon), made once from its seed. **Open land** comes in three sizes, in its country: a road through it from edge to edge (on to the next place), and maybe a farm, a cave among rocks, a ruin or a site (a camp, standing stones, a shrine); woods, a stream, rocks and the rest of the wild round them. Places are joined by the travel map (7): when the party walks to the edge of a map, the DM opens the travel map from there.
   - *Why not one endless land (tried first):* separate maps can have more detail where it matters, stay small and quick on phones (an endless land kept growing, and every screen had to draw it), and each can be laid out on its own terms (a village round its square, a crossing round its roads) instead of being cut from a lattice. Old campaigns are converted on load: their open land becomes an open land with edges, cut to what had been explored.
2. **Buildings you can walk into**: every building already has its inside (rooms, walls, doors, windows, furniture) at its real place and size. From outside you see the roof; the roof disappears where the inside can be seen.
3. **Buildings with real shapes**:
   - footprints: L, T, U and cross shapes, main houses with wings and lean-tos, inns around a courtyard, chapels with a rounded end, long halls, round and eight-sided towers, crooked cottages with angled walls, rows of town houses sharing walls, barns, sheds and outbuildings;
   - roofs that follow the shape: a section per wing with valleys where they meet; gable, hip, half-hip and cone roofs; different heights; chimneys and dormers; clay tiles as well as wood, slate and thatch;
   - around the house: porches and steps, garden fences and vegetable patches, woodpiles, carts, wells, sheds;
   - insides that follow the outside: rooms cut from the real shape (each wing its own rooms), round tower rooms with spiral stairs, hallways in bigger buildings, doors and windows along the real outline;
   - fitting the place: poor hamlets get small crooked cottages, rich towns big houses with wings;
   - in the editor: draw a building by tapping its corners, add a wing, drag corners to reshape.
4. **Doors and windows that work**: doors open and close (closed ones block walking and seeing) and can be locked; windows block walking, not seeing.
5. **Upstairs floors and towers** [11]: stairs up and down inside buildings; each floor is shown on its own.
6. **Towns and cities** [12]: bigger places with districts, town walls and gates, a keep or castle, docks, a mill, stables, a watchtower.
7. **Travel map** [10]: a zoomed-out view of the land in miles, joining the places. The DM (or the party, if allowed) picks a destination; travel time, rests and random encounters on the road are worked out; the party arrives on the normal map.
8. **Going down** (cellars, crypts, caves, mines) is a separate level below, entered by stairs or a cave mouth.
9. Old campaigns keep working.

## 3. Fog of war, light and time [5, 6] ✔
1. **Line of sight** from each player's token: walls, closed doors and building sides block sight; windows and open doors let you see through.
2. **Light and darkness** [5]: daylight outside; torches, lanterns, campfires, hearths and spells (Light, Daylight...) light up a radius; dark places are dark; darkvision sees dim and dark as grey. Characters' light sources come from their equipment.
3. **Day and night, and weather** [6]: a game clock the DM moves on (and travel and rests move it); dusk and night darken the map and shorten sight; rain, fog and snow are shown and shorten sight too.
4. **What the party has seen stays drawn** (dimmed) and is saved with the campaign.
5. **Screens**: the Main Screen shows what the party sees together; each phone shows what that character sees; the DM sees everything, with the fog shown lightly.
6. **No peeking**: monsters, NPCs and secrets the party can't see are not even sent to the players' phones or the Main Screen.
7. **DM controls**: fog on or off per map, reveal or hide an area by hand, reset.

## 4. Tactical rules on the map [7, 8, 16] ✔
1. **Cover** [7]: every wall and object has a kind that decides the cover it gives:
   - half cover (+2 AC and Dex saves): low walls, fences, hedges, furniture, barrels, creatures in the way;
   - three-quarters cover (+5): arrow slits, windows, portcullises, thick trees;
   - total cover (can't be targeted): full walls, closed doors, rock.
   Attacks and area spells work it out from the line between attacker and target.
2. **Breakable things**: walls, doors and objects have a material and thickness (wood, stone, iron) with the rules' AC and hit points, so doors can be broken down and fences smashed.
3. **Difficult terrain**: water, rubble, undergrowth and mud cost double movement; deep water needs swimming.
4. **Secret doors and traps** [8]: hidden until found with Perception or Investigation (rolled by the server); traps trigger when walked over (pit, dart, poison needle, collapsing ceiling) with saves and damage; can be disarmed.
5. **Combat actions still missing**: Help, Ready, Hide and Search (hidden creatures and passive Perception, working with the fog of war), Grapple and Shove, two-weapon fighting, surprise at the start of a fight.
6. **Monster helper for the DM** (no AI): a suggested best action for each monster on its turn (who to attack, Multiattack, using its special abilities, fleeing when badly hurt), done with one tap or changed.
7. **Durations and reactions** [16]: spells and conditions count down in rounds and end by themselves; reactions such as Shield, Counterspell and Hellish Rebuke are offered at the right moment; legendary actions and lair actions for big monsters.

## 4b. Characters and rules ✔
1. **Multiclassing**: characters with more than one class, with the rules' requirements, hit points, proficiencies and spell slots worked out, in the builder, the level-up helper and the sheet.
2. **More automatic spells and items**: buffs that change rolls (Bless, Shield of Faith, Guidance, Hunter's Mark, Hex...), summons as tokens, ritual casting; potions and scrolls usable from the action panel; magic items with attunement and their bonuses; carrying weight (encumbrance).
3. **House rules**: common table variants switched on or off per campaign (critical hit damage, drinking a potion as a bonus action, flanking, rolled or average hit points on level-up, and others).
4. **Death and new characters**: a character dies (and can be brought back by the right spells); a new character joins mid-campaign smoothly; retired or dead characters are kept.
5. **Importing characters**: bring in a character from a filled-in PDF character sheet.

## 5. Treasure, money and experience [9, 13, 15] ✔
1. **Searching** [9]: chests, barrels, desks, bodies and hidden spots can be searched; treasure is generated by the rules' tables for the area's level and goes into the character's inventory.
2. **Money and shops** [13]: coins on the sheet; village shops (smith, general store, apothecary, inn) with stock and prices; buying, selling and haggling (a Persuasion check).
3. **Party inventory and trading**: shared loot, giving and trading items between characters, a party gold pot.
4. **Encounter builder and XP** [15]: the DM picks monsters and sees how hard the fight is for this party; XP is shared after a fight; levelling up starts from there.

## 6. Story and people [14, 17, 18] ✔
1. **Quests** [14]: quests made from the story and the village (who asks, what, reward); a quest log on each player's phone; the DM marks progress.
2. **Talking to people** [17]: a player chooses to interact with a person near their character (Talk, Ask about…, Buy, Persuade…), and the person answers. Who answers depends on how the campaign is set to play:
   - **The DM speaks for them**: the conversation appears on the DM's screen next to the person's card (personality, look, secret, what they know); the DM replies in their voice, helped by ready-made lines to tap or edit;
   - **The people speak for themselves**: they answer on their own from what they know and who they are: greetings that fit their personality, rumours, quests they offer, directions, shop prices, reactions to threats or flattery (built from templates and the game's facts; AI voices can replace this later when the AI is switched on);
   - in either setting the DM sees every conversation and can step in and take over at any moment;
   - Persuasion, Deception, Intimidation and Insight are part of the conversation, rolled by the server; the person's attitude (hostile, indifferent, friendly) changes what they say and their prices;
   - people remember: what was said and their attitude to each character, saved with the campaign;
   - daily life: shopkeepers in their shops by day, at home or in the inn at night; guards change shifts;
   - the Main Screen can show the conversation as speech bubbles.
3. **Session recap** [18]: "last time on…", made from the game's log of what happened, shown when the next session starts.

## 7. At the table [19, 20, 21] ✔
1. **Sound** [19]: background sound per place and moment (tavern, forest, cave, rain, battle), dice sounds, music the DM can change; played by the Main Screen.
2. **Handouts and private messages** [20]: the DM shows a picture, letter or map piece on the Main Screen or one phone; private messages between DM and player.
3. **Animated dice and spell effects** [21] on the Main Screen.
4. **Remote players**: someone who can't come joins from home: their device shows the Main Screen view plus their own phone controls (voice through Discord or a call).

## 8. Accounts [22] ✔ (email sending needs a Resend key: see README)
1. Sign in (email link) so campaigns belong to a person instead of a key; existing keys still work.
2. A co-DM: share a campaign with another DM.

## Later (not part of this run)
- A name of its own before the game is shared outside the home group ("D&D" is Wizards of the Coast's trademark).

## 9. Two kinds of Dungeon Master: ON HOLD (not part of this run)
1. **Choose when starting a campaign**: a person is the DM, or the **AI Dungeon Master** runs the game.
2. **Story creation**: a wizard (setting, tone, themes, length) makes the campaign's story: main plot, villains, factions, quests, secrets, key places. Saved with the campaign; steers what the generators make.
3. **AI Dungeon Master**: narrates, plays the NPCs, asks for checks and saves, runs monsters in combat with the real rules, places encounters and treasure, moves the story along. It acts only through the game's own actions, so it can't cheat and everything is saved.
4. **Help for a human DM**: the same story tools as suggestions.
5. Runs on Claude through the game server with the key kept as a Cloudflare secret; AI games only for campaigns unlocked with a private code; a spending cap per session. Without a key the AI options say they aren't set up.

## Each time
- Type checks, build, all browser tests pass (old ones too).
- README and DESIGN updated.
- Committed, pushed, checked on dnd.chasingthemoon.org.

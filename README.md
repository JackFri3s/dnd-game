# dnd

A digital tabletop role-playing game (5th Edition, 2024 rules) for a group around a real table:

- **Main Screen**: a tablet or TV in the middle of the table showing the shared map.
- **Players**: each uses their own phone for their character.
- **Dungeon Master**: controls everything from their own device.

See [DESIGN.md](DESIGN.md) for the full plan.

## Status

Steps 1–7 of the build order are done: **connecting the screens**, **the map board**, **saving**, **rules and characters**, **movement and ranges**, **combat** and **procedural places**.

- Open `/table` on the Main Screen: it shows a game code and QR code. It needs no touch screen.
- Players scan the QR code (or open `/join`), choose **Player** or **Dungeon Master**, enter their name and pick their seat.
- The **DM** picks or creates a **campaign**, then starts it. The DM calibrates the Main Screen with a bank card so distances fit miniatures (5 ft = 1 inch); each Main Screen remembers its calibration.
- The Main Screen shows the map at true size; the DM chooses which part it shows.
- Players drag their own token; the DM and the Main Screen (if it has touch) can move any token. The DM adds monster and NPC tokens.
- Movement and range areas can be shown around a token on every screen.
- **Saving:** everything is saved to the campaign after every change. Next session, open a new game on the Main Screen, the DM opens the campaign, and everyone is back in the same situation (players on the same phone get their own token back; the DM can hand a token to someone on a new phone).
- **Save points:** the DM can make save points and go back to any of them (one is made automatically at the start of every session, and before going back).
- **Backups:** the DM can download a campaign as a file and upload it again. A **campaign key** lets the DM open the campaign from another device.
- **Settings** (home menu): distances in feet or metres, and light/dark appearance.
- **Characters** (step 4): players create their character on their phone, either **step by step** (class, background and species, ability scores by rolling 4d6-drop-lowest, the standard array or point buy, skills, equipment, spells, details) or by **entering an existing character** (the app works out the numbers and warns about anything that doesn't add up). The DM can make pre-made characters and hand characters to players.
- **Character sheet**, laid out like the official 2024 sheet: name, level, XP, background, class, species and subclass; armour class, hit points (damage/heal/temp), hit dice and death saves; proficiency, heroic inspiration, initiative, speed, size and passive perception; each ability with its saving throw and skills; a weapons, cantrips & damage table; limited-use features; spellcasting with slots; class features, species traits, feats, equipment training and equipment. Tap any number to roll it (attacks and damage too); **dice are rolled by the server** and shown on the Main Screen at the roller's seat.
- **Rules worked out for you**: weapon proficiency, fighting styles, expertise, species effects (darkvision, resistances, Dwarven Toughness, lineage spells, Breath Weapon, ...), feats (Alert, Magic Initiate, Skilled, ...), class numbers (sneak attack, rage, martial arts, ...) and limited-use features with short and long rests. The builder asks for every choice the rules need.
- **Level up** from the sheet: hit points (roll or average), new features, subclass, ability score improvement or feat, new spells.
- **Custom content** per campaign: your own species, classes, spells and items, checked against the rules' limits, usable in the builder and on sheets; plus your own features and notes on any character.
- **Roll me a character**: pick a class, species and background (or let chance decide), roll the dice, and keep the ready level-1 character or roll again.


- **Gridless map with true ranges** (step 5): tokens move freely; dragging shows the distance in feet or metres. Each weapon shows its reach or normal/long range, each spell its range (measured from the edge of the creature's space), and spells with an area (sphere, cone, line, cube, cylinder, emanation; 73 spells) can be aimed on the map and cast as true shapes, using a spell slot. Areas stay on every screen until removed.
- **Controls position**: during play the controls can sit at the bottom, top, left or right of the map (automatic: at the side on wide screens).
- **Combat** (step 6): the DM starts a fight; monsters and NPCs roll initiative at once, players roll on their phones. The initiative order shows on the Main Screen (readable from both sides), with the current creature highlighted. On your turn your phone shows Action, Bonus action, Reaction, Dash, movement left and End turn; movement beyond your speed is refused. Tap an attack or spell, then tap a target: the server rolls against AC (or the target's saving throw), rolls damage (doubled dice on a critical hit, halved by resistance) and applies it. Area spells make everyone inside save. Conditions can be set on any creature; creatures at 0 HP go down (and defeated monsters are skipped in the turn order).
- **Private first**: tapping movement, an attack or a spell shows its range only on your own screen; **Show the table** puts it on every screen.
- **Automated rules in combat**: advantage/disadvantage (chosen, or from conditions such as poisoned, prone, blinded, restrained, invisible, dodging), automatic critical hits on paralyzed/unconscious targets in melee, saves that fail automatically, exhaustion (−2 per level to rolls, −5 ft speed), conditions from failed saves (e.g. Hold Person paralyzes), concentration (one spell at a time, a Constitution save when hurt, its effects end when lost), casting with higher spell slots (more damage/healing), cantrips that grow with level, healing spells, death saving throws (and failures from damage at 0 HP), no movement while grappled/restrained, standing up from prone costs half your speed, opportunity attack alerts, Dash/Disengage/Dodge, Rage (extra damage, resistance), Sneak Attack (once per turn), and monster Multiattack.
- **Monsters**: the DM adds any of the 341 monsters from the free rules, with their stat block, hit points and attacks.
- **Places** (step 7): in the DM's **World** tab, make a **village**, **building** or **cave** from a short description (words like river, mine, walled, market, farms, temple, haunted or abandoned change what's made), a mood, a size and the party level. The DM sees a **preview** first and can roll another until they like it; players see it only once it's used. Villages get a name, roads, a square with a well, rivers and bridges, fields, trees, named inns, shrines, smithies and shops, and people (name, role, personality, look and a secret only the DM sees). Every door, cave mouth and cellar on a map can be entered: what's inside is made the first time (rooms with furniture, or a cave with monsters suited to the party's level), and the people who work there are found inside. The party moves between places together; monsters and NPCs stay where they were. **Walls block players' movement.** Players tap a door to ask the DM to go in. The DM can rename places, hide doors (e.g. a trapdoor) from players, add, edit or remove people, put people and waiting monsters on the map, and keep notes per place.
- **Map art**: villages are painted like a hand-drawn town map: rolling green land with contour lines and soft light and shade, curving roads, rivers with sandy shores and bridges, fields of ploughed soil, young crops and ripe grain with furrows, woods of round trees with shadows, and houses with hipped roofs (wooden shingles, slate or thatch) lit from one side. Interiors, cellars, crypts and caves are drawn in ink on paper like a dungeon map: thick walls with cross-hatching in the rock around them, and coloured floors (wooden boards, flagstones, tiles, packed earth, cave stone), doors, windows, pillars, rugs, stairs, puddles, rubble and furniture (beds, tables with chairs, barrels, hearths with fire, altars, pews, sarcophagi...).
- **Dungeons**: cellars under inns and houses, crypts under temples, and deeper levels: square and round rooms joined by corridors, with pillars, statues, doors and monsters to suit (rats in cellars, undead in crypts).
- **Edit the map by hand** (DM, World tab → Edit the map): select anything and drag it to move it, drag a corner to resize it, drag the round handle to turn it; draw new buildings (with a door and a way in) or rooms (with walls and a floor), draw walls, tap a wall to cut a doorway, add trees, rocks, wells, market stalls, furniture, pillars, statues, rugs, stairs and puddles, add ways into other places, erase things, change a building's kind and roof or a room's floor, and undo. Every change shows on every screen at once, and walls you draw stop players.
- **Two looks** (Settings): **Minimal** (greyscale) or **Parchment** (the fantasy paper-and-ink look), each in light or dark. In both, movement is green, attacks are red and spells are purple.

### Added since (see PLAN.md)

- **Safety net**: tests on every push (GitHub Actions), nightly campaign backups, error reports from every screen, limits against code guessing and spam, and an undo list for the DM.
- **Cameras**: phones follow their own character; the Main Screen follows the party (or the creature whose turn it is) or shows what the DM points at; miniatures mode per campaign. Smooth panning and zooming on big maps.
- **At the table**: rolling your own real dice, a curtain and a preparing mode for the Main Screen, screens that stay awake, install as an app, and rules help for any term.
- **Open world**: endless land made as the party walks (woods, hills, rivers, roads, villages, ruins), buildings with real shapes (wings, towers, courtyards) that can be walked into, doors that open, close, lock and break, and windows.
- **Fog of war, light and time**: line of sight from each character, torches and darkvision, day and night, rain, fog and snow; what the party saw stays drawn; hidden things are never sent to players.
- **Tactics**: cover from walls and objects, difficult terrain, secret doors and traps, Help, Ready, Hide, Search, Grapple and Shove, surprise, a monster helper for the DM, durations counted in rounds, and reactions (Shield, Counterspell, Hellish Rebuke...).
- **Characters**: multiclassing, buffs that change rolls (Bless, Hex...), summons, rituals, potions and scrolls, attunement, carrying weight, house rules, death and revival, and importing a character from a filled-in PDF sheet.
- **Treasure and money**: search chests, barrels, desks and bodies for treasure from the rules' tables; coins (gp, sp, cp); village shops with stock, prices, selling and haggling; a party pot and giving items; an encounter builder that shows how hard a fight is, and XP shared after it.
- **Story and people**: quests (written by the DM or made up from the village) in a quest log on each phone; tap a person to talk (greet, rumours, directions, work, prices, Persuasion, Deception, Intimidation, Insight); the DM answers with ready-made lines, or people answer for themselves; attitudes and memory; daily life by day and night; speech bubbles on the Main Screen; a "last time on…" recap.
- **Accounts and co-DMs**: DMs can sign in with an emailed link (no password) so their campaigns follow them to every device; a second DM can join a game as **co-DM** with the campaign key, and the main DM can remove them.
- **Upstairs, towns and travel**: inns, halls, shops and bigger houses have an upper floor with the same outline; **towns** with a stone wall, gates and towers, a keep, a big temple, a guildhall, stables, a mill, a watchtower, docks and named wards; a **travel map** of the region in miles where the DM picks a destination, pace and ground, sees the days, camps and encounters on the way, and either travels straight there or stops on the road for a fight; in the map editor, **add a wing** to any building.
- **Languages**: English or Spanish per device (Settings → Language). Names, what people write and the rules text stay as they are.
- **Around the table**: handouts (letters, notes and pictures) shown on the Main Screen or given to someone's phone; private messages between the DM and each player; sound on the Main Screen (sounds of the place, music and dice, made by the browser, no sound files); tumbling dice and spell flares; and **playing from home** (a phone shows the Main Screen's view, dice and handouts, with sound).

## Run it on your computer

Requires [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
npm run dev
```

Then open <http://localhost:5173>. Phones on the same Wi-Fi can open the "Network" address that the command prints. This runs a local copy of Cloudflare, so it behaves like the real thing.

## Hosting: Cloudflare Workers

The game runs on **Cloudflare Workers**. Each game gets its own **Durable Object**: a small server on Cloudflare that every device in that game connects to, and that stores the game.

**One-time setup (in the Cloudflare dashboard):**
1. Go to **Workers & Pages → Create → Import a repository** and pick `dnd-game` (connect GitHub if asked).
2. Use these settings: project name **`dnd`**, build command **`npm run build`**, deploy command **`npx wrangler deploy`**. Leave the rest as is.
3. Click **Deploy**. When it's done, the game is at `https://dnd.<your-account>.workers.dev`.
4. Optional: to use your own address, open the Worker → **Settings → Domains & Routes → Add → Custom domain** and enter e.g. `dnd.chasingthemoon.org`.

After that, every change pushed to the `main` branch goes live automatically.

You can also deploy from your own computer with `npm run deploy` (it asks you to log in to Cloudflare the first time).

**Optional: signing in by email.** DMs can sign in with a link sent by email, so their campaigns follow them to every device. Until it's set up, the sign-in button says so and campaign keys work as before. To turn it on:
1. Make a free account at [Resend](https://resend.com), add your domain (e.g. `chasingthemoon.org`) and add the DNS records it shows (in Cloudflare: your domain → DNS).
2. Create an API key in Resend.
3. In Cloudflare: the `dnd` Worker → **Settings → Variables and Secrets → Add**: a secret `RESEND_API_KEY` (the key) and a variable `EMAIL_FROM`, e.g. `Dungeon Master <signin@chasingthemoon.org>`.

When testing on your own computer, a `.dev.vars` file with `EMAIL_TEST_MODE=on` makes the sign-in link appear on screen instead of being emailed (only on `localhost`).

## Project layout

| Folder | What's in it |
|---|---|
| `client/` | The web app all screens use (React). |
| `worker/` | The game server on Cloudflare: `index.ts` is the front door, `room/` is one game (`game-room.ts` plus one handler file per area in `room/handlers/`), `campaign.ts` stores campaigns and save points, `accounts.ts` the sign-in accounts (all Durable Objects). |
| `shared/` | Definitions used by both: the messages, rules, distances, and the place generators (`generate.ts`, `places.ts`, `random.ts`). |
| `wrangler.jsonc` | Cloudflare settings. |

## Rules content

The rules come from the **System Reference Document 5.2.1** (the free 2024 rules), via the open-source [5e-database](https://github.com/5e-bits/5e-database) project. `scripts/build-rules.mjs` turns it into `client/src/rules/srd-2024.json`.

> This work includes material from the System Reference Document 5.2.1 ("SRD 5.2.1") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.

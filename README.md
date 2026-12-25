# DnD

*A D&D table for a TV and phones. Made by Noah · Team 15 · Hecho en Osa Demo Day 2026 (Zero to Hero).*

**Play Dungeons & Dragons together around one real table.** A TV or laptop in the middle shows the shared battle map, every player plays their character on their own phone, and the Dungeon Master runs the world from a tablet or laptop. The rules of the 2024 edition (the free SRD 5.2.1) are built in, so the app does the maths and the group gets to play.

<p align="center">
  <a href="https://dnd.chasingthemoon.org"><img src="docs/qr-play.svg" width="180" alt="QR code to dnd.chasingthemoon.org"></a><br>
  <b>Play now: <a href="https://dnd.chasingthemoon.org">dnd.chasingthemoon.org</a></b><br>
  No download, no account. Works in any modern browser, in English and Spanish.<br>
  Demo Day slides: <a href="docs/demo-day/DnD-demo-day.pdf">PDF</a> · <a href="docs/demo-day/DnD-demo-day.pptx">PowerPoint / Google Slides</a>
</p>

---

## Contents

- [Who it's for](#who-its-for)
- [How a game works (5 minutes to start)](#how-a-game-works-5-minutes-to-start)
- [What you can do](#what-you-can-do)
- [How it works inside](#how-it-works-inside)
- [Run it on your computer](#run-it-on-your-computer)
- [Tests](#tests)
- [Hosting](#hosting-cloudflare-workers)
- [Project layout](#project-layout)
- [What's next](#whats-next)
- [Rules content and licence](#rules-content-and-licence)

## Who it's for

- **Groups who meet in person** and want the fun of a tabletop game without the paperwork: no rulebook lookups, no adding up modifiers, no hand-drawn maps.
- **New players**, who get a character built step by step, tap a button to attack, and see their options on their phone.
- **Dungeon Masters** with little time to prepare: villages, towns, caves, dungeons, people, quests and treasure are made for you in seconds, and you stay in charge of everything.

## How a game works (5 minutes to start)

You need one shared screen (a TV, monitor or laptop), a phone per player, and one device for the Dungeon Master (DM).

1. **Open the Main Screen.** On the TV or laptop go to <https://dnd.chasingthemoon.org> → **Main Screen**. It shows a game code and a QR code.
2. **Everyone joins.** Players scan the QR code with their phone (or open the site → **Join a game** and type the code), choose **Player**, enter a name and pick a seat at the table. The DM does the same and chooses **Dungeon Master**.
3. **The DM starts a campaign.** Create one (or open an earlier one). Everything is saved after every change, so next week you carry on exactly where you stopped.
4. **Make characters.** Each player builds a character on their phone, step by step, or taps **Roll me a character** for a ready level-1 hero. The DM can also hand out pre-made characters.
5. **Make a place.** In the DM's **World** tab → **New place**, pick what to make (open land, village, town, building, cave or dungeon), its kind of country, its size and mood, and press **Make a preview**. Only the DM sees the preview; **Another one** rolls a new one, and **Use it and take the party there** puts the party there on every screen.
6. **Play.** Players drag their token on their phone to move; the Main Screen shows the map, the turn order and the dice. Walk into buildings, talk to people, search chests, travel on the region map, and fight.
7. **Fight.** The DM adds monsters and starts a fight. On your turn your phone shows your actions: tap an attack or spell, then tap a target. The server rolls the dice, checks the rules and applies the damage. Everyone sees it happen.

## What you can do

### The table
- **Three kinds of screen, one game.** The Main Screen follows the party (or whoever's turn it is); each phone follows its own character; the DM sees everything, including what players can't.
- **A square grid, 5 ft per square**, with faint lines the DM can hide. Distances show as you drag ("15 ft · 3 squares"). Diagonals cost 5 ft, as in the 2024 rules.
- **Fog of war, light and time**: each character sees only what's in their line of sight; torches, darkvision, day and night, rain, fog and snow. Hidden things are never sent to players' phones, so nobody can peek.
- **Dice**: rolled by the server and shown tumbling on the Main Screen at the roller's seat, or roll your own real dice and type the result.
- **Around the table**: handouts, private messages between DM and player, sound and music made by the browser, a curtain for the Main Screen, and playing from home on a phone.
- **English or Spanish** per device.

### Characters and rules
- **Character builder** following the 2024 rules: class, background, species, ability scores (roll, standard array or point buy), skills, equipment and spells. Or enter an existing character, or import a filled-in PDF sheet.
- **A full character sheet** laid out like the official one; tap any number to roll it.
- **Level up** with every choice the rules need, plus multiclassing.
- **The rules are worked out for you**: advantage and disadvantage, conditions, concentration, critical hits, death saves, cover, difficult terrain, opportunity attacks, reactions, rests, spell slots, upcasting, rage, sneak attack, monster multiattack and more.
- **341 monsters** from the free rules, an encounter builder that shows how hard a fight is, and XP shared after it.

### The world, made for you
- **Places of their own, joined by a travel map**: villages, towns, open land (woods, hills, streams, roads, farms, ruins and caves), caves and dungeons.
- **11 kinds of country**, each with its own ground, plants, rocks, water and outdoor sites: woodland, grassland, coast, swamp, mountains, snowy north, desert, jungle, volcanic, Feywild and Underdark. Forest camps, standing stones, shipwrecks, battlefields, fairy rings and crashed caravans appear along the way. Marsh, dunes, scree and ice are rough ground.
- **Villages and towns** with roads, squares, inns, shops, smithies, temples, walls, gates and a keep. Every building can be walked into, has furniture, and may have an upstairs and a cellar. People have names, jobs, personalities and secrets only the DM sees.
- **13 kinds of underground place**: dungeon halls, crypts, mines with rails and carts, natural caves, cult temples, bandit hideouts, flooded ruins, sewers, goblin warrens, dragon lairs, Underdark caverns, lava caves and ice caves, each with fitting monsters, traps and treasure.
- **A hand-drawn region map** for travel: seas, coasts, rivers, mountains, forests and roads between your places. Pick a destination and pace; the app works out the days and camps, and may stop the party on the road for a fight. The DM can show it on the Main Screen; players only see the places they know.
- **Doors** that open, close, lock and break; secret doors and traps; chests, barrels and bodies to search for treasure; shops with haggling.
- **People to talk to**: greet them, ask for rumours, directions or work, and try Persuasion, Deception or Intimidation. A quest log on every phone.
- **The DM is always in charge**: edit any map by hand (move, draw walls and buildings, cut doors, add furniture), hide or reveal things, and undo.

## How it works inside

```
 Player phones        DM device         Main Screen (TV)
      │                   │                    │
      └──────── WebSocket messages ────────────┘
                          │
                ┌─────────▼──────────┐
                │  Game server        │  one per game (Cloudflare Durable Object)
                │  • checks every     │  "the server decides, screens only ask"
                │    request and rule │
                │  • rolls the dice   │
                │  • hides DM secrets │  each phone only gets what its character can see
                └─────────┬──────────┘
                          │ saves after every change
                ┌─────────▼──────────┐
                │ Campaign storage    │  save points, backups, sign-in accounts
                └────────────────────┘
```

- **The player does**: drags a token, taps an attack, a spell or a door.
- **The server checks**: whose turn it is, how far you can move, walls and doors in the way, range, line of sight; then rolls attack and damage against the target's armour class or saving throw.
- **Every screen updates** within a fraction of a second: the token moves, hit points drop, the turn passes.
- **It remembers** the whole campaign: characters, places, what was explored, quests, treasure, and save points to go back to.
- **Maps are made from a seed**: the same seed always makes the same village, so the DM's preview matches exactly what the server makes.

**A tradeoff we made:** the server decides everything (moves, dice, damage). It's more work than letting each phone do its own maths, but nobody can cheat, every screen always agrees, and hidden monsters stay hidden.

Built with **TypeScript**, **React 19**, **Vite**, and **Cloudflare Workers + Durable Objects**. Maps are drawn with **PixiJS** (WebGL) from tiles (painted villages, inked dungeons).

## Run it on your computer

Requires [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
npm run dev
```

Then open <http://localhost:5173>. Phones on the same Wi-Fi can open the "Network" address that the command prints. This runs a local copy of Cloudflare, so it behaves like the real thing.

## Tests

```bash
npm run typecheck     # TypeScript, client and server
npm run test:unit     # rules, generators, grid, vision, saves (node:test)
```

Browser tests play real games with several devices at once (a Main Screen, a DM and phones) in Playwright:

```bash
npm run build
npm run serve:test                                   # in one terminal (port 4173)
BASE=http://localhost:4173 node tests/e2e/run.mjs    # in another
```

Every push runs all of these on GitHub Actions; only commits that pass go live.

## Hosting: Cloudflare Workers

The game runs on **Cloudflare Workers**. Each game gets its own **Durable Object**: a small server on Cloudflare that every device in that game connects to, and that stores the game. Every change pushed to `main` goes live automatically.

<details>
<summary>Set up your own copy</summary>

1. In the Cloudflare dashboard: **Workers & Pages → Create → Import a repository** and pick `dnd-game`.
2. Settings: project name **`dnd`**, build command **`npm run build`**, deploy command **`npx wrangler deploy`**.
3. **Deploy.** The game is then at `https://dnd.<your-account>.workers.dev`. Optionally add a custom domain under **Settings → Domains & Routes**.

You can also deploy from your own computer with `npm run deploy`.

**Optional: signing in by email.** DMs can sign in with a code or link sent by email, so their campaigns follow them to every device (campaign keys work without it). It uses [Cloudflare Email Service](https://developers.cloudflare.com/email-service/): in `wrangler.jsonc`, set `EMAIL_FROM` to an address on a domain of yours in the same account, and add that domain under **Compute → Email Service → Email Sending → Onboard Domain**. Sending to anyone needs the Workers Paid plan; the free plan only sends to addresses you have verified yourself (**Email Routing → Destination Addresses**). Onboarding adds a strict DMARC record if the domain has none: relax it first if you also send mail from that domain another way. Locally, a `.dev.vars` file with `EMAIL_TEST_MODE=on` shows the code and link on screen instead.
</details>

## Project layout

| Folder | What's in it |
|---|---|
| `client/` | The web app every screen uses (React): `pages/` (Main Screen, player, DM), `components/`, `map/` (map drawing). |
| `worker/` | The game server on Cloudflare: `room/` is one game, with one handler file per area in `room/handlers/`; `campaign.ts` stores campaigns and save points; `accounts.ts` the email sign-in. |
| `shared/` | Code both use: rules, the grid and movement, vision, the place generators (villages, towns, land, dungeons, the region map) and the message types. |
| `tests/` | `unit/` and `e2e/` (multi-device browser games). |
| `DESIGN.md`, `PLAN.md`, `docs/` | Design decisions, the plan, and notes on art and screens. |

## What's next

- **Richer map art** from a licensed battlemap asset pack: textures for ground, roofs, walls and props are already wired in, waiting for private storage.
- **Richer landscapes**: denser jungles and forests, and towns built from local materials (thatch, slate, adobe, stilts).
- **More settlement kinds**: cities with districts, capitals, castles, fishing villages with docks, ruined villages and camps.
- Faster drawing of very large towns on older phones.

## Rules content and licence

The rules come from the **System Reference Document 5.2.1** (the free 2024 rules), via the open-source [5e-database](https://github.com/5e-bits/5e-database) project. `scripts/build-rules.mjs` turns it into `client/src/rules/srd-2024.json`.

> This work includes material from the System Reference Document 5.2.1 ("SRD 5.2.1") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.

This is a fan project, not affiliated with or endorsed by Wizards of the Coast.

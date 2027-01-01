# UI guide

## Three kinds of screen
- **Main Screen** (`TableScreen.tsx`): a TV or monitor lying on or standing by the table. Shows the map for
  everyone and **no buttons** (the DM runs it from the Main Screen menu; F toggles full screen, sound starts at
  the first tap or key). Text big enough to read from across a table. Text faces the bottom edge, unless the DM
  turns on "The Main Screen lies flat on the table": then players pick a seat and their names and dice face them.
- **Player phone** (`PlayerGame.tsx`): one hand, thumbs. Big touch targets (44 px+). Your character on top, the
  place name, labelled buttons on the right edge (Torch, Me, Table), the actions sheet and the dock at the bottom.
  In a fight the turn stays at the top of the sheet (End turn, what's used, feet left); you tap who or where
  on the map and the sheet shows only what works there, best first (`FightSheet.tsx`, order and reasons in
  `shared/options.ts`) and the dock moves into
  the menu, so the map stays in view. Nothing should need precise taps on the map.
- **Reactions**: one card for all of them (`Reaction.tsx`, asked by `worker/room/reactions.ts`): the fight waits, the DM can go on without.
- **Where the Main Screen looks** (`camera.ts`, `useFollow` in `TableScreen.tsx`): by itself it stays with whoever moved last, in a fight with whoever's turn it is, never further out than one can read; small steps and turns seen from there don't move it, and it keeps still while a blow lands. The turn of someone unseen leaves it where it was.
- **Signs, not buttons**: what a turn has left (Action, Bonus, Reaction) is a sign on the player's phone; a tap says what it is and changes nothing. Only the DM marks it by hand ("Mark by hand").
- **What just happened**: the scene on the map first (nothing over it), a number at the creature as the blow lands, then one short line at the bottom of the Main Screen (`Strikes.tsx`): at most three names, else "5 hurt · 4 go down!". The roll's card isn't shown as well; its die is thrown (`DiceThrows.tsx`), with only the total by it. The line and numbers never wait for a tap, and a tap never waits for them.
- **How long things stay**: gone 3 to 4 s after the dice lie still or the blow has landed, longer only for more to read (`readingTime` in `dice/when.ts`): at most 7.
- **On the map in a fight**: name tags grow when zoomed out and go away where they would cover others (`board/tags.ts`); numbers at a creature stand in piles; the DM's map shows the whole fight once when it begins and with "Show the fight", never by itself after that; the DM's windows for ideas and rolls take a corner that is free of the creatures concerned (`ClearOf`).
- **Installing** (`Install.tsx`): the invitation stands on the first page and in the player's lobby, never in the game; "No, thanks" is for good and Settings keeps it. A button where the browser offers one, Apple's steps on an iPhone or iPad.
- **Going back into a game** (`GoBack.tsx`, `lastGame.ts`): more than ten minutes away and the phone or the DM's device asks first, by the campaign's name, and joins nothing before the answer; shorter, or with the game's own link, it goes straight back. "Not now" forgets nothing: the first page and the join page still offer it. The Main Screen never asks.
- **No connection** (`pages/Offline.tsx`): one quiet line on top ("No connection: this is from 21:40") and only things to read; no button that would need the server.
- **A new version** (`UpdateCard.tsx`): a card at the bottom, below open windows, never in a fight.
- **Something else**: a player's idea or a roll the DM asks for (`Attempts.tsx`, `handlers/attempts.ts`). The number to beat stays with the DM unless they show it; a secret roll is only ever sent back to the DM.
- **A group's turn**: several of one monster in one panel (`GroupTurn.tsx`): suggested targets, a row changed by a tap on the map, all attacks at once.
- **DM device** (`DmGame.tsx`): a tablet or laptop. The map with a toolbar over it (Undo, the **Scene** menu: fog,
  time of day, weather, grid, passing time; the **Main Screen** menu; Start a fight; the menu), and the panel with
  four tabs: **Places** (where the party is, ways in and out, further away), **Creatures** (add, or the one tapped
  on the map), **Story**, **Party**. In a fight a **Fight** tab comes first: the turn order, the creature whose
  turn it is, its attacks as cards, and "End the X's turn". Campaign (saving, custom content, house rules) is in
  the menu.
- **Pages outside the game** (Home, Join, the lobbies, Settings, sign-in, campaign picker) are one paper sheet
  (`.sheet-page` on `.sheet-desk`), an open book on wide screens.
- **The DM's phone in a fight** (`useHandheld`, `calm` in `CombatPanel`): one thing to do now, as the only red
  button, at the bottom; everything else a tap away. One row of buttons over the map. The panel says the round and the order in one line of
  pictures (a tap opens the whole order, with initiative and "End the fight"), then who it is (a tap on the name opens hit points, conditions,
  what's used, the stat block), the suggestion, and its attacks as short buttons. What it rolled stands in the panel, not over the map.
  The Main Screen's label on the map shows only when the Main Screen doesn't follow by itself.
- **A player's turn with nothing tapped** (`Moment` in `FightSheet`): up to three suggested moves in plain words, as low cards;
  who is around, Dash and Dodge, and "something else" are under "More", which stays in sight on a small phone.

## The test table (`/test`, linked in Settings)
Playing alone: `pages/TestTable.tsx` runs the Main Screen, the DM and up to four test players as frames in one new
game, with a bar to switch. A frame knows itself by its name (`testSeat.ts`), keeps its own storage under `test.`
(`storage.ts`, so use `read`/`write`, never `localStorage`), joins by itself (`test-table/useTestSeat.ts`) and neither
draws the map nor plays sound while out of sight. It only sends what real devices send.

## Rules
- Reuse the design system in `client/src/styles/` (one file per area, loaded in order by `styles.css`) rather than inventing new looks:
  - **Buttons, three kinds:** `.button` (outline, the usual one), `.button.primary` (stamped red leather, one
    main action per view) and `.text-button` (quiet italic link-style). Sizes with `.small`/`.big`; `.on` marks
    the chosen one. Chips, pills and seat picks share the outline look.
  - **One card** (`.card` and the selectors grouped with it), **one tab style** (`.tabs` with `role="tablist"`,
    an inked underline; the dock uses it too) and **segmented choices** (`.segmented`) for picking
    one of a few options.
  - Panels and phone menus are paper **sheets**; floating cards (hero, dock, plates over the map, roll card, toasts) get
    a rough **deckle** edge (`::before` with `filter: url(#deckle)`, defined in `index.html`). At most one corner
    flourish per panel. AC and HP show as red wax **seals** (`.seal`). Place names get a drop cap (`.place-name`);
    creature tags sit on matching paper **slips** (`.slip`).
  - **Type:** IM Fell English for headings (`--font-head`), EB Garamond for words (`--font-body`), Inter for numbers
    and small text (`--font-ui`). Bundled in `client/src/fonts/` (no font CDN). Sizes only from the scale
    `--fs-xs` (12.5 px) … `--fs-huge`; body text 16 px. Spacing `--sp-1`…`--sp-5`, radii `--r-s`, `--r`, `--r-l`, `--r-pill`.
- **Two looks**, chosen per device in Settings: **Parchment** (default, bright room) and **Candlelight**
  (`data-look="candlelight"` on `<html>`, dim room). Always use the CSS variables (`--bg`, `--surface`, `--text`,
  `--accent`, `--line`, `--primary`, `--path`…) so both work; a look is only a block of variable values.
- **No emojis or symbol icons** (no ✕, ←, ★, ⚔…): use the line icons in `Icon.tsx` (`MapIcon` inside the map SVG)
  or plain words. Arrows in labels become words ("from 12 to 18").
- Plain words, short labels, sentence case. Explain consequences in a hint (`.hint`) instead of long text.
- Works at phone width (360 px) without sideways scrolling; respects safe areas (notches).
- Every interactive thing the tests use has a `data-testid`.
- **Creatures on the map** are drawn where `stanceOf` (MapBoard) says, not at `token.x/y`: taps, tags, glows, numbers and lines
  all follow it. They walk and turn in the overlay (`tick` in `board/overlay.ts`), at most 1.5 s, over at once on a new move, not at
  all with "reduced motion"; the page itself isn't drawn again for it, and nothing is drawn when nobody moves.
- Check new UI with screenshots at phone (390×844), tablet (1024×768) and TV (1920×1080) sizes.

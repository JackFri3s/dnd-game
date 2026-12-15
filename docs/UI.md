# UI guide

## Three kinds of screen
- **Main Screen** (`TableScreen.tsx`): a TV or monitor lying on or standing by the table. Shows the map for
  everyone; almost no controls. Text big enough to read from across a table. It may be rotated for players
  sitting opposite (tokens and text face them).
- **Player phone** (`PlayerGame.tsx`): one hand, thumbs. Big touch targets (44 px+), the character sheet,
  actions, dice. Menus collapse; nothing should need precise taps on the map.
- **DM device** (`DmGame.tsx`): a tablet or laptop. Map plus side panel tabs (Selected, Combat, Add, World,
  Story, Party). Powerful but tidy: the common things one tap away, the rest folded under "More".

## Rules
- Reuse the design system in `styles.css` rather than inventing new looks:
  - **Buttons, three kinds:** `.button` (outline, the usual one), `.button.primary` (stamped red leather, one
    main action per view) and `.text-button` (quiet italic link-style). Sizes with `.small`/`.big`; `.on` marks
    the chosen one. Chips, pills and seat picks share the outline look.
  - **One card** (`.card` and the selectors grouped with it), **one tab style** (`.tabs` with `role="tablist"`,
    an inked underline; the DM rail and dock use it too) and **segmented choices** (`.segmented`) for picking
    one of a few options.
  - Panels and phone menus are paper **sheets**; floating cards (hero, dock, place card, roll card, toasts) get
    a rough **deckle** edge (`::before` with `filter: url(#deckle)`, defined in `index.html`). At most one corner
    flourish per panel. AC and HP show as red wax **seals** (`.seal`). Place names get a drop cap (`.place-name`);
    map labels and creature tags sit on matching paper **slips** (`.slip`).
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
- Check new UI with screenshots at phone (390×844), tablet (1024×768) and TV (1920×1080) sizes.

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
- Real buttons (`.button`, `.button.primary`, `.button.small`, `.text-button`), segmented choices (`.segmented`),
  cards (`.card`). Reuse them rather than inventing new looks.
- Light and dark themes, plus parchment style: use the CSS variables (`--bg`, `--text`, `--line`, `--path`…).
- Plain words, short labels, sentence case. Explain consequences in a hint (`.hint`) instead of long text.
- Works at phone width (360 px) without sideways scrolling; respects safe areas (notches).
- Every interactive thing the tests use has a `data-testid`.
- Check new UI with screenshots at phone (390×844), tablet (1024×768) and TV (1920×1080) sizes.

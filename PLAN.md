# Overnight plan

Work in this order. Each part is tested (Playwright, several devices), committed and
deployed before the next one starts, so the live site gets better step by step.

## 1. Smooth map on the DM's screen (performance)
1. Measure: frame times while panning and zooming the DM map on a big village (slowed CPU), as a repeatable benchmark script.
2. Pan and zoom without re-rendering React: the camera moves the map with a CSS/SVG transform straight away and only tells React when the gesture ends.
3. Draw the painted map once into image tiles (canvas) per zoom level and reuse them, instead of repainting thousands of SVG shapes every frame. Tokens, ranges and the editor stay as live SVG on top.
4. Only draw what's on screen (entrance markers, labels, tokens far away).
5. Check the phones and the Main Screen too; compare against the benchmark.

## 2. One open world
1. **A world made of chunks**: the land is endless and made as the party explores (meadows, woods, hills, rivers, roads), with villages placed along the roads. No more separate maps for the outdoors: walking to the next village is just walking.
2. **Buildings you can walk into**: every building in a village already has its inside (rooms, walls, doors, windows, furniture) at its real place and real size. Seen from outside it has its roof; the roof disappears where the inside can be seen.
3. **Doors and windows that work**: doors open and close (closed doors block walking and seeing), can be locked by the DM; windows block walking but not seeing.
4. **Going down** (cellars, crypts, caves, mines) stays a separate level, entered by stairs or a cave mouth, because it's underground.
5. Old campaigns keep working: their places stay as they are.

## 3. Fog of war
1. **Line of sight** from each player's token: walls, closed doors and building sides block sight; windows and open doors let you see through. Daylight outside, shorter sight in dark places (darkvision counts).
2. **What the party has seen stays drawn** (dimmed) and is saved with the campaign; what they've never seen is hidden.
3. **Screens**: the Main Screen shows what the party sees together; each phone shows what that player's character sees; the DM sees everything, with the fog shown lightly so they know what the players see.
4. **No peeking**: monsters and NPCs the party can't see are not even sent to the players' phones or the Main Screen.
5. **DM controls**: fog on or off per map, reveal or hide an area by hand, reset.

## 4. Two kinds of Dungeon Master
1. **Choose when starting a campaign**: a person is the DM (as now), or the **AI Dungeon Master** runs the game.
2. **Story creation**: a story wizard (setting, tone, themes, length) makes a campaign: the main plot, villains, factions, quests, secrets and key places. It's saved with the campaign and steers what the generators make (villages, dungeons, monsters, people).
3. **AI Dungeon Master**: narrates what the party sees (on the Main Screen and phones), plays the people the party talks to (players type or pick what they say on their phone), asks for skill checks and saving throws and judges them, runs monsters in combat with the real rules, places encounters, gives treasure and moves the story along. It acts on the game through the same rules and actions the human DM has, so everything stays fair and saved.
4. **Help for a human DM**: the same story tools as suggestions (describe this room, what does this person say, plot ideas, an encounter for this spot).
5. Runs on Claude through the game server; the API key is kept as a Cloudflare secret. Without a key the app still works, with the AI options shown as unavailable.

## 5. Each time
- Type checks, builds, the older tests (combat, saving, places, editor) still pass.
- README and DESIGN updated.
- Committed, pushed to main, checked on dnd.chasingthemoon.org.

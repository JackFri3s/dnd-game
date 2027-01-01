# Sound

The Main Screen (and a player at home) plays recordings: the background of the place, small sounds now
and then, music and dice. Which play when: `client/src/sounds.ts`. Playing them: `client/src/sound.ts`
(needs a tap first: `components/TableSound.tsx`). The DM's controls: the speaker button, `components/SoundPage.tsx`.

- Every visit to a place draws a new background from its shuffled pile: everything once before anything
  again, never the same twice in a row. A background that ends fades into the next.
- "Automatic" follows the party: the building they stand in, market stalls or water nearby, weather, hour.
- The DM can hear it too: "Also play sound on this device" on the sound page, off by
  default and remembered on that device, with its own volume (times the game's). Nothing is downloaded while it's off.
  The Main Screen tells the game which recordings it plays (`sound:playing`, passed on to the DM only) and the
  DM's device plays those; if the Main Screen plays nothing, it picks its own. Not in exact step.
- Small sounds go by the clock (`littleSound`), so both devices play the same ones without asking.
- The sound page: next song, pick a song, pause (the music), quiet between songs (none, about 5 s, about 20 s),
  another place recording, sounds set off by hand, and a volume each for music, place, effects and dice.
  "Next", "another" and the set-off sounds are settings with a number that changes; a screen acts on the change only.
- In a fight in a tavern the chatter drops to 40%.
- Weapons and spells (`blowSounds` in `sounds.ts`): sword, mace or club, axe, thrust, bow and arrow, punch, bite, a
  miss; fire, cold, lightning, thunder, force, healing, and one plain spell sound. No recording of their own: claw,
  gore and sting (the stab), lash and touch (the punch, or the spell sound), acid, poison, necrotic, radiant,
  psychic, nature (the plain spell sound).
- Short sounds (dice, fights, spells, set-off and small place sounds) are never twice the same: pitch ±7%,
  loudness ±15%, a little shorter now and then (`vary` in `sound.ts`). Music and backgrounds stay as recorded.
- Loudness is the same for all: backgrounds and small sounds -24 LUFS, music -18.
- Dice: a knock for every bounce that is seen, cut out of the dice recordings (`KNOCKS`), at that moment and from that
  side. They go past the compressor, about 5 dB over the battle music. A roll only the DM knows of makes no sound on any device.
- Until somebody taps the Main Screen or presses a key the browser allows no sound: it says so in one line (`sound-hint`).

## Where the files are
Not in this repository but in the private storage `ctm-dnd`, served at `/api/sound/<file>` without a pass
(they are free to share). Names end in the start of their content's SHA-256, so a changed file is a new name;
never overwrite or delete one. On your own computer: put them in `art-build/sounds/` and `npm run dev` or
`vite preview` serves them. Uploading:
```
for f in art-build/sounds/*.mp3; do npx wrangler r2 object put "ctm-dnd/$(basename "$f")" --file "$f" --content-type audio/mpeg --remote; done
```

## Where they come from
Only CC0, or CC BY with its credit in Settings (`KEVIN_MACLEOD` and `CC_BY_SOUNDS` in `sounds.ts`). Noah listens before anything
new goes in. Turned down as too eerie or not fitting: Myst on the Moor, Darkest Child, Thatched Villagers,
Exploring Town, The Woodsman.

| File | What | By | From | Licence |
| --- | --- | --- | --- | --- |
| `snd-chains-4808e2ad.mp3` | Chains | cribbler | https://freesound.org/s/370877/ | CC0 |
| `snd-echoing-drop-bb805522.mp3` | Echoing drop | Blankened | https://freesound.org/s/612133/ | CC0 |
| `snd-falling-stones-4e8a626f.mp3` | Falling stones | iwanPlays | https://freesound.org/s/567249/ | CC0 |
| `snd-crow-6a4ddc49.mp3` | Crow | nigelcoop | https://freesound.org/s/75162/ | CC0 |
| `snd-crows-and-birds-3ff0270c.mp3` | Crows and birds | Breviceps | https://freesound.org/s/515290/ | CC0 |
| `snd-grey-woodpecker-7aa33dee.mp3` | Grey woodpecker | Garuda1982 | https://freesound.org/s/338824/ | CC0 |
| `snd-woodpecker-1201cc24.mp3` | Woodpecker | Terry93D | https://freesound.org/s/342096/ | CC0 |
| `snd-creaking-wood-7c3232e0.mp3` | Creaking wood | seth-m | https://freesound.org/s/269722/ | CC0 |
| `snd-floorboard-a0afeccc.mp3` | Floorboard | kbnevel | https://freesound.org/s/119837/ | CC0 |
| `snd-owl-b0911de7.mp3` | Owl | Breviceps | https://freesound.org/s/465697/ | CC0 |
| `snd-owl-further-off-782ca7c3.mp3` | Owl, further off | Gerent | https://freesound.org/s/558398/ | CC0 |
| `snd-wolf-2f5bcfdf.mp3` | Wolf | NaturesTemper | https://freesound.org/s/398430/ | CC0 |
| `snd-seagulls-8726d936.mp3` | Seagulls | Snapper4298 | https://freesound.org/s/166703/ | CC0 |
| `snd-seagulls-longer-1cd458a4.mp3` | Seagulls, longer | NachtmahrTV | https://freesound.org/s/553235/ | CC0 |
| `snd-big-thunder-5defec42.mp3` | Big thunder | s-light | https://freesound.org/s/414050/ | CC0 |
| `snd-growling-thunder-0daa786b.mp3` | Growling thunder | bastipictures | https://freesound.org/s/243780/ | CC0 |
| `snd-rumbling-thunder-dd9f7825.mp3` | Rumbling thunder | xUMR | https://freesound.org/s/486557/ | CC0 |
| `snd-door-57d87f82.mp3` | Door | amholma | https://freesound.org/s/344360/ | CC0 |
| `snd-laughter-9f2b9721.mp3` | Laughter | wrc4all | https://freesound.org/s/403058/ | CC0 |
| `snd-pouring-a-beer-bc088498.mp3` | Pouring a beer | Kinoton | https://freesound.org/s/347006/ | CC0 |
| `snd-anvil-9bf4d27a.mp3` | Anvil | andrescompovigo | https://freesound.org/s/219627/ | CC0 |
| `snd-bells-far-away-72f1521c.mp3` | Bells far away | RCA | https://freesound.org/s/14464/ | CC0 |
| `snd-chickens-3685f533.mp3` | Chickens | Breviceps | https://freesound.org/s/456803/ | CC0 |
| `snd-dog-far-away-2b1b3683.mp3` | Dog far away | Heigh-hoo | https://freesound.org/s/54545/ | CC0 |
| `snd-dog-in-the-street-3c3c5869.mp3` | Dog in the street | Kinoton | https://freesound.org/s/516904/ | CC0 |
| `snd-horse-and-wagon-f79e2164.mp3` | Horse and wagon | craigsmith | https://freesound.org/s/480023/ | CC0 |
| `snd-horse-whinny-cfa6ba2c.mp3` | Horse whinny | foxen10 | https://freesound.org/s/149024/ | CC0 |
| `snd-rooster-595a409f.mp3` | Rooster | BenjaminNelan | https://freesound.org/s/435508/ | CC0 |
| `snd-rooster-longer-f4359d0c.mp3` | Rooster, longer | jsbarrett | https://freesound.org/s/200339/ | CC0 |
| `snd-small-horse-57a3c36a.mp3` | Small horse | craigsmith | https://freesound.org/s/479668/ | CC0 |
| `snd-smith-at-work-aaf22677.mp3` | Smith at work | JHeroBro | https://freesound.org/s/273307/ | CC0 |
| `snd-tolling-bell-2e5ddc2c.mp3` | Tolling bell | TicAshfield | https://freesound.org/s/824588/ | CC0 |
| `snd-dungeon-35aba904.mp3` | Dungeon | Kinoton | https://freesound.org/s/516566/ | CC0 |
| `snd-dungeon-air-5867c045.mp3` | Dungeon air | Flamiffer | https://freesound.org/s/530161/ | CC0 |
| `snd-slow-drips-13cea0b6.mp3` | Slow drips | xkeril | https://freesound.org/s/628404/ | CC0 |
| `snd-water-dripping-in-a-cave-763e322b.mp3` | Water dripping in a cave | Sclolex | https://freesound.org/s/177958/ | CC0 |
| `snd-crackling-fire-3003b322.mp3` | Crackling fire | samarobryn | https://freesound.org/s/414767/ | CC0 |
| `snd-fire-in-a-stove-3edee1ab.mp3` | Fire in a stove | mcmikai | https://freesound.org/s/532191/ | CC0 |
| `snd-fireside-bcdde925.mp3` | Fireside | Poulpy2.0 | https://freesound.org/s/679405/ | CC0 |
| `snd-small-fire-crackling-wood-bd6cdffe.mp3` | Small fire, crackling wood | BonnyOrbit | https://freesound.org/s/484338/ | CC0 |
| `snd-blackbirds-at-dawn-34ce6d69.mp3` | Blackbirds at dawn | squashy555 | https://freesound.org/s/341675/ | CC0 |
| `snd-early-summer-wood-009ca939.mp3` | Early summer wood | J.Zazvurek | https://freesound.org/s/353311/ | CC0 |
| `snd-forest-ecff6d98.mp3` | Forest | nickmaysoundmusic | https://freesound.org/s/523372/ | CC0 |
| `snd-wind-and-birds-c4d26860.mp3` | Wind and birds | petebuchwald | https://freesound.org/s/288899/ | CC0 |
| `snd-market-7e1e8552.mp3` | Market | ninebilly | https://freesound.org/s/173013/ | CC0 |
| `snd-night-7475607f.mp3` | Night | AnthonyRamirez | https://freesound.org/s/425425/ | CC0 |
| `snd-night-forest-with-an-owl-b4a12d2a.mp3` | Night forest with an owl | thom_cookes | https://freesound.org/s/475376/ | CC0 |
| `snd-owl-at-night-4e76f918.mp3` | Owl at night | saralana | https://freesound.org/s/559100/ | CC0 |
| `snd-owls-in-the-woods-93ee7053.mp3` | Owls in the woods | kvgarlic | https://freesound.org/s/151241/ | CC0 |
| `snd-heavy-rain-in-the-country-475fc09c.mp3` | Heavy rain in the country | jmbphilmes | https://freesound.org/s/200272/ | CC0 |
| `snd-rain-36662aab.mp3` | Rain | AppleCorey | https://freesound.org/s/689185/ | CC0 |
| `snd-soft-rain-on-a-roof-window-bbd568ad.mp3` | Soft rain on a roof window | Metadex | https://freesound.org/s/235827/ | CC0 |
| `snd-soft-rain-on-leaves-1ab51951.mp3` | Soft rain on leaves | Borgory | https://freesound.org/s/678435/ | CC0 |
| `snd-forest-river-7648b803.mp3` | Forest river | nicoproson | https://freesound.org/s/642775/ | CC0 |
| `snd-gentle-stream-14e11074.mp3` | Gentle stream | BurghRecords | https://freesound.org/s/446019/ | CC0 |
| `snd-pier-and-boats-99246f45.mp3` | Pier and boats | etno3esmuc | https://freesound.org/s/797990/ | CC0 |
| `snd-sea-896cac92.mp3` | Sea | ReflektWave | https://freesound.org/s/831572/ | CC0 |
| `snd-blacksmith-workshop-4fe850d6.mp3` | Blacksmith workshop | thefilmbakery | https://freesound.org/s/137836/ | CC0 |
| `snd-by-the-blacksmith-3f278aa0.mp3` | By the blacksmith | Emmaproductions | https://freesound.org/s/254371/ | CC0 |
| `snd-howling-winter-storm-f0bfafe8.mp3` | Howling winter storm | DBlover | https://freesound.org/s/505999/ | CC0 |
| `snd-snowstorm-cea8cff8.mp3` | Snowstorm | HECKFRICKER | https://freesound.org/s/754256/ | CC0 |
| `snd-wind-lashing-snow-8cab9372.mp3` | Wind lashing snow | TRP | https://freesound.org/s/574552/ | CC0 |
| `snd-rushing-thunder-1770efcc.mp3` | Rushing thunder | carthny | https://freesound.org/s/581491/ | CC0 |
| `snd-storm-1aa566ae.mp3` | Storm | mrspivey | https://freesound.org/s/805195/ | CC0 |
| `snd-strong-wind-ca05379b.mp3` | Strong wind | florianreichelt | https://freesound.org/s/459981/ | CC0 |
| `snd-thunderstorm-034e947c.mp3` | Thunderstorm | regosss | https://freesound.org/s/238295/ | CC0 |
| `snd-forest-swamp-b7f044ba.mp3` | Forest swamp | Kostrava | https://freesound.org/s/548629/ | CC0 |
| `snd-frogs-and-crickets-6855bfdb.mp3` | Frogs and crickets | greysound | https://freesound.org/s/32655/ | CC0 |
| `snd-crowded-pub-a021f680.mp3` | Crowded pub | bobjt | https://opengameart.org/content/crowded-pub | CC0 |
| `snd-pirate-tavern-b7fca37f.mp3` | Pirate tavern | brunoboselli | https://freesound.org/s/695295/ | CC0 |
| `snd-quiet-bar-glasses-and-chatter-a147bcb0.mp3` | Quiet bar, glasses and chatter | SpliceSound | https://freesound.org/s/338101/ | CC0 |
| `snd-tavern-e1ccfd32.mp3` | Tavern | ivolipa | https://freesound.org/s/326313/ | CC0 |
| `snd-tavern-in-greece-54da2e11.mp3` | Tavern in Greece | denkmal | https://freesound.org/s/539811/ | CC0 |
| `snd-quiet-church-127714b2.mp3` | Quiet church | waweee | https://freesound.org/s/370964/ | CC0 |
| `snd-small-quiet-church-d63b9774.mp3` | Small quiet church | leonelmail | https://freesound.org/s/427862/ | CC0 |
| `snd-farm-chickens-and-sheep-24faa877.mp3` | Farm: chickens and sheep | titi2 | https://freesound.org/s/567523/ | CC0 |
| `snd-farm-rooster-ducks-birds-b8b0a70c.mp3` | Farm: rooster, ducks, birds | titi2 | https://freesound.org/s/567524/ | CC0 |
| `snd-village-913c2ce5.mp3` | Village | ramonmineiro | https://freesound.org/s/578072/ | CC0 |
| `snd-dice-ca3130d3.mp3` | Dice | Wuzzy | https://opengameart.org (wooden dice) | CC0 |
| `snd-dice-3b3670d1.mp3` | Dice | Wuzzy | https://opengameart.org (wooden dice) | CC0 |
| `snd-dice-2b05fd20.mp3` | Dice | Wuzzy | https://opengameart.org (wooden dice) | CC0 |
| `snd-dice-52193351.mp3` | Dice | Wuzzy | https://opengameart.org (wooden dice) | CC0 |
| `snd-battle-cdb60a26.mp3` | Battle | randommind | https://opengameart.org/content/medieval-battle | CC0 |
| `snd-battle-theme-a-db5a2615.mp3` | Battle Theme A | cynicmusic | https://opengameart.org/content/battle-theme-a | CC0 |
| `snd-clash-defiant-0177bab2.mp3` | Clash Defiant | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-crusade-7c43292a.mp3` | Crusade | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-curse-of-the-scarab-bd1b79f0.mp3` | Curse of the Scarab | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-death-and-axes-19c5bfea.mp3` | Death and Axes | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-prelude-and-action-8e906202.mp3` | Prelude and Action | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-strength-of-the-titans-bd7f90a7.mp3` | Strength of the Titans | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-fiddles-mcginty-28e3bb2d.mp3` | Fiddles McGinty | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-kings-feast-1622360a.mp3` | King’s Feast | randommind | https://opengameart.org/content/medieval-kings-feast | CC0 |
| `snd-midnight-tale-fd4a59d7.mp3` | Midnight Tale | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-minstrel-dance-ef6bc9d5.mp3` | Minstrel Dance | randommind | https://opengameart.org/content/medieval-minstrel-dance | CC0 |
| `snd-minstrel-guild-f0edbff7.mp3` | Minstrel Guild | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-pippin-the-hunchback-39b82685.mp3` | Pippin the Hunchback | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-the-bards-tale-a858b8f4.mp3` | The Bard’s Tale | randommind | https://opengameart.org/content/medieval-the-bards-tale | CC0 |
| `snd-the-old-tower-inn-5178671d.mp3` | The Old Tower Inn | randommind | https://opengameart.org/content/medieval-the-old-tower-inn | CC0 |
| `snd-defeat-5dd99fa2.mp3` | Defeat | randommind | https://opengameart.org/content/medieval-defeat-theme | CC0 |
| `snd-rejoicing-fc89a065.mp3` | Rejoicing | randommind | https://opengameart.org/content/medieval-rejoicing | CC0 |
| `snd-victory-4a92979e.mp3` | Victory | randommind | https://opengameart.org/content/medieval-victory-theme | CC0 |
| `snd-angevin-b-a1677bd2.mp3` | Angevin B | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-dark-cavern-ambient-21c2c43d.mp3` | Dark Cavern Ambient | Paul Wortmann | https://opengameart.org/content/dark-cavern-ambient | CC0 |
| `snd-folk-round-fffcba8f.mp3` | Folk Round | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-hidden-past-ae4e71de.mp3` | Hidden Past | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-the-other-side-of-the-door-f1829b21.mp3` | The Other Side of the Door | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-willow-and-the-light-964e6cbd.mp3` | Willow and the Light | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-errigal-4862b596.mp3` | Errigal | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-rising-moon-04caeee7.mp3` | Rising Moon | randommind | https://opengameart.org/content/fantasy-rising-moon | CC0 |
| `snd-suonatore-di-liuto-8b84e621.mp3` | Suonatore di Liuto | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-teller-of-the-tales-eaf99ee1.mp3` | Teller of the Tales | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-winter-courtyard-b4f38102.mp3` | Winter Courtyard | bobjt | https://opengameart.org/content/winter-courtyard | CC0 |
| `snd-angevin-f1de4a29.mp3` | Angevin | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-decline-6e246f44.mp3` | Decline | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-heavy-heart-edd84e26.mp3` | Heavy Heart | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-lament-for-a-warriors-soul-a82d7a27.mp3` | Lament for a Warrior’s Soul | randommind | https://opengameart.org/content/fantasy-lament-for-a-warriors-soul | CC0 |
| `snd-night-vigil-d7ae1e80.mp3` | Night Vigil | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-drums-of-the-deep-fdee3acf.mp3` | Drums of the Deep | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-gloom-horizon-c75414e4.mp3` | Gloom Horizon | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-oppressive-gloom-25756fbf.mp3` | Oppressive Gloom | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-harvest-season-be194522.mp3` | Harvest Season | randommind | https://opengameart.org/content/medieval-harvest-season | CC0 |
| `snd-market-day-a0b643cf.mp3` | Market Day | randommind | https://opengameart.org/content/medieval-market-day | CC0 |
| `snd-the-britons-437b620f.mp3` | The Britons | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-village-consort-05e7a00a.mp3` | Village Consort | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-ascending-the-vale-7d82b287.mp3` | Ascending the Vale | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-exploration-19e795d9.mp3` | Exploration | randommind | https://opengameart.org/content/medieval-exploration | CC0 |
| `snd-lord-of-the-land-7bf4a790.mp3` | Lord of the Land | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-skye-cuillin-9c4be019.mp3` | Skye Cuillin | Kevin MacLeod | https://incompetech.com | CC BY 4.0 |
| `snd-anvil-hammering-5c26b7c4.mp3` | Anvil hammering | LarsErikErtzgaardRingen | https://freesound.org/s/609757/ | CC0 |
| `snd-steady-hammering-b41f5e93.mp3` | Steady hammering | klankbeeld | https://freesound.org/s/207758/ | CC BY 4.0 |
| `snd-chanting-e7ed7340.mp3` | Chanting | MIKEJONESBONES | https://freesound.org/s/400930/ | CC0 |
| `snd-church-bells-bb6e838c.mp3` | Church bells | nicktight | https://freesound.org/s/277513/ | CC0 |
| `snd-swamp-insects-d73b91b6.mp3` | Swamp insects | RyanKingArt | https://freesound.org/s/547690/ | CC0 |
| `snd-swamp-frogs-at-night-080fc6dd.mp3` | Swamp frogs at night | tonant | https://freesound.org/s/260760/ | CC0 |
| `snd-medieval-market-da340dce.mp3` | Medieval market | Metzik | https://freesound.org/s/371222/ | CC BY 4.0 |
| `snd-medieval-street-c7beb91d.mp3` | Medieval street | OGsoundFX | https://freesound.org/s/423119/ | CC BY 4.0 |
| `snd-sword-hit-f8454fd6.mp3` | Sword hit | qubodup | https://freesound.org/s/442769/ | CC0 |
| `snd-wood-thud-e6d66981.mp3` | Wood thud | deleted_user_2104797 | https://freesound.org/s/325267/ | CC0 |
| `snd-axe-chop-d88743de.mp3` | Axe chop | kyles | https://freesound.org/s/452554/ | CC0 |
| `snd-stab-f0077507.mp3` | Stab | Mixedupmoviestuff | https://freesound.org/s/179222/ | CC0 |
| `snd-bow-shot-dc583cfa.mp3` | Bow shot | saturdaysoundguy | https://freesound.org/s/394180/ | CC0 |
| `snd-arrow-hit-5c0472b2.mp3` | Arrow hit | Twisted_Euphoria | https://freesound.org/s/205938/ | CC0 |
| `snd-punch-99917576.mp3` | Punch | florianreichelt | https://freesound.org/s/460509/ | CC0 |
| `snd-bite-9d00f5d8.mp3` | Bite | Breviceps | https://freesound.org/s/445987/ | CC0 |
| `snd-swing-miss-25300aec.mp3` | Swing and miss | SypherZent | https://freesound.org/s/420668/ | CC0 |
| `snd-fire-spell-90ec5155.mp3` | Fire spell | colorsCrimsonTears | https://freesound.org/s/563541/ | CC0 |
| `snd-ice-spell-18f19fc3.mp3` | Ice spell | JarredGibb | https://freesound.org/s/263913/ | CC0 |
| `snd-zap-spell-f437bbc6.mp3` | Zap spell | michael_grinnell | https://freesound.org/s/512471/ | CC0 |
| `snd-healing-spell-63a9e4ba.mp3` | Healing spell | colorsCrimsonTears | https://freesound.org/s/562292/ | CC0 |
| `snd-magic-missiles-1c70e8f3.mp3` | Magic missiles | spookymodem | https://freesound.org/s/249817/ | CC0 |
| `snd-spell-cast-92218fff.mp3` | Spell cast | SecureSubset | https://freesound.org/s/786291/ | CC0 |

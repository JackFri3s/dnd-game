// At the table: handouts (a letter with a picture shown on the Main Screen, a map given to one
// player), private messages between the DM and a player, sound settings, and playing from home.
import { check, quietFor, startGame, until } from './helpers.mjs';

// A tiny picture: 2×2 red pixels (PNG).
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==', 'base64');

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana'], characters: [{ cls: 'rogue', hp: 10 }] });
  const [p] = phones;

  // A letter with a picture, shown on the Main Screen.
  await dm.getByTestId('tab-story').click();
  await dm.getByTestId('story-handouts').click();
  await dm.getByTestId('handout-new').click();
  await dm.getByTestId('handout-title').fill('The mayor’s letter');
  await dm.getByTestId('handout-text').fill('Meet me at the old mill at midnight.\nCome alone.');
  await dm.getByTestId('handout-image').setInputFiles({ name: 'seal.png', mimeType: 'image/png', buffer: PNG });
  await dm.locator('.handout-thumb').waitFor();
  await dm.getByTestId('handout-save').click();
  await dm.getByTestId('dm-handout-The mayor’s letter').getByTestId('handout-show').click();
  await table.getByTestId('table-handout').getByText('old mill at midnight').waitFor();
  const img = table.getByTestId('table-handout').locator('img');
  await img.waitFor();
  await table.waitForFunction(() => document.querySelector('[data-testid="table-handout"] img')?.naturalWidth > 0);
  // Seen on the Main Screen: it doesn't pop up on the phone, but it's kept there.
  await quietFor(p);
  check((await p.getByTestId('handout-popup').count()) === 0, 'no pop-up for what the Main Screen shows');
  await p.getByRole('button', { name: 'Menu' }).click();
  await p.getByTestId('open-handouts').click();
  await p.getByTestId('player-handouts').getByText('Come alone.').waitFor();
  await p.getByText('Back to the map', { exact: true }).click();
  await dm.getByTestId('handout-hide').click();
  await table.getByTestId('table-handout').waitFor({ state: 'detached' });

  // A map for Ana only: it pops up on her phone.
  await dm.getByTestId('handout-new').click();
  await dm.getByTestId('handout-title').fill('A torn map');
  await dm.getByTestId('handout-text').fill('X marks the cellar door.');
  await dm.getByTestId('handout-save').click();
  await dm.getByTestId('dm-handout-A torn map').getByTestId('handout-to').selectOption({ label: 'Ana' });
  await p.getByTestId('handout-popup').getByText('X marks the cellar door.').waitFor();
  await p.getByTestId('handout-popup').click();
  await p.getByTestId('handout-popup').waitFor({ state: 'detached' });
  check((await table.getByTestId('table-handout').count()) === 0, 'the Main Screen does not show a private handout');

  // Private messages.
  await p.getByTestId('open-messages').click();
  await p.getByTestId('message-text').fill('Can I pick the lock without the guard noticing?');
  await p.getByTestId('message-send').click();
  await dm.getByTestId('story-messages').locator('.tab-dot').waitFor();
  await dm.getByTestId('story-messages').click();
  await dm.getByTestId('messages-Ana').filter({ hasText: 'new' }).waitFor();
  await dm.getByTestId('messages-Ana').click();
  await dm.getByTestId('messages').getByText('without the guard noticing').waitFor();
  await dm.getByTestId('message-text').fill('Roll Sleight of Hand, quietly.');
  await dm.getByTestId('message-send').click();
  await p.getByTestId('messages').getByText('Roll Sleight of Hand').waitFor();
  await p.getByText('Back to the map', { exact: true }).click();

  // Sound: the DM picks the tavern; the Main Screen starts it at the first key press (or tap).
  await dm.getByTestId('tab-sound').click();
  await dm.getByTestId('sound-ambience').selectOption('tavern');
  await dm.getByTestId('sound-music').selectOption('off');
  await table.keyboard.press('Shift');
  await table.locator('[data-testid="sound-playing"][data-sound="tavern off"]').waitFor({ state: 'attached' });

  // The DM's device plays along only if the DM wants: the same recordings, at its own volume.
  const files = (page) => page.evaluate(() => document.querySelector('[data-testid="sound-playing"]')?.dataset.files ?? null);
  const same = (what, want) =>
    until(async () => {
      const [there, here] = [await files(table), await files(dm)];
      return here !== null && there === here && want(there.split(' '));
    }, what);
  // (left to chance, each device would pick another one)
  await table.evaluate(() => (Math.random = () => 0));
  await dm.evaluate(() => (Math.random = () => 0.999));
  const asked = [];
  dm.on('request', (r) => r.url().includes('/api/sound/') && asked.push(r.url()));
  await quietFor(dm);
  check((await files(dm)) === null && !asked.length, 'nothing plays or is downloaded on the DM’s device while it is off');
  await dm.getByTestId('sound-here').check();
  await same('the DM hears the same place as the Main Screen', ([place, fire, music]) => place && fire && !music);
  check(asked.length > 0, 'the recordings are downloaded once it is on');
  await dm.getByTestId('sound-music').selectOption('battle');
  await same('the same music starts on both', ([, , music]) => music);

  // The sound page: the next song, one picked by hand, pause, and a sound set off.
  const song = async () => (await files(table)).split(' ')[2];
  const first = await song();
  await dm.getByTestId('music-next').click();
  await until(async () => (await song()) !== first, 'the next song plays');
  await dm.getByTestId('pick-song').click();
  await dm.getByTestId('song-list').getByRole('button', { name: 'Death and Axes' }).click();
  await same('the picked song plays on both', ([, , music]) => music.startsWith('snd-death-and-axes'));
  await dm.getByTestId('song-list').getByRole('button', { name: 'Back' }).click();
  await dm.getByTestId('song-now').getByText('Death and Axes').waitFor();
  await table.evaluate(() => {
    const pause = HTMLMediaElement.prototype.pause;
    window.__paused = 0;
    HTMLMediaElement.prototype.pause = function () {
      window.__paused++;
      return pause.call(this);
    };
  });
  await dm.getByTestId('music-pause').click();
  await table.waitForFunction(() => window.__paused > 0);
  await dm.getByTestId('music-pause').click();
  const cue = table.waitForRequest((r) => r.url().includes('/api/sound/snd-door-'));
  await dm.getByRole('button', { name: 'Door', exact: true }).click();
  await cue;
  await dm.getByTestId('sound-here-volume').fill('0.3');
  await dm.getByTestId('sound-ambience').selectOption('none');
  await dm.getByTestId('sound-music').selectOption('off');
  await same('both go quiet', (all) => all.every((f) => !f));
  await dm.getByTestId('sound-ambience').selectOption('forest');
  // Remembered after a reload: it starts at the first tap.
  await dm.reload();
  await dm.getByTestId('tab-sound').click();
  await same('it plays again after a reload', ([place]) => place);
  check((await dm.getByTestId('sound-here-volume').inputValue()) === '0.3', 'the volume of this device is remembered');
  check((await p.getByTestId('sound-playing').count()) === 0, 'the player’s phone stays quiet');
  // Without the Main Screen's sound the DM's device goes on by itself; switched off it stops.
  await table.evaluate(() => localStorage.setItem('dnd.settings', JSON.stringify({ sound: 'off' })));
  await table.reload();
  await dm.getByTestId('sound-ambience').selectOption('cave');
  await until(async () => (await files(dm))?.includes('snd-') && (await files(table)) === null, 'the DM’s device plays on its own');
  await dm.getByTestId('sound-here').uncheck();
  await until(async () => (await files(dm)) === null, 'switched off, it stops');
  await dm.getByTestId('tab-sound').click();

  // Playing from home: the Main Screen's view and its handouts on the phone.
  await p.getByRole('button', { name: 'Menu' }).click();
  await p.getByTestId('home-toggle').click();
  await p.getByTestId('table-view').waitFor();
  await dm.getByTestId('tab-story').click();
  await dm.getByTestId('story-handouts').click();
  await dm.getByTestId('dm-handout-The mayor’s letter').getByTestId('handout-show').click();
  await p.getByTestId('table-handout').getByText('old mill').waitFor();
  await p.getByTestId('table-handout').click();
  await p.getByTestId('table-handout').waitFor({ state: 'detached' });
  await table.getByTestId('table-handout').waitFor();
}

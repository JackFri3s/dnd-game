// At the table: handouts (a letter with a picture shown on the Main Screen, a map given to one
// player), private messages between the DM and a player, sound settings, and playing from home.
import { check, quietFor, startGame } from './helpers.mjs';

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
  await dm.getByTestId('tab-table').click();
  await dm.getByTestId('sound-ambience').selectOption('tavern');
  await dm.getByTestId('sound-music').selectOption('off');
  await table.keyboard.press('Shift');
  await table.locator('[data-testid="sound-playing"][data-sound="tavern off"]').waitFor({ state: 'attached' });
  await dm.getByTestId('tab-table').click();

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

// The story: a player talks to someone (the DM answers, then people speak for themselves),
// a quest is made up, offered when asked about work, taken on and finished; speech bubbles on
// the Main Screen; the "last time on…" recap.
import { centre, check, startGame } from './helpers.mjs';

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana'], start: false });
  const [p] = phones;
  await p.getByTestId('create-character').click();
  await p.getByTestId('choose-editor').click();
  await p.getByLabel('Name', { exact: true }).fill('Ana');
  await p.getByLabel('Class', { exact: true }).selectOption('bard');
  await p.getByLabel('Level', { exact: true }).fill('1');
  await p.getByLabel('Species', { exact: true }).selectOption('human');
  await p.getByLabel('Max HP').fill('10');
  await p.getByTestId('save-character').click();
  await p.getByTestId('my-character').waitFor();
  await dm.getByTestId('start-campaign').click();
  await p.getByTestId('player-game').waitFor();

  // A person, put on the map near the party.
  await dm.getByTestId('tab-world').click();
  await dm.getByTestId('add-npc').click();
  const head = dm.locator('.expandable-head').first();
  await head.waitFor();
  const full = (await head.locator('strong').innerText()).trim();
  const first = full.split(' ')[0];
  await head.click();
  await dm.getByRole('button', { name: 'Put on the map' }).click();
  await p.getByTestId(`token-${first}`).waitFor();

  // A quest made up for them: not given yet, so the player doesn't see it.
  await dm.getByTestId('tab-story').click();
  await dm.getByLabel('Who gives the made-up quest').selectOption({ label: full });
  await dm.getByTestId('quest-make').click();
  await dm.locator('[data-testid^="dm-quest-"]').waitFor();
  await p.getByTestId('open-quests').click();
  await p.getByTestId('quest-log').getByText('No quests yet').waitFor();
  await p.getByText('← Back to the map').click();

  // The DM speaks for people: Ana says hello, the DM answers with a ready-made line.
  const tok = await centre(p.getByTestId(`token-${first}`));
  await p.mouse.click(tok.x, tok.y);
  await p.getByTestId('talk-bar').waitFor();
  await p.getByTestId('talk-greet').click();
  await p.getByTestId('talk-bar').getByText('The Dungeon Master is answering').waitFor();
  await dm.getByTestId('story-talk').click();
  await dm.getByTestId(`conversation-${full}`).waitFor();
  await dm.getByTestId('talk-suggest').first().click();
  await dm.getByTestId('talk-reply-send').click();
  await p.locator('.talk-line.npc').waitFor();
  await table.getByTestId(`bubble-${first}`).waitFor({ state: 'attached' });

  // People speak for themselves: asking about work offers the quest.
  await dm.getByTestId('voices-auto').click();
  await p.waitForTimeout(300);
  await p.getByTestId('talk-work').click();
  await p.locator('.talk-line.npc').nth(1).waitFor();
  await p.getByTestId('open-quests').click();
  // Someone suspicious or short-tempered starts hostile and won't offer work: then the DM offers it.
  if (!(await p.getByTestId('quest-accept').waitFor({ timeout: 2500 }).then(() => true, () => false))) {
    await dm.getByTestId('story-quests').click();
    await dm.getByTestId('quest-status').first().selectOption('offered');
  }
  await p.getByTestId('quest-accept').click();
  await p.locator('[data-testid="quest-log"] .quest.active').waitFor();
  await p.getByText('← Back to the map').click();

  // A social check, rolled by the server.
  await p.getByTestId('talk-persuade').click();
  await p.getByTestId('attack-result').filter({ hasText: /Persuade/ }).waitFor();
  check((await p.locator('.talk-line.npc').count()) >= 3, 'they answer the persuasion');

  // The DM marks the quest done.
  await dm.getByTestId('story-quests').click();
  await dm.getByTestId('quest-status').first().selectOption('done');
  await p.getByTestId('open-quests').click();
  await p.locator('[data-testid="quest-log"] .quest.done').waitFor();
  await p.getByText('← Back to the map').click();

  // The recap: what happened, shown on every screen.
  await dm.getByTestId('story-recap').click();
  await dm.getByTestId('log-note').fill('They promised the elder to return');
  await dm.getByTestId('log-add').click();
  await dm.getByTestId('story-log').getByText('promised the elder').waitFor();
  await dm.getByTestId('recap-show').click();
  await table.getByTestId('recap').waitFor();
  const text = await table.getByTestId('recap').innerText();
  check(/promised the elder/.test(text) && /Quest done/.test(text), `the recap tells the story: ${text}`);
  await p.getByTestId('recap').click();
  await p.getByTestId('recap').waitFor({ state: 'detached' });
  await dm.getByTestId('recap-show').click();
  await table.getByTestId('recap').waitFor({ state: 'detached' });
}

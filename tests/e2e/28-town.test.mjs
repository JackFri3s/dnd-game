// Towns: a bigger village map with a stone wall, gates and towers, a keep, a temple,
// a market, stables, a mill and a watchtower; the party walks into the keep.
import { addMonster, check, makePlace, startGame } from './helpers.mjs';

export default async function (t) {
  const { table, dm } = await startGame(t, { players: ['Ana'] });
  // The preview calls it a town, also on a device in Spanish.
  for (const [lang, kind, caption] of [['es', 'Pueblo', /Vista previa · pueblo · \d+ × \d+ pies · solo tú puedes verlo/], ['en', 'Town', /Preview · town · \d+ × \d+ ft · only you can see this/]]) {
    await dm.evaluate((l) => localStorage.setItem('dnd.lang', l), lang);
    await dm.reload();
    await dm.getByTestId('tab-world').click();
    await dm.getByTestId('world-new').click();
    await dm.locator('[data-testid="new-place-form"] .segmented button', { hasText: kind }).first().click();
    await dm.getByTestId('preview-place').click();
    await dm.getByTestId('place-preview').locator('.hint').filter({ hasText: caption }).first().waitFor();
  }
  await dm.reload();
  await makePlace(dm, { kind: 'Town', description: 'a market town on a river' });
  await table.locator('[data-place="village"]').waitFor();
  await dm.getByTestId('place-name').waitFor();
  await dm.locator('.hint', { hasText: /^Town · / }).first().waitFor();

  // (a town has many ways in: the list shows the nearest, the search finds the rest)
  for (const [find, want] of [['Keep', / Keep/], ['Temple', /Temple of/], ['Guildhall', /Guildhall/], ['Stables', /Stables/], ['Watchtower', /Watchtower/], ['mill', /Watermill|Windmill/]]) {
    await dm.getByTestId('find-way').fill(find);
    check(want.test(await dm.locator('.ways-list').innerText()), `the town should have ${want}`);
  }
  await dm.getByTestId('find-way').fill('Keep');

  // The keep has a floor above.
  const keep = dm.locator('.ways-list li').filter({ hasText: / Keep/ }).filter({ has: dm.getByRole('button', { name: 'Walk in' }) });
  await keep.getByRole('button', { name: 'Walk in' }).click();
  // (its stairs up listed just under its door)
  await keep.locator('xpath=following-sibling::li[1]').filter({ hasText: /Upstairs/ }).waitFor();

  // A monster added now lands by the party inside the keep, not at the town gate where they arrived.
  await addMonster(dm, 'goblin warrior', 'Goblin Warrior');
  const ana = await dm.getByTestId('token-Ana').boundingBox();
  const gob = await dm.getByTestId('token-Goblin Warrior').boundingBox();
  const apart = Math.hypot(ana.x - gob.x, ana.y - gob.y) / ana.width;
  check(apart < 6, `a new monster should appear by the party, it was ${apart.toFixed(1)} token widths away`);
}

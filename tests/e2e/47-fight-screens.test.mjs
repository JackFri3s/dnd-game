// A fight on the shared screens: the number at the creature itself, one line saying what
// happened, who is now and next, and Bloodied for everyone (the hit points only for the DM).
import { addMonster, centre, check, dragNear, quietFor, startGame, toTurnOf, until, openMore } from './helpers.mjs';

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana'], characters: [{ cls: 'fighter', hp: 40, items: [['mace', 'Mace']] }] });
  const [ana] = phones;
  const unit = (await dm.getByTestId('token-Ana').boundingBox()).width / 0.94;
  await addMonster(dm, 'ogre', 'Ogre');
  await dragNear(dm, 'Ogre', 'Ana', 0.5 * unit, 1.5 * unit);
  await dm.getByTestId('tab-combat').click();
  await dm.getByTestId('start-combat').click();
  await ana.getByTestId('roll-initiative').click();
  await dm.getByTestId('begin-combat').click();
  await toTurnOf(dm, ana);

  // Now and next, and the game code stays free.
  await table.getByTestId('turn-Ana').filter({ hasText: 'now' }).waitFor();
  await table.getByTestId('turn-Ogre').filter({ hasText: 'next' }).waitFor();
  const bar = await table.getByTestId('initiative-bar').boundingBox();
  const code = await table.locator('.table-join').boundingBox();
  check(bar.x + bar.width <= code.x, 'the turn order covers the game code');

  // The DM knocks the ogre down to half: every screen says Bloodied, only the DM has the number.
  await openMore(ana);
  await ana.getByTestId('near-Ogre').click();
  check(!/Bloodied/.test(await ana.getByTestId('combat-bar').innerText()), 'not Bloodied yet');
  await dm.locator('.turn-order .turn-name', { hasText: 'Ogre' }).click();
  await dm.getByLabel('HP amount').fill('40');
  await dm.locator('.row', { has: dm.getByLabel('HP amount') }).getByRole('button', { name: 'Damage' }).click();
  for (const p of [table, dm, ana]) await p.getByTestId('bloodied-Ogre').waitFor({ state: 'attached' });
  await ana.getByTestId('combat-bar').filter({ hasText: 'Bloodied' }).waitFor();
  await table.getByTestId('turn-Ogre').filter({ hasText: 'Bloodied' }).waitFor();

  // An attack: the number (or "Miss") shows at the ogre on every screen, and one line in words.
  const strike = Promise.all([table, dm, ana].map((p) => p.getByTestId('strike-Ogre').first().waitFor()));
  await ana.locator('[data-testid^="do-weapon-"]').first().click();
  await strike;
  await table.getByTestId('strike-line').filter({ hasText: /Ana (hits|misses) Ogre with/ }).waitFor();
  await dm.getByTestId('strike-line').waitFor();
  check((await table.getByTestId('table-roll').filter({ hasText: 'attacks' }).count()) === 0, 'no dice card somewhere else as well');
  // It stands at the creature.
  await until(async () => (await table.getByTestId('strike-Ogre').count()) === 0, 'the number goes away again');
  const at = await centre(table.getByTestId('token-Ogre'));
  check(at.y > 0 && at.y < bar.y, 'the ogre is on the screen, above the turn order');

  // A DM on a phone: every button over the map is on the screen, upright and sideways, and no tab's name is cut off.
  for (const [width, height] of [[360, 640], [412, 780], [780, 340]]) {
    await dm.setViewportSize({ width, height });
    await quietFor(dm, 300);
    const off = await dm.evaluate(() =>
      [...document.querySelectorAll('.dm-top button, .dm-tabs button')]
        .filter((b) => {
          const r = b.getBoundingClientRect();
          return r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight || (b.closest('.dm-tabs') && b.scrollWidth > b.clientWidth + 1);
        })
        .map((b) => b.getAttribute('aria-label') || b.textContent.trim()),
    );
    check(!off.length, `on a ${width} x ${height} phone these buttons are cut off: ${off.join(', ')}`);
  }

  // A character's page opened from the panel lies over those buttons: its way back works.
  await dm.setViewportSize({ width: 412, height: 780 });
  await dm.getByTestId('tab-party').click();
  await dm.getByRole('button', { name: 'New pre-made character' }).click();
  await dm.getByRole('heading', { name: 'Make your character' }).waitFor();
  await dm.locator('.back-link').click({ timeout: 5000 });

  // There, what to do now is on the screen without scrolling, and it is one red button.
  await dm.setViewportSize({ width: 360, height: 640 });
  await dm.getByTestId('tab-combat').click();
  const now = async (id, message) => {
    const b = await until(() => dm.getByTestId(id).boundingBox(), message);
    check(b.y > 0 && b.y + b.height <= 640 && b.height >= 44, `${message}: ${JSON.stringify(b)}`);
    check((await dm.locator('.dm-panel .button.primary').count()) === 1, 'one red button at a time');
  };
  await now('next-turn', "Ana's turn can be ended");
  await dm.getByTestId('next-turn').click();
  await dm.getByTestId('fight-now').filter({ hasText: 'Ogre' }).waitFor();
  await now('helper-do', 'the suggested attack is there');
  // Choosing an attack by hand says so, and can be called off.
  await dm.getByRole('button', { name: 'Attack with Greatclub' }).click();
  await dm.getByTestId('target-bar').getByRole('button', { name: 'Cancel' }).click();
  // The whole order, and the creature's hit points and turn, are one tap away.
  await dm.getByTestId('turn-strip').click();
  await dm.getByTestId('end-fight').waitFor();
  await dm.getByTestId('turn-strip').click();
  await dm.getByTestId('fight-about').click();
  await dm.getByTestId('turn-use').waitFor();
  await dm.getByTestId('fight-about').click();
  // What it rolled stands in the panel, not over the map, and then its turn can end.
  await dm.getByTestId('helper-do').click();
  await dm.getByTestId('combat-panel').getByTestId('attack-result').waitFor();
  await now('next-turn', "the ogre's turn can be ended");
  // The last enemy falls: ending the fight comes first.
  await dm.getByTestId('fight-about').click();
  await dm.getByLabel('Hit points for Ogre').fill('99');
  await dm.getByRole('button', { name: 'Damage' }).click();
  await now('fight-over', 'the fight can be ended');
  await dm.getByTestId('fight-over').click();
  await dm.getByTestId('combat-panel').waitFor({ state: 'detached' });
}

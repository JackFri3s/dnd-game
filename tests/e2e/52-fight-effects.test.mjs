// The fight goes on while its effects play: a Fireball burns on every screen, the next tap is
// answered at once, the result comes after the scene, and the map is quiet again afterwards.
import { addMonster, check, dragNear, startGame, toTurnOf, until, openMore } from './helpers.mjs';

export default async function (t) {
  const { table, dm, phones } = await startGame(t, {
    players: ['Ana', 'Ben'],
    characters: [{ cls: 'wizard', level: 5, hp: 60, abilities: { Intelligence: 16 }, spells: [['fireball', 'Fireball']] }, { hp: 60 }],
  });
  const [ana, ben] = phones;
  const unit = (await dm.getByTestId('token-Ana').boundingBox()).width / 0.94;
  await addMonster(dm, 'goblin war', 'Goblin Warrior');
  await dragNear(dm, 'Goblin Warrior', 'Ana', 5 * unit, 0);
  await addMonster(dm, 'ogre', 'Ogre');
  await dragNear(dm, 'Ogre', 'Ana', 5 * unit, 2 * unit);
  await dm.getByTestId('tab-combat').click();
  await dm.getByTestId('start-combat').click();
  for (const p of phones) await p.getByTestId('roll-initiative').click();
  await dm.getByTestId('begin-combat').click();
  await toTurnOf(dm, ana);

  const playing = (p) => p.evaluate(() => Number(document.querySelector('[data-effects]')?.dataset.effects.split(' ')[0] ?? -1));
  const most = (p) => p.evaluate(() => Number(document.querySelector('[data-effects]')?.dataset.effects.split(' ')[1] ?? -1));
  check((await playing(table)) === 0, 'nothing plays before anything happens');
  await openMore(ana);
  await ana.getByTestId('near-Goblin Warrior').click();
  await ana.getByTestId('do-Fireball').click();
  // (her own screen watches: the moment it burns she ends her turn, and is it over while it still does?)
  const told = table.getByTestId('strike-line').filter({ hasText: /Ana casts Fireball/ }).waitFor();
  const during = ana.evaluate(
    () =>
      new Promise((done) => {
        const burns = () => Number(document.querySelector('[data-effects]')?.dataset.effects.split(' ')[0] ?? 0) > 0;
        const end = () => document.querySelector('[data-testid="end-turn"]');
        let tapped = false;
        const look = () => {
          if (!tapped && burns() && end()) {
            tapped = true;
            end().click();
          } else if (tapped && !end()) return done(burns());
          requestAnimationFrame(look);
        };
        look();
      }),
  );
  await ana.getByTestId('cast').click();
  await Promise.all([table, dm, ana, ben].map((p) => until(async () => (await playing(p)) > 0, 'the Fireball plays')));

  // Ana goes on while it burns: her turn ends, and the next one is up on every screen.
  check(await during, 'the fire still burns');
  await told;
  // What it did is told once: no card for the same roll when the line has gone.
  await table.getByTestId('strike-line').waitFor({ state: 'detached', timeout: 15000 });
  check((await table.locator('.roll-layer .hint').filter({ hasText: 'Fireball' }).count()) === 0, 'no card after the line');

  for (const p of [table, dm, ana, ben]) {
    await until(async () => (await playing(p)) === 0, 'the map is quiet again', { timeout: 25000 });
    check((await most(p)) <= (p === table || p === dm ? 900 : 420), `not too many pieces: ${await most(p)}`);
  }
}

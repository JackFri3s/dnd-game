// Traps: the DM puts down a hidden pit; players don't see it until Ana walks into it
// (it goes off); the DM can set it again; Ana can Search and try to disarm it.
import { centre, check, makePlace, startGame } from './helpers.mjs';

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana'] });
  const [ana] = phones;
  await makePlace(dm, { kind: 'Empty map' });
  await dm.getByTestId('traps-section').waitFor();

  // The DM puts a hidden pit just to Ana's right.
  await dm.getByTestId('traps-section').locator('summary').click();
  await dm.getByTestId('trap-kind').selectOption('pit');
  await dm.getByTestId('trap-place').click();
  const tokBox = await dm.getByTestId('token-Ana').boundingBox();
  const unit = tokBox.width / 0.94;
  const tok = await centre(dm.getByTestId('token-Ana'));
  await dm.mouse.click(tok.x + unit * 3, tok.y);
  await dm.getByTestId('trap-card').waitFor();
  await dm.getByTestId('trap-pit').waitFor();
  check((await ana.getByTestId('trap-pit').count()) === 0, "players don't see a hidden trap");

  // Ana walks over it: it goes off, and now everyone sees the pit.
  const aBox = await ana.getByTestId('token-Ana').boundingBox();
  const aUnit = aBox.width / 0.94;
  const a = await centre(ana.getByTestId('token-Ana'));
  await ana.mouse.move(a.x, a.y);
  await ana.mouse.down();
  await ana.mouse.move(a.x + aUnit * 6, a.y, { steps: 8 });
  await ana.mouse.up();
  await table.locator('[data-testid="trap-pit"].sprung').waitFor();
  await ana.locator('[data-testid="trap-pit"].sprung').waitFor();
  await dm.getByTestId('trap-card').filter({ hasText: 'sprung' }).waitFor();

  // Ana fell in: she ends up in the pit, not past it.
  const after = await centre(dm.getByTestId('token-Ana'));
  check(Math.abs(after.x - (tok.x + unit * 3)) < unit * 0.6, 'Ana stops in the pit');

  // The DM sets it again; it stays visible (the party knows it's there), and Ana can try to disarm it.
  await dm.getByTestId('trap-rearm').click();
  await dm.getByTestId('trap-card').filter({ hasText: 'found' }).waitFor();
  await ana.locator('[data-testid="trap-pit"]:not(.sprung)').waitFor();
  await ana.getByTestId('trap-pit').dispatchEvent('pointerdown');
  await ana.getByTestId('trap-bar').waitFor();
  await ana.getByTestId('trap-disarm').waitFor();
  await ana.getByTestId('trap-bar').getByLabel('Close').click();

  // Search: a Perception check, shown to Ana.
  await ana.getByTestId('action-search').click();
  await ana.getByTestId('attack-result').filter({ hasText: 'Search' }).waitFor();
}

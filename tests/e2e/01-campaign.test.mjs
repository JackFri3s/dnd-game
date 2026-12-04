// Starting a campaign: everyone joins, tokens appear, ranges are private until shown.
import { check, startGame } from './helpers.mjs';

export default async function (t) {
  const { table, phones } = await startGame(t, { players: ['Ana', 'Bram'] });
  const [ana] = phones;
  await table.getByTestId('token-Ana').waitFor();
  await table.getByTestId('token-Bram').waitFor();

  await ana.getByTestId('card-move').click();
  await ana.getByTestId('local-highlight').waitFor();
  check((await table.getByTestId('highlight').count()) === 0, 'movement range shows on the Main Screen before "Show the table"');
  await ana.getByTestId('show-table').click();
  await table.getByTestId('highlight').waitFor();
  await ana.getByTestId('show-table').click();
  await table.getByTestId('highlight').waitFor({ state: 'detached' });
}

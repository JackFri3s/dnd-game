// A player can't attack a creature their screen doesn't show (hidden by the DM, or out of the
// party's sight): the server refuses with a neutral answer that gives nothing away, even
// when a phone asks for it by the creature's id.
import { addMonster, aim, check, startGame, tapToken, until } from './helpers.mjs';

export default async function (t) {
  const { dm, phones } = await startGame(t, { players: ['Ana'], characters: [{ items: [['longsword', 'Longsword']] }] });
  const [p] = phones;

  // Watch what the phone sends and hears (it reconnects, through the watch, on reload).
  let attack = null;
  const answers = [];
  let server = null;
  await p.routeWebSocket(/\/ws\//, (ws) => {
    server = ws.connectToServer();
    ws.onMessage((m) => {
      if (typeof m === 'string' && m.includes('"combat:attack"')) attack = JSON.parse(m);
      server.send(m);
    });
    server.onMessage((m) => {
      if (typeof m === 'string' && /"id":99999\d/.test(m)) answers.push(m);
      ws.send(m);
    });
  });
  await p.reload();
  await p.getByTestId('player-game').waitFor();

  // An attack on a goblin the party can see.
  await addMonster(dm, 'goblin war', 'Goblin Warrior');
  await p.getByTestId('token-Goblin Warrior').waitFor();
  await p.getByTestId('card-Longsword').click();
  await aim(p);
  // Tucking the actions away to see more of the map keeps the aiming bar (and its Cancel) in sight.
  await p.getByTestId('sheet-toggle').click();
  await p.getByTestId('target-bar').waitFor();
  check(!(await p.getByTestId('use-action').isVisible().catch(() => false)), 'the rest of the actions are tucked away');
  await tapToken(p, 'Goblin Warrior');
  await p.getByTestId('attack-result').waitFor();
  check(!!attack?.targetId, 'the phone asked to attack the goblin');

  // The DM hides it: gone from the phone.
  await dm.getByTestId('token-Goblin Warrior').click();
  await dm.getByTestId('token-hidden').click();
  await p.getByTestId('token-Goblin Warrior').waitFor({ state: 'detached' });

  // The same attack asked for again, by the goblin's id: refused, and its name isn't said.
  server.send(JSON.stringify({ ...attack, id: 999991 }));
  await until(() => answers.length > 0, 'the server should answer');
  check(/You can't see anything there\./.test(answers[0]), `a neutral refusal, got ${answers[0]}`);
  check(!/Goblin/i.test(answers[0]), 'the answer should not name what is there');
  // And a made-up id gets the same answer.
  server.send(JSON.stringify({ ...attack, id: 999992, targetId: 'no-such-token' }));
  await until(() => answers.length > 1, 'the server should answer again');
  check(/You can't see anything there\./.test(answers[1]), `the same answer for nothing at all, got ${answers[1]}`);
}

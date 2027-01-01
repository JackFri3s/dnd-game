// Townsfolk: people standing about in a village are scenery, until the DM taps one. Then they
// are a real person on the spot (a card, a token everyone sees), the DM can undo it, and the
// party can talk to them like anyone else.
import { check, drag, dragNear, makePlace, quietFor, startGame, tapToken, until } from './helpers.mjs';

/** The townsfolk figure on the DM's map nearest to a token (its centre on screen). */
async function nearestFolk(dm, name) {
  const at = await dm.getByTestId(`token-${name}`).boundingBox();
  const boxes = await dm.getByTestId('folk').evaluateAll((els) => els.map((e, i) => ({ i, ...e.getBoundingClientRect().toJSON() })));
  const centre = (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
  const a = centre(at);
  const d = (b) => Math.hypot(centre(b).x - a.x, centre(b).y - a.y);
  return boxes.sort((p, q) => d(p) - d(q))[0];
}

/** Pans the DM's map (by dragging open ground) until a screen point is in the middle of the map's free part. */
async function lookAt(dm, where) {
  const view = dm.viewportSize();
  const want = { x: (view.width - 420) / 2, y: view.height / 2 };
  for (let i = 0; i < 12; i++) {
    const at = await where();
    const dx = Math.max(-300, Math.min(300, want.x - at.x));
    const dy = Math.max(-250, Math.min(250, want.y - at.y));
    if (Math.abs(dx) < 30 && Math.abs(dy) < 30) return;
    // (from open ground: not a token, a person, a door or the Main Screen's frame)
    for (const start of [{ x: 480, y: 450 }, { x: 300, y: 300 }, { x: 650, y: 650 }, { x: 300, y: 650 }, { x: 650, y: 250 }]) {
      const open = await dm.evaluate(({ x, y }) => !document.elementFromPoint(x, y)?.closest('.token, .folk, .entrance, .door, .trap, .table-frame, .hud, button'), start);
      if (!open) continue;
      await drag(dm, start, { x: start.x + dx, y: start.y + dy }, 10);
      break;
    }
    await quietFor(dm, 600);
  }
}

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana'], characters: [{ cls: 'bard', hp: 10 }] });
  const [p] = phones;
  await makePlace(dm, { kind: 'Village', description: 'a busy market village' });
  await table.locator('[data-place="village"]').waitFor();
  await dm.getByTestId('folk').first().waitFor({ state: 'attached' });
  // (the DM looks further out, so the party and people standing about are in view)
  await dm.mouse.move(300, 450);
  await dm.mouse.wheel(0, 700);
  await quietFor(dm, 800);
  // (no fog: the new person is seen wherever they stand)
  await dm.getByTestId('scene-menu').click();
  await dm.getByTestId('fog-none').click();
  await dm.getByTestId('scene-menu').click();

  // Only the DM can tap the people in the scenery.
  check((await p.getByTestId('folk').count()) === 0 && (await table.getByTestId('folk').count()) === 0, 'players and the Main Screen have nobody to tap');

  // The DM taps someone: they become a real person, chosen on the DM's screen.
  const folk = await dm.getByTestId('folk').count();
  const wake = async () => {
    // (half way between the party and them in the middle of the DM's map)
    const i = (await nearestFolk(dm, 'Ana')).i;
    await lookAt(dm, async () => {
      const a = await dm.getByTestId('token-Ana').boundingBox();
      const b = await dm.getByTestId('folk').nth(i).boundingBox();
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    });
    const f = await nearestFolk(dm, 'Ana');
    const at = { x: f.x + f.width / 2, y: f.y + f.height / 2 };
    // A real click where they stand: nothing on the map lies over them.
    const onTop = await dm.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.getAttribute('data-testid'), at);
    check(onTop === 'folk', `the person can be clicked where they stand (${onTop} is on top)`);
    await dm.mouse.move(at.x, at.y);
    check((await dm.getByTestId('folk').nth(f.i).getAttribute('title')) === 'Bring to life', 'it says what a click does');
    await dm.mouse.click(at.x, at.y);
    const name = (await dm.locator('.selected-head strong').innerText({ timeout: 10000 })).trim();
    await dm.getByTestId(`token-${name}`).waitFor();
    return name;
  };
  const name = await wake();
  check((await dm.getByTestId('folk').count()) === folk - 1, 'the figure in the scenery is gone');
  await until(async () => (await table.getByTestId(`token-${name}`).count()) > 0, 'the Main Screen shows the new person');
  await until(async () => (await p.getByTestId(`token-${name}`).count()) > 0, 'the player sees the new person');
  // Their card is with the place's people.
  await dm.getByTestId('tab-world').click();
  const all = dm.getByRole('button', { name: /^All \d+$/ });
  if (await all.count()) await all.click();
  const card = dm.locator('.expandable-head').filter({ hasText: new RegExp(`^${name} `) }).first();
  await card.waitFor();
  const full = (await card.locator('strong').innerText()).trim();

  // Undo puts them back in the scenery; tapping the same figure again gives the same person.
  const undo = dm.getByTestId('dm-undo');
  const label = async () => `undo: ${await undo.getAttribute('aria-label')}; error: ${await dm.locator('.error').allInnerTexts()}`;
  await until(async () => (await undo.getAttribute('aria-label')) === 'Undo: bringing someone to life', 'the undo is for bringing them to life').catch(async (e) => {
    throw new Error(`${e.message} (${await label()})`);
  });
  await undo.click();
  await dm.getByTestId(`token-${name}`).waitFor({ state: 'detached', timeout: 10000 }).catch(async (e) => {
    throw new Error(`${e.message.split('\n')[0]} (${await label()})`);
  });
  await until(async () => (await dm.getByTestId('folk').count()) === folk, 'the figure is back');
  check((await wake()) === name, 'the same figure is the same person');

  // The day goes on: indoors at night, out again in the morning, and the one brought to life isn't one of them.
  const time = async (id) => {
    await dm.getByTestId('scene-menu').click();
    await dm.getByTestId(`time-${id}`).click();
    await dm.getByTestId('scene-menu').click();
  };
  await time('night');
  await until(async () => (await dm.getByTestId('folk').count()) === 0, 'everyone is indoors');
  await time('morning');
  await until(async () => (await dm.getByTestId('folk').count()) === folk - 1, 'they are out again');
  check((await dm.getByTestId(`token-${name}`).count()) === 1, 'the person brought to life is still there');
  await time('day');

  // The party talks to them.
  const size = (await dm.getByTestId('token-Ana').boundingBox()).width;
  await dragNear(dm, name, 'Ana', size * 1.5, 0);
  await tapToken(p, name);
  await p.getByTestId('talk-bar').waitFor();
  await p.getByTestId('talk-greet').click();
  await dm.getByTestId('tab-story').click();
  await dm.getByTestId('story-talk').click();
  await dm.getByTestId(`conversation-${full}`).waitFor();
  await dm.getByTestId('talk-suggest').first().click();
  await dm.getByTestId('talk-reply-send').click();
  await p.locator('.talk-line.npc').waitFor();
}

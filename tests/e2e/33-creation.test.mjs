// Character creation on a small phone (360 x 740): the step-by-step builder says what's
// missing next to a greyed-out Next, opens each step at the top and shows the lineage right
// under the species; hand entry applies the background; levelling up into a new class says
// what's missing; the phone header keeps the name readable; a player back on a new phone
// takes their own character back.
import { check, device, joinAsPlayer, startGame, until } from './helpers.mjs';

const small = () => ({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
const HERO = 'Elowen Brightwater';

export default async function (t) {
  const { table, dm, code } = await startGame(t, { players: [], start: false });
  const p = await device(t, small());
  await joinAsPlayer(t, p, code, 'Elowen');

  // ---------- the step-by-step builder ----------
  await p.getByTestId('create-character').click();
  await p.getByTestId('choose-builder').click();
  const next = p.getByTestId('builder-next');
  const why = p.getByTestId('next-why');
  check(await next.isDisabled(), 'Next is greyed out before a class is chosen');
  check((await why.innerText()).includes('Choose a class'), 'it says a class is missing');
  await p.locator('.choice', { hasText: /^Rogue/ }).click();
  await why.waitFor({ state: 'detached' });
  await next.click();

  // Origin: opens at the top, says what's missing.
  await p.getByRole('heading', { name: 'Origin' }).waitFor();
  await until(() => p.locator('.overlay').evaluate((el) => el.scrollTop === 0), 'the Origin step opens at the top');
  const missingOrigin = await why.innerText();
  check(missingOrigin.includes('Choose a background') && missingOrigin.includes('Choose a species'), `missing: ${missingOrigin}`);
  await p.locator('.choice', { hasText: /^Criminal/ }).click();
  await p.locator('.choice', { hasText: /^Goliath/ }).click();
  // The lineage comes right under the species, on screen.
  const lineage = p.getByTestId('lineage');
  await lineage.waitFor();
  check((await why.innerText()).includes('Choose a lineage'), 'it says the lineage is missing');
  const pill = lineage.getByRole('radio').first();
  await until(async () => {
    const box = await pill.boundingBox();
    return box && box.y >= 0 && box.y + box.height <= 740;
  }, 'the lineage choice is on screen');
  await pill.click();
  await next.click();

  // Abilities: the standard numbers, and the background's +2 / +1.
  await p.getByRole('heading', { name: 'Abilities' }).waitFor();
  await until(() => p.locator('.overlay').evaluate((el) => el.scrollTop === 0), 'the Abilities step opens at the top');
  for (const [ability, score] of [['Dexterity', 15], ['Strength', 14], ['Constitution', 13], ['Intelligence', 12], ['Wisdom', 10], ['Charisma', 8]]) {
    await p.getByLabel(ability, { exact: true }).selectOption(String(score));
  }
  check((await why.innerText()).includes('+2 and +1'), 'it says the background bonus is missing');
  await p.getByLabel('Plus 2').selectOption('dex');
  await p.getByLabel('Plus 1').selectOption('con');
  await next.click();

  // Skills: the 2024 Rogue list (Persuasion yes, Performance no).
  await p.getByRole('heading', { name: 'Skills' }).waitFor();
  const skills = p.locator('.pill-grid .pill');
  const names = await skills.allInnerTexts();
  check(names.includes('Persuasion') && !names.includes('Performance'), `Rogue skills: ${names.join(', ')}`);
  check((await why.innerText()).includes('Skills still to choose: 4'), 'it says how many skills are missing');
  for (const s of ['Acrobatics', 'Athletics', 'Perception', 'Persuasion']) await skills.filter({ hasText: s }).click();
  await next.click();

  // Options: a Rogue's Expertise and Weapon Mastery; the hint names what's still open.
  await p.getByRole('heading', { name: 'Options' }).waitFor();
  check((await why.innerText()).includes('Choose: Expertise'), `it names the open choices: ${await why.innerText()}`);
  // On a phone the list is one short line by Next; a tap opens it.
  const short = (await why.boundingBox()).height;
  check(short < 60, `the "still to do" line is one line (${short} px)`);
  await p.getByTestId('next-why-more').click();
  check((await why.boundingBox()).height > short, 'a tap shows the whole list');
  await p.getByTestId('next-why-more').click();
  const expertise = p.locator('fieldset', { hasText: 'Expertise' }).locator('.pill');
  await expertise.nth(0).click();
  await expertise.nth(1).click();
  const mastery = p.getByTestId('weapon-mastery').locator('.pill');
  await mastery.filter({ hasText: 'Dagger' }).click();
  await mastery.filter({ hasText: 'Shortsword' }).click();
  await next.click();
  await p.getByRole('heading', { name: 'Equipment' }).waitFor();
  await next.click();

  // Details: name and languages.
  await p.getByRole('heading', { name: 'Details' }).waitFor();
  check((await why.innerText()).includes('Give your character a name'), 'it says the name is missing');
  await p.getByLabel('Character name').fill(HERO);
  await p.locator('.pill', { hasText: 'Elvish' }).click();
  await p.locator('.pill', { hasText: 'Giant' }).click();
  await next.click();
  await p.getByTestId('save-character').click();
  await p.getByTestId('my-character').waitFor();

  // ---------- levelling up into a new class ----------
  await p.getByRole('button', { name: 'Open', exact: true }).click();
  await p.getByTestId('character-sheet').waitFor();
  // The background's tool is on the sheet.
  await p.getByText("Thieves' Tools").first().waitFor();
  await p.getByTestId('level-up-button').click();
  const wizard = await p.locator('[data-testid="level-class"] option[value="wizard"]').innerText();
  check(wizard.includes('Needs Intelligence 13') && !wizard.includes('13s'), `why not a wizard: ${wizard}`);
  await p.getByTestId('level-class').selectOption('fighter');
  // The fighter's Fighting Style is still to choose: the Confirm button says so.
  check(await p.getByTestId('confirm-level-up').isDisabled(), 'Confirm waits for the choices');
  check((await p.getByTestId('level-up-missing').innerText()).includes('Other choices'), 'it says what is missing');
  await p.locator('fieldset', { hasText: 'Other choices' }).getByRole('button', { name: /^Archery/ }).click();
  // Fighter 1 raises Weapon Mastery from the Rogue's 2 to 3: one more weapon.
  check((await p.getByTestId('level-up-missing').innerText()).includes('weapons still to choose: 1'), `it says how many more weapons: ${await p.getByTestId('level-up-missing').innerText()}`);
  await p.getByTestId('weapon-mastery').getByRole('button', { name: /^Longsword/ }).click();
  await p.getByTestId('level-up-missing').waitFor({ state: 'detached' });
  check((await p.getByTestId('level-classes').innerText()).includes('Rogue 1 / Fighter 1'), 'every class is shown');
  await p.getByTestId('confirm-level-up').click();
  await p.getByText('Rogue 1 / Fighter 1').first().waitFor();
  await p.getByRole('button', { name: 'Close', exact: true }).click();

  // ---------- hand entry applies the background ----------
  const bo = await device(t, small());
  await joinAsPlayer(t, bo, code, 'Bo');
  await bo.getByTestId('create-character').click();
  await bo.getByTestId('choose-editor').click();
  await bo.getByLabel('Name', { exact: true }).fill('Bo');
  await bo.getByLabel('Class', { exact: true }).selectOption('wizard');
  await bo.getByLabel('Species', { exact: true }).selectOption('dwarf');
  // A Soldier chooses one kind of Gaming Set; another background doesn't ask.
  await bo.getByLabel('Background', { exact: true }).selectOption('soldier');
  await bo.getByTestId('background-tool').selectOption('Dragonchess');
  await bo.getByLabel('Background', { exact: true }).selectOption('sage');
  await bo.getByTestId('background-tool').waitFor({ state: 'detached' });
  await bo.getByTestId('background-gives').waitFor();
  for (const s of ['Arcana', 'History']) check(await bo.locator('.pill.on', { hasText: s }).count() === 1, `${s} from the Sage background`);
  await bo.getByLabel('Plus 2').selectOption('int');
  await bo.getByLabel('Plus 1').selectOption('con');
  await until(async () => (await bo.getByLabel('Intelligence', { exact: true }).inputValue()) === '12', 'the +2 is added to Intelligence');
  check((await bo.getByLabel('Constitution', { exact: true }).inputValue()) === '11', 'the +1 is added to Constitution');
  await bo.getByLabel('Max HP').fill('7');
  await bo.getByTestId('save-character').click();
  await bo.getByTestId('my-character').waitFor();

  // ---------- in the game: the header keeps the name, buttons are big enough ----------
  await dm.getByTestId('start-campaign').click();
  await p.getByTestId('player-game').waitFor();
  const nameBox = await p.getByTestId('bar-name').boundingBox();
  check(nameBox.width >= 100, `the name has room in the header (${Math.round(nameBox.width)} px)`);
  for (const b of await p.locator('.game-bar button').all()) {
    const box = await b.boundingBox();
    check(box.height >= 40 && box.width >= 40, `header buttons are at least 40 px (${Math.round(box.width)} x ${Math.round(box.height)})`);
  }

  // ---------- back on a new phone without the old one: asks for the character, the DM hands it over ----------
  await table.getByTestId(`token-${HERO}`).waitFor();
  await p.context().close();
  const p2 = await device(t, small());
  await joinAsPlayer(t, p2, code, 'Elowen');
  await p2.getByTestId('player-game').waitFor();
  await p2.getByTestId('open-character').click();
  await p2.getByTestId(`claim-${HERO}`).click();
  await p2.getByTestId('claim-note').filter({ hasText: 'has been asked' }).waitFor();
  await dm.getByTestId('tab-party').click();
  await dm.getByRole('button', { name: /^Characters/ }).click();
  await dm.getByLabel(`Who plays ${HERO}`).selectOption({ label: 'Elowen' });
  await until(async () => (await p2.getByTestId('bar-name').innerText()) === HERO, 'the new phone plays the character');
  await p2.getByTestId(`token-${HERO}`).waitFor();
  check((await table.getByTestId(`token-${HERO}`).count()) === 1, 'still one token for the character');
}

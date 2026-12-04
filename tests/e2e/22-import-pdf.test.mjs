// Importing a character from a fillable PDF sheet: it opens in the editor to check, then saves.
import { PDFDocument } from 'pdf-lib';
import { check, startGame } from './helpers.mjs';

async function makeSheet(values) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 800]);
  const form = doc.getForm();
  let y = 760;
  for (const [name, value] of Object.entries(values)) {
    const f = form.createTextField(name);
    f.setText(value);
    f.addToPage(page, { x: 50, y, width: 400, height: 18 });
    y -= 24;
  }
  return Buffer.from(await doc.save());
}

export default async function (t) {
  const { phones } = await startGame(t, { players: ['Ana'], start: false });
  const [p] = phones;
  const pdf = await makeSheet({
    CharacterName: 'Mira Thorn', ClassLevel: 'Cleric 4', Race: 'Human', Background: 'Acolyte',
    STR: '12', DEX: '10', CON: '14', INT: '10', WIS: '17', CHA: '13', HPMax: '31',
    Equipment: 'Mace, Shield, Chain Mail', 'Spells 1014': 'Sacred Flame', 'Spells 1015': 'Cure Wounds, Bless',
  });
  await p.getByTestId('create-character').click();
  await p.getByTestId('import-pdf').setInputFiles({ name: 'mira.pdf', mimeType: 'application/pdf', buffer: pdf });
  await p.getByTestId('import-notes').waitFor();
  check((await p.getByLabel('Name', { exact: true }).inputValue()) === 'Mira Thorn', 'name read');
  check((await p.getByLabel('Class', { exact: true }).inputValue()) === 'cleric', 'class read');
  check((await p.getByLabel('Level', { exact: true }).inputValue()) === '4', 'level read');
  check((await p.getByLabel('Wisdom', { exact: true }).inputValue()) === '17', 'wisdom read');
  await p.getByText('Cure Wounds').first().waitFor();
  await p.getByTestId('save-character').click();
  await p.getByTestId('my-character').filter({ hasText: 'Mira Thorn' }).waitFor();
}

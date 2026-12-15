// The kind of country and the kind of place under the ground: the DM makes swampy open land,
// then a mine; the Main Screen draws each in its own way.
import { check, startGame } from "./helpers.mjs";

/** The DM makes a place from the World tab with the form's selects, and takes the party there. */
async function makeWith(dm, kind, selects) {
  await dm.getByTestId("tab-world").click();
  await dm.getByTestId("world-new").click();
  await dm
    .locator('[data-testid="new-place-form"] .segmented button', {
      hasText: kind,
    })
    .first()
    .click();
  for (const [testId, value] of Object.entries(selects))
    await dm.getByTestId(testId).selectOption(value);
  await dm.getByTestId("preview-place").click();
  await dm.getByTestId("place-preview").waitFor();
  await dm.getByTestId("preview-use").click();
}

export default async function (t) {
  const { table, dm } = await startGame(t, { players: ["Ana"] });

  // Open land in a swamp: drawn as a swamp, with marsh and pools about.
  await makeWith(dm, "Open land", { "place-biome": "swamp" });
  await table.locator('[data-place="wild"][data-biome="swamp"]').waitFor();

  // A cave can lie in a country too, and the DM can say what kind of place it is.
  await makeWith(dm, "Cave", {
    "underground-kind": "mine",
    "place-biome": "mountain",
  });
  await table.locator('[data-place="cave"][data-underground="mine"][data-biome="mountain"]').waitFor();
  check(
    (await table.locator('[data-biome="swamp"]').count()) === 0,
    "the swamp should be gone from the Main Screen",
  );

  // Woodland is what new land is unless the DM says otherwise.
  await makeWith(dm, "Open land", {});
  await table.locator('[data-place="wild"][data-biome="woodland"]').waitFor();
}

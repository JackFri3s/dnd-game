// After a new version goes live, a part of the old one may be gone from the server (it
// answers with the main page instead). The page then reloads once into the new version,
// and doesn't keep reloading if the part is still missing.
import { check, device, quietFor, until } from './helpers.mjs';

export default async function (t) {
  const page = await device(t, { viewport: { width: 1000, height: 700 } });
  let loads = 0;
  page.on('load', () => loads++);
  // The settings page's file is "gone": the server sends the main page in its place.
  await page.route(/\/assets\/Settings-[^/]*\.js$/, async (route) => {
    const html = await (await fetch(t.base + '/')).text();
    await route.fulfill({ status: 200, contentType: 'text/html', body: html });
  });
  await page.goto(t.base + '/settings');
  await page.getByRole('heading', { name: 'Something went wrong' }).waitFor();
  await until(async () => loads === 2, `the page should reload exactly once (loads: ${loads})`);
  await quietFor(page, 1500);
  check(loads === 2, `no reload loop (loads: ${loads})`);
  // The error itself is expected here.
  t.errors.length = 0;
}

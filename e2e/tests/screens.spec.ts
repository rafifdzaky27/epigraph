import { createHash } from 'node:crypto';
import { expect, goTo, test } from './app';
import { addNovel, novelFile } from './novel';
import { problemsOf } from './problems';

test('every screen of a book opens with real data and is accessible', async ({ page }, info) => {
  await addNovel(page);
  await expect(page.getByRole('link', { name: 'Read the Chapter 4 recap' })).toBeVisible();
  const home = new URL(page.url()).pathname;
  const addressOf = async (list: string, name: string | RegExp) => {
    await page.goto(`${home}/${list}`);
    return (await page.getByRole('link', { name }).first().getAttribute('href')) ?? '';
  };
  const card = await addressOf('cards', /Tessa Venn/);
  const mystery = await addressOf('mysteries', /Who lights the lamp/);
  await page.goto(home);
  const recap = await page.getByRole('link', { name: 'Read the Chapter 4 recap' }).getAttribute('href');

  const screens = {
    library: '/',
    home,
    chapters: `${home}/chapters`,
    recap: recap ?? '',
    ask: `${home}/ask`,
    cards: `${home}/cards`,
    card,
    picker: `${home}/pictures?cardId=${card.split('/').at(-1)}`,
    map: `${home}/map`,
    mysteries: `${home}/mysteries`,
    mystery,
    notes: `${home}/notes`,
    settings: '/settings',
    add: '/add',
  };
  const problems: Record<string, string[]> = {};
  for (const [name, address] of Object.entries(screens)) {
    await page.goto(address);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await page.waitForLoadState('load');
    // What moves for as long as something is searched has no end, and may be gone in the middle of it.
    await page.evaluate(() =>
      Promise.allSettled(
        document
          .getAnimations()
          .filter((item) => item.effect?.getComputedTiming().endTime !== Number.POSITIVE_INFINITY)
          .map((item) => item.finished),
      ),
    );
    const found = await problemsOf(page);
    if (found.length > 0) problems[name] = found;
    if (process.env.E2E_SHOTS) {
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/${info.project.name}-${name}.png` });
    }
  }
  expect(problems).toEqual({});
});

test('the way back and the tabs keep the place in a recap', async ({ page }) => {
  await addNovel(page);
  await page.getByRole('link', { name: 'Read the Chapter 4 recap' }).click();
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1 })).toContainText('Chapter 4');
  const recap = new URL(page.url()).pathname;
  // A notice stands above the text until the last picture is there. The text moves up when it goes away.
  const jobs = async () => (await (await page.request.get('/api/status')).json()).jobs;
  await expect.poll(jobs).toEqual([]);
  await expect(main.getByText('More pictures are on the way')).toHaveCount(0);
  const place = () => main.evaluate((element) => Math.round(element.scrollTop));
  // The last name in the text, so that there is something to scroll.
  const card = main.locator('a[href*="/cards/"]').last();
  await card.scrollIntoViewIfNeeded();
  const left = await place();
  expect(left).toBeGreaterThan(100);

  await card.click();
  await expect(page).toHaveURL(/\/cards\//);
  await main.getByRole('button', { name: 'Recap' }).click();
  await expect(page).toHaveURL(new RegExp(`${recap}$`));
  await expect.poll(place).toBe(left);

  await goTo(page, 'Mysteries');
  await expect(page).toHaveURL(/\/mysteries/);
  await goTo(page, 'Chapters');
  await expect(page).toHaveURL(new RegExp(`${recap}$`));
  await expect.poll(place).toBe(left);
});

test('the installed app fills the window and reacts to touch', async ({ page }) => {
  // Chromium cannot pretend to be an installed app, so the rules for one apply to this tab.
  await page.route('**/*.css', async (route) => {
    const response = await route.fetch();
    const styles = await response.text();
    await route.fulfill({
      response,
      body: styles.replace(/display-mode:\s*standalone/g, 'display-mode:browser'),
    });
  });
  await page.goto('/');
  const add = page.getByRole('link', { name: 'Add book' });
  await expect(add).toBeVisible();
  const heights = await page.evaluate(() => [document.body.offsetHeight, window.innerHeight]);
  expect(heights[0]).toBe(heights[1]);
  await add.click();
  await expect(page).toHaveURL(/\/add$/);
  // The styles of the next screens may still be on their way.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

/** The document id of KOReader: an MD5 of 1 KB pieces at growing distances. */
const documentOf = (file: Buffer): string => {
  const hash = createHash('md5');
  for (const start of [0, ...Array.from({ length: 11 }, (_, i) => 1024 * 4 ** i)]) {
    hash.update(file.subarray(start, start + 1024));
  }
  return hash.digest('hex');
};

test('a position from the reading app is a suggestion that the reader accepts', async ({ page, request }) => {
  await addNovel(page);
  const home = page.url();
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByRole('button', { name: 'Make a key' }).click();
  await expect(page.getByRole('dialog').locator('dd')).toHaveCount(3);
  const [, user = '', password = ''] = await page.getByRole('dialog').locator('dd').allTextContents();
  await page.getByRole('button', { name: 'Done' }).click();

  const sent = await request.put('/kosync/syncs/progress', {
    headers: { 'x-auth-user': user, 'x-auth-key': createHash('md5').update(password).digest('hex') },
    data: {
      document: documentOf(novelFile()),
      // The eleventh file of the novel is Chapter 6.
      progress: '/body/DocFragment[11]/body/p[1]',
      percentage: 0.4,
      device: 'Tablet',
    },
  });
  expect(sent.status()).toBe(200);
  await expect(page.getByText(/Last heard from Tablet/)).toBeVisible();

  await page.goto(home);
  await expect(page.getByText(/^In Readest you are in Chapter 6\. Mark .* as read/)).toBeVisible();
  await page.getByRole('button', { name: 'Mark as read', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Read the Chapter 5 recap' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mark Chapter 6 as read' })).toBeVisible();
  await expect(page.getByText('Reading Chapter 6 in Readest')).toBeVisible();
});

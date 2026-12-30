import type { Page } from '@playwright/test';
import { expect, test } from './app';
import { addNovel, TITLE, titleOf } from './novel';

/** The chapter in front. Its neighbours are there too, out of sight. */
const chapter = (page: Page, name: string) => page.locator(`main section[aria-label="${name}"]:not([inert])`);
const pagesLeft = async (page: Page): Promise<number> => {
  const text = await page.getByText(/pages? left|last page/i).innerText();
  return Number(/(\d+) pages? left/.exec(text)?.[1] ?? 0);
};
const next = (page: Page) => page.keyboard.press('ArrowRight');
/** Turns one page inside a chapter and says how many are left then. */
const turnOn = async (page: Page): Promise<number> => {
  const before = await pagesLeft(page);
  await next(page);
  await expect.poll(() => pagesLeft(page)).toBeLessThan(before);
  return pagesLeft(page);
};
const showBars = async (page: Page) => {
  await page.keyboard.press('Escape');
  await expect(page.getByRole('slider', { name: 'Page' })).toBeVisible();
};
const openText = async (page: Page) => {
  await showBars(page);
  await page.getByRole('button', { name: 'Text', exact: true }).click();
};
const largest = async (page: Page) => {
  await openText(page);
  const more = page.getByRole('group', { name: 'Text size' }).getByRole('button', { name: 'More' });
  while (await more.isEnabled()) await more.click();
  await page.keyboard.press('Escape');
  await expect(more).toHaveCount(0);
  // The page gets the room of the panel back, which moves every line.
  await page.waitForTimeout(500);
};
const openBook = async (page: Page, name: string) => {
  await page.getByRole('link', { name: /Continue reading/ }).click();
  await expect(chapter(page, name)).toBeVisible();
};

test('read the book itself: pages, end of a chapter, bookmark, place and offline', async ({
  page,
  context,
}) => {
  await addNovel(page);

  await test.step('open it from Home at the first unread chapter', async () => {
    await expect(page.getByRole('link', { name: /Continue reading/ })).toContainText('Chapter 5');
    await page.getByRole('link', { name: /Continue reading/ }).click();
    await expect(chapter(page, 'Chapter 5')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Book' })).toHaveCount(0);
  });

  await test.step('turn pages with large letters, forth and back', async () => {
    await largest(page);
    const left = await pagesLeft(page);
    expect(left).toBeGreaterThan(1);
    await turnOn(page);
    await page.keyboard.press('ArrowLeft');
    await expect.poll(() => pagesLeft(page)).toBe(left);
  });

  await test.step('set a bookmark on the second page and find it in the list', async () => {
    await next(page);
    await page.getByRole('button', { name: 'Bookmark' }).click();
    await expect(page.getByRole('button', { name: 'Bookmark' })).toHaveAttribute('aria-pressed', 'true');
    await showBars(page);
    await page.getByRole('button', { name: 'Contents and bookmarks' }).click();
    const rows = page.locator('dialog ol, aside ol').getByRole('button');
    await expect(rows.filter({ hasText: titleOf(4) })).toBeVisible();
    await expect(rows.filter({ hasText: 'Chapter 6' })).toBeVisible();
    await expect(rows.filter({ hasText: titleOf(6) })).toHaveCount(0);
    await page.getByText('Bookmarks', { exact: true }).click();
    await expect(page.getByText(/^Chapter 5, page \d+ · Today$/)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByText(/^Chapter 5, page \d+ · Today$/)).toHaveCount(0);
    // The page gets the room of the panel back.
    await page.waitForTimeout(500);
  });

  await test.step('come to the end of the chapter and mark it', async () => {
    for (let turns = 0; turns < 60 && (await pagesLeft(page)) > 0; turns += 1) await turnOn(page);
    await chapter(page, 'Chapter 5').getByRole('button', { name: 'Mark Chapter 5 as read' }).click();
    await expect(chapter(page, 'Chapter 5').getByText('Chapter 5 is read')).toBeVisible();
    // Over the end of a chapter and back again.
    await next(page);
    await expect(chapter(page, 'Chapter 6')).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await expect(chapter(page, 'Chapter 5').getByText('Chapter 5 is read')).toBeVisible();
    await chapter(page, 'Chapter 5').getByRole('button', { name: 'Next chapter' }).click();
    await expect(chapter(page, 'Chapter 6')).toBeVisible();
  });

  await test.step('leave it and go on at the same page, also without a connection', async () => {
    // For a moment the foot still belongs to the chapter before.
    await expect.poll(() => pagesLeft(page)).toBeGreaterThan(0);
    const left = await turnOn(page);
    await showBars(page);
    await page.getByRole('button', { name: /^Close the book/ }).click();
    await expect(page.getByRole('heading', { name: TITLE, level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: /Continue reading/ })).toContainText(/Chapter 6, page \d+/);
    // The worker that keeps the app has to be there before the connection goes.
    await page.evaluate(async () => void (await navigator.serviceWorker.ready));
    await page.reload();
    await expect(page.getByRole('link', { name: /Continue reading/ })).toBeVisible();
    await context.setOffline(true);
    await page.reload();
    await page.getByRole('link', { name: /Continue reading/ }).click();
    await expect(chapter(page, 'Chapter 6')).toBeVisible();
    expect(await pagesLeft(page)).toBe(left);
    await context.setOffline(false);
  });
});

test('go on where another device stopped', async ({ page, browser, baseURL }) => {
  await addNovel(page);
  await openBook(page, 'Chapter 5');
  await largest(page);
  const mine = await turnOn(page);
  await showBars(page);
  await page.getByRole('button', { name: /^Close the book/ }).click();
  await expect(page.getByRole('heading', { name: TITLE, level: 1 })).toBeVisible();

  const context = await browser.newContext({ baseURL: baseURL ?? '' });
  const other = await context.newPage();
  await other.goto(page.url());
  await openBook(other, 'Chapter 5');
  await showBars(other);
  await other.getByRole('button', { name: 'Contents and bookmarks' }).click();
  await other.getByRole('button', { name: /^Chapter 9/ }).click();
  await expect(chapter(other, 'Chapter 9')).toBeVisible();
  await showBars(other);
  await other.getByRole('button', { name: /^Close the book/ }).click();
  await expect(other.getByRole('heading', { name: TITLE, level: 1 })).toBeVisible();
  await expect(other.getByRole('status').filter({ hasText: /waiting/ })).toHaveCount(0);

  await page.reload();
  await expect(async () => {
    await page.goto(page.url().replace(/\/read.*$/, ''));
    await page.getByRole('link', { name: /Continue reading/ }).click();
    await expect(page.getByText(/^You are further on your .+: Chapter 9/)).toBeVisible({ timeout: 2000 });
  }).toPass();
  expect(await pagesLeft(page)).toBe(mine);
  await page.getByRole('button', { name: 'Go there' }).click();
  await expect(chapter(page, 'Chapter 9')).toBeVisible();
  await context.close();
});

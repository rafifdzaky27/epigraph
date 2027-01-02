import type { Page } from '@playwright/test';
import { expect, test } from './app';
import { addNovel, TITLE, titleOf } from './novel';

/** The chapter in front. Its neighbours are there too, out of sight. */
const chapter = (page: Page, name: string) => page.locator(`main section[aria-label="${name}"]:not([inert])`);
const pagesLeft = async (page: Page): Promise<number> => {
  // It is hidden while a sheet turns.
  const foot = page.getByText(/pages? left|last page/i).filter({ visible: true });
  const text = await foot.innerText();
  return Number(/(\d+) pages? left/.exec(text)?.[1] ?? 0);
};
const next = (page: Page) => page.keyboard.press('ArrowRight');
/** What one tap shows. */
const bars = (page: Page) => page.getByText(/^Pages? [\d,]+( and [\d,]+)? of [\d,]+$/);
/** Turns one page inside a chapter and says how many are left then. */
const turnOn = async (page: Page): Promise<number> => {
  const before = await pagesLeft(page);
  await next(page);
  await expect.poll(() => pagesLeft(page)).toBeLessThan(before);
  return pagesLeft(page);
};
const showBars = async (page: Page) => {
  await page.keyboard.press('Escape');
  await expect(bars(page)).toBeVisible();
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
  // The new size moves every line.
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

/** One finger, as the browser itself reports it. */
const fingerOn = async (page: Page) => {
  const session = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: { x: number; y: number }[]) =>
    session.send('Input.dispatchTouchEvent', { type, touchPoints });
  return async (from: { x: number; y: number }, to: { x: number; y: number }, held?: () => Promise<void>) => {
    await touch('touchStart', [from]);
    for (let step = 1; step <= 10; step += 1) {
      const share = step / 10;
      await touch('touchMove', [
        { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share },
      ]);
    }
    await held?.();
    await touch('touchEnd', []);
  };
};

test('turn pages with a finger and pull the contents down', async ({ page }, { project }) => {
  test.skip(project.name !== 'phone', 'needs a finger');
  await addNovel(page);
  await openBook(page, 'Chapter 5');
  await largest(page);
  const drag = await fingerOn(page);
  const { width, height } = page.viewportSize() ?? { width: 390, height: 660 };
  const left = await pagesLeft(page);
  const sheet = page.locator('main [data-turning]');

  await test.step('a tap at the edge shows the bars and turns nothing', async () => {
    await page.touchscreen.tap(width - 6, height / 2);
    await expect(bars(page)).toBeVisible();
    await page.touchscreen.tap(6, height / 2);
    await expect(bars(page)).toHaveCount(0);
    expect(await pagesLeft(page)).toBe(left);
  });

  await test.step('a sheet of paper follows the finger, and lies down on the side it was brought to', async () => {
    await drag({ x: width * 0.85, y: height * 0.7 }, { x: width * 0.3, y: height * 0.6 }, async () => {
      await expect(sheet).toHaveCount(1);
    });
    await expect(sheet).toHaveCount(0);
    await expect.poll(() => pagesLeft(page)).toBe(left - 1);
    await drag({ x: width * 0.2, y: height * 0.5 }, { x: width * 0.8, y: height * 0.5 });
    await expect.poll(() => pagesLeft(page)).toBe(left);
  });

  await test.step('quick swipes turn one page each, without waiting for the last one', async () => {
    for (let swipe = 0; swipe < 3; swipe += 1) {
      await drag({ x: width * 0.8, y: height * 0.5 }, { x: width * 0.3, y: height * 0.5 });
    }
    await expect.poll(() => pagesLeft(page)).toBe(left - 3);
  });

  await test.step('a sheet lies down when the app is left under the finger', async () => {
    await drag({ x: width * 0.2, y: height * 0.9 }, { x: width * 0.6, y: height * 0.9 }, async () => {
      await expect(sheet).toHaveCount(1);
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await expect(sheet).toHaveCount(0);
    });
    await expect(sheet).toHaveCount(0);
    await expect.poll(() => pagesLeft(page)).toBe(left - 3);
  });

  await test.step('words that are selected do not lock the page', async () => {
    await chapter(page, 'Chapter 5')
      .locator('[data-at]')
      .first()
      .evaluate((element) => document.getSelection()?.selectAllChildren(element));
    await page.touchscreen.tap(width / 2, height / 2);
    await expect.poll(() => page.evaluate(() => document.getSelection()?.isCollapsed)).toBe(true);
    await drag({ x: width * 0.2, y: height * 0.5 }, { x: width * 0.8, y: height * 0.5 });
    await expect.poll(() => pagesLeft(page)).toBe(left - 2);
  });

  await test.step('the contents close when they are pulled down', async () => {
    const contents = page.getByRole('dialog', { name: 'Contents' });
    await showBars(page);
    await page.getByRole('button', { name: 'Contents and bookmarks' }).click();
    await expect(contents).toBeVisible();
    await contents.locator('ol').evaluate((list) => list.parentElement?.scrollTo(0, 0));
    await drag({ x: width / 2, y: height * 0.4 }, { x: width / 2, y: height * 0.8 });
    await expect(contents).toHaveCount(0);
  });
});

test('a panel leaves both pages where they are', async ({ page }, { project }) => {
  test.skip(project.name !== 'laptop', 'needs room for two pages');
  await addNovel(page);
  await openBook(page, 'Chapter 5');
  const flow = chapter(page, 'Chapter 5').locator('[data-flow]');
  const before = await flow.boundingBox();
  await openText(page);
  await expect(page.getByRole('complementary', { name: 'Text' })).toBeVisible();
  expect(await flow.boundingBox()).toEqual(before);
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

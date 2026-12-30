import { chapters, LAMP_MYSTERY, recapOutputs } from '@epigraph/shared/fixtures/tiny-novel';
import type { Page } from '@playwright/test';
import { expect, goTo, goToStart, test } from './app';
import { addNovel, TITLE, tickOf, titleOf } from './novel';

/**
 * Every text the device keeps, to look for what the reader must not have. The book itself is left out: the reader
 * opens it without a connection, and no other screen shows anything from it.
 */
const storedText = (page: Page) =>
  page.evaluate(async () => {
    const texts: string[] = [];
    for (const { name } of await indexedDB.databases()) {
      if (!name) continue;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      for (const store of db.objectStoreNames) {
        if (store === 'texts') continue;
        const rows = await new Promise<unknown[]>((resolve, reject) => {
          const request = db.transaction(store).objectStore(store).getAll();
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        texts.push(JSON.stringify(rows));
      }
      db.close();
    }
    return texts.join('\n');
  });

/** The question field is at the bottom of Ask. */
const ask = async (page: Page, question: string) => {
  await page.getByRole('textbox', { name: /^Ask about anything/ }).fill(question);
  await page.getByRole('button', { name: 'Send' }).click();
};
const exchange = (page: Page, question: string) =>
  page.getByRole('article').filter({ has: page.getByRole('heading', { name: question }) });

const OWN_QUESTION = 'What does the bird want from Pim?';
const NOTE = 'The boats matter, look again later.';
const OFFLINE_NOTE = 'Written without a connection.';
/** What only Chapter 9 tells. */
const SECRET = 'She has lit it every night';

test('a book from upload to recap, question, picture, note, untick and offline', async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  await test.step('add the book and correct its chapters', () => addNovel(page));

  await test.step('recaps of the read chapters arrive by themselves', async () => {
    await expect(page.getByRole('link', { name: 'Read the Chapter 4 recap' })).toBeVisible();
  });

  await test.step('tick a chapter and read its recap', async () => {
    await page.getByRole('button', { name: 'Mark Chapter 5 as read' }).click();
    await page.getByRole('link', { name: 'Read the Chapter 5 recap' }).click();
    await expect(page.getByRole('heading', { name: titleOf(5), level: 1 })).toBeVisible();
    await expect(page.getByRole('main')).toContainText(recapOutputs[5]?.points[0]?.text ?? '-');
  });

  await test.step('write a note on the recap', async () => {
    await page.getByRole('button', { name: 'Add note' }).click();
    await page.getByRole('textbox', { name: 'New note' }).fill(NOTE);
    await page.getByRole('button', { name: 'Save note' }).click();
    await expect(page.getByText(NOTE)).toBeVisible();
  });

  await test.step('find the cards and mysteries of the read chapters', async () => {
    await goTo(page, 'Cards');
    await page
      .getByRole('link', { name: /Tessa Venn/ })
      .first()
      .click();
    await expect(page.getByRole('heading', { name: 'Tessa Venn' }).first()).toBeVisible();
    await expect(page.getByText('She is thirteen and small.').first()).toBeVisible();
    await goTo(page, 'Mysteries');
    await expect(page.getByRole('link', { name: LAMP_MYSTERY }).first()).toBeVisible();
  });

  await test.step('ask open questions and save one as a mystery', async () => {
    await goTo(page, 'Ask');
    await ask(page, LAMP_MYSTERY);
    await expect(exchange(page, LAMP_MYSTERY)).toContainText('Clues so far');
    await expect(exchange(page, LAMP_MYSTERY)).toContainText('she saw a lantern cross the gallery');
    await expect(exchange(page, LAMP_MYSTERY).getByRole('button', { name: 'Open mystery' })).toBeVisible();
    await ask(page, OWN_QUESTION);
    await exchange(page, OWN_QUESTION).getByRole('button', { name: 'Save as mystery' }).click();
    await exchange(page, OWN_QUESTION).getByRole('button', { name: 'Open mystery' }).click();
    await expect(page.getByRole('heading', { name: OWN_QUESTION }).first()).toBeVisible();
  });

  await test.step('choose a picture of the book, without one from an unread chapter', async () => {
    await goTo(page, 'Home');
    await page.getByRole('button', { name: 'Change picture' }).click();
    await page.getByRole('link', { name: 'Add picture' }).click();
    await expect(page.getByRole('heading', { name: 'Change picture' })).toBeVisible();
    await expect(page.getByText('Map of the bay')).toHaveCount(0);
    await page.getByRole('button', { name: /Sketch of a tall bird/ }).click();
    await expect(page.getByRole('heading', { name: TITLE, level: 1 })).toBeVisible();
    const hero = page.locator('img[src^="/img/"]').first();
    await expect(hero).toHaveJSProperty('complete', true);
    await expect
      .poll(() => hero.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0);
  });

  await test.step('tick up to Chapter 9 and get the answer', async () => {
    await goToStart(page, 'Chapters');
    // A wide window shows one part at a time.
    const part = page.getByRole('button', { name: /^Part (2|Two)/ });
    if (!(await tickOf(page, 'Chapter 9').isVisible())) await part.first().click();
    await page.getByRole('button', { name: 'Tick up to a chapter' }).click();
    await tickOf(page, 'Chapter 9').click({ force: true });
    await page.getByRole('button', { name: /^Tick \d+ chapters$/ }).click();
    await expect(tickOf(page, 'Chapter 9')).toBeChecked();
    await expect(page.getByText(titleOf(10))).toBeVisible();
    await expect(page.getByText(/being summarised|in the queue|Recap waiting/i)).toHaveCount(0);
    await goTo(page, 'Ask');
    await ask(page, LAMP_MYSTERY);
    await expect(exchange(page, LAMP_MYSTERY).last()).toContainText(SECRET);
    await expect.poll(() => storedText(page)).toContain(titleOf(10));
  });

  await test.step('untick Chapter 9 and everything from it leaves the device', async () => {
    await goTo(page, 'Chapters');
    await tickOf(page, 'Chapter 9').click({ force: true });
    await page.getByRole('button', { name: /^Untick (only )?this chapter$/ }).click();
    await expect(tickOf(page, 'Chapter 9')).not.toBeChecked();
    await expect(page.getByText(titleOf(10))).toHaveCount(0);
    await goTo(page, 'Ask');
    await expect(page.getByText('This answer uses a chapter that is no longer ticked.')).toBeVisible();
    await expect(page.getByText(SECRET)).toHaveCount(0);
    await expect.poll(() => storedText(page)).not.toContain(titleOf(10));
    const stored = await storedText(page);
    expect(stored).not.toContain(SECRET);
    for (const chapter of chapters.slice(10)) expect(stored).not.toContain(chapter.marker);
  });

  await test.step('go offline, open the app again and keep working', async () => {
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await goTo(page, 'Chapters');
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByText('No connection to Epigraph. Saved pages still work.')).toBeVisible();
    await tickOf(page, 'Chapter 8').click({ force: true });
    await page.getByRole('button', { name: /^Untick (only )?this chapter$/ }).click();
    await expect(tickOf(page, 'Chapter 8')).not.toBeChecked();
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('link', { name: /Notes/ }).click();
    await page.getByRole('link', { name: 'Add note' }).first().click();
    await expect(page.getByRole('heading', { name: 'New note' })).toBeVisible();
    await page.getByRole('textbox', { name: 'Your note' }).fill(OFFLINE_NOTE);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText(OFFLINE_NOTE).first()).toBeVisible();
  });

  await test.step('come back online, and another device has the changes', async () => {
    const sent = page.waitForResponse((response) => response.url().endsWith('/api/ops') && response.ok());
    await context.setOffline(false);
    await sent;
    const other = await browser.newContext({ baseURL });
    const second = await other.newPage();
    await second.goto(new URL(page.url()).pathname.replace(/\/notes$/, '/notes'));
    await expect(second.getByText(OFFLINE_NOTE).first()).toBeVisible();
    await expect(second.getByText(NOTE).first()).toBeVisible();
    await goTo(second, 'Chapters');
    await expect(tickOf(second, 'Chapter 8')).not.toBeChecked();
    await expect(tickOf(second, 'Chapter 7')).toBeChecked();
    await other.close();
  });
});

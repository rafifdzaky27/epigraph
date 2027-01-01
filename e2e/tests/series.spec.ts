import { buildTinyNovelEpub } from '@epigraph/shared/fixtures/tiny-novel';
import type { Page } from '@playwright/test';
import { expect, goTo, test } from './app';
import { addNovel, TITLE, tickOf, tickToChapter4, uploadNovel } from './novel';
import { problemsOf } from './problems';

const SECOND = 'The Drowned Bell';
const NOVELLA = 'A Letter Between Tides';

const shot = async (page: Page, project: string, name: string) => {
  await page.evaluate(() => Promise.allSettled(document.getAnimations().map((item) => item.finished)));
  expect(await problemsOf(page), name).toEqual([]);
  if (process.env.E2E_SHOTS)
    await page.screenshot({ path: `${process.env.E2E_SHOTS}/${project}-series-${name}.png` });
};
const fileOf = (title: string, place: string) => Buffer.from(buildTinyNovelEpub({ title, place }));
const number = (page: Page) => page.getByLabel('Book number');

test('a series grows out of order, with a novella between two books', async ({ page }, info) => {
  const project = info.project.name;
  await addNovel(page);

  // The third book first: its file says 3, and the series of the first book is chosen already.
  await uploadNovel(page, fileOf(SECOND, '3'));
  await expect(page.getByRole('group', { name: 'Is this book part of a series?' })).toBeVisible();
  await expect(number(page)).toHaveValue('3');
  await shot(page, project, 'step');

  // A number that is taken, and one that is none.
  await number(page).fill('1');
  await expect(page.getByText(`${TITLE} is already number 1.`)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue' })).toBeDisabled();
  await shot(page, project, 'taken');
  await number(page).fill('two');
  await expect(page.getByText('Enter a number, such as 2 or 2.5.')).toBeVisible();
  await number(page).fill('3');
  await page.getByRole('button', { name: 'Continue' }).click();
  await tickToChapter4(page, SECOND);
  await expect(page.getByText('Book 3', { exact: false }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Read the Chapter 4 recap' })).toBeVisible();
  await shot(page, project, 'home');

  // The page about the first book, which the AI has written by now.
  await page.getByRole('link', { name: 'What happened before this book' }).click();
  await expect(page.getByRole('heading', { name: `Book 1: ${TITLE}` })).toBeVisible();
  await expect(page.getByText('You have read it up to Chapter 4.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Prologue' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Where everyone is' })).toBeVisible();
  await expect(page.getByText(/These are the last chapters/)).toHaveCount(0);
  await shot(page, project, 'story');
  await page.getByRole('link', { name: 'Home' }).first().click();
  await goTo(page, 'Cards');
  await expect(page.getByRole('link', { name: /Tessa Venn/ }).first()).toBeVisible();
  await shot(page, project, 'cards');

  // The novella goes between them, with a comma as the reader may type it.
  await uploadNovel(page, fileOf(NOVELLA, '2.5'));
  await expect(number(page)).toHaveValue('2.5');
  await number(page).fill('2,5');
  await page.getByRole('button', { name: 'Continue' }).click();
  // The reader has only begun it, so Home starts with the end of the book before.
  await tickOf(page, 'Prologue').check({ force: true });
  await page.getByRole('button', { name: 'Continue, read up to Prologue' }).click();
  await page.getByRole('button', { name: 'Add this book' }).click();
  await expect(page.getByRole('heading', { name: NOVELLA, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'The story so far' })).toBeVisible();
  await expect(page.getByText(`${TITLE}, up to Chapter 4`)).toBeVisible();
  await shot(page, project, 'begin');
  await expect(page.getByText('Book 2.5', { exact: false }).first()).toBeVisible();

  // The reader puts it elsewhere, sees who has the place, and takes a free one.
  await page.getByRole('button', { name: 'Change series' }).click();
  const sheet = page.getByRole('dialog', { name: 'Series' });
  await expect(sheet.getByLabel('Book number')).toHaveValue('2.5');
  await sheet.getByLabel('Book number').fill('3');
  await expect(sheet.getByText(`${SECOND} is already number 3.`)).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Save' })).toBeDisabled();
  await shot(page, project, 'change');
  await sheet.getByLabel('Book number').fill('0.5');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByText('Book 0.5', { exact: false }).first()).toBeVisible();

  // A fresh start opens the last book, so the menu leads to the library.
  await page.goto('/');
  await expect(page.getByRole('heading', { name: NOVELLA, level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('link', { name: 'Library' }).click();
  for (const title of [TITLE, SECOND, NOVELLA]) {
    await expect(page.getByRole('link', { name: new RegExp(title) }).first()).toBeVisible();
  }
  await shot(page, project, 'library');

  // What was asked in one book of the series is there in the others, with the name of its book.
  const question = 'What does the bird want from Pim?';
  await page
    .getByRole('link', { name: new RegExp(TITLE) })
    .first()
    .click();
  await goTo(page, 'Ask');
  await page.getByRole('textbox', { name: 'Ask about anything you have read' }).fill(question);
  // The question shows at once. Opening the page again before it has left would lose it.
  const sent = page.waitForResponse((response) => response.request().method() === 'POST' && response.ok());
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByRole('heading', { name: question })).toBeVisible();
  await sent;
  await page.goto('/');
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('link', { name: 'Library' }).click();
  await page
    .getByRole('link', { name: new RegExp(SECOND) })
    .first()
    .click();
  await goTo(page, 'Ask');
  const asked = page.getByRole('article').filter({ has: page.getByRole('heading', { name: question }) });
  await expect(asked.getByText('Asked in Book 1')).toBeVisible();
  await shot(page, project, 'ask');
});

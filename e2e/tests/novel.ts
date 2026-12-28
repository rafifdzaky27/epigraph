import { buildTinyNovelEpub, chapters } from '@epigraph/shared/fixtures/tiny-novel';
import type { Page } from '@playwright/test';
import { expect } from './app';

export const TITLE = 'The Lamp on Gull Rock';
export const titleOf = (ord: number) => chapters[ord]?.title ?? '';

/** The box itself is invisible, so a click on it needs `force`. */
export const tickOf = (page: Page, label: string) => page.getByRole('checkbox', { name: `${label}, read` });

export const novelFile = (): Buffer => Buffer.from(buildTinyNovelEpub());

/** The first two steps with a file: it is read, and its last chapter is an epilogue. */
export const uploadNovel = async (page: Page, buffer: Buffer) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Add book' }).first().click();
  await page
    .getByTestId('epub')
    .setInputFiles({ name: 'lamp.epub', mimeType: 'application/epub+zip', buffer });
  await expect(page.getByRole('heading', { name: 'Are these the right chapters?' })).toBeVisible();
  await page.getByRole('button', { name: 'Correct the chapters' }).click();
  await page.getByRole('button', { name: 'Change Chapter 12' }).click();
  await page.getByLabel('Type').selectOption({ label: 'Epilogue' });
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('Epilogue', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Yes, continue' }).click();
};

/** The last step, for a reader who has come to Chapter 4. */
export const tickToChapter4 = async (page: Page, title = TITLE) => {
  await expect(page.getByRole('heading', { name: 'Where are you now?' })).toBeVisible();
  await expect(page.getByText(titleOf(4))).toHaveCount(0);
  await page.getByRole('button', { name: /^Part One/ }).click();
  await tickOf(page, 'Chapter 4').check({ force: true });
  await expect(page.getByText(titleOf(4))).toBeVisible();
  await expect(page.getByText(titleOf(5))).toHaveCount(0);
  await page.getByRole('button', { name: 'Continue, read up to Chapter 4' }).click();
  await page.getByRole('button', { name: 'Add this book' }).click();
  await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
};

/** Adds the fixture novel through all steps, read up to Chapter 4. */
export const addNovel = async (page: Page) => {
  await uploadNovel(page, novelFile());
  await page.getByRole('button', { name: 'Continue' }).click();
  await tickToChapter4(page);
};

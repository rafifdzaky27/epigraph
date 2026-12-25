import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('the library opens and has no accessibility errors', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('main')).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);
});

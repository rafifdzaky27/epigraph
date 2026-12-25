import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './app';

test('the library opens and has no accessibility errors', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('main')).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);
});

import { defineConfig, devices } from '@playwright/test';

/**
 * Runs the built app, so `npm run build` comes first. Every test starts its own server with an empty database
 * and the fake AI engine, see `tests/app.ts`. Browsers are not installed by `npm install`. See docs/MODULES.md.
 */
const { defaultBrowserType: _, ...phone } = devices['iPhone 14'];

export default defineConfig({
  testDir: 'tests',
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  forbidOnly: Boolean(process.env.CI),
  reporter: [['list']],
  use: { trace: 'retain-on-failure', actionTimeout: 10_000 },
  projects: [
    // Chromium with the size, touch and user agent of a phone. It does not stand in for a test in Safari.
    { name: 'phone', use: { ...phone, browserName: 'chromium' } },
    { name: 'laptop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
  ],
});

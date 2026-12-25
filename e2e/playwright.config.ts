import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

/**
 * Runs the real server with the fake AI engine on an empty database, and the web app from Vite. Browsers are
 * not installed by `npm install`. See docs/MODULES.md.
 */
const dataDir = process.env.E2E_DATA_DIR ?? mkdtempSync(join(tmpdir(), 'epigraph-e2e-'));

export default defineConfig({
  testDir: 'tests',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: [['list']],
  use: { baseURL: 'http://127.0.0.1:5173', trace: 'retain-on-failure' },
  projects: [
    { name: 'phone', use: { ...devices['iPhone 14'], browserName: 'webkit' } },
    { name: 'laptop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: [
    {
      command: 'npm run dev -w @epigraph/server',
      cwd: '..',
      url: 'http://127.0.0.1:8080/healthz',
      env: { AUTH_MODE: 'dev', AI_ENGINE: 'fake', DATA_DIR: dataDir },
    },
    { command: 'npm run dev -w @epigraph/web', cwd: '..', url: 'http://127.0.0.1:5173' },
  ],
});

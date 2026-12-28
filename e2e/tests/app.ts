import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test as base, expect, type Page } from '@playwright/test';

const MAIN = join(import.meta.dirname, '../../apps/server/dist/main.js');

/** The built server on a free port. Resolves with its address once it listens. */
const startServer = async (dataDir: string) => {
  if (!existsSync(join(MAIN, '../web/index.html'))) throw new Error('Run "npm run build" first.');
  const child = spawn(process.execPath, [MAIN], {
    env: { PATH: process.env.PATH, AUTH_MODE: 'dev', AI_ENGINE: 'fake', DATA_DIR: dataDir, PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  const address = await new Promise<string>((resolve, reject) => {
    const hear = (data: Buffer) => {
      log += data.toString();
      const found = /on (http:\/\/127\.0\.0\.1:\d+)/.exec(log)?.[1];
      if (found) resolve(found);
    };
    child.stdout.on('data', hear);
    child.stderr.on('data', hear);
    child.on('exit', () => reject(new Error(`The server did not start.\n${log}`)));
  });
  return {
    address,
    log: () => log,
    stop: async () => {
      if (child.exitCode !== null) return;
      child.kill('SIGTERM');
      await once(child, 'exit');
    },
  };
};

/** `baseURL` is a server of its own for each test. A test fails when the page or the server reports a fault. */
export const test = base.extend<{ faults: string[] }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the needed fixtures from this pattern.
  baseURL: async ({}, use, info) => {
    const dataDir = mkdtempSync(join(tmpdir(), 'epigraph-e2e-'));
    const server = await startServer(dataDir);
    await use(server.address);
    await server.stop();
    rmSync(dataDir, { recursive: true, force: true });
    if (info.status !== info.expectedStatus) console.log(server.log());
    expect(server.log()).not.toMatch(/Error/);
  },
  faults: [
    async ({ page }, use) => {
      const faults: string[] = [];
      page.on('pageerror', (error) => faults.push(error.message));
      await use(faults);
      expect(faults).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

type Place = 'Home' | 'Chapters' | 'Ask' | 'Cards' | 'Mysteries';

/** Taps one of the five places of a book in its navigation: bottom on a phone, left on a laptop. */
export const goTo = (page: Page, tab: Place) =>
  page.getByRole('navigation', { name: 'Book' }).getByRole('link', { name: tab, exact: true }).click();

/** The first screen of a place. A tab goes on where it was left, and a second tap leads to its beginning. */
export const goToStart = async (page: Page, tab: Place) => {
  const link = page.getByRole('navigation', { name: 'Book' }).getByRole('link', { name: tab, exact: true });
  await link.click();
  await expect(link).toHaveAttribute('aria-current', 'page');
  await link.click();
};

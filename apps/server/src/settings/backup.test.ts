import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ServerStatus } from '@epigraph/shared';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createTestServices } from '../testing/index';
import { backupStatus } from './backup';
import { serverStatus } from './index';

const HOUR = 60 * 60_000;
let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'epigraph-backup-'));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const onServer = (installedHoursAgo: number) => {
  const test = createTestServices({ dataDir: folder });
  test.services.config.auth = { mode: 'access', teamDomain: 'x', audience: 'x', syncAudience: null };
  const at = new Date(Date.now() - installedHoursAgo * HOUR).toISOString();
  test.db.prepare('UPDATE users SET created_at = ?').run(at);
  return test;
};
const done = (file: string, hoursAgo: number) => {
  writeFileSync(join(folder, file), '');
  const at = new Date(Date.now() - hoursAgo * HOUR);
  utimesSync(join(folder, file), at, at);
  return at.toISOString();
};

it('says nothing where nobody makes backups', () => {
  const { services, ownerId } = createTestServices({ dataDir: folder });
  expect(backupStatus(services)).toBeUndefined();
  expect(serverStatus(services, ownerId)).not.toHaveProperty('backup');
});

it('notices a backup that failed, that never ran, or that cannot be restored', () => {
  const { services, ownerId } = onServer(24 * 30);
  expect(backupStatus(services)).toEqual({ state: 'late', lastAt: null });
  done('backup-test-ok', 24 * 7);
  const lastAt = done('backup-ok', 27);
  expect(backupStatus(services)).toEqual({ state: 'ok', lastAt });
  expect(ServerStatus.parse(serverStatus(services, ownerId)).backup).toEqual({ state: 'ok', lastAt });
  expect(backupStatus(services, Date.now() + 2 * HOUR)).toEqual({ state: 'late', lastAt });
  done('backup-test-ok', 24 * 8 + 1);
  expect(backupStatus(services)).toEqual({ state: 'untested', lastAt });
});

it('gives a new server time for its first night and its first Sunday', () => {
  const { services } = onServer(20);
  expect(backupStatus(services)).toEqual({ state: 'ok', lastAt: null });
  const lastAt = done('backup-ok', 1);
  expect(backupStatus(services, Date.now() + 20 * HOUR)).toEqual({ state: 'ok', lastAt });
});

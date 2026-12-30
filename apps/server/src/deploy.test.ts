import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { newId, now, type OpInput, SYNC_SHAPE, type SyncResponse } from '@epigraph/shared';
import { allOrds, fixtureIds } from '@epigraph/shared/fixtures/tiny-novel';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { currentRev, openDb } from './db/index';
import { storeTinyNovel } from './db/visible-fixture';
import { applyOps } from './ops/index';
import { pullChanges } from './sync/index';
import { applySync } from './sync/random-library';
import { createTestServices } from './testing/index';

const run = promisify(execFile);
const DEPLOY = join(import.meta.dirname, '../../../deploy');

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'epigraph-deploy-'));
  mkdirSync(join(folder, 'bin'));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

/** Puts a program in front of the real ones. */
const fake = (name: string, script: string) =>
  writeFileSync(join(folder, 'bin', name), `#!/usr/bin/env bash\nset -euo pipefail\n${script}\n`, {
    mode: 0o755,
  });
const start = (script: string, args: string[], env: Record<string, string>) =>
  run('bash', [join(DEPLOY, script), ...args], {
    env: { PATH: `${join(folder, 'bin')}:${process.env.PATH}`, ...env },
  });

const hasSqlite = (() => {
  try {
    execFileSync('sqlite3', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasSqlite)('restore.sh apply', () => {
  const book = fixtureIds.book;

  it('brings every device to the state of a fresh one, whatever number it knows', async () => {
    const { db, services, ownerId } = createTestServices();
    storeTinyNovel(db, ownerId, allOrds(3));
    const pullFrom = (from: typeof db, since: number): SyncResponse =>
      pullChanges({ ...services, db: from }, ownerId, { book, since, shape: SYNC_SHAPE });
    const send = (input: OpInput, to = db) =>
      applyOps({ ...services, db: to }, ownerId, [{ opId: newId(), at: now(), ...input }]);

    // One snapshot, restored by a stand-in for restic that puts it where the script looks for it.
    const [data, stage, snapshot] = [
      join(folder, 'data'),
      join(folder, 'backup/stage'),
      join(folder, 'snapshot'),
    ];
    for (const path of [data, stage, snapshot]) mkdirSync(path, { recursive: true });
    db.exec(`VACUUM INTO '${join(snapshot, 'epigraph.db')}'`);
    fake(
      'restic',
      `target="\${@: -1}"
       mkdir -p "$target$STAGE_DIR" "$target$DATA_DIR/files"
       cp "${snapshot}/epigraph.db" "$target$STAGE_DIR/epigraph.db"
       "${DEPLOY}/db-manifest.sh" "$target$STAGE_DIR/epigraph.db" >"$target$STAGE_DIR/tables.txt"
       touch "$target$STAGE_DIR/files.txt"`,
    );

    // After the backup the reader goes on, and devices sync at different times.
    const devices = [pullFrom(db, 0)];
    send({ type: 'read.tick_up_to', payload: { bookId: book, chapterId: fixtureIds.chapter(6) } });
    devices.push(pullFrom(db, 0));
    send({ type: 'read.untick', payload: { bookId: book, chapterIds: [fixtureIds.chapter(1)] } });
    devices.push(pullFrom(db, 0));

    await start('restore.sh', ['apply', 'latest'], {
      RESTIC_REPOSITORY: 'unused',
      RESTIC_PASSWORD_FILE: 'unused',
      DATA_DIR: data,
      STAGE_DIR: stage,
    });
    const restored = openDb(join(data, 'epigraph.db'));
    try {
      // Another device is faster, and the server counts on before these ones ask.
      for (const on of [true, false, true]) {
        send({ type: 'settings.update', payload: { showUnreadTitles: on } }, restored);
      }
      const fresh = applySync(new Map(), pullFrom(restored, 0));
      expect(fresh.size).toBeGreaterThan(20);
      for (const synced of devices) {
        const device = applySync(new Map(), synced);
        expect(applySync(device, pullFrom(restored, synced.rev))).toEqual(fresh);
      }
      expect(currentRev(restored, ownerId)).toBeGreaterThan(currentRev(db, ownerId));
    } finally {
      restored.close();
    }
  });
});

describe('activate.sh', () => {
  const activate = async (access: string) => {
    const home = join(folder, 'home');
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, 'access.env'), access);
    writeFileSync(join(home, 'tunnel.env'), 'TUNNEL_TOKEN=x\n');
    for (const name of ['workers-ai.env', 'searxng.env']) writeFileSync(join(home, name), '');
    const calls = join(folder, 'docker-calls');
    writeFileSync(calls, '');
    fake('docker', `echo "$*" >>"${calls}"\nif [[ "$*" == *healthz ]]; then echo '{"version":"abc"}'; fi`);
    const error = await start('activate.sh', ['abc'], { EPIGRAPH_HOME: home, HEALTH_TRIES: '1' }).then(
      () => null,
      (failure: { stderr: string }) => failure.stderr,
    );
    return { error, started: readFileSync(calls, 'utf8').includes('compose up') };
  };

  it('starts nothing without the https address of the app', async () => {
    for (const address of [
      '',
      'PUBLIC_URL=\n',
      'PUBLIC_URL=http://app.example.test\n',
      'PUBLIC_URL=https://\n',
    ]) {
      const { error, started } = await activate(`AUTH_MODE=access\n${address}`);
      expect(error).toContain('access.env must contain PUBLIC_URL=https://');
      expect(started).toBe(false);
    }
    const good = await activate('AUTH_MODE=access\nPUBLIC_URL=https://app.example.test\n');
    expect(good).toEqual({ error: null, started: true });
  });
});

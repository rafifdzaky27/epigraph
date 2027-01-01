import { createHash } from 'node:crypto';
import { createReadStream, mkdirSync, rmSync, statSync } from 'node:fs';
import { open, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Id, newId, now } from '@epigraph/shared';
import { type Db, transact } from '../db/index';

export interface StoredFile {
  id: Id;
  sha256: string;
  mime: string;
  bytes: number;
}

/**
 * Files below DATA_DIR/files, named by their SHA-256. A file is written as `.tmp`, synced, renamed and only
 * then recorded. It never changes afterwards.
 */
export interface FileStore {
  /** Stores bytes, or takes over a finished temporary file, and adds a row to `files`. */
  put(db: Db, ownerId: Id, content: Uint8Array | { tempPath: string }, mime: string): Promise<StoredFile>;
  /** Absolute path of a stored file. */
  path(sha256: string): string;
  /** A new path for an upload. The folder exists. */
  tempPath(): string;
  /** Removes temporary files and unreferenced files that are older than 24 hours. */
  cleanUp(db: Db): Promise<void>;
}

const KEEP_MS = 24 * 60 * 60 * 1000;
const SHA256 = /^[0-9a-f]{64}$/;

const UNREFERENCED = `
  SELECT id FROM files WHERE created_at < ?
  EXCEPT SELECT file_id FROM books
  EXCEPT SELECT spine_file_id FROM books
  EXCEPT SELECT blur_file_id FROM images
  EXCEPT SELECT thumb_file_id FROM images
  EXCEPT SELECT screen_file_id FROM images
  EXCEPT SELECT original_file_id FROM images
  EXCEPT SELECT blur_file_id FROM picture_candidates
  EXCEPT SELECT thumb_file_id FROM picture_candidates
  EXCEPT SELECT screen_file_id FROM picture_candidates
  EXCEPT SELECT original_file_id FROM picture_candidates`;

/** Writes the data of a file or folder to the disk, so that it survives a power loss. */
const sync = async (path: string) => {
  const handle = await open(path, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
};

const digest = async (path: string) => {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk as Buffer);
    bytes += (chunk as Buffer).length;
  }
  return { sha256: hash.digest('hex'), bytes };
};

export const createFileStore = (dataDir: string): FileStore => {
  const folder = join(dataDir, 'files');
  const path = (sha256: string) => {
    if (!SHA256.test(sha256)) throw new Error('Not a file hash');
    return join(folder, sha256);
  };
  const tempPath = () => {
    mkdirSync(folder, { recursive: true });
    return join(folder, `${newId()}.tmp`);
  };

  return {
    path,
    tempPath,

    async put(db, ownerId, content, mime) {
      let temp: string;
      if (content instanceof Uint8Array) {
        temp = tempPath();
        await writeFile(temp, content, { flag: 'wx' });
      } else {
        temp = content.tempPath;
        mkdirSync(folder, { recursive: true });
      }
      await sync(temp);
      const { sha256, bytes } = await digest(temp);
      // Replacing a file with the same content is harmless and renews its age.
      await rename(temp, path(sha256));
      await sync(folder);
      const file = { id: newId(), sha256, mime, bytes };
      db.prepare(
        'INSERT INTO files (id, owner_id, sha256, mime, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(file.id, ownerId, sha256, mime, bytes, now());
      return file;
    },

    async cleanUp(db) {
      const before = Date.now() - KEEP_MS;
      transact(db, () => {
        db.prepare(`DELETE FROM files WHERE id IN (${UNREFERENCED})`).run(new Date(before).toISOString());
      });
      const recorded = db.prepare<[string]>('SELECT 1 FROM files WHERE sha256 = ?');
      const names = await readdir(folder).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      for (const name of names) {
        // Anything else in the folder is not ours to remove.
        if (!name.endsWith('.tmp') && !SHA256.test(name)) continue;
        const file = join(folder, name);
        // Synchronous, so that no upload can slip in between the check and the removal.
        const info = statSync(file, { throwIfNoEntry: false });
        if (!info || info.mtimeMs >= before) continue;
        if (name.endsWith('.tmp') || !recorded.get(name)) rmSync(file, { force: true });
      }
    },
  };
};

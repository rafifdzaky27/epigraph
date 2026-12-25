import type { Id } from '@epigraph/shared';
import type { Db } from '../db/index';
import { notImplemented } from '../http/not-implemented';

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

export const createFileStore = (_dataDir: string): FileStore => ({
  put: () => notImplemented('files put'),
  path: () => notImplemented('files path'),
  tempPath: () => notImplemented('files tempPath'),
  cleanUp: () => notImplemented('files cleanUp'),
});

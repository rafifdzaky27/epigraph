import { crc32 } from 'node:zlib';
import { ApiError } from '@epigraph/shared';
import { type Entry, openPromise } from 'yauzl';

/** Limits against archives that unpack to far more than a book. */
const MAX_ENTRIES = 10_000;
const MAX_ENTRY_BYTES = 64 * 1024 * 1024;
const MAX_TOTAL_BYTES = 600 * 1024 * 1024;
const RATIO_CHECK_FROM = 10 * 1024 * 1024;
const MAX_RATIO = 200;

const unescapeName = (name: string): string => {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
};

export interface Archive {
  has(name: string): boolean;
  size(name: string): number;
  /** Unpacks one entry. The checksum is verified, so a damaged file is noticed. */
  read(name: string, maxBytes: number): Promise<Buffer>;
  close(): void;
}

/**
 * Opens a ZIP and checks every declared size before anything is unpacked. yauzl rejects names that are
 * absolute or contain `..`, and stops a stream that yields more than the declared size. Nothing is ever
 * written to disk under a name from the archive.
 */
export const openArchive = async (path: string): Promise<Archive> => {
  const zip = await openPromise(path, {
    lazyEntries: true,
    autoClose: false,
    decodeStrings: true,
    validateEntrySizes: true,
    strictFileNames: false,
  });
  const entries = new Map<string, Entry>();
  try {
    if (zip.entryCount > MAX_ENTRIES) throw new ApiError('file_too_large');
    let total = 0;
    for await (const entry of zip.eachEntry()) {
      if (entry.fileName.endsWith('/')) continue;
      const { uncompressedSize: size, compressedSize } = entry;
      total += size;
      const bomb = size > RATIO_CHECK_FROM && size > compressedSize * MAX_RATIO;
      if (bomb || size > MAX_ENTRY_BYTES || total > MAX_TOTAL_BYTES) throw new ApiError('file_too_large');
      if (!entries.has(entry.fileName)) entries.set(entry.fileName, entry);
    }
  } catch (error) {
    zip.close();
    throw error;
  }
  // Links are unescaped before they are looked up, but some tools store the escaped name.
  for (const [name, entry] of [...entries]) {
    const plain = unescapeName(name);
    if (!entries.has(plain)) entries.set(plain, entry);
  }

  return {
    has: (name) => entries.has(name),
    size: (name) => entries.get(name)?.uncompressedSize ?? 0,
    async read(name, maxBytes) {
      const entry = entries.get(name);
      if (!entry) throw new ApiError('epub_invalid');
      if (entry.isEncrypted()) throw new ApiError('epub_drm');
      if (entry.uncompressedSize > maxBytes) throw new ApiError('file_too_large');
      const chunks: Buffer[] = [];
      for await (const chunk of await zip.openReadStreamPromise(entry)) chunks.push(chunk as Buffer);
      const data = Buffer.concat(chunks);
      if (crc32(data) !== entry.crc32) throw new ApiError('epub_invalid');
      return data;
    },
    close: () => zip.close(),
  };
};

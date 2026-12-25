import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';

const SAMPLE = 1024;

/**
 * KOReader's partial MD5: samples of 1 KiB at 0, 1 KiB, 4 KiB, 16 KiB and so on up to 1 GiB, until the file
 * ends. Its first offset comes from a shift that wraps to 0.
 */
export const kosyncDocument = async (path: string): Promise<string> => {
  const hash = createHash('md5');
  const file = await open(path, 'r');
  try {
    const sample = Buffer.alloc(SAMPLE);
    for (let i = -1; i <= 10; i++) {
      const offset = i < 0 ? 0 : SAMPLE * 4 ** i;
      const { bytesRead } = await file.read(sample, 0, SAMPLE, offset);
      if (bytesRead === 0) break;
      hash.update(sample.subarray(0, bytesRead));
    }
  } finally {
    await file.close();
  }
  return hash.digest('hex');
};

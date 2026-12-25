import { open, rm } from 'node:fs/promises';
import { ApiError } from '@epigraph/shared';

/** The largest request that Cloudflare passes on. */
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

/** Streams a request body into a new file, so that a large book never lies in memory as a whole. */
export const receiveUpload = async (
  request: Request,
  tempPath: string,
  maxBytes = MAX_UPLOAD_BYTES,
): Promise<void> => {
  if (Number(request.headers.get('content-length')) > maxBytes) throw new ApiError('file_too_large');
  if (!request.body) throw new ApiError('bad_request');
  const file = await open(tempPath, 'wx');
  try {
    let size = 0;
    for await (const chunk of request.body) {
      size += chunk.length;
      if (size > maxBytes) throw new ApiError('file_too_large');
      await file.writeFile(chunk);
    }
    await file.sync();
  } catch (error) {
    await rm(tempPath, { force: true });
    throw error;
  } finally {
    await file.close();
  }
};

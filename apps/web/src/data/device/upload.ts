import { ApiError, api, type BookDraft } from '@epigraph/shared';
import { holdUpdates } from '../../pwa/busy';
import { readAnswer, request } from '../api';

/** Cloudflare refuses more than 100 MB, and a refused upload ends without a readable answer. */
const MAX_BYTES = 95_000_000;

/** Sends an EPUB. `fetch` cannot report progress, so this uses the older interface. */
export const uploadBook = async (
  file: File,
  onProgress: (share: number) => void,
  signal?: AbortSignal,
): Promise<BookDraft> => {
  if (file.size > MAX_BYTES) throw new ApiError('file_too_large');
  // An ended login is found out before the whole file has been sent.
  await request(api.session, { signal });
  signal?.throwIfAborted();
  const release = holdUpdates();
  try {
    return await new Promise((resolve, reject) => {
      const http = new XMLHttpRequest();
      http.open(api.uploadBook.method, api.uploadBook.path);
      http.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
      http.setRequestHeader('content-type', 'application/epub+zip');
      http.setRequestHeader('x-file-name', encodeURIComponent(file.name));
      http.upload.onprogress = ({ loaded, total }) => {
        if (total > 0) onProgress(loaded / total);
      };
      http.onload = () => {
        try {
          resolve(
            readAnswer(api.uploadBook, {
              status: http.status,
              contentType: http.getResponseHeader('content-type'),
              text: http.responseText,
            }),
          );
        } catch (error) {
          reject(error);
        }
      };
      http.onerror = () => reject(new ApiError('offline'));
      http.onabort = () => reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
      signal?.addEventListener('abort', () => http.abort(), { once: true });
      http.send(file);
    });
  } finally {
    release();
  }
};

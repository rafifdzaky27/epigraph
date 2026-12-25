import { readFile } from 'node:fs/promises';
import { ApiError, api } from '@epigraph/shared';
import { visibleFile } from '../db/visible';
import { type App, route } from '../http/route';
import type { Services } from '../services';

/** Serves the files of visible pictures. A file never changes, so the browser may keep it for good. */
export const fileRoutes = (app: App, services: Services): void => {
  route(app, api.imageFile, async ({ ownerId, params }) => {
    const file = visibleFile(services.db, ownerId, params.id);
    // Books are stored in the same place and are never served.
    if (!file?.mime.startsWith('image/')) throw new ApiError('not_found');
    const data = await readFile(services.files.path(file.sha256));
    return new Response(new Uint8Array(data), {
      headers: {
        'content-type': file.mime,
        'content-length': String(data.length),
        'cache-control': 'private, max-age=31536000, immutable',
        'content-security-policy': "default-src 'none'; sandbox",
        'x-content-type-options': 'nosniff',
      },
    });
  });
};

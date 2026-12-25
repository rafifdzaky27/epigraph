import { api, type BookDraft, type ConfirmBook, type Id } from '@epigraph/shared';
import { notImplemented } from '../http/not-implemented';
import { type App, route } from '../http/route';
import type { Services } from '../services';

/**
 * Reads the file, stores it and creates a draft with hidden titles. The cover is stored at once, because the
 * chapter check shows it. Other pictures wait for the `book_images` job. Throws book_exists with the book id.
 */
export const importBook = (
  _services: Services,
  _ownerId: Id,
  _upload: { tempPath: string; fileName: string },
): Promise<BookDraft> => notImplemented('books importBook');

export const getDraft = (_services: Services, _ownerId: Id, _bookId: Id): BookDraft =>
  notImplemented('books getDraft');

/** Applies the corrections, sets the series, activates the book and ticks the chapters. */
export const confirmBook = (_services: Services, _ownerId: Id, _bookId: Id, _input: ConfirmBook): void =>
  notImplemented('books confirmBook');

export const discardDraft = (_services: Services, _ownerId: Id, _bookId: Id): void =>
  notImplemented('books discardDraft');

export const listSeries = (
  _services: Services,
  _ownerId: Id,
): { id: Id; name: string; nextNumber: number }[] => notImplemented('books listSeries');

export const revealTitle = (
  _services: Services,
  _ownerId: Id,
  _chapterId: Id,
): { chapterId: Id; title: string | null; partTitle: string | null } => notImplemented('books revealTitle');

export const bookRoutes = (app: App, services: Services): void => {
  route(app, api.uploadBook, () => notImplemented('books upload'));
  route(app, api.bookDraft, ({ ownerId, params }) => getDraft(services, ownerId, params.id));
  route(app, api.confirmBook, ({ ownerId, params, body }) => {
    confirmBook(services, ownerId, params.id, body);
    return { bookId: params.id };
  });
  route(app, api.discardDraft, ({ ownerId, params }) => {
    discardDraft(services, ownerId, params.id);
    return { ok: true as const };
  });
  route(app, api.listSeries, ({ ownerId }) => ({ series: listSeries(services, ownerId) }));
  route(app, api.revealTitle, ({ ownerId, params }) => revealTitle(services, ownerId, params.id));
};

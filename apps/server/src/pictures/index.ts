import {
  api,
  type Id,
  type Image,
  type Palette,
  type PictureCandidate,
  type PictureQuota,
  type PictureRequest,
  type PictureTarget,
} from '@epigraph/shared';
import { notImplemented } from '../http/not-implemented';
import { type App, route } from '../http/route';
import type { JobHandler } from '../jobs/index';
import type { Services } from '../services';

export interface NewImage {
  bookId: Id;
  origin: Image['origin'];
  data: Uint8Array;
  alwaysVisible: boolean;
  doubtful: boolean;
  chapterId: Id | null;
  /** Becomes the dependencies. Must not be empty unless `alwaysVisible` is true. */
  deps: Id[];
  description: string | null;
  artist: string | null;
  sourceName: string | null;
  sourceUrl: string | null;
}

/** Makes the four variants and the palette, stores the files and adds the image row. Returns its id. */
export const storeImage = (_services: Services, _ownerId: Id, _image: NewImage): Promise<Id> =>
  notImplemented('pictures storeImage');

/** Colours and the tiny blurred data URL for the page background. */
export const describePicture = (_data: Uint8Array): Promise<{ palette: Palette; backdrop: string }> =>
  notImplemented('pictures describePicture');

export const pictureQuota = (_services: Services, _ownerId: Id): PictureQuota =>
  notImplemented('pictures pictureQuota');

export const startSearch = (
  _services: Services,
  _ownerId: Id,
  _input: { target: PictureTarget; fresh: boolean },
): PictureRequest => notImplemented('pictures startSearch');

export const startGeneration = (
  _services: Services,
  _ownerId: Id,
  _input: { target: PictureTarget; anotherAngleOf: Id | null },
): PictureRequest => notImplemented('pictures startGeneration');

export const getRequest = (_services: Services, _ownerId: Id, _requestId: Id): PictureRequest =>
  notImplemented('pictures getRequest');

export const latestRequest = (
  _services: Services,
  _ownerId: Id,
  _input: { target: PictureTarget; kind: PictureRequest['kind'] },
): PictureRequest | null => notImplemented('pictures latestRequest');

export const revealCandidate = (_services: Services, _ownerId: Id, _candidateId: Id): PictureCandidate =>
  notImplemented('pictures revealCandidate');

export const chooseCandidate = (
  _services: Services,
  _ownerId: Id,
  _candidateId: Id,
  _as: 'hero' | 'gallery',
): Promise<Image> => notImplemented('pictures chooseCandidate');

/** Downloads a picture the reader named. Refuses private addresses and anything that is not an image. */
export const pasteLink = (
  _services: Services,
  _ownerId: Id,
  _input: { target: PictureTarget; url: string; artist: string | null },
): Promise<Image> => notImplemented('pictures pasteLink');

/** Handles `picture_search`: search, download, check with the AI, store candidates. */
export const runSearchJob: JobHandler = async () => notImplemented('pictures search');
/** Handles `picture_generate`: visual facts, up to two safe references, four pictures. */
export const runGenerateJob: JobHandler = async () => notImplemented('pictures generate');
/** Handles `recap_pictures`: fills the picture wishes of one recap with stored, book or safe fan art. */
export const runRecapPicturesJob: JobHandler = async () => notImplemented('pictures recap');
/** Handles `book_images`: stores the pictures of an imported EPUB. */
export const runBookImagesJob: JobHandler = async () => notImplemented('pictures book');

export const pictureRoutes = (app: App, services: Services): void => {
  route(app, api.searchPictures, ({ ownerId, body }) => startSearch(services, ownerId, body));
  route(app, api.generatePictures, ({ ownerId, body }) => startGeneration(services, ownerId, body));
  route(app, api.pictureRequest, ({ ownerId, params }) => getRequest(services, ownerId, params.id));
  route(app, api.latestPictureRequest, ({ ownerId, body }) => ({
    request: latestRequest(services, ownerId, body),
  }));
  route(app, api.revealCandidate, ({ ownerId, params }) => revealCandidate(services, ownerId, params.id));
  route(app, api.chooseCandidate, async ({ ownerId, params, body }) => ({
    image: await chooseCandidate(services, ownerId, params.id, body.as),
  }));
  route(app, api.pasteLink, async ({ ownerId, body }) => ({
    image: await pasteLink(services, ownerId, body),
  }));
  route(app, api.imageFile, () => notImplemented('pictures file'));
};

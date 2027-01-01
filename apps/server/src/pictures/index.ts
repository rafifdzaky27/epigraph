import { api } from '@epigraph/shared';
import { type App, route } from '../http/route';
import type { Services } from '../services';
import {
  chooseCandidate,
  getRequest,
  latestRequest,
  pasteLink,
  revealCandidate,
  startGeneration,
  startSearch,
} from './requests';

export { runGenerateJob } from './generate';
export { runBookImagesJob, runRecapPicturesJob, runSearchJob } from './jobs';
export { painterOf } from './painter';
export { describePicture } from './prepare';
export { pictureQuota } from './quota';
export {
  chooseCandidate,
  getRequest,
  latestRequest,
  pasteLink,
  revealCandidate,
  startGeneration,
  startSearch,
} from './requests';
export { resumePictureWork } from './resume';
export { planSpines, runSpineJob } from './spine';
export { type NewImage, storeImage } from './store';

/** The files behind `/img` are served by the files module. */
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
};

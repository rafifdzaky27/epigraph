import { imageUrl } from '@epigraph/shared';
import { deviceHooks } from './device/hooks';
import { fixtureHooks, fixtureImageSource } from './fixture/index';
import type { DataHooks, ImageSource } from './types';

/**
 * The only door between screens and data. `VITE_DATA=fixture` answers every hook from the invented novel, for
 * work on screens without a server and for tests. Without it the data comes from this device, which stays in
 * step with the server.
 */
const isFixture = import.meta.env.VITE_DATA === 'fixture';
const hooks: DataHooks = isFixture ? fixtureHooks : deviceHooks;

export const imageSource: ImageSource = isFixture ? fixtureImageSource : imageUrl;

export const {
  useSession,
  useLibrary,
  useBook,
  useChapters,
  useRecap,
  usePreviously,
  useStorySoFar,
  useLeftBehind,
  useStory,
  useCards,
  useUpdatedCards,
  useCard,
  useCardScenes,
  useCardPictures,
  useRelationships,
  useMysteries,
  useMystery,
  useNotes,
  useAsk,
  useSuggestion,
  useImage,
  useBookImages,
  useSettings,
  useStatus,
  useJobs,
  useOps,
  useRefusedTexts,
  useConnection,
  usePicturePicker,
  useBookImport,
  useRevealTitle,
  useCreateKosyncKey,
} = hooks;

export { request } from './api';
export type * from './types';

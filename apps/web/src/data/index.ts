import { imageUrl } from '@epigraph/shared';
import { fixtureHooks, fixtureImageSource } from './fixture/index';
import type { DataHooks, ImageSource } from './types';

/**
 * The only door between screens and data. Until the Dexie version exists, every hook answers from the
 * fixture novel. That version replaces `hooks` and `imageSource` here, and no screen has to change.
 */
const hooks: DataHooks = fixtureHooks;
const isFixture = hooks === fixtureHooks;

export const imageSource: ImageSource = isFixture ? fixtureImageSource : imageUrl;

export const {
  useSession,
  useLibrary,
  useBook,
  useChapters,
  useRecap,
  usePreviously,
  useCards,
  useUpdatedCards,
  useCard,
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
  useConnection,
  usePicturePicker,
  useBookImport,
  useRevealTitle,
  useCreateKosyncKey,
} = hooks;

export { request } from './api';
export type * from './types';

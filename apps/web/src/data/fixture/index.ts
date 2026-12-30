import {
  ApiError,
  type BookText,
  GENERATED_PER_REQUEST,
  type Id,
  type Image,
  newId,
  now,
  type PictureCandidate,
  type PictureRequest,
  type PictureTarget,
  TEXT_VERSION,
} from '@epigraph/shared';
import {
  chapters,
  fixtureFileUrl,
  fixtureIds,
  PART_TITLES,
  tinyNovelStatus,
} from '@epigraph/shared/fixtures/tiny-novel';
import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import {
  selectAsk,
  selectBookmarks,
  selectCard,
  selectCardPictures,
  selectCardScenes,
  selectCards,
  selectChapters,
  selectImage,
  selectLeftBehind,
  selectLibrary,
  selectMysteries,
  selectMystery,
  selectNotes,
  selectPreviously,
  selectRecap,
  selectRelationships,
  selectStory,
  selectStorySoFar,
  selectSuggestion,
  selectUpdatedCards,
} from '../select';
import type { BookPictureSource, DataHooks, DeviceRows, ImageSource, PicturePicker } from '../types';
import { createFixtureStore } from './store';

export { createFixtureStore, rowsFrom } from './store';

/** One store per page. Tests replace its content with `fixtureStore.reset(rowsFrom(tinyNovelRows(…)))`. */
export const fixtureStore = createFixtureStore();

const useRows = <T>(select: (rows: DeviceRows) => T, deps: readonly unknown[]): T => {
  const rows = useSyncExternalStore(fixtureStore.subscribe, fixtureStore.rows);
  // biome-ignore lint/correctness/useExhaustiveDependencies: callers list what their selector uses.
  return useMemo(() => select(rows), [rows, ...deps]);
};

const status = tinyNovelStatus();

const candidate = (
  origin: PictureCandidate['origin'],
  blurOnly: boolean,
  image: Image,
): PictureCandidate => ({
  id: newId(),
  origin,
  blurOnly,
  files: blurOnly ? { ...image.files, thumb: null, screen: null, original: null } : image.files,
  description: blurOnly ? null : 'A figure at the water',
  artist: origin === 'ai' ? null : 'Example Artist',
  sourceName: origin === 'ai' ? null : 'example.com',
  sourceUrl: origin === 'ai' ? null : 'https://example.com/art',
  width: image.width,
  height: image.height,
  closeToReference: false,
  imageId: null,
});

const usePicturePicker = (target: PictureTarget): PicturePicker => {
  const cover = useRows((rows) => rows.image.get(fixtureIds.image('cover')) as Image, []);
  const [search, setSearch] = useState<PictureRequest | null>(null);
  const [generation, setGeneration] = useState<PictureRequest | null>(null);
  const make = (kind: PictureRequest['kind'], candidates: PictureCandidate[]): PictureRequest => ({
    id: newId(),
    bookId: fixtureIds.book,
    kind,
    target,
    state: 'done',
    error: null,
    resumesAt: null,
    jobId: null,
    candidates,
    references: [],
    insteadOf: null,
    createdAt: now(),
  });
  return {
    search,
    generation,
    startSearch: async () =>
      setSearch(
        make(
          'search',
          [false, true, true, true].map((blur) => candidate('fanart', blur, cover)),
        ),
      ),
    generate: async () =>
      setGeneration(
        make(
          'generate',
          Array.from({ length: GENERATED_PER_REQUEST }, () => candidate('ai', false, cover)),
        ),
      ),
    reveal: async (candidateId) =>
      setSearch(
        (request) =>
          request && {
            ...request,
            candidates: request.candidates.map((item) =>
              item.id === candidateId ? { ...item, blurOnly: false, files: cover.files } : item,
            ),
          },
      ),
    choose: async () => cover,
    pasteLink: async () => cover,
  };
};

const connection = {
  state: 'online',
  syncing: false,
  lastSyncAt: null,
  storage: 'device',
  retry: () => undefined,
  signIn: () => undefined,
} as const;

const bookText: BookText = {
  bookId: fixtureIds.book,
  version: TEXT_VERSION,
  chapters: chapters.map(({ ord, title, part, paragraphs }, index) => ({
    chapterId: fixtureIds.chapter(ord),
    title,
    subtitles: [],
    part:
      part !== null && part !== (chapters[index - 1]?.part ?? null)
        ? { number: part, title: PART_TITLES[part] ?? null }
        : null,
    pieces: paragraphs.map((text) => ({ type: 'text', text })),
  })),
};
const bookTextView = { text: bookText, error: null, retry: () => undefined };

const refusedTexts: ReturnType<DataHooks['useRefusedTexts']> = { texts: [], forget: async () => undefined };
const cancel = async (id: Id) => fixtureStore.cancelQuestion(id);
const retry = async (id: Id) => fixtureStore.retryQuestion(id);

export const fixtureHooks: DataHooks = {
  useSession: () => ({
    user: { id: fixtureIds.user, name: 'Reader', email: 'reader@localhost' },
    authMode: 'dev',
    features: { ask: true, upload: true, generatePictures: true },
    version: 'fixture',
    release: '0.3.0',
    aiLogic: 1,
  }),
  useLibrary: () => useRows(selectLibrary, []),
  useBook: (bookId) => useRows((rows) => rows.book.get(bookId) ?? null, [bookId]),
  useChapters: (bookId) => useRows((rows) => selectChapters(rows, bookId), [bookId]),
  useRecap: (chapterId) => useRows((rows) => selectRecap(rows, chapterId), [chapterId]),
  useLeftBehind: (bookId) => useRows((rows) => selectLeftBehind(rows, bookId), [bookId]),
  useStory: (bookId, search) => useRows((rows) => selectStory(rows, bookId, search), [bookId, search]),
  useStorySoFar: (bookId) => useRows((rows) => selectStorySoFar(rows, bookId), [bookId]),
  usePreviously: (bookId) => useRows((rows) => selectPreviously(rows, bookId), [bookId]),
  useCards: (bookId, filter) =>
    useRows((rows) => selectCards(rows, bookId, filter), [bookId, filter?.kind, filter?.search]),
  useUpdatedCards: (bookId, limit) =>
    useRows((rows) => selectUpdatedCards(rows, bookId, limit), [bookId, limit]),
  useCard: (cardId) => useRows((rows) => selectCard(rows, cardId), [cardId]),
  useCardScenes: (cardId) => useRows((rows) => selectCardScenes(rows, cardId), [cardId]),
  useCardPictures: (cardId) => useRows((rows) => selectCardPictures(rows, cardId), [cardId]),
  useRelationships: (bookId) => useRows((rows) => selectRelationships(rows, bookId), [bookId]),
  useMysteries: (bookId, filter) =>
    useRows((rows) => selectMysteries(rows, bookId, filter), [bookId, filter?.view]),
  useMystery: (mysteryId) => useRows((rows) => selectMystery(rows, mysteryId), [mysteryId]),
  useNotes: (bookId, filter) =>
    useRows((rows) => selectNotes(rows, bookId, filter), [bookId, filter?.targetId, filter?.search]),
  useAsk: (bookId) => {
    const view = useRows((rows) => selectAsk(rows, bookId), [bookId]);
    const ask = useCallback(async (text: string) => fixtureStore.ask(bookId, text), [bookId]);
    return useMemo(() => ({ ...view, ask, cancel, retry }), [view, ask]);
  },
  useBookText: () => bookTextView,
  usePlace: (bookId) => useRows((rows) => rows.place.get(bookId) ?? null, [bookId]),
  useBookmarks: (bookId) => useRows((rows) => selectBookmarks(rows, bookId), [bookId]),
  useSuggestion: (bookId) => useRows((rows) => selectSuggestion(rows, bookId), [bookId]),
  useImage: (imageId) => useRows((rows) => selectImage(rows, imageId), [imageId]),
  useBookImages: (bookId) =>
    useRows((rows) => [...rows.image.values()].filter((image) => image.bookId === bookId), [bookId]),
  useSettings: () => useRows((rows) => [...rows.settings.values()][0], []),
  useStatus: () => status,
  useJobs: () => ({ jobs: status.jobs, retry: async () => undefined }),
  useRefusedTexts: () => refusedTexts,
  useOps: () => ({ dispatch: fixtureStore.dispatch, pending: 0 }),
  useConnection: () => connection,
  usePicturePicker,
  useBookImport: () => {
    const unavailable = async (): Promise<never> => {
      throw new ApiError('offline', 'Adding books needs the server.');
    };
    return {
      upload: unavailable,
      loadDraft: unavailable,
      discard: unavailable,
      remove: unavailable,
      confirm: unavailable,
      usage: unavailable,
      series: async () => [{ id: fixtureIds.series, name: 'Harrow Quay', nextNumber: 2, books: [] }],
      findSeries: async () => null,
      changeSeries: unavailable,
    };
  },
  useRevealTitle: () => async (_chapterId: Id) => undefined,
  useCreateKosyncKey: () => async () => ({
    serverUrl: 'http://localhost:8080/kosync',
    username: 'reader',
    password: 'example-only',
  }),
};

export const fixtureImageSource: ImageSource = (image, variant) =>
  fixtureFileUrl(image.files[variant] ?? image.files.blur) ?? '';

export const fixtureBookPictureSource: BookPictureSource = () => '';

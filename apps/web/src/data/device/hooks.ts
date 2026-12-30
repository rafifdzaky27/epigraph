import {
  ApiError,
  api,
  type BookText,
  buildUrl,
  type ErrorCode,
  type Id,
  type PainterAccount,
  type PictureRequest,
  type PictureTarget,
  type ServerStatus,
} from '@epigraph/shared';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useParams } from 'react-router';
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
import type {
  BookImport,
  BookTextView,
  DataHooks,
  DeviceRows,
  Loadable,
  PicturePicker,
  RefusedText,
} from '../types';
import { device, start } from './instance';
import { uploadBook } from './upload';
import type { Readable } from './value';

/** A limit ends on its own, also when no news from the server says so. */
const useCurrentStatus = (status: ServerStatus | undefined): ServerStatus | undefined => {
  const [time, setTime] = useState(Date.now);
  const ends = useMemo(
    () =>
      [status?.ai, status?.pictures.painter]
        .flatMap((account) => [
          account?.resetsAt,
          ...(account?.windows ?? []).map(({ resetsAt }) => resetsAt),
        ])
        .flatMap((at) => (at ? [Date.parse(at)] : []))
        .sort((a, b) => a - b),
    [status],
  );
  const next = ends.find((at) => at > time);
  useEffect(() => {
    if (next === undefined) return;
    const timer = setTimeout(() => setTime(Date.now()), Math.max(0, next - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [next]);
  return useMemo(() => {
    const isOver = (at: string | null) => at !== null && Date.parse(at) <= time;
    if (!status || !ends.some((at) => at <= time)) return status;
    const current = <T extends PainterAccount>(account: T): T => ({
      ...account,
      ...(account.state === 'usage_limit' &&
        isOver(account.resetsAt) && { state: 'ok' as const, resetsAt: null }),
      windows: account.windows.filter(({ resetsAt }) => !isOver(resetsAt)),
    });
    const { ai, pictures } = status;
    const painter = pictures.painter && current(pictures.painter);
    return { ...status, ai: current(ai), pictures: { ...pictures, ...(painter && { painter }) } };
  }, [status, ends, time]);
};

/** Unfinished picture requests are asked for this often, in case the event stream missed something. */
const PICTURE_POLL_MS = 10_000;

const useValue = <T>(value: Readable<T>): T => {
  useEffect(() => {
    start();
  }, []);
  return useSyncExternalStore(value.subscribe, value.get);
};

/** Rows of one book. Null gives the library only. */
const useRows = <T>(
  bookId: Id | null,
  select: (rows: DeviceRows) => T,
  deps: readonly unknown[],
): Loadable<T> => {
  const view = useValue(device.view(bookId));
  // biome-ignore lint/correctness/useExhaustiveDependencies: callers list what their selector uses.
  return useMemo(() => (view?.ready ? select(view.rows) : undefined), [view, ...deps]);
};

/** For hooks that name a row and not its book. Every such screen has the book in its address. */
const useOpenRows = <T>(select: (rows: DeviceRows) => T, deps: readonly unknown[]): Loadable<T> =>
  useRows(useParams().bookId ?? null, select, deps);

const usePicturePicker = (target: PictureTarget): PicturePicker => {
  const [search, setSearch] = useState<Loadable<PictureRequest | null>>(undefined);
  const [generation, setGeneration] = useState<Loadable<PictureRequest | null>>(undefined);
  const key = JSON.stringify(target);
  const store = useCallback(
    (request: PictureRequest) => (request.kind === 'search' ? setSearch : setGeneration)(request),
    [],
  );

  useEffect(() => {
    let isCurrent = true;
    setSearch(undefined);
    setGeneration(undefined);
    const load = async (kind: PictureRequest['kind'], set: (request: PictureRequest | null) => void) => {
      const body = { target: JSON.parse(key) as PictureTarget, kind };
      const found = await device
        .request(api.latestPictureRequest, { body })
        .then((answer) => answer.request)
        .catch(() => null);
      // A search that was started in the meantime is newer.
      if (isCurrent) set(found);
    };
    void load('search', (found) => setSearch((now) => now ?? found));
    void load('generate', (found) => setGeneration((now) => now ?? found));
    return () => {
      isCurrent = false;
    };
  }, [key]);

  const open = [search, generation].filter(
    (request) => request?.state === 'queued' || request?.state === 'running',
  );
  const openIds = open.map((request) => request?.id).join(' ');
  useEffect(() => {
    if (!openIds) return;
    const ids = openIds.split(' ');
    const refresh = (id: Id) => {
      if (!ids.includes(id)) return;
      // Without a connection the next try is a few seconds away.
      device.request(api.pictureRequest, { params: { id } }).then(store, () => undefined);
    };
    const stop = start().subscribe(refresh);
    const timer = setInterval(() => ids.forEach(refresh), PICTURE_POLL_MS);
    return () => {
      stop();
      clearInterval(timer);
    };
  }, [openIds, store]);

  return {
    search,
    generation,
    startSearch: async (options) =>
      store(await device.request(api.searchPictures, { body: { target, fresh: options?.fresh ?? false } })),
    generate: async (options) => {
      const anotherAngleOf = options?.anotherAngle ? (generation?.id ?? null) : null;
      const { instead } = options ?? {};
      const body = { target, anotherAngleOf, ...(instead && { instead }) };
      store(await device.request(api.generatePictures, { body }));
    },
    reveal: async (candidateId) => {
      const candidate = await device.request(api.revealCandidate, { params: { id: candidateId } });
      const replace = (request: Loadable<PictureRequest | null>) =>
        request && {
          ...request,
          candidates: request.candidates.map((item) => (item.id === candidateId ? candidate : item)),
        };
      setSearch(replace);
      setGeneration(replace);
    },
    choose: async (candidateId, as) => {
      const input = { params: { id: candidateId }, body: { as } };
      const { image } = await device.request(api.chooseCandidate, input);
      await device.sync();
      return image;
    },
    pasteLink: async (url, artist) => {
      const { image } = await device.request(api.pasteLink, { body: { target, url, artist } });
      await device.sync();
      return image;
    },
  };
};

/** The last text stays in memory, so that opening the same book again does not read it anew. */
let lastText: BookText | undefined;

const useBookText = (bookId: Id): BookTextView => {
  const { state } = useValue(device.link);
  const isOnline = state === 'online';
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<BookText | undefined>(lastText);
  const [error, setError] = useState<ErrorCode | null>(null);
  const text = loaded?.bookId === bookId ? loaded : undefined;
  const isMissing = !text;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a connection or a tap starts another attempt.
  useEffect(() => {
    if (!isMissing) return;
    let isCurrent = true;
    setError(null);
    device.bookText(bookId).then(
      (found) => {
        lastText = found;
        if (isCurrent) setLoaded(found);
      },
      (reason) => {
        if (isCurrent) setError(reason instanceof ApiError ? reason.code : 'internal');
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [bookId, isMissing, isOnline, attempt]);
  return useMemo(() => ({ text, error, retry: () => setAttempt((now) => now + 1) }), [text, error]);
};

const bookImport: BookImport = {
  upload: uploadBook,
  loadDraft: (id, readOrds) =>
    device.request(api.bookDraft, {
      params: { id },
      query: readOrds?.length ? { read: readOrds.join(',') } : {},
    }),
  discard: async (id) => {
    await device.request(api.discardDraft, { params: { id } });
  },
  remove: async (id) => {
    await device.request(api.removeBook, { params: { id } });
    await device.sync();
  },
  confirm: async (id, input) => {
    await device.request(api.confirmBook, { params: { id }, body: input });
    await device.sync();
  },
  usage: (id) => device.request(api.bookUsage, { params: { id } }),
  series: async () => (await device.request(api.listSeries)).series,
  findSeries: async (id) => (await device.request(api.findSeries, { params: { id } })).series,
  changeSeries: async (id, series) => {
    await device.request(api.changeSeries, { params: { id }, body: { series } });
    await device.sync();
  },
};
const retryJob = async (id: Id) => {
  await device.request(api.retryJob, { params: { id } });
  await device.sync();
};
const revealTitle = async (id: Id) => {
  await device.request(api.revealTitle, { params: { id } });
  await device.sync();
};
const createKosyncKey = async () => {
  const key = await device.request(api.createKosyncKey);
  await device.refreshStatus();
  return key;
};
const dispatch: ReturnType<DataHooks['useOps']>['dispatch'] = (op) => void device.dispatch(op);
const NO_TEXTS: RefusedText[] = [];
const retry = () => void device.sync();
const signIn = () => {
  const next = location.pathname + location.search;
  location.assign(buildUrl(api.renewSession, { query: { next: next.length > 500 ? '/' : next } }));
};

/** The hooks on the data of this device. */
export const deviceHooks: DataHooks = {
  useSession: () => useValue(device.session),
  useLibrary: () => useRows(null, selectLibrary, []),
  useBook: (bookId) => useRows(null, (rows) => rows.book.get(bookId) ?? null, [bookId]),
  useChapters: (bookId) => useRows(bookId, (rows) => selectChapters(rows, bookId), [bookId]),
  useRecap: (chapterId) => useOpenRows((rows) => selectRecap(rows, chapterId), [chapterId]),
  useLeftBehind: (bookId) => useRows(bookId, (rows) => selectLeftBehind(rows, bookId), [bookId]),
  useStory: (bookId, search) =>
    useRows(bookId, (rows) => selectStory(rows, bookId, search), [bookId, search]),
  useStorySoFar: (bookId) => useRows(bookId, (rows) => selectStorySoFar(rows, bookId), [bookId]),
  usePreviously: (bookId) => useRows(bookId, (rows) => selectPreviously(rows, bookId), [bookId]),
  useCards: (bookId, filter) =>
    useRows(bookId, (rows) => selectCards(rows, bookId, filter), [bookId, filter?.kind, filter?.search]),
  useUpdatedCards: (bookId, limit) =>
    useRows(bookId, (rows) => selectUpdatedCards(rows, bookId, limit), [bookId, limit]),
  useCard: (cardId) => useOpenRows((rows) => selectCard(rows, cardId), [cardId]),
  useCardScenes: (cardId) => useOpenRows((rows) => selectCardScenes(rows, cardId), [cardId]),
  useCardPictures: (cardId) => useOpenRows((rows) => selectCardPictures(rows, cardId), [cardId]),
  useRelationships: (bookId) => useRows(bookId, (rows) => selectRelationships(rows, bookId), [bookId]),
  useMysteries: (bookId, filter) =>
    useRows(bookId, (rows) => selectMysteries(rows, bookId, filter), [bookId, filter?.view]),
  useMystery: (mysteryId) => useOpenRows((rows) => selectMystery(rows, mysteryId), [mysteryId]),
  useNotes: (bookId, filter) =>
    useRows(bookId, (rows) => selectNotes(rows, bookId, filter), [bookId, filter?.targetId, filter?.search]),
  useAsk: (bookId) => {
    const view = useRows(bookId, (rows) => selectAsk(rows, bookId), [bookId]);
    return useMemo(
      () =>
        view && {
          ...view,
          ask: (text: string) => device.ask(bookId, text),
          cancel: device.cancelQuestion,
          retry: device.retryQuestion,
        },
      [view, bookId],
    );
  },
  useBookText,
  usePlace: (bookId) => useRows(bookId, (rows) => rows.place.get(bookId) ?? null, [bookId]),
  useBookmarks: (bookId) => useRows(bookId, (rows) => selectBookmarks(rows, bookId), [bookId]),
  useSuggestion: (bookId) => useRows(bookId, (rows) => selectSuggestion(rows, bookId), [bookId]),
  useImage: (imageId) => {
    const image = useOpenRows((rows) => selectImage(rows, imageId), [imageId]);
    return imageId ? image : null;
  },
  useBookImages: (bookId) =>
    useRows(bookId, (rows) => [...rows.image.values()].filter((image) => image.bookId === bookId), [bookId]),
  useSettings: () => useRows(null, (rows) => [...rows.settings.values()][0], []),
  useStatus: () => useCurrentStatus(useValue(device.info)?.status),
  useJobs: () => {
    const jobs = useValue(device.info)?.status?.jobs;
    return useMemo(() => jobs && { jobs, retry: retryJob }, [jobs]);
  },
  useOps: () => {
    const pending = useValue(device.info)?.pending ?? 0;
    return useMemo(() => ({ dispatch, pending }), [pending]);
  },
  useRefusedTexts: () => {
    const texts = useValue(device.info)?.refused ?? NO_TEXTS;
    return useMemo(() => ({ texts, forget: device.forgetRefused }), [texts]);
  },
  useConnection: () => {
    const link = useValue(device.link);
    const lastSyncAt = useValue(device.info)?.lastSyncAt ?? null;
    return useMemo(() => ({ ...link, lastSyncAt, retry, signIn }), [link, lastSyncAt]);
  },
  usePicturePicker,
  useBookImport: () => bookImport,
  useRevealTitle: () => revealTitle,
  useCreateKosyncKey: () => createKosyncKey,
};

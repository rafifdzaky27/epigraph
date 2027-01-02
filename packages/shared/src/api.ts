import { z } from 'zod';
import {
  BookPicture,
  Chapter,
  Image,
  ImageFiles,
  PictureComplaint,
  PictureTarget,
  Question,
  Series,
} from './entities';
import { AiMode, ChapterKind, ImageOrigin, type ImageVariant } from './enums';
import { ErrorCode } from './errors';
import { Id, SeriesPlace, Timestamp } from './ids';
import { OpsRequest, OpsResponse } from './ops';
import { PushSubscriptionInput } from './push';
import { BookText } from './reader';
import { Job, ServerStatus } from './status';
import { SyncQuery, SyncResponse } from './sync';

/**
 * Every HTTP route of the server. The server registers handlers with `route(app, api.x, handler)` and the
 * web app calls them with `request(api.x, { params, query, body })`. Both sides validate with these schemas.
 *
 * `/kosync/*` follows the KOReader protocol and is described in the kosync module instead.
 */

export interface RouteDef {
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  params?: z.ZodType;
  query?: z.ZodType;
  /** JSON body. */
  body?: z.ZodType;
  /** `json` unless stated. The other kinds are not validated. */
  kind?: 'json' | 'binary' | 'events' | 'redirect';
  /** 200 unless stated. 202 means that a job does the work and the answer names it in `jobId`. */
  status?: 200 | 202;
  /** `raw` when the request body is a file and not JSON. */
  upload?: 'raw';
  response: z.ZodType;
}

const define = <const R extends RouteDef>(route: R): R => route;
const ById = z.object({ id: Id });
const Ok = z.object({ ok: z.literal(true) });

export const Session = z.object({
  user: z.object({ id: Id, name: z.string(), email: z.string() }),
  authMode: z.enum(['dev', 'access']),
  /** A demo account cannot ask freely or upload. The interface explains it instead of hiding it. */
  features: z.object({ ask: z.boolean(), upload: z.boolean(), generatePictures: z.boolean() }),
  /** The commit that runs. */
  version: z.string(),
  /**
   * Its number in CHANGELOG.md, and the number of the AI logic that new books get. A device that starts offline
   * after an update still holds the session of the version before.
   */
  release: z.string().default(''),
  aiLogic: z.int().default(0),
});
export type Session = z.infer<typeof Session>;

/** A chapter as found in the uploaded file, before the reader confirmed the list. */
export const DraftChapter = Chapter.pick({
  id: true,
  ord: true,
  kind: true,
  number: true,
  title: true,
  titleHidden: true,
  part: true,
  partTitle: true,
  partTitleHidden: true,
}).extend({
  words: z.int().min(0),
  /** False for title pages, notes and similar parts. The reader can switch it. */
  included: z.boolean(),
});
export type DraftChapter = z.infer<typeof DraftChapter>;

export const SuggestedSeries = z.object({ name: z.string(), number: SeriesPlace.nullable() });
export type SuggestedSeries = z.infer<typeof SuggestedSeries>;

export const SeriesInLibrary = Series.extend({
  nextNumber: z.int().min(1),
  books: z.array(z.object({ id: Id, title: z.string(), number: SeriesPlace })),
});
export type SeriesInLibrary = z.infer<typeof SeriesInLibrary>;

/** The answer to an upload. The book stays a draft and off every device until it is confirmed. */
export const BookDraft = z.object({
  id: Id,
  title: z.string(),
  author: z.string().nullable(),
  cover: BookPicture.nullable(),
  /** From the metadata of the file, when it names a series. */
  suggestedSeries: SuggestedSeries.nullable(),
  chapters: z.array(DraftChapter).min(1),
  /** The names of the services that write and draw. */
  services: z.object({ text: z.string(), pictures: z.string() }),
  estimates: z.object({
    /** Shares of a week of those services, for the whole book. 1 is a full week. */
    modes: z.array(z.object({ mode: AiMode, text: z.number().min(0), pictures: z.number().min(0) })),
    /** The part of `text` that writes the recaps. */
    recapsOfText: z.number().min(0).max(1),
    /** The share of a week that one session of 5 hours holds. */
    session: z.object({ text: z.number().positive(), pictures: z.number().positive() }),
  }),
});
export type BookDraft = z.infer<typeof BookDraft>;

export const SeriesChoice = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  z.object({ kind: z.literal('existing'), seriesId: Id, number: SeriesPlace }),
  z.object({ kind: z.literal('new'), name: z.string().trim().min(1).max(200), number: SeriesPlace }),
]);
export type SeriesChoice = z.infer<typeof SeriesChoice>;

export const ConfirmBook = z.object({
  title: z.string().trim().min(1).max(500),
  author: z.string().trim().max(500).nullable(),
  series: SeriesChoice,
  /** Only the chapters the reader corrected. */
  corrections: z.array(
    z.object({
      chapterId: Id,
      kind: ChapterKind.optional(),
      number: z.int().min(0).nullable().optional(),
      included: z.boolean().optional(),
    }),
  ),
  /** "Where are you now?" Empty for "I have not started yet". Single chapters may be missing. */
  readChapterIds: z.array(Id),
  aiMode: AiMode,
});
export type ConfirmBook = z.infer<typeof ConfirmBook>;

/** What the AI did for one book. */
export const BookUsage = z.object({
  mode: AiMode,
  /** Recaps so far. */
  recaps: z.int().min(0),
  services: z.array(
    z.object({
      name: z.string(),
      calls: z.int().min(0),
      drawings: z.int().min(0),
      /** Estimated share of a week. */
      share: z.number().min(0),
      /** The share of a week that one session of 5 hours holds. */
      session: z.number().positive(),
    }),
  ),
});
export type BookUsage = z.infer<typeof BookUsage>;

export const PictureCandidate = z.object({
  id: Id,
  origin: ImageOrigin,
  /** See `Image.blurOnly`. */
  blurOnly: z.boolean(),
  files: ImageFiles,
  description: z.string().nullable(),
  artist: z.string().nullable(),
  sourceName: z.string().nullable(),
  sourceUrl: z.url().nullable(),
  width: z.int().min(1),
  height: z.int().min(1),
  closeToReference: z.boolean(),
  /** Set after the candidate was chosen and stored. */
  imageId: Id.nullable(),
});
export type PictureCandidate = z.infer<typeof PictureCandidate>;

/** One visit to the picker: a search, or one generation with four pictures. */
export const PictureRequest = z.object({
  id: Id,
  bookId: Id,
  kind: z.enum(['search', 'generate']),
  target: PictureTarget,
  state: z.enum(['queued', 'running', 'done', 'failed']),
  error: ErrorCode.nullable(),
  resumesAt: Timestamp.nullable(),
  jobId: Id.nullable(),
  candidates: z.array(PictureCandidate),
  /** Fan art the generated pictures are based on. Empty means "Made from the book text only". */
  references: z.array(Image),
  /** The picture that the reader disliked. Then there are at most two new ones, drawn with what they said. */
  insteadOf: Id.nullable(),
  createdAt: Timestamp,
});
export type PictureRequest = z.infer<typeof PictureRequest>;

export const GENERATED_PER_REQUEST = 4;

export const api = {
  health: define({
    method: 'GET',
    path: '/healthz',
    /** Answers once the database is open and migrated. Never calls the AI or the internet. */
    response: z.object({ version: z.string() }),
  }),
  /** Behind Cloudflare Access, so opening it signs in again and then returns to a local path. */
  renewSession: define({
    method: 'GET',
    path: '/auth/renew',
    query: z.object({
      next: z
        .string()
        .regex(/^\/(?![/\\])/)
        .max(500),
    }),
    kind: 'redirect',
    response: z.unknown(),
  }),
  session: define({ method: 'GET', path: '/api/session', response: Session }),

  sync: define({ method: 'GET', path: '/api/sync', query: SyncQuery, response: SyncResponse }),
  ops: define({ method: 'POST', path: '/api/ops', body: OpsRequest, response: OpsResponse }),
  /** Server-sent events, see `ServerEvent`. */
  events: define({ method: 'GET', path: '/api/events', kind: 'events', response: z.unknown() }),
  status: define({ method: 'GET', path: '/api/status', response: ServerStatus }),

  /**
   * The body is the EPUB itself. The header `x-file-name` holds the URI-encoded file name.
   * Fails with book_exists, epub_drm, epub_invalid, epub_no_chapters or file_too_large.
   */
  uploadBook: define({ method: 'POST', path: '/api/books', upload: 'raw', response: BookDraft }),
  /** For returning to a draft after a reload. */
  bookDraft: define({
    method: 'GET',
    path: '/api/books/:id/draft',
    params: ById,
    query: z.object({
      /** `ord` of the chapters the reader has ticked so far. Their titles are answered, nothing is saved. */
      read: z
        .string()
        .max(6000)
        .regex(/^\d+(,\d+)*$/)
        .optional(),
    }),
    response: BookDraft,
  }),
  confirmBook: define({
    method: 'POST',
    path: '/api/books/:id/confirm',
    params: ById,
    body: ConfirmBook,
    response: z.object({ bookId: Id }),
  }),
  /** Only for drafts. A confirmed book answers with conflict. */
  discardDraft: define({ method: 'DELETE', path: '/api/books/:id/draft', params: ById, response: Ok }),
  /** Every chapter of the story, also the unread ones: this is the reader's own copy of the book. */
  bookText: define({ method: 'GET', path: '/api/books/:id/text', params: ById, response: BookText }),
  /** A picture of `bookText`. With the version of the text, because the numbers change with it. */
  bookPicture: define({
    method: 'GET',
    path: '/img/books/:id/:version/:file',
    params: z.object({ id: Id, version: z.coerce.number().int(), file: z.coerce.number().int().min(0) }),
    kind: 'binary',
    response: z.unknown(),
  }),
  bookUsage: define({ method: 'GET', path: '/api/books/:id/usage', params: ById, response: BookUsage }),
  /** Takes a confirmed book off every device, with everything made from it. */
  removeBook: define({ method: 'DELETE', path: '/api/books/:id', params: ById, response: Ok }),
  listSeries: define({
    method: 'GET',
    path: '/api/series',
    /** `nextNumber` is the suggested position for one more book. `books` are those of the library, in order. */
    response: z.object({ series: z.array(SeriesInLibrary) }),
  }),
  /**
   * Puts a book into another series, or at another place in its own one. Fails with place_taken, and with
   * series_shared when other books stand on the same cards.
   */
  changeSeries: define({
    method: 'POST',
    path: '/api/books/:id/series',
    params: ById,
    body: z.object({ series: SeriesChoice }),
    response: Ok,
  }),
  /** Asks free book catalogues for the series of a draft or a book. Null when none of them knows it. */
  findSeries: define({
    method: 'GET',
    path: '/api/books/:id/series-suggestion',
    params: ById,
    response: z.object({ series: SuggestedSeries.nullable() }),
  }),
  /** Shows the title of one chapter, also in a draft, and remembers the choice. */
  revealTitle: define({
    method: 'POST',
    path: '/api/chapters/:id/reveal-title',
    params: ById,
    response: z.object({
      chapterId: Id,
      title: z.string().nullable(),
      partTitle: z.string().nullable(),
    }),
  }),

  /** The device creates the id, so a repeated request does not ask twice. Fails with nothing_read. */
  ask: define({
    method: 'POST',
    path: '/api/questions',
    status: 202,
    body: z.object({ id: Id, bookId: Id, text: z.string().trim().min(1).max(1000) }),
    response: Question,
  }),
  /** One question as the device would get it from a sync. For a device that waits for its answer. */
  question: define({ method: 'GET', path: '/api/questions/:id', params: ById, response: Question }),
  /** Stops a question that has no answer yet. It stays as `failed` with `ai_cancelled`. */
  cancelQuestion: define({
    method: 'POST',
    path: '/api/questions/:id/cancel',
    params: ById,
    response: Question,
  }),
  /** Asks a failed or held question again, with the chapters that are ticked now. */
  retryQuestion: define({
    method: 'POST',
    path: '/api/questions/:id/retry',
    status: 202,
    params: ById,
    response: Question,
  }),
  /** Runs a failed job again. */
  retryJob: define({ method: 'POST', path: '/api/jobs/:id/retry', status: 202, params: ById, response: Job }),

  /** Starts a search, or answers with the stored result of the same search unless `fresh` is set. */
  searchPictures: define({
    method: 'POST',
    path: '/api/pictures/search',
    status: 202,
    body: z.object({ target: PictureTarget, fresh: z.boolean() }),
    response: PictureRequest,
  }),
  /** Uses one request of the daily quota and makes four pictures, or up to two in place of a disliked one. */
  generatePictures: define({
    method: 'POST',
    path: '/api/pictures/generate',
    status: 202,
    body: z.object({
      target: PictureTarget,
      /** Set for `Try another angle`: the request whose result should be varied. */
      anotherAngleOf: Id.nullable(),
      /** What is wrong with the present picture. It is stored as a dislike too. */
      instead: PictureComplaint.extend({ imageId: Id }).optional(),
    }),
    response: PictureRequest,
  }),
  pictureRequest: define({
    method: 'GET',
    path: '/api/pictures/requests/:id',
    params: ById,
    response: PictureRequest,
  }),
  /** The newest request for a target, so that the picker opens where it was left. */
  latestPictureRequest: define({
    method: 'POST',
    path: '/api/pictures/latest',
    body: z.object({ target: PictureTarget, kind: z.enum(['search', 'generate']) }),
    response: z.object({ request: PictureRequest.nullable() }),
  }),
  revealCandidate: define({
    method: 'POST',
    path: '/api/pictures/candidates/:id/reveal',
    params: ById,
    response: PictureCandidate,
  }),
  /** Stores a copy of the candidate and uses it for the target of its request. */
  chooseCandidate: define({
    method: 'POST',
    path: '/api/pictures/candidates/:id/choose',
    params: ById,
    /**
     * `hero` makes it the main picture and `gallery` only adds it to the card. For a recap block both
     * replace the picture of that block.
     */
    body: z.object({ as: z.enum(['hero', 'gallery']) }),
    response: z.object({ image: Image }),
  }),
  /** Stores a copy of a picture from a web address given by the reader. */
  pasteLink: define({
    method: 'POST',
    path: '/api/pictures/link',
    body: z.object({
      target: PictureTarget,
      url: z.url({ protocol: /^https?$/ }).max(2000),
      artist: z.string().trim().max(200).nullable(),
    }),
    response: z.object({ image: Image }),
  }),
  /** One stored file of a picture. Private and immutable. Files of hidden pictures answer not_found. */
  imageFile: define({
    method: 'GET',
    path: '/img/:id',
    params: ById,
    kind: 'binary',
    response: z.unknown(),
  }),

  /** Makes a new sync key for reading apps. The key is shown once and only its hash is stored. */
  createKosyncKey: define({
    method: 'POST',
    path: '/api/kosync/key',
    response: z.object({ serverUrl: z.string(), username: z.string(), password: z.string() }),
  }),

  /** What a browser needs to subscribe to notifications. */
  pushKey: define({
    method: 'GET',
    path: '/api/push/key',
    response: z.object({ publicKey: z.string() }),
  }),
  /** Sends a first message to the device, and keeps it only when its push service takes that. */
  subscribePush: define({ method: 'POST', path: '/api/push', body: PushSubscriptionInput, response: Ok }),
  unsubscribePush: define({
    method: 'POST',
    path: '/api/push/remove',
    body: PushSubscriptionInput.pick({ endpoint: true }),
    response: Ok,
  }),
} as const;

export type Api = typeof api;
export type ApiRoute = Api[keyof Api];

type Out<S> = S extends z.ZodType ? z.output<S> : undefined;
type In<S> = S extends z.ZodType ? z.input<S> : undefined;
type Field<R, K extends string> = R extends { [P in K]: infer S } ? S : undefined;

export type RouteParams<R extends RouteDef> = Out<Field<R, 'params'>>;
export type RouteQuery<R extends RouteDef> = Out<Field<R, 'query'>>;
export type RouteBody<R extends RouteDef> = Out<Field<R, 'body'>>;
export type RouteResponse<R extends RouteDef> = z.output<R['response']>;

/** What a caller passes. Only the parts that the route has are required. */
export type RouteInput<R extends RouteDef> = {
  [K in 'params' | 'query' | 'body' as Field<R, K> extends z.ZodType ? K : never]: In<Field<R, K>>;
};

/** Fills `:name` parts and appends the query. */
export const buildUrl = (
  route: RouteDef,
  input: { params?: Record<string, unknown>; query?: Record<string, unknown> } = {},
): string => {
  const path = route.path.replace(/:(\w+)/g, (_, name: string) => {
    const value = input.params?.[name];
    if (value === undefined) throw new Error(`Missing "${name}" for ${route.path}`);
    return encodeURIComponent(String(value));
  });
  const query = Object.entries(input.query ?? {})
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`)
    .join('&');
  return query ? `${path}?${query}` : path;
};

/** The address of a picture, or of its blurred copy when nothing else may be shown. */
export const imageUrl = (image: { files: ImageFiles }, variant: ImageVariant): string =>
  buildUrl(api.imageFile, { params: { id: image.files[variant] ?? image.files.blur } });

/** The address of a picture inside the text of a book. */
export const bookPictureUrl = (text: Pick<BookText, 'bookId' | 'version'>, file: number): string =>
  buildUrl(api.bookPicture, { params: { id: text.bookId, version: text.version, file } });

/** The addresses of all pictures inside the text of a book. */
export const bookPictureUrls = (text: BookText): string[] => [
  ...new Set(
    text.chapters.flatMap(({ pieces }) =>
      pieces.flatMap((piece) => (piece.type === 'picture' ? [bookPictureUrl(text, piece.file)] : [])),
    ),
  ),
];

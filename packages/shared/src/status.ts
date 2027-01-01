import { z } from 'zod';
import { ErrorCode } from './errors';
import { Id, Timestamp } from './ids';

export const JOB_KINDS = [
  'question',
  'picture_search',
  'picture_generate',
  'recap',
  'recap_pictures',
  'book_images',
  'book_spine',
] as const;
export const JobKind = z.enum(JOB_KINDS);
export type JobKind = z.infer<typeof JobKind>;

/** Lower runs first. Jobs of equal priority run in reading order, then in order of creation. */
export const JOB_PRIORITY = {
  question: 0,
  picture_search: 10,
  picture_generate: 10,
  recap: 20,
  // Short, and seen at once. The pictures of a long book take hours.
  book_spine: 25,
  recap_pictures: 30,
  book_images: 40,
} as const satisfies Record<JobKind, number>;

/** Kinds that need Claude. They wait while the limit is reached or the login has expired. */
export const AI_JOB_KINDS: readonly JobKind[] = [
  'question',
  'recap',
  'recap_pictures',
  'picture_search',
  'picture_generate',
  'book_spine',
];

/** `paused` jobs continue on their own at `resumesAt`. `failed` jobs wait for "Try again". */
export const JobState = z.enum(['queued', 'running', 'paused', 'failed', 'done']);
export type JobState = z.infer<typeof JobState>;

export const JOB_MAX_ATTEMPTS = 3;

export const Job = z.object({
  id: Id,
  kind: JobKind,
  state: JobState,
  bookId: Id.nullable(),
  /** Set for recap jobs, so the interface can name the chapter from its own data. */
  chapterId: Id.nullable(),
  /** The question or picture request the job works for. */
  targetId: Id.nullable(),
  attempts: z.int().min(0),
  error: ErrorCode.nullable(),
  resumesAt: Timestamp.nullable(),
  createdAt: Timestamp,
});
export type Job = z.infer<typeof Job>;

export const AiStatus = z.object({
  /** What the reader calls the service, such as Claude. Missing in a copy from before there was a choice. */
  name: z.string().optional(),
  state: z.enum(['ok', 'usage_limit', 'login_required', 'access_denied', 'unavailable']),
  /** When the limit resets. Null when it is unknown or not reached. */
  resetsAt: Timestamp.nullable(),
  /** Used share of each limit window, 0 to 1, as last reported by the engine. */
  windows: z.array(
    z.object({
      name: z.enum(['session', 'week', 'other']),
      used: z.number().min(0),
      resetsAt: Timestamp.nullable(),
    }),
  ),
  checkedAt: Timestamp.nullable(),
  /** When the login ends at the latest. It can end up to three days earlier. Missing until it is known. */
  loginExpiresAt: Timestamp.nullable().optional(),
});
export type AiStatus = z.infer<typeof AiStatus>;

/** The login can end three days before the known time, so a warning from here on leaves at least a week. */
const LOGIN_WARNING_MS = 10 * 24 * 60 * 60 * 1000;

/** The time to warn about while the login still works, or null. */
export const loginEndsSoon = ({ state, loginExpiresAt }: AiStatus): Timestamp | null =>
  state !== 'login_required' && loginExpiresAt && Date.parse(loginExpiresAt) - Date.now() <= LOGIN_WARNING_MS
    ? loginExpiresAt
    : null;

/** The part of the weekly limit that this app itself used. An estimate from the price of its calls. */
export const OwnUsage = z.object({
  /** Share of a normal week, 0 to 1 or more. */
  used: z.number().min(0),
  /** From this share on, work that only adds to what is there waits. */
  limit: z.number(),
  resetsAt: Timestamp,
});
export type OwnUsage = z.infer<typeof OwnUsage>;

/** Limits and login of the account that draws the pictures, when that is a subscription of its own. */
export const PainterAccount = AiStatus.omit({ loginExpiresAt: true });
export type PainterAccount = z.infer<typeof PainterAccount>;

/** Drawings that nobody waits for leave the rest of each limit to the owner of the account. */
export const DRAWINGS_WAIT_FROM = 0.8;

/**
 * A book that is added in the middle brings more than a hundred pictures at once, enough to fill a whole session of
 * each AI. While more than `MANY_PICTURES` jobs wait, they stop at this share of it. So they come in parts, and the
 * owner of the account never finds it used up. The few pictures of one new chapter do not wait for this, and nothing
 * does in an account that its owner opened further than `DRAWINGS_WAIT_FROM`.
 */
export const SESSION_FOR_MANY_PICTURES = 0.5;
export const MANY_PICTURES = 10;

export const PictureQuota = z.object({
  /** Requests of the last 24 hours, not pictures. One request makes four pictures. */
  used: z.int().min(0),
  limit: z.int().min(0),
  /** When all of them can be used again: 24 hours after the last one. */
  resetsAt: Timestamp,
  /** Set while the image service refuses, whatever `used` says. Then it is asked again. */
  refusedUntil: Timestamp.nullable().optional(),
  /**
   * Set when a subscription draws. Then its own limits count, and `used` only says whether a picture can be
   * made now: 0, or as much as `limit`.
   */
  painter: PainterAccount.extend({
    name: z.string(),
    /** From this share of a limit on, drawings that nobody asked for wait. */
    drawsUntil: z.number().optional(),
  }).optional(),
  /** The service that orders drawings and checks them. */
  checkedBy: z.string().optional(),
});
export type PictureQuota = z.infer<typeof PictureQuota>;

export const KosyncStatus = z.object({
  configured: z.boolean(),
  username: z.string().nullable(),
  lastSeenAt: Timestamp.nullable(),
  lastDevice: z.string().nullable(),
  /** Documents that were sent but do not belong to a book in the library. */
  unmatchedDocuments: z.int().min(0),
});
export type KosyncStatus = z.infer<typeof KosyncStatus>;

export const BackupStatus = z.object({
  /** `late`: the nightly backup did not work. `untested`: the weekly test of restoring it did not. */
  state: z.enum(['ok', 'late', 'untested']),
  /** The last backup that worked. Null before the first one. */
  lastAt: Timestamp.nullable(),
});
export type BackupStatus = z.infer<typeof BackupStatus>;

/** Everything that is about the server and not about a book. The device stores the latest copy. */
export const ServerStatus = z.object({
  ai: AiStatus,
  /** Missing in a copy that the device stored before this was known. */
  own: OwnUsage.optional(),
  pictures: PictureQuota,
  kosync: KosyncStatus,
  /** Missing where nothing makes backups, such as in development. */
  backup: BackupStatus.optional(),
  /** Unfinished and failed jobs in the order they will run, at most 100. */
  jobs: z.array(Job).max(100),
  at: Timestamp,
});
export type ServerStatus = z.infer<typeof ServerStatus>;

type LimitWindow = AiStatus['windows'][number];

/** Recaps leave the rest of each session to questions. */
export const SESSION_FOR_RECAPS = 0.8;

/** Recaps and what follows them wait from these shares of a limit, so that questions keep some room. */
const SHARE_FOR_BACKGROUND: Partial<Record<LimitWindow['name'], number>> = {
  session: SESSION_FOR_RECAPS,
  week: 0.95,
};
/** Work on what is there already stops earlier in the week, so that new chapters keep some room too. */
const WEEK_FOR_IMPROVEMENTS = 0.88;

/** What is left of the week is lost at its reset, so waiting work may use it from this time before it on. */
const LAST_STRETCH_MS = 36 * 60 * 60 * 1000;
/** The week's share for recaps in that time. The rest still answers questions until the reset. */
const WEEK_IN_LAST_STRETCH = 0.98;

/** True when a limit resets so soon that work which would wait for it runs now. */
export const endsSoon = (resetsAt: Timestamp): boolean => {
  const left = Date.parse(resetsAt) - Date.now();
  return left > 0 && left <= LAST_STRETCH_MS;
};

const isRunning = ({ resetsAt }: LimitWindow): boolean =>
  resetsAt !== null && Date.parse(resetsAt) > Date.now();

/** `holdsAt` is the share of an engine that has its own, for every limit. */
type Holds = (window: LimitWindow, holdsAt?: number) => boolean;

const shareForBackground = ({ name, resetsAt }: LimitWindow): number | undefined =>
  name === 'week' && resetsAt && endsSoon(resetsAt) ? WEEK_IN_LAST_STRETCH : SHARE_FOR_BACKGROUND[name];

/** True when recaps wait because of this limit. */
export const holdsRecaps: Holds = (window, holdsAt = shareForBackground(window)) =>
  isRunning(window) && window.used >= (holdsAt ?? Number.POSITIVE_INFINITY);

/** True when many pictures at once wait because of this limit. */
export const holdsManyPictures: Holds = (window, holdsAt) =>
  holdsRecaps(window, holdsAt) ||
  (window.name === 'session' &&
    isRunning(window) &&
    window.used >= SESSION_FOR_MANY_PICTURES &&
    (holdsAt ?? 0) <= DRAWINGS_WAIT_FROM);

const waitUntil = (holds: Holds) => (ai: Pick<AiStatus, 'windows'>, holdsAt?: number) =>
  ai.windows
    .filter((window) => holds(window, holdsAt))
    .flatMap(({ resetsAt }) => resetsAt ?? [])
    .sort()
    .at(-1) ?? null;

/** When recaps continue that wait for the sake of questions, or null when they may run. */
export const recapsWaitUntil = waitUntil(holdsRecaps);
/** The same for many pictures at once. */
export const manyPicturesWaitUntil = waitUntil(holdsManyPictures);

/** When old recaps are written again and cards get pictures, or null when that may happen now. */
export const improvementsWaitUntil = ({ windows }: Pick<AiStatus, 'windows'>): Timestamp | null =>
  windows.find(
    (window) =>
      window.name === 'week' &&
      isRunning(window) &&
      (holdsRecaps(window) || (window.used >= WEEK_FOR_IMPROVEMENTS && !endsSoon(window.resetsAt ?? ''))),
  )?.resetsAt ?? null;

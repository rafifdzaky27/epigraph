import { z } from 'zod';

import { type AiFailureReason, Timestamp } from './ids';

/**
 * Every failure the interface can name. The server answers with the HTTP status listed here and
 * `{ error: { code, message } }`. Messages are safe to show to the reader and never contain story text.
 */
export const ERRORS = {
  bad_request: { status: 400, message: 'The request was not understood.' },
  /** The session ended. Cloudflare Access answers 401 or a redirect; the web client maps both to this. */
  login_required: { status: 401, message: 'Log in again.' },
  /** Also the server's answer to a missing or invalid Access token. */
  not_allowed: { status: 403, message: 'This is not available for your account.' },
  not_found: { status: 404, message: 'Not found.' },
  chapter_not_read: { status: 403, message: 'Mark the chapter as read first.' },
  content_hidden: { status: 403, message: 'This may contain a spoiler and is hidden.' },
  conflict: { status: 409, message: 'This changed on another device. Try again.' },
  nothing_read: { status: 409, message: 'Mark a chapter as read first.' },
  book_exists: { status: 409, message: 'This book is already in your library.' },
  place_taken: { status: 409, message: 'Another book of this series has this number.' },
  series_shared: {
    status: 409,
    message:
      'This book shares its cards with other books of its series, so it cannot move. Remove it and add it again.',
  },
  file_too_large: { status: 413, message: 'The file is too large.' },
  epub_drm: { status: 422, message: 'This file is locked by DRM and cannot be read.' },
  epub_invalid: { status: 422, message: 'This file is damaged or is not an EPUB.' },
  epub_no_chapters: { status: 422, message: 'No chapters were found in this file.' },
  image_unavailable: { status: 422, message: 'The picture could not be loaded from that link.' },
  picture_quota: { status: 429, message: 'No more pictures can be drawn for now.' },
  ai_usage_limit: { status: 503, message: 'The limit of the AI is reached. Waiting for the reset.' },
  ai_login_required: { status: 503, message: 'The account of the AI needs to log in again.' },
  ai_access_denied: { status: 503, message: 'The account of the AI may not be used for this.' },
  ai_temporary: { status: 503, message: 'The AI is not available right now.' },
  ai_refused: { status: 502, message: 'The AI declined to answer.' },
  ai_bad_output: { status: 502, message: 'The AI gave an answer that could not be used.' },
  ai_bad_request: { status: 500, message: 'The request to the AI was not valid.' },
  ai_timed_out: { status: 504, message: 'The AI took too long to answer.' },
  ai_cancelled: { status: 503, message: 'The request to the AI was stopped.' },
  held_by_audit: { status: 502, message: 'The spoiler check held this back.' },
  search_blocked: { status: 503, message: 'Picture search is not available right now.' },
  generation_unavailable: { status: 503, message: 'Pictures cannot be generated right now.' },
  push_refused: { status: 503, message: 'The notification service of this device took no message.' },
  offline: { status: 503, message: 'No connection to the server.' },
  /** Made by the web client: there is a network, and nothing behind it answers for the server. */
  server_down: { status: 503, message: 'The server is not answering.' },
  not_implemented: { status: 501, message: 'This is not built yet.' },
  internal: { status: 500, message: 'Something went wrong on the server.' },
} as const satisfies Record<string, { status: number; message: string }> &
  Record<`ai_${AiFailureReason}`, { status: number; message: string }>;

export type ErrorCode = keyof typeof ERRORS;
export const ERROR_CODES = Object.keys(ERRORS) as [ErrorCode, ...ErrorCode[]];
export const ErrorCode = z.enum(ERROR_CODES);

export const ErrorBody = z.object({
  error: z.object({
    code: ErrorCode,
    message: z.string(),
    /** Only for `book_exists`: the book that is already there. */
    bookId: z.string().optional(),
    /** Only for `ai_usage_limit` and `picture_quota`. */
    resetsAt: Timestamp.optional(),
  }),
});
export type ErrorBody = z.infer<typeof ErrorBody>;

/** The error code a job or a row shows for a failed AI call. */
export const aiErrorCode = (reason: AiFailureReason): ErrorCode => `ai_${reason}`;

/** Thrown by server modules and by the web API client. Route code turns it into `ErrorBody`. */
export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly details: Omit<ErrorBody['error'], 'code' | 'message'>;

  constructor(code: ErrorCode, message?: string, details: Omit<ErrorBody['error'], 'code' | 'message'> = {}) {
    super(message ?? ERRORS[code].message);
    this.name = 'ApiError';
    this.code = code;
    this.details = details;
  }

  get status(): number {
    return ERRORS[this.code].status;
  }

  toBody(): ErrorBody {
    return { error: { code: this.code, message: this.message, ...this.details } };
  }
}

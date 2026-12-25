import { ApiError, ERRORS } from '@epigraph/shared';

/** What to tell the reader after a call to the server failed. */
export const problemText = (error: unknown): string =>
  error instanceof ApiError ? error.message : ERRORS.internal.message;

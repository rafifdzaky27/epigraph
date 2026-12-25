import type { AiAudit, Id } from '@epigraph/shared';
import type { AiResult } from '../ai/index';
import { notImplemented } from '../http/not-implemented';
import type { Services } from '../services';

export interface AuditItem {
  /** For example "points.0", "cards.2.summary" or "answer.1". */
  key: string;
  text: string;
  quotes: string[];
}

export interface AuditRequest {
  ownerId: Id;
  bookId: Id;
  /** The chapters the content was made from. */
  chapterIds: Id[];
  /** Label of the last read chapter, for example "Chapter 46". */
  readerIsAt: string;
  items: AuditItem[];
  signal?: AbortSignal;
}

/** The second AI call. Lists only items that are not ok. An empty list means that all may be shown. */
export const auditContent = (_services: Services, _request: AuditRequest): Promise<AiResult<AiAudit>> =>
  notImplemented('pipeline auditContent');

import {
  type AnswerBody,
  type EntityMap,
  furthestRead,
  type Id,
  newId,
  now,
  type Op,
  type OpInput,
  type Question,
  SYNC_TYPES,
  type SyncRow,
  type SyncType,
  scopeLabel,
} from '@epigraph/shared';
import { allOrds, fixtureIds, tinyNovelRows } from '@epigraph/shared/fixtures/tiny-novel';
import { applyOp } from '../apply-op';
import { selectChapters } from '../select';
import type { DeviceRows } from '../types';

export const rowsFrom = (list: SyncRow[]): DeviceRows => {
  const rows = Object.fromEntries(SYNC_TYPES.map((type) => [type, new Map()])) as DeviceRows;
  for (const { type, id, data } of list) {
    (rows[type] as Map<Id, EntityMap[SyncType]>).set(id, data);
  }
  return rows;
};

export interface FixtureStore {
  rows(): DeviceRows;
  subscribe(listener: () => void): () => void;
  /** Replaces the state, for example with rows for another reading position. */
  reset(rows: DeviceRows): void;
  dispatch(op: OpInput): void;
  ask(bookId: Id, text: string): Question;
  cancelQuestion(id: Id): void;
  retryQuestion(id: Id): void;
}

/**
 * Everything in memory. Ticks behave like the server: the rows are built again for the new set of ticked
 * chapters, and what the reader wrote is applied on top.
 */
export const createFixtureStore = (
  options: { read?: number[]; answerDelayMs?: number } = {},
): FixtureStore => {
  const { read = allOrds(9), answerDelayMs = 1200 } = options;
  const listeners = new Set<() => void>();
  let rows = rowsFrom(tinyNovelRows({ read }));
  let written: Op[] = [];
  const set = (next: DeviceRows) => {
    rows = next;
    for (const listener of listeners) listener();
  };

  const rebuild = () => {
    const ticked = selectChapters(rows, fixtureIds.book).filter((chapter) => chapter.read);
    const settings = [...rows.settings.values()][0];
    const fresh = rowsFrom(
      tinyNovelRows({
        read: ticked.map((chapter) => chapter.ord),
        showUnreadTitles: settings?.showUnreadTitles ?? false,
        pictures: settings?.pictures ?? 'all',
      }),
    );
    fresh.question = rows.question;
    fresh.position = rows.position;
    fresh.place = rows.place;
    set(written.reduce(applyOp, fresh));
  };

  const answer = (bookId: Id, id: Id) => {
    const question = rows.question.get(id);
    const last = furthestRead(selectChapters(rows, bookId));
    if (question?.state !== 'running' || !last) return;
    const body: AnswerBody = { kind: 'not_revealed', asOfChapterId: last.id, clues: [] };
    const next = new Map(rows.question);
    next.set(id, { ...question, state: 'done', answer: body, deps: [last.id] });
    set({ ...rows, question: next });
  };

  const change = (id: Id, state: Partial<Question>) => {
    const question = rows.question.get(id);
    if (question) set({ ...rows, question: new Map(rows.question).set(id, { ...question, ...state }) });
    return question;
  };

  return {
    rows: () => rows,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reset(next) {
      written = [];
      set(next);
    },
    dispatch(input) {
      const op = { opId: newId(), at: now(), ...input } as Op;
      set(applyOp(rows, op));
      if (op.type.startsWith('read.') || op.type === 'settings.update') rebuild();
      else written.push(op);
    },
    ask(bookId, text) {
      const question: Question = {
        id: newId(),
        bookId,
        text,
        state: 'running',
        answer: null,
        deps: [],
        scope: scopeLabel(selectChapters(rows, bookId)) ?? '',
        mysteryId: null,
        error: null,
        resumesAt: null,
        jobId: null,
        askedAt: now(),
      };
      set({ ...rows, question: new Map(rows.question).set(question.id, question) });
      setTimeout(() => answer(bookId, question.id), answerDelayMs);
      return question;
    },
    cancelQuestion(id) {
      change(id, { state: 'failed', error: 'ai_cancelled' });
    },
    retryQuestion(id) {
      const question = change(id, { state: 'running', error: null });
      if (question) setTimeout(() => answer(question.bookId, id), answerDelayMs);
    },
  };
};

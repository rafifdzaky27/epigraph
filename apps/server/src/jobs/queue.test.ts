import {
  AiStatus,
  DRAWINGS_WAIT_FROM,
  type Id,
  JOB_KINDS,
  Job,
  type JobKind,
  MANY_PICTURES,
  newId,
  now,
} from '@epigraph/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { AiEngine, AiRequest, AiResult, EngineStatus } from '../ai/index';
import { transact } from '../db/index';
import { drawingEngineOf, type Services } from '../services';
import { createTestServices } from '../testing/index';
import {
  aiJobError,
  aiStatus,
  createJobQueue,
  JobError,
  type JobHandler,
  type JobInput,
  type JobQueue,
  type JobRun,
  leaveRoomThisWeek,
  ownUsage,
} from './index';

const MINUTE = 60_000;
const SECRET = 'the lamp keeper wept';

/** Answers with what the test put into `next`, and otherwise with success. */
class ScriptedEngine implements AiEngine {
  readonly name: string;
  readonly title = 'Scripted';
  readonly holdsAt?: number;
  readonly next: Exclude<AiResult<unknown>, { ok: true }>[] = [];
  now: EngineStatus = { state: 'ok', resetsAt: null, windows: [] };

  constructor(name = 'scripted', holdsAt?: number) {
    this.name = name;
    if (holdsAt !== undefined) this.holdsAt = holdsAt;
  }

  async run<T>(request: AiRequest<T>): Promise<AiResult<T>> {
    const failure = this.next.shift();
    if (failure) return failure;
    return {
      ok: true,
      data: request.schema.parse({}),
      usage: { inputTokens: 7, outputTokens: 2, durationMs: 3 },
    };
  }
  status() {
    return this.now;
  }
}

describe('job queue', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-01-01T10:00:00Z') });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const pass = (ms = 10) => vi.advanceTimersByTimeAsync(ms);
  const later = (ms: number) => new Date(Date.now() + ms).toISOString();

  const setup = (drawingEngine?: ScriptedEngine) => {
    const { services, db, ownerId, published } = createTestServices();
    const engine = new ScriptedEngine();
    const base = { ...services, engine, ...(drawingEngine && { drawingEngine }) };
    const queue = createJobQueue(base);

    const addBook = (count = 5) => {
      const [fileId, bookId] = [newId(), newId()];
      db.prepare("INSERT INTO files VALUES (?, ?, ?, 'application/epub+zip', 1, ?)").run(
        fileId,
        ownerId,
        fileId.replaceAll('-', '').padEnd(64, '0'),
        now(),
      );
      db.prepare(
        `INSERT INTO books (id, owner_id, state, title, file_id, file_sha256, kosync_document, rev, created_at)
         VALUES (?, ?, 'active', 'Book', ?, ?, '', 1, ?)`,
      ).run(bookId, ownerId, fileId, fileId, now());
      const chapters = Array.from({ length: count }, (_, ord) => {
        const id = newId();
        db.prepare(
          `INSERT INTO chapters (id, owner_id, book_id, ord, kind, words, spine_index, recap_state, rev, text)
           VALUES (?, ?, ?, ?, 'chapter', 1, 0, 'queued', 1, '')`,
        ).run(id, ownerId, bookId, ord);
        return id;
      });
      return { bookId, chapters };
    };
    const { bookId, chapters } = addBook();
    const recap = (ord: number, book = { bookId, chapters }): JobInput => ({
      kind: 'recap',
      bookId: book.bookId,
      chapterId: book.chapters[ord] as Id,
      ord,
      dedupeKey: `recap:${book.chapters[ord]}`,
    });
    const other = (kind: JobKind, key: string = newId()): JobInput => ({ kind, bookId, dedupeKey: key });
    const askQuestion = (): JobInput => {
      const id = newId();
      db.prepare(
        `INSERT INTO questions (id, owner_id, book_id, text, state, scope, asked_at, rev)
         VALUES (?, ?, ?, 'Why?', 'queued', '', ?, 1)`,
      ).run(id, ownerId, bookId, now());
      return { kind: 'question', bookId, targetId: id, dedupeKey: `question:${id}` };
    };

    /** Runs stay open until the test ends them. */
    const open: { run: JobRun; done: () => void; fail: (error: unknown) => void }[] = [];
    const manual: JobHandler = (run) =>
      new Promise<void>((done, fail) => {
        open.push({ run, done, fail });
        run.signal.addEventListener('abort', () => fail(new JobError('ai_cancelled')));
      });
    const all = (handler: JobHandler) =>
      Object.fromEntries(JOB_KINDS.map((kind) => [kind, handler])) as Record<JobKind, JobHandler>;
    /** Makes one AI call, as the real handlers do. */
    const callingWith =
      (pick: (given: Services) => AiEngine): JobHandler =>
      async (_run, given) => {
        const result = await pick(given).run({
          task: 'recap',
          subject: '',
          system: '',
          prompt: '',
          schema: z.object({}),
          tier: 'main',
          timeoutMs: 1,
        });
        if (!result.ok) throw aiJobError(result);
      };
    const calling = callingWith(({ engine }) => engine);
    const drawing = callingWith(drawingEngineOf);
    const chapterState = (ord: number) =>
      db.prepare('SELECT recap_state, recap_error FROM chapters WHERE id = ?').get(chapters[ord]);
    const kinds = () => open.map(({ run }) => run.kind);
    return {
      ...{ db, ownerId, published, engine, base, queue, addBook, chapters, recap, other, askQuestion },
      ...{ open, manual, all, calling, drawing, chapterState, kinds },
    };
  };
  type Setup = ReturnType<typeof setup>;
  const ordOf = ({ chapters }: Setup, index: number, open: Setup['open']) =>
    chapters.indexOf(open[index]?.run.chapterId as Id);
  const states = (queue: JobQueue, ownerId: Id) =>
    queue.list(ownerId).map(({ kind, state }) => [kind, state]);

  it('runs by priority, and recaps of one book in reading order and never side by side', async () => {
    const s = setup();
    transact(s.db, () => {
      s.queue.enqueue(s.ownerId, s.other('book_images'));
      s.queue.enqueue(s.ownerId, s.recap(3));
      s.queue.enqueue(s.ownerId, s.recap(1));
      s.queue.enqueue(s.ownerId, s.other('recap_pictures'));
      s.queue.enqueue(s.ownerId, s.other('picture_search'));
    });
    s.queue.start(s.all(s.manual));
    await pass();
    // The search has a slot of its own.
    expect(s.open).toHaveLength(2);
    s.open[0]?.done();
    for (let ended = 1; ended < 5; ended++) {
      await pass();
      expect(s.open).toHaveLength(ended + 1);
      s.open[ended]?.done();
    }
    expect(s.kinds()).toEqual(['picture_search', 'recap', 'recap', 'recap_pictures', 'book_images']);
    expect([ordOf(s, 1, s.open), ordOf(s, 2, s.open)]).toEqual([1, 3]);
    await pass();
    expect(s.queue.list(s.ownerId)).toEqual([]);
  });

  describe('with several books in a series', () => {
    const inSeries = (s: Setup, places: (number | null)[]) => {
      const seriesId = newId();
      s.db
        .prepare('INSERT INTO series (id, owner_id, name, rev, created_at) VALUES (?, ?, ?, 1, ?)')
        .run(seriesId, s.ownerId, 'Harrow Quay', now());
      return places.map((place) => {
        const book = s.addBook();
        s.db
          .prepare('UPDATE books SET series_id = ?, series_place = ?, series_number = ? WHERE id = ?')
          .run(place === null ? null : seriesId, place, place === null ? null : 1, book.bookId);
        return book;
      }) as [ReturnType<Setup['addBook']>, ReturnType<Setup['addBook']>, ReturnType<Setup['addBook']>];
    };
    const booksOf = (s: Setup) => s.open.map(({ run }) => run.bookId);

    it('writes book 1 to the end before book 2, whatever was asked first', async () => {
      const s = setup();
      const [two, one, novella] = inSeries(s, [2, 1, 1.5]);
      for (const [book, ord] of [
        [two, 0],
        [novella, 0],
        [one, 4],
      ] as const) {
        s.queue.enqueue(s.ownerId, s.recap(ord, book));
      }
      s.queue.start(s.all(s.manual));
      for (let ended = 0; ended < 3; ended++) {
        await pass();
        s.open[ended]?.done();
      }
      expect(booksOf(s)).toEqual([one.bookId, novella.bookId, two.bookId]);
    });

    it('waits while a recap of book 1 is tried again, but not in another series', async () => {
      const s = setup();
      const [one, two, alone] = inSeries(s, [1, 2, null]);
      s.queue.enqueue(s.ownerId, s.recap(4, one));
      s.queue.enqueue(s.ownerId, s.recap(0, two));
      s.queue.start(s.all(s.manual));
      await pass();
      s.open[0]?.fail(new JobError('ai_timed_out', { reason: 'timed_out' }));
      await pass();
      s.queue.enqueue(s.ownerId, s.recap(0, alone));
      await pass();
      expect(booksOf(s)).toEqual([one.bookId, alone.bookId]);
    });

    it('does not wait for the look back at book 1', async () => {
      const s = setup();
      const [one, two] = inSeries(s, [1, 2, 3]);
      s.queue.enqueue(s.ownerId, {
        kind: 'recap',
        bookId: one.bookId,
        ord: 99,
        dedupeKey: 'review',
      });
      s.queue.enqueue(s.ownerId, s.recap(0, two));
      s.queue.start(s.all(s.manual));
      await pass();
      expect(booksOf(s)).toEqual([two.bookId]);
    });

    it('begins a recap again when its book moves, without counting a try', async () => {
      const s = setup();
      const [one, two] = inSeries(s, [1, 2, 3]);
      s.queue.enqueue(s.ownerId, s.recap(0, one));
      s.queue.start(s.all(s.manual));
      await pass();
      s.queue.restart(s.ownerId, [two.bookId]);
      await pass();
      expect(s.open).toHaveLength(1);
      s.queue.restart(s.ownerId, [one.bookId]);
      await pass();
      expect(s.open).toHaveLength(2);
      expect(s.open[1]?.run).toMatchObject({ chapterId: one.chapters[0], attempt: 1 });
      s.open[1]?.done();
      await pass();
      expect(s.queue.list(s.ownerId)).toEqual([]);
    });
  });

  describe('with another AI for drawings', () => {
    const nearlyUsed = (used: number, resetsAt: string, name: 'session' | 'week' = 'week'): EngineStatus => ({
      state: 'ok',
      resetsAt: null,
      windows: [{ name, used, resetsAt }],
    });
    const start = () => {
      const painter = new ScriptedEngine('painter', 0.9);
      const s = setup(painter);
      const engines = () => s.db.prepare('SELECT engine FROM ai_calls ORDER BY id').pluck().all();
      return { ...s, painter, engines };
    };

    it('goes on drawing when the AI for texts has little left, but not judging fan art', async () => {
      const s = start();
      const reset = later(3 * 24 * 60 * MINUTE);
      s.engine.now = nearlyUsed(0.96, reset);
      s.queue.start({ ...s.all(s.calling), recap_pictures: s.drawing });
      s.queue.enqueue(s.ownerId, s.askQuestion());
      await pass();
      s.queue.enqueue(s.ownerId, s.recap(0));
      s.queue.enqueue(s.ownerId, s.other('recap_pictures'));
      await pass();
      expect(s.engines()).toEqual(['scripted', 'painter']);
      expect(s.queue.list(s.ownerId)).toMatchObject([{ kind: 'recap', state: 'paused', resumesAt: reset }]);
    });

    it('puts off a job at the call that a held service refuses', async () => {
      const s = start();
      const reset = later(3 * 24 * 60 * MINUTE);
      s.engine.now = nearlyUsed(0.96, reset);
      s.queue.start(s.all(s.calling));
      s.queue.enqueue(s.ownerId, s.askQuestion());
      await pass();
      s.queue.enqueue(s.ownerId, s.other('recap_pictures'));
      await pass();
      // The service was not asked, and the job does not lose a try.
      expect(s.engines()).toEqual(['scripted']);
      expect(s.queue.list(s.ownerId)).toMatchObject([{ resumesAt: reset, attempts: 0 }]);
      expect(aiStatus(s.base).state).toBe('ok');
    });

    it('finishes what a service began, also past the share where it stops', async () => {
      const s = start();
      const twice: JobHandler = async (run, given) => {
        await s.drawing(run, given);
        s.painter.now = nearlyUsed(0.95, later(60 * MINUTE), 'session');
        await s.drawing(run, given);
        await s.drawing(run, given);
      };
      s.queue.start(s.all(twice));
      s.queue.enqueue(s.ownerId, s.other('recap_pictures'));
      await pass();
      expect(s.engines()).toEqual(['painter', 'painter', 'painter']);
      expect(s.queue.list(s.ownerId)).toEqual([]);
    });

    it('goes on with questions and fan art at the limit of the AI for drawings', async () => {
      const s = start();
      s.queue.start({ ...s.all(s.calling), picture_generate: s.drawing });
      s.painter.next.push({
        ok: false,
        reason: 'usage_limit',
        resetsAt: later(60 * MINUTE),
        message: 'limit',
      });
      s.queue.enqueue(s.ownerId, s.other('picture_generate'));
      await pass();
      s.queue.enqueue(s.ownerId, s.askQuestion());
      s.queue.enqueue(s.ownerId, s.other('picture_search'));
      await pass();
      expect([...s.engines()].sort()).toEqual(['painter', 'scripted', 'scripted']);
      expect(aiStatus(s.base).state).toBe('ok');
      expect(s.queue.list(s.ownerId)).toMatchObject([{ kind: 'picture_generate', attempts: 0 }]);
      await pass(62 * MINUTE);
      expect(s.queue.list(s.ownerId)).toEqual([]);
      expect(s.engines().filter((name) => name === 'painter')).toHaveLength(2);
    });

    it('holds drawings at the share that their AI names', async () => {
      const s = start();
      const reset = later(60 * MINUTE);
      s.queue.start(s.all(s.drawing));
      s.painter.now = nearlyUsed(0.89, reset, 'session');
      s.queue.enqueue(s.ownerId, s.other('recap_pictures'));
      await pass();
      expect(s.queue.list(s.ownerId)).toEqual([]);
      s.painter.now = nearlyUsed(0.91, reset, 'session');
      s.queue.enqueue(s.ownerId, s.other('recap_pictures'));
      await pass();
      expect(() => leaveRoomThisWeek({ db: s.db, engine: s.painter })).toThrow();
      s.queue.enqueue(s.ownerId, s.other('recap_pictures'));
      await pass();
      expect(s.engines()).toEqual(['painter', 'painter']);
      expect(s.queue.list(s.ownerId)).toMatchObject([{ resumesAt: reset }]);
    });
  });

  it('starts a question while recaps are running and waiting', async () => {
    const s = setup();
    for (const ord of [0, 1, 2]) s.queue.enqueue(s.ownerId, s.recap(ord));
    s.queue.start(s.all(s.manual));
    await pass();
    s.queue.enqueue(s.ownerId, s.askQuestion());
    await pass();
    expect(s.kinds()).toEqual(['recap', 'question']);
    expect(states(s.queue, s.ownerId)).toEqual([
      ['question', 'running'],
      ['recap', 'running'],
      ['recap', 'queued'],
      ['recap', 'queued'],
    ]);
  });

  it('starts a fan art search of the reader while pictures of a recap are being made', async () => {
    const s = setup();
    s.queue.enqueue(s.ownerId, s.other('recap_pictures'));
    s.queue.start(s.all(s.manual));
    await pass();
    s.queue.enqueue(s.ownerId, s.other('picture_search'));
    await pass();
    expect(s.kinds()).toEqual(['recap_pictures', 'picture_search']);
  });

  it('gives back the unfinished job with the same key, and lists valid jobs', () => {
    const s = setup();
    const first = s.queue.enqueue(s.ownerId, s.recap(0));
    expect(s.queue.enqueue(s.ownerId, s.recap(0))).toEqual(first);
    expect(s.queue.list(s.ownerId).map((job) => Job.parse(job))).toEqual([first]);
    expect(s.queue.list(newId())).toEqual([]);
  });

  it('pauses all AI jobs until the reset, tries one, and then runs the rest', async () => {
    const s = setup();
    const reset = later(60 * MINUTE);
    s.engine.next.push({ ok: false, reason: 'usage_limit', resetsAt: reset, message: 'limit' });
    s.queue.enqueue(s.ownerId, s.recap(0));
    s.queue.enqueue(s.ownerId, s.recap(1));
    const ran: JobKind[] = [];
    s.queue.start(
      s.all(async (run, given) => {
        ran.push(run.kind);
        if (run.kind !== 'book_images') await s.calling(run, given);
      }),
    );
    await pass();
    s.queue.enqueue(s.ownerId, s.askQuestion());
    s.queue.enqueue(s.ownerId, s.other('book_images'));
    await pass();
    // Work without the AI goes on.
    expect(ran).toEqual(['recap', 'book_images']);
    const waiting = s.queue.list(s.ownerId);
    expect(waiting).toHaveLength(3);
    for (const job of waiting) {
      expect(job).toMatchObject({ state: 'paused', resumesAt: reset, attempts: 0, error: 'ai_usage_limit' });
    }
    expect(AiStatus.parse(aiStatus(s.base))).toMatchObject({ state: 'usage_limit', resetsAt: reset });
    expect(s.chapterState(0)).toEqual({ recap_state: 'queued', recap_error: null });

    await pass(59 * MINUTE);
    expect(ran).toHaveLength(2);
    await pass(3 * MINUTE);
    expect(ran.slice(2)).toEqual(['question', 'recap', 'recap']);
    expect(aiStatus(s.base)).toMatchObject({ state: 'ok', resetsAt: null });
    expect(s.queue.list(s.ownerId)).toEqual([]);
  });

  it('lets only one job try after a reset', async () => {
    const s = setup();
    s.queue.enqueue(s.ownerId, s.recap(0));
    s.queue.enqueue(s.ownerId, s.askQuestion());
    s.queue.start(s.all(s.manual));
    await pass();
    for (const { fail } of s.open.splice(0)) {
      fail(new JobError('ai_usage_limit', { reason: 'usage_limit', pauseUntil: later(MINUTE) }));
    }
    await pass(3 * MINUTE);
    expect(s.kinds()).toEqual(['question']);
  });

  it('tries again after half an hour when the reset is unknown, also after a restart', async () => {
    const s = setup();
    s.engine.next.push({ ok: false, reason: 'usage_limit', resetsAt: null, message: 'limit' });
    s.queue.enqueue(s.ownerId, s.recap(0));
    s.queue.start(s.all(s.calling));
    await pass();
    await s.queue.stop();
    const again = createJobQueue(s.base);
    const ran = vi.fn(s.calling);
    again.start(s.all(ran));
    await pass(28 * MINUTE);
    expect(ran).not.toHaveBeenCalled();
    expect(again.list(s.ownerId)[0]).toMatchObject({ state: 'paused', resumesAt: null });
    await pass(4 * MINUTE);
    expect(ran).toHaveBeenCalledOnce();
  });

  it('waits for a new login and continues when there is one', async () => {
    const s = setup();
    s.engine.next.push({ ok: false, reason: 'login_required', resetsAt: null, message: 'login' });
    s.engine.now = { state: 'login_required', resetsAt: null, windows: [] };
    s.queue.enqueue(s.ownerId, s.recap(0));
    s.queue.start(s.all(s.calling));
    await pass(50 * MINUTE);
    expect(aiStatus(s.base).state).toBe('login_required');
    expect(s.queue.list(s.ownerId)).toMatchObject([{ state: 'paused', error: 'ai_login_required' }]);
    s.engine.now = { state: 'ok', resetsAt: null, windows: [] };
    await pass(MINUTE);
    expect(aiStatus(s.base).state).toBe('ok');
    expect(s.queue.list(s.ownerId)).toEqual([]);
  });

  it('tries at once after a login with another account, also when that happened during a restart', async () => {
    const s = setup();
    const limit = () =>
      s.engine.next.push({
        ok: false,
        reason: 'usage_limit',
        resetsAt: later(5 * 24 * 60 * MINUTE),
        message: 'limit',
      });
    limit();
    s.queue.enqueue(s.ownerId, s.recap(0));
    s.queue.enqueue(s.ownerId, s.recap(1));
    const ran = vi.fn(s.calling);
    s.queue.start(s.all(ran));
    await pass(10 * MINUTE);
    expect(ran).toHaveBeenCalledTimes(1);

    limit();
    s.engine.now = { ...s.engine.now, loginChangedAt: now() };
    await pass(10 * MINUTE);
    // One job tried, and the other account was at its limit too.
    expect(ran).toHaveBeenCalledTimes(2);

    await s.queue.stop();
    s.engine.now = { ...s.engine.now, loginChangedAt: now() };
    const again = createJobQueue(s.base);
    again.start(s.all(ran));
    await pass(2 * MINUTE);
    expect(ran).toHaveBeenCalledTimes(4);
    expect(again.list(s.ownerId)).toEqual([]);
  });

  it('forgets how much of the limit another account had used', async () => {
    const s = setup();
    const reset = later(4 * 60 * MINUTE);
    const windows = [{ name: 'session' as const, used: 0.95, resetsAt: reset }];
    s.engine.now = { state: 'ok', resetsAt: null, windows, loginChangedAt: later(-MINUTE) };
    s.queue.enqueue(s.ownerId, s.recap(0));
    s.queue.enqueue(s.ownerId, s.recap(1));
    const ran = vi.fn(s.calling);
    s.queue.start(s.all(ran));
    await pass(10 * MINUTE);
    expect(ran).toHaveBeenCalledTimes(1);
    s.engine.now = { ...s.engine.now, loginChangedAt: now() };
    await pass(2 * MINUTE);
    expect(ran).toHaveBeenCalledTimes(2);
  });

  it('leaves room in the week: first old work waits, then new recaps, and never a question', async () => {
    const s = setup();
    const reset = later(40 * 60 * MINUTE);
    const week = (used: number) => ({
      state: 'ok' as const,
      resetsAt: null,
      windows: [{ name: 'week' as const, used, resetsAt: reset }],
    });
    s.engine.now = week(0.9);
    // The first call teaches the queue how much is used.
    s.queue.enqueue(s.ownerId, s.recap(0));
    const ran: JobKind[] = [];
    s.queue.start(
      s.all(async (run, given) => {
        if (run.kind === 'recap_pictures') leaveRoomThisWeek(s.base);
        ran.push(run.kind);
        await s.calling(run, given);
      }),
    );
    await pass();
    s.queue.enqueue(s.ownerId, { kind: 'recap_pictures', bookId: s.recap(0).bookId, dedupeKey: 'old-work' });
    s.queue.enqueue(s.ownerId, s.recap(1));
    await pass();
    expect(ran).toEqual(['recap', 'recap']);
    expect(s.queue.list(s.ownerId)).toMatchObject([{ kind: 'recap_pictures', state: 'queued' }]);

    s.engine.now = week(0.96);
    s.queue.enqueue(s.ownerId, s.askQuestion());
    await pass();
    s.queue.enqueue(s.ownerId, s.recap(2));
    await pass();
    expect(ran).toEqual(['recap', 'recap', 'question']);

    s.engine.now = { state: 'ok', resetsAt: null, windows: [] };
    await pass(40 * 60 * MINUTE + MINUTE);
    expect([...ran.slice(3)].sort()).toEqual(['recap', 'recap_pictures']);
  });

  it('uses the end of a week for recaps, except for the last bit that answers questions', async () => {
    const s = setup();
    const reset = later(30 * 60 * MINUTE);
    const week = (used: number) => ({
      state: 'ok' as const,
      resetsAt: null,
      windows: [{ name: 'week' as const, used, resetsAt: reset }],
    });
    const ran: JobKind[] = [];
    s.queue.start(
      s.all(async (run, given) => {
        ran.push(run.kind);
        await s.calling(run, given);
      }),
    );
    s.engine.now = week(0.96);
    s.queue.enqueue(s.ownerId, s.recap(0));
    await pass();
    s.queue.enqueue(s.ownerId, s.recap(1));
    s.engine.now = week(0.98);
    await pass();
    expect(ran).toEqual(['recap', 'recap']);

    s.queue.enqueue(s.ownerId, s.recap(2));
    s.queue.enqueue(s.ownerId, s.askQuestion());
    await pass();
    expect(ran).toEqual(['recap', 'recap', 'question']);
    s.engine.now = { state: 'ok', resetsAt: null, windows: [] };
    await pass(30 * 60 * MINUTE + MINUTE);
    expect(ran).toEqual(['recap', 'recap', 'question', 'recap']);
  });

  it('lets extras wait when this app used its share of the week, but not the main work', () => {
    const s = setup();
    const reset = later(3 * 24 * 60 * MINUTE);
    const saveWeek = (resetsAt: string) =>
      s.db
        .prepare(
          `INSERT INTO engine_state (engine, state, resets_at, windows, checked_at) VALUES ('scripted', 'ok', NULL, ?, ?)
           ON CONFLICT DO UPDATE SET windows = excluded.windows`,
        )
        .run(JSON.stringify([{ name: 'week', used: 0.4, resetsAt }]), now());
    const spend = (tier: 'main' | 'light', input: number, at: string) =>
      s.db
        .prepare(
          `INSERT INTO ai_calls (id, owner_id, engine, task, tier, input_tokens, output_tokens, duration_ms, at)
           VALUES (?, ?, 'scripted', 'recap', ?, ?, 0, 1, ?)`,
        )
        .run(newId(), s.ownerId, tier, input, at);
    saveWeek(reset);
    // Before the reset four days ago, so it belongs to another week.
    spend('main', 50_000_000, later(-5 * 24 * 60 * MINUTE));
    spend('main', 15_800_000, now());
    expect(ownUsage(s.base)).toMatchObject({ used: 0.1975, resetsAt: reset });
    expect(() => leaveRoomThisWeek(s.base, { extra: true })).not.toThrow();
    // The small model is cheap.
    spend('light', 1_000_000, now());
    expect(() => leaveRoomThisWeek(s.base, { extra: true })).not.toThrow();
    spend('main', 300_000, now());
    expect(() => leaveRoomThisWeek(s.base, { extra: true })).toThrow(
      expect.objectContaining({ code: 'ai_cancelled', waitUntil: reset }),
    );
    expect(() => leaveRoomThisWeek(s.base)).not.toThrow();
    // What is left is lost at the reset, so shortly before it nothing waits, also above the line for old work.
    vi.setSystemTime(Date.parse(reset) - 36 * 60 * MINUTE);
    expect(() => leaveRoomThisWeek(s.base, { extra: true })).not.toThrow();
    // The limit was reset and nothing ran since. The new week starts at that time.
    vi.setSystemTime(Date.parse(reset) + MINUTE);
    expect(ownUsage(s.base)).toMatchObject({ used: 0, resetsAt: later(7 * 24 * 60 * MINUTE - MINUTE) });
  });

  it('runs what made room for more important work as soon as the week ends soon', async () => {
    const s = setup();
    const reset = later(37 * 60 * MINUTE);
    const windows = [{ name: 'week' as const, used: 0.9, resetsAt: reset }];
    s.engine.now = { state: 'ok', resetsAt: null, windows };
    s.db
      .prepare(
        `INSERT INTO engine_state (engine, state, windows, checked_at) VALUES ('scripted', 'ok', ?, ?)`,
      )
      .run(JSON.stringify(windows), now());
    let runs = 0;
    s.queue.enqueue(s.ownerId, s.other('recap_pictures'));
    s.queue.start(
      s.all(async () => {
        leaveRoomThisWeek(s.base, { extra: true });
        runs += 1;
      }),
    );
    await pass();
    expect(s.queue.list(s.ownerId)).toMatchObject([{ state: 'queued', resumesAt: reset }]);
    await pass(61 * MINUTE);
    expect(runs).toBe(1);
    expect(s.queue.list(s.ownerId)).toEqual([]);
    await s.queue.stop();
  });

  it('asks for the limits when somebody looks, and at most once a minute', async () => {
    const s = setup();
    const resetsAt = later(60 * MINUTE);
    let used = 0.5;
    const checkLimits = vi.fn(async () => {
      s.engine.now = { state: 'ok', resetsAt: null, windows: [{ name: 'session', used, resetsAt }] };
      return true;
    });
    Object.assign(s.engine, { checkLimits });
    s.queue.checkLimits();
    s.queue.checkLimits();
    await pass();
    expect(checkLimits).toHaveBeenCalledTimes(1);
    expect(aiStatus(s.base)).toMatchObject({ windows: [{ used: 0.5 }], checkedAt: later(-10) });
    expect(s.published).toContainEqual(expect.objectContaining({ type: 'status' }));

    // Another program used the rest, so recaps wait although no call of this app said so.
    used = 0.9;
    s.queue.start(s.all(s.manual));
    await pass(MINUTE);
    s.queue.checkLimits();
    await pass();
    s.queue.enqueue(s.ownerId, s.recap(0));
    await pass();
    expect(s.open).toHaveLength(0);
    expect(s.queue.list(s.ownerId)).toMatchObject([{ state: 'paused', resumesAt: resetsAt }]);
    await s.queue.stop();
  });

  it('keeps the last part of the session limit for questions', async () => {
    const s = setup();
    const reset = later(30 * MINUTE + 5_000);
    s.engine.now = {
      state: 'ok',
      resetsAt: null,
      windows: [{ name: 'session', used: 0.85, resetsAt: reset }],
    };
    s.queue.enqueue(s.ownerId, s.recap(0));
    s.queue.enqueue(s.ownerId, s.recap(1));
    const ran: JobKind[] = [];
    s.queue.start(
      s.all(async (run, given) => {
        ran.push(run.kind);
        await s.calling(run, given);
      }),
    );
    await pass();
    s.queue.enqueue(s.ownerId, s.askQuestion());
    await pass();
    expect(ran).toEqual(['recap', 'question']);
    expect(s.queue.list(s.ownerId)).toMatchObject([{ state: 'paused', resumesAt: reset, error: null }]);
    expect(aiStatus(s.base)).toMatchObject({ state: 'ok', windows: [{ used: 0.85 }] });
    s.engine.now = { state: 'ok', resetsAt: null, windows: [] };
    // Not up to a minute later: the reader was told this time.
    await pass(30 * MINUTE + 6_000);
    expect(ran).toEqual(['recap', 'question', 'recap']);
    expect(aiStatus(s.base).windows).toEqual([]);
  });

  it('adds a book in the middle without using up a limit: all recaps first, then the pictures in parts', async () => {
    // What one job used on average, measured on 26 December 2026, for limits half as large as on that day.
    const COSTS = { recap: 0.01, judging: 0.015, drawing: 0.009 };
    const [READ, PICTURES] = [32, 150];
    const FIVE_HOURS = 300 * MINUTE;
    const painter = new ScriptedEngine('painter', DRAWINGS_WAIT_FROM);
    const s = setup(painter);
    const book = s.addBook(READ);
    const most = new Map([s.engine, painter].map((engine) => [engine, 0]));
    const use = (engine: ScriptedEngine, share: number) => {
      const [last] = engine.now.windows;
      const isOver = !last?.resetsAt || Date.parse(last.resetsAt) <= Date.now();
      const used = (isOver ? 0 : last.used) + share;
      const resetsAt = isOver ? later(FIVE_HOURS) : last.resetsAt;
      engine.now = { state: 'ok', resetsAt: null, windows: [{ name: 'session', used, resetsAt }] };
      most.set(engine, Math.max(most.get(engine) ?? 0, used));
    };
    const ran: JobKind[] = [];
    let answered = 0;
    s.queue.start({
      ...s.all(async () => undefined),
      question: async (run, given) => {
        use(s.engine, 0.005);
        await s.calling(run, given);
        answered++;
      },
      recap: async (run, given) => {
        use(s.engine, COSTS.recap);
        await s.calling(run, given);
        ran.push('recap');
      },
      recap_pictures: async (run, given) => {
        const judge = () => use(s.engine, COSTS.judging);
        await s.calling(run, given);
        judge();
        await s.drawing(run, given);
        use(painter, COSTS.drawing);
        ran.push('recap_pictures');
      },
    });
    transact(s.db, () => {
      for (let ord = 0; ord < READ; ord++) s.queue.enqueue(s.ownerId, s.recap(ord, book));
      for (let n = 0; n < PICTURES; n++) s.queue.enqueue(s.ownerId, s.other('recap_pictures'));
    });
    let asked = 0;
    for (let hour = 0; hour < 24 && ran.length < READ + PICTURES; hour++) {
      s.queue.enqueue(s.ownerId, s.askQuestion());
      asked++;
      await pass(60 * MINUTE);
      expect(answered).toBe(asked);
      // Only the last few may use as much as the pictures of a new chapter.
      const isMany = s.queue.list(s.ownerId).length > MANY_PICTURES;
      if (isMany) expect(Math.max(...most.values())).toBeLessThan(0.55);
    }
    expect(ran.slice(0, READ).every((kind) => kind === 'recap')).toBe(true);
    expect(ran).toHaveLength(READ + PICTURES);
    expect(Math.max(...most.values())).toBeLessThan(0.8);
    expect(s.queue.list(s.ownerId)).toEqual([]);
  });

  it('draws many pictures without a break in an account that its owner opened further', async () => {
    const left = async (holdsAt: number, used: number) => {
      const painter = new ScriptedEngine('painter', holdsAt);
      painter.now = {
        state: 'ok',
        resetsAt: null,
        windows: [{ name: 'session', used, resetsAt: later(60 * MINUTE) }],
      };
      const s = setup(painter);
      for (let n = 0; n < 2 * MANY_PICTURES; n++) s.queue.enqueue(s.ownerId, s.other('recap_pictures'));
      s.queue.start(s.all(s.drawing));
      await pass(100);
      return s.queue.list(s.ownerId).length;
    };
    expect(await left(DRAWINGS_WAIT_FROM, 0.6)).toBeGreaterThan(0);
    expect(await left(0.97, 0.6)).toBe(0);
    expect(await left(0.97, 0.97)).toBeGreaterThan(0);
  });

  it('does not hold the pictures of one new chapter at half of the session', async () => {
    const s = setup();
    s.engine.now = {
      state: 'ok',
      resetsAt: null,
      windows: [{ name: 'session', used: 0.6, resetsAt: later(60 * MINUTE) }],
    };
    s.queue.enqueue(s.ownerId, s.recap(0));
    for (let n = 0; n < MANY_PICTURES; n++) s.queue.enqueue(s.ownerId, s.other('recap_pictures'));
    s.queue.start(s.all(s.calling));
    await pass(100);
    expect(s.queue.list(s.ownerId)).toEqual([]);
  });

  it('goes on for hours while the server has no internet, and later recaps wait', async () => {
    const s = setup();
    const ran: (Id | null)[] = [];
    let online = false;
    s.queue.enqueue(s.ownerId, s.recap(0));
    s.queue.enqueue(s.ownerId, s.recap(1));
    s.queue.start(
      s.all(async (run) => {
        ran.push(run.chapterId);
        if (!online) throw new JobError('ai_temporary');
      }),
    );
    for (let hour = 0; hour < 5; hour += 1) await pass(60 * MINUTE);
    expect(ran.length).toBeGreaterThan(3);
    expect(new Set(ran)).toEqual(new Set([s.chapters[0]]));
    online = true;
    await pass(40 * MINUTE);
    expect(ran.slice(-2)).toEqual([s.chapters[0], s.chapters[1]]);
    expect(s.queue.list(s.ownerId)).toEqual([]);
  });

  it('tries what timed out three times, then waits for the reader', async () => {
    const s = setup();
    const attempts: number[] = [];
    let healthy = false;
    s.queue.enqueue(s.ownerId, s.recap(0));
    s.queue.enqueue(s.ownerId, s.recap(1));
    s.queue.start(
      s.all(async (run) => {
        attempts.push(run.attempt);
        if (!healthy && run.chapterId === s.chapters[0]) throw new JobError('ai_timed_out');
      }),
    );
    await pass();
    expect(attempts).toEqual([1]);
    expect(s.queue.list(s.ownerId)[0]).toMatchObject({ state: 'queued', attempts: 1, error: 'ai_timed_out' });
    await pass(50_000);
    expect(attempts).toEqual([1]);
    await pass(2 * MINUTE);
    expect(attempts).toEqual([1, 2]);
    // The next chapter needs the earlier one, so it runs only after that one gave up.
    await pass(8 * MINUTE);
    expect(attempts).toEqual([1, 2, 3, 1]);
    const [job] = s.queue.list(s.ownerId);
    expect(job).toMatchObject({ state: 'failed', error: 'ai_timed_out', attempts: 3 });
    expect(s.chapterState(0)).toEqual({ recap_state: 'failed', recap_error: 'ai_timed_out' });

    healthy = true;
    expect(() => s.queue.retry(newId(), job?.id as Id)).toThrow('Not found');
    expect(s.queue.retry(s.ownerId, job?.id as Id)).toMatchObject({
      state: 'queued',
      attempts: 0,
      error: null,
    });
    expect(s.chapterState(0)).toEqual({ recap_state: 'queued', recap_error: null });
    expect(() => s.queue.retry(s.ownerId, job?.id as Id)).toThrow(/not waiting/);
    await pass();
    expect(attempts).toEqual([1, 2, 3, 1, 1]);
    expect(s.queue.list(s.ownerId)).toEqual([]);
  });

  it('waits until the time that the job names, as often as needed', async () => {
    const s = setup();
    const attempts: number[] = [];
    s.queue.enqueue(s.ownerId, s.recap(0));
    s.queue.start(
      s.all(async (run) => {
        attempts.push(run.attempt);
        if (attempts.length < 5) throw new JobError('picture_quota', { waitUntil: later(60 * MINUTE) });
      }),
    );
    await pass();
    expect(s.queue.list(s.ownerId)[0]).toMatchObject({ state: 'queued', error: 'picture_quota' });
    await pass(59 * MINUTE);
    expect(attempts).toEqual([1]);
    await pass(182 * MINUTE);
    expect(attempts).toEqual([1, 1, 1, 1, 1]);
    expect(s.queue.list(s.ownerId)).toEqual([]);
  });

  it('runs a recap again at once when the ticks changed, and not forever', async () => {
    const s = setup();
    const attempts: number[] = [];
    s.queue.enqueue(s.ownerId, s.recap(0));
    s.queue.enqueue(s.ownerId, s.recap(1));
    s.queue.start(
      s.all(async (run) => {
        attempts.push(run.attempt);
        if (run.chapterId === s.chapters[0]) {
          throw new JobError('ai_cancelled', { reason: 'cancelled', retry: true });
        }
      }),
    );
    await pass();
    expect(attempts).toEqual([1, 2, 3, 1]);
  });

  it('tries bad output once more right away, and other errors not at all', async () => {
    const s = setup();
    const ran: string[] = [];
    s.queue.enqueue(s.ownerId, s.other('picture_search', 'bad'));
    s.queue.start(
      s.all(async (run) => {
        ran.push(run.kind);
        if (run.kind === 'picture_search') throw new JobError('ai_bad_output');
        if (run.kind === 'recap') throw new JobError('ai_refused');
        throw new Error(SECRET);
      }),
    );
    await pass();
    s.queue.enqueue(s.ownerId, s.recap(0));
    s.queue.enqueue(s.ownerId, s.other('book_images'));
    await pass(20 * MINUTE);
    expect(ran).toEqual(['picture_search', 'picture_search', 'recap', 'book_images']);
    expect(s.queue.list(s.ownerId).map(({ error }) => error)).toEqual([
      'ai_bad_output',
      'ai_refused',
      'internal',
    ]);
    // Messages of unknown errors can hold story text.
    const stored = JSON.stringify(s.db.prepare('SELECT * FROM jobs').all());
    expect(stored + JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(SECRET);
  });

  it('shows the error of a question at once', async () => {
    const s = setup();
    const question = s.askQuestion();
    s.queue.enqueue(s.ownerId, question);
    s.engine.next.push({ ok: false, reason: 'temporary', resetsAt: null, message: 'overloaded' });
    s.queue.start(s.all(s.calling));
    await pass();
    expect(s.db.prepare('SELECT state, error FROM questions').get()).toEqual({
      state: 'failed',
      error: 'ai_temporary',
    });
    expect(s.published.some(({ type }) => type === 'sync')).toBe(true);
    expect(s.db.prepare('SELECT error_detail FROM jobs').pluck().get()).toBe('overloaded');
  });

  it('cancels waiting, running and failed work of an unticked chapter', async () => {
    const s = setup();
    for (const ord of [0, 1]) s.queue.enqueue(s.ownerId, s.recap(ord));
    s.queue.start(s.all(s.manual));
    await pass();
    transact(s.db, () => s.queue.cancel(s.ownerId, [s.recap(0).dedupeKey, s.recap(1).dedupeKey]));
    expect(s.open[0]?.run.signal.aborted).toBe(false);
    expect(s.queue.list(s.ownerId)).toEqual([]);
    // Ticked again before the old process has ended.
    s.queue.enqueue(s.ownerId, s.recap(1));
    s.db.prepare("UPDATE chapters SET recap_state = 'queued' WHERE id = ?").run(s.chapters[1]);
    await pass();
    expect(s.open[0]?.run.signal.aborted).toBe(true);
    expect(s.open.map((_, index) => ordOf(s, index, s.open))).toEqual([0, 1]);
    expect(s.chapterState(0)).toEqual({ recap_state: 'none', recap_error: null });
    expect(s.chapterState(1)).toEqual({ recap_state: 'queued', recap_error: null });

    s.open[1]?.fail(new JobError('ai_refused'));
    await pass();
    expect(states(s.queue, s.ownerId)).toEqual([['recap', 'failed']]);
    s.queue.cancel(s.ownerId, [s.recap(1).dedupeKey]);
    expect(s.queue.list(s.ownerId)).toEqual([]);
    expect(s.chapterState(1)).toEqual({ recap_state: 'none', recap_error: null });
  });

  it('leaves the state of a question alone that was asked again after a stop', async () => {
    const s = setup();
    const question = s.askQuestion();
    s.queue.enqueue(s.ownerId, question);
    const ends: (() => void)[] = [];
    // Does not react to the signal at once, like a process that takes a moment to end.
    s.queue.start(s.all(() => new Promise<void>((done) => ends.push(done))));
    await pass();
    s.queue.cancel(s.ownerId, [question.dedupeKey]);
    s.queue.enqueue(s.ownerId, question);
    await pass();
    expect(ends).toHaveLength(2);
    s.db.prepare("UPDATE questions SET state = 'running'").run();
    ends[0]?.();
    await pass();
    expect(s.db.prepare('SELECT state FROM questions').pluck().get()).toBe('running');
    expect(states(s.queue, s.ownerId)).toEqual([['question', 'running']]);
  });

  it('keeps a job running when the transaction that cancels it fails', async () => {
    const s = setup();
    s.queue.enqueue(s.ownerId, s.recap(0));
    s.queue.start(s.all(s.manual));
    await pass();
    expect(() =>
      transact(s.db, () => {
        s.queue.cancel(s.ownerId, [s.recap(0).dedupeKey]);
        throw new Error('stop');
      }),
    ).toThrow('stop');
    await pass();
    expect(s.open[0]?.run.signal.aborted).toBe(false);
  });

  it('queues running jobs again at a stop, without counting the try', async () => {
    const s = setup();
    s.queue.enqueue(s.ownerId, s.recap(0));
    s.queue.start(s.all(s.manual));
    await pass();
    await s.queue.stop();
    expect(states(s.queue, s.ownerId)).toEqual([['recap', 'queued']]);
    const again = createJobQueue(s.base);
    again.start(s.all(s.manual));
    await pass();
    expect(s.open.map(({ run }) => run.attempt)).toEqual([1, 1]);
  });

  it('resumes after a power loss, but not forever', async () => {
    const s = setup();
    s.queue.enqueue(s.ownerId, s.recap(0));
    for (const expected of [1, 2, 3]) {
      // A new queue on the same database, while the old one never got to write anything.
      createJobQueue(s.base).start(s.all(s.manual));
      s.db.prepare("UPDATE chapters SET recap_state = 'running' WHERE id = ?").run(s.chapters[0]);
      await pass();
      expect(s.open.at(-1)?.run.attempt).toBe(expected);
    }
    const last = createJobQueue(s.base);
    last.start(s.all(s.manual));
    expect(last.list(s.ownerId)).toMatchObject([{ state: 'failed', error: 'internal' }]);
    expect(s.chapterState(0)).toEqual({ recap_state: 'failed', recap_error: 'internal' });
  });

  it('runs a job again whose end could not be written, without a restart', async () => {
    const s = setup();
    s.queue.enqueue(s.ownerId, s.recap(0));
    s.queue.enqueue(s.ownerId, s.recap(1));
    const ran: (number | undefined)[] = [];
    s.db.exec(`CREATE TEMP TRIGGER full BEFORE UPDATE ON main.jobs WHEN NEW.state = 'done'
      BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
    s.queue.start(s.all(async (run) => void ran.push(s.chapters.indexOf(run.chapterId as Id))));
    await pass();
    expect(ran).toEqual([0]);
    s.db.exec('DROP TRIGGER full');
    await pass(3 * MINUTE);
    expect(ran).toEqual([0, 0, 1]);
    expect(s.queue.list(s.ownerId)).toEqual([]);
  });

  it('records each call and its job, and tells the devices', async () => {
    const s = setup();
    const job = s.queue.enqueue(s.ownerId, s.recap(0));
    s.queue.start(s.all(s.calling));
    await pass();
    expect(s.db.prepare('SELECT * FROM ai_calls').all()).toMatchObject([
      {
        owner_id: s.ownerId,
        job_id: job.id,
        engine: 'scripted',
        failure: null,
        input_tokens: 7,
        output_tokens: 2,
      },
    ]);
    expect(s.published).toContainEqual({ type: 'status' });
    expect(aiStatus(s.base).checkedAt).not.toBeNull();
  });
});

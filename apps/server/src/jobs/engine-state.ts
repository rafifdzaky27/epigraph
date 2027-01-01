import {
  type AiFailureReason,
  AiStatus,
  endsSoon,
  type Id,
  improvementsWaitUntil,
  type JobKind,
  MANY_PICTURES,
  manyPicturesWaitUntil,
  now,
  type OwnUsage,
  recapsWaitUntil,
  type Timestamp,
} from '@epigraph/shared';
import type { Services } from '../services';
import { JobError } from './types';

type EngineServices = Pick<Services, 'db' | 'engine'>;
export type PauseReason = Extract<AiFailureReason, 'usage_limit' | 'login_required' | 'access_denied'>;

const PAUSE_REASONS: readonly string[] = ['usage_limit', 'login_required', 'access_denied'];
export const isPauseReason = (reason: string | null): reason is PauseReason =>
  reason !== null && PAUSE_REASONS.includes(reason);

const MINUTE = 60_000;
/** For a limit without a reset time. */
const UNKNOWN_RESET_MS = 30 * MINUTE;
/** For problems that need a person. A new login file or a restart ends the wait earlier. */
const NEEDS_PERSON_MS = 60 * MINUTE;
/** The clocks of the server and of the AI service differ a little. */
const RESET_MARGIN_MS = 10_000;

const BACKGROUND_KINDS: readonly JobKind[] = ['recap', 'recap_pictures', 'book_spine'];

interface Pause {
  reason: PauseReason;
  resetsAt: Timestamp | null;
  /** From here on one job at a time tries whether the AI answers again. */
  probeAt: number;
  /** What the engine itself said after the failure. When that turns into `ok`, somebody signed in. */
  engineState: AiStatus['state'];
}

const readRow = ({ db, engine }: EngineServices) => {
  const row = db
    .prepare<[string], { state: string; resets_at: string | null; windows: string; checked_at: string }>(
      'SELECT state, resets_at, windows, checked_at FROM engine_state WHERE engine = ?',
    )
    .get(engine.name);
  if (!row) return null;
  return AiStatus.parse({
    state: row.state,
    resetsAt: row.resets_at,
    windows: JSON.parse(row.windows),
    checkedAt: row.checked_at,
  });
};

/** When the login was last written, or 0 when the engine does not say. */
const loginTime = ({ engine }: EngineServices): number =>
  Date.parse(engine.status().loginChangedAt ?? '') || 0;

const isPast = (time: Timestamp | null) => time !== null && Date.parse(time) <= Date.now();

/** Limits and login for Settings, as last seen. Survives a restart and never calls the AI. */
export const aiStatus = (services: EngineServices): AiStatus => {
  const { loginExpiresAt = null, state } = services.engine.status();
  const saved = readRow(services);
  const name = services.engine.title;
  if (!saved) return { name, state, resetsAt: null, windows: [], checkedAt: null, loginExpiresAt };
  const over = saved.state === 'usage_limit' && isPast(saved.resetsAt);
  return {
    ...saved,
    name,
    ...(over ? { state: 'ok', resetsAt: null } : {}),
    // After its reset nobody knows how much of a window is used.
    windows: saved.windows.filter((window) => !isPast(window.resetsAt)),
    loginExpiresAt,
  };
};

/** Price of a million tokens on the API, input and output. The limits fill in about the same proportion. */
const PRICES = { main: [2, 10], light: [0.1, 0.5] } as const;
/**
 * What a whole week of the limit is worth in these prices. Measured on 26 December 2026: $28.66 filled 18 points
 * while usage counted half. That offer ends on 4 January 2027, 00:00 UTC, so later weeks hold half as much. The
 * service publishes no number, so expect an error of up to 25%.
 */
const HALVED_FROM = Date.UTC(2027, 0, 3);
const weekIsWorth = (start: number): number => (start < HALVED_FROM ? 160 : 80);
const { main, light } = PRICES;
/** Price of one row of `ai_calls`, times a million. */
const PRICE = `CASE tier
  WHEN 'main' THEN input_tokens * ${main[0]} + output_tokens * ${main[1]}
  ELSE input_tokens * ${light[0]} + output_tokens * ${light[1]} END`;

/**
 * What one call and one drawing of Codex take of its week. It tells no prices, so this comes from six windows of 25
 * to 28 December 2026, with 1,293 calls and 356 drawings. Expect an error of up to half.
 */
const CODEX_SHARE = { call: 0.0003, drawing: 0.0009 };

/**
 * The share of a week that one session of 5 hours holds. Measured on 26 to 28 December 2026: three sessions of
 * Claude moved its week by 10 points while they filled up by 95, and six of Codex moved its week by 74 while they
 * filled up by 486.
 */
export const sessionOfWeek = (engine: string): number => (engine === 'codex' ? 0.15 : 0.105);

/** Estimated share of a week that an engine spent on one book. */
export const shareOfWeek = (db: Services['db'], engine: string, bookId: Id): number => {
  if (engine === 'codex') {
    return db
      .prepare<[string, Id], number>(
        `SELECT coalesce(sum(CASE task WHEN 'drawing' THEN ${CODEX_SHARE.drawing} ELSE ${CODEX_SHARE.call} END), 0)
         FROM ai_calls WHERE engine = ? AND book_id = ? AND failure IS NULL`,
      )
      .pluck()
      .get(engine, bookId) as number;
  }
  const halved = new Date(HALVED_FROM).toISOString();
  return db
    .prepare<[string, string, Id], number>(
      `SELECT coalesce(sum(${PRICE} / 1e6 / CASE WHEN at < ? THEN ${weekIsWorth(0)} ELSE ${weekIsWorth(HALVED_FROM)} END), 0)
       FROM ai_calls WHERE engine = ? AND book_id = ?`,
    )
    .pluck()
    .get(halved, engine, bookId) as number;
};

/** Pictures of minor cards and old recaps wait from this share of the week on. */
const OWN_LIMIT = 0.2;
const WEEK = 7 * 24 * 60 * MINUTE;

/** Estimate of what this app used since the weekly limit was reset. */
export const ownUsage = (services: EngineServices): OwnUsage => {
  const known = readRow(services)?.windows.find(({ name }) => name === 'week')?.resetsAt;
  let resetsAt = known ? Date.parse(known) : Date.now();
  // The windows are only as new as the last call, but they come back every seven days.
  while (resetsAt <= Date.now()) resetsAt += WEEK;
  const start = resetsAt - WEEK;
  const price = services.db
    .prepare<[string, string], number>(
      `SELECT coalesce(sum(${PRICE}), 0) / 1e6 FROM ai_calls WHERE engine = ? AND at >= ?`,
    )
    .pluck()
    .get(services.engine.name, new Date(start).toISOString()) as number;
  return { used: price / weekIsWorth(start), limit: OWN_LIMIT, resetsAt: new Date(resetsAt).toISOString() };
};

/** Until when work waits that only improves what is there, or null when it may run. */
const improvementsHeldUntil = (services: EngineServices, extra: boolean): Timestamp | null => {
  const { holdsAt } = services.engine;
  if (holdsAt !== undefined) return recapsWaitUntil(aiStatus(services), holdsAt);
  const waitUntil = improvementsWaitUntil(aiStatus(services));
  if (waitUntil || !extra) return waitUntil;
  const own = ownUsage(services);
  return own.used >= own.limit && !endsSoon(own.resetsAt) ? own.resetsAt : null;
};

/**
 * Puts off work that only improves what is there, when the week has little left. An `extra` also waits when this
 * app used its own share. Call it before the first AI call.
 */
export const leaveRoomThisWeek = (services: EngineServices, { extra = false } = {}): void => {
  const waitUntil = improvementsHeldUntil(services, extra);
  // Not `ai_usage_limit`: that would pause questions too.
  if (waitUntil) throw new JobError('ai_cancelled', { waitUntil });
};

/** True after a book was added in the middle, or after an update that looks at all pictures again. */
export const hasManyPictures = (db: Services['db']): boolean =>
  (db
    .prepare("SELECT count(*) FROM jobs WHERE kind = 'recap_pictures' AND state = 'queued'")
    .pluck()
    .get() as number) > MANY_PICTURES;

/** Decides when AI jobs may run, and keeps that in the database. */
export class EngineState {
  private readonly services: EngineServices;
  private pause: Pause | null = null;
  windows: AiStatus['windows'];
  /** The login that `pause` and `windows` belong to. A later one can be another account. */
  private knownLogin: number;

  constructor(services: EngineServices) {
    this.services = services;
    const saved = readRow(services);
    this.windows = saved?.windows ?? [];
    this.knownLogin = saved?.checkedAt ? Date.parse(saved.checkedAt) : loginTime(services);
    if (saved && isPauseReason(saved.state)) {
      this.pause = {
        reason: saved.state,
        resetsAt: saved.resetsAt,
        // A restart is often how a person fixes the login, so those try at once.
        probeAt:
          saved.state === 'usage_limit' ? probeTime(saved.resetsAt, Date.parse(saved.checkedAt ?? '')) : 0,
        engineState: services.engine.status().state,
      };
    }
  }

  get current(): Pick<Pause, 'reason' | 'resetsAt'> | null {
    return this.pause;
  }

  /** Take it before a call and give it to `learn` after the call. */
  get before(): { pause: Pause | null; login: number } {
    return { pause: this.pause, login: loginTime(this.services) };
  }

  /** `probe`: only when no other AI job runs. */
  get gate(): 'open' | 'probe' | 'closed' {
    if (!this.pause) return 'open';
    return this.pause.probeAt <= Date.now() ? 'probe' : 'closed';
  }

  /** When jobs of this kind continue that wait for the sake of others, or null when they may run. */
  heldUntil(kind: JobKind): Timestamp | null {
    if (!BACKGROUND_KINDS.includes(kind)) return null;
    const { holdsAt } = this.services.engine;
    const isPart = kind === 'recap_pictures' && hasManyPictures(this.services.db);
    return (isPart ? manyPicturesWaitUntil : recapsWaitUntil)(this, holdsAt);
  }

  /** True while `leaveRoomThisWeek` puts off some of the work. */
  get holdsExtras(): boolean {
    return improvementsHeldUntil(this.services, true) !== null;
  }

  /** When work of this kind may go on, or null when it does not wait for a known time. */
  continuesAt(kind: JobKind): number | null {
    if (this.pause) return this.pause.probeAt;
    const until = this.heldUntil(kind);
    return until === null ? null : Date.parse(until);
  }

  stop(reason: PauseReason, until: Timestamp | null): void {
    const known = this.pause?.reason === reason ? this.pause.resetsAt : null;
    const resetsAt = [until, known].find((time) => time !== null && !isPast(time)) ?? null;
    const probeAt = reason === 'usage_limit' ? probeTime(resetsAt, Date.now()) : Date.now() + NEEDS_PERSON_MS;
    this.pause = { reason, resetsAt, probeAt, engineState: this.services.engine.status().state };
    this.save();
  }

  /** Notes what a call taught us. */
  learn({ pause, login }: EngineState['before'], succeeded: boolean): void {
    const { windows } = this.services.engine.status();
    if (windows.length > 0) this.windows = windows;
    this.knownLogin = login;
    // A call that began before the limit was reached proves nothing about it.
    if (succeeded && pause === this.pause) this.pause = null;
    this.save();
  }

  /** Notes limits that the engine asked for. Asking can renew the login, which is not a new account. */
  learnLimits(): void {
    this.windows = this.services.engine.status().windows;
    if (this.pause?.reason !== 'login_required') this.knownLogin = loginTime(this.services);
    this.save();
  }

  /**
   * Ends a pause for a missing login after somebody signed in. Any other pause may belong to another account
   * then, so one job tries at once. Returns whether something changed.
   */
  noticeLogin(): boolean {
    const login = loginTime(this.services);
    const signedIn =
      this.pause?.reason === 'login_required' &&
      this.pause.engineState === 'login_required' &&
      this.services.engine.status().state === 'ok';
    if (!signedIn && login <= this.knownLogin) return false;
    this.knownLogin = login;
    this.windows = [];
    if (signedIn) this.pause = null;
    else if (this.pause) this.pause.probeAt = 0;
    this.save();
    return true;
  }

  private save(): void {
    const { db, engine } = this.services;
    const unavailable = engine.status().state === 'unavailable';
    db.prepare(
      `INSERT INTO engine_state (engine, state, resets_at, windows, checked_at)
       VALUES (@engine, @state, @resetsAt, @windows, @at)
       ON CONFLICT (engine) DO UPDATE SET state = excluded.state, resets_at = excluded.resets_at,
         windows = excluded.windows, checked_at = excluded.checked_at`,
    ).run({
      engine: engine.name,
      state: this.pause?.reason ?? (unavailable ? 'unavailable' : 'ok'),
      resetsAt: this.pause?.resetsAt ?? null,
      windows: JSON.stringify(this.windows),
      at: now(),
    });
  }
}

const probeTime = (resetsAt: Timestamp | null, from: number): number =>
  resetsAt === null ? from + UNKNOWN_RESET_MS : Date.parse(resetsAt) + RESET_MARGIN_MS;
